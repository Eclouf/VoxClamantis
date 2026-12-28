// voice-engine.js — moteur vocal : UN chœur (hommes : basses, barytons,
// ténors ; femmes : altos, sopranos — tous à l'unisson). Plusieurs chœurs
// et l'orgue jouent ensemble via MultiEngine. Même interface que OrganEngine (prepare / noteOn / stopAll /
// setVolume / transpose) : playback.js, le surlignage et l'export
// fonctionnent sans changement.
//
// Synthèse : js/voice/choir-worklet.js (AudioWorklet). Placement des
// phonèmes : js/voice/voice-plan.js. Acoustique d'abbatiale : réverbération
// à convolution sur une réponse impulsionnelle générée (≈ 3,8 s).

import { buildVoicePlan } from "./voice-plan.js";
import { VERSION } from "../version.js";

// ?v= : le navigateur recharge le moteur quand la version change
const WORKLET_URL = new URL(`./choir-worklet.js?v=${VERSION}`, import.meta.url);
const loaded = new WeakMap();   // contexte → promesse addModule

// hommes : une octave sous la hauteur de l'orgue (dominante ≈ la3) ;
// femmes : à la hauteur de l'orgue (dominante ≈ la4)
const CHOIR_OFFSET = { men: -12, women: 0 };
// acoustique par défaut (sans profil de lieu) : grande abbatiale
const ACOUSTICS = { rt60: 3.8, wet: 0.42, lowRatio: 1.12, highRatio: 0.5 };

export class VoiceEngine {
  /**
   * opts : { choir: "men"|"women", voices, volume, transpose, offline, seed,
   *          style (profil appris, cf. style-profiles.js), wet (0–1, réverbération) }
   * offline : les notes sont accumulées puis transmises à la création du
   * nœud (commit()) — un message ne serait pas garanti avant le rendu.
   */
  constructor(ctx, opts = {}) {
    this.ctx = ctx;
    this.choir = opts.choir === "women" ? "women" : "men";
    this.voices = opts.voices || 8;
    this.seed = opts.seed || 20260;
    this.style = opts.style || null;     // profil appris (style-profiles.js)
    this.mics = opts.mics || null;       // prise : "ortf" | "ab" | "abc" (défaut du worklet)
    this.transpose = opts.transpose ?? 0;
    this.offline = !!opts.offline;
    this.bank = null;               // compatibilité (lecture : pas de banque)
    this.missing = new Map();
    this.errors = 0;
    this.plan = new WeakMap();
    this._queue = [];
    this.node = null;

    this.master = ctx.createGain();
    this.master.gain.value = opts.volume ?? 0.9;
    // compression douce, pas un limiteur dur : les notes fortes enflent de
    // ≈ 4–6 dB pendant 100–200 ms ; à 12:1 avec 4 ms d'attaque (de l'ordre
    // d'une période de voix de femme), le gain changeait dans la période et
    // « saturait » (0.29, à l'écoute ; résidu non linéaire −3,5 dB). L'export
    // normalise ensuite la crête (audio-export.js), sans écrêtage.
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -12; lim.knee.value = 8; lim.ratio.value = 2.5;
    lim.attack.value = 0.03; lim.release.value = 0.35;
    this.master.connect(lim);
    lim.connect(ctx.destination);

    this.wetOpt = opts.wet ?? null;
    this.dry = ctx.createGain();
    this.wet = ctx.createGain();
    this.reverb = ctx.createConvolver();
    this.reverb.normalize = true;
    this._applyAcoustics();
    this.dry.connect(this.master);
    this.reverb.connect(this.wet);
    this.wet.connect(this.master);

    this.ready = this.offline ? loadModule(ctx) : loadModule(ctx).then(() => this._createNode([]));
  }

  _createNode(notes) {
    this.node = new AudioWorkletNode(this.ctx, "vox-choir", {
      numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2],
      processorOptions: { choir: this.choir, voices: this.voices, seed: this.seed, style: this.style, mics: this.mics, notes }
    });
    this.node.connect(this.dry);
    this.node.connect(this.reverb);
  }

  /** Hors ligne : crée le nœud avec toutes les notes programmées. */
  async commit() {
    await this.ready;
    if (!this.node) this._createNode(this._queue);
    this._queue = [];
  }

  setVolume(v) {
    this.master.gain.setTargetAtTime(Math.min(1, Math.max(0, v)), this.ctx.currentTime, 0.02);
  }

  /**
   * Acoustique du lieu (profil appris : style.acoustics) — durée de
   * réverbération par bande et part de réverbération ; défaut : abbatiale.
   */
  _applyAcoustics() {
    const ac = (this.style && this.style.acoustics) || {};
    const rt = ac.rt60 ?? ACOUSTICS.rt60, wet = this.wetOpt ?? ac.wet ?? ACOUSTICS.wet;
    const key = [rt, ac.lowRatio, ac.highRatio].join();
    if (key !== this._acKey) {
      this._acKey = key;
      this.reverb.buffer = abbeyImpulse(this.ctx, rt, ac.lowRatio ?? ACOUSTICS.lowRatio, ac.highRatio ?? ACOUSTICS.highRatio);
    }
    const t = this.ctx.currentTime;
    this.dry.gain.setValueAtTime(1 - wet * 0.45, t);
    this.wet.gain.setValueAtTime(wet, t);
  }

  setStyle(style) {
    this.style = style || null;
    this._applyAcoustics();
    if (this.node) this.node.port.postMessage({ type: "style", style: this.style });
  }

  setChoir(choir) {
    this.choir = choir === "women" ? "women" : "men";
    if (this.node) this.node.port.postMessage({ type: "choir", choir: this.choir });
  }

  async prepare(events) {
    await this.ready;
    this.plan = buildVoicePlan(events);
  }

  noteOn(ev, when) {
    try {
      const p = this.plan.get(ev);
      if (!p || !ev.sounding || ev.midi === null) return null;
      const midi = ev.midi + this.transpose + CHOIR_OFFSET[this.choir];
      const msg = {
        type: "note", t: when, midi, vel: ev.velocity ?? 0.8, acc: !!ev.accented, rep: p.rep, round: !!ev.round,
        segs: p.segs.map((s) => ({ a: when + s.a, b: when + s.b, ph: s.ph, amp: s.amp, w: s.w }))
      };
      if (this.offline && !this.node) this._queue.push(msg);
      else if (this.node) this.node.port.postMessage(msg);
      return msg;
    } catch (e) {
      this.errors++;
      if (this.onError) this.onError(e);
      console.error("voix noteOn:", e);
      return null;
    }
  }

  /** « A » tenu (bouton Tester). */
  testNote(midi, when) {
    const ev = { kind: "note", sounding: true, midi, start: 0, duration: 1.6, syllable: "A",
      syllableIndex: 0, wordIndex: 0, syllableStart: true, velocity: 0.85 };
    const p = buildVoicePlan([ev]).get(ev);
    const m = midi + CHOIR_OFFSET[this.choir];
    if (this.node) this.node.port.postMessage({ type: "note", t: when, midi: m, vel: 0.85, acc: false, rep: 0,
      segs: p.segs.map((s) => ({ a: when + s.a, b: when + s.b, ph: s.ph, amp: s.amp, w: s.w })) });
  }

  stopAll() {
    if (this.node) this.node.port.postMessage({ type: "stop" });
  }
}

function loadModule(ctx) {
  if (!loaded.has(ctx)) loaded.set(ctx, ctx.audioWorklet.addModule(WORKLET_URL));
  return loaded.get(ctx);
}

/**
 * Réponse impulsionnelle d'abbatiale, sans réflexion isolée (un écho net
 * se « peigne » avec les voix à l'unisson et donne un son métallique,
 * façon correcteur de justesse) :
 *  - premières réflexions DENSES et floues (des centaines de petits échos
 *    étalés entre 10 et 90 ms, chacun adouci), droite et gauche distinctes ;
 *  - queue diffuse qui s'installe progressivement, en trois bandes :
 *    graves longs, médiums, aigus qui s'éteignent vite (air, pierre).
 */
export function abbeyImpulse(ctx, rt60, lowRatio = 1.12, highRatio = 0.5) {
  const sr = ctx.sampleRate;
  const len = Math.round(sr * (rt60 * 1.15 + 0.2));
  const buf = ctx.createBuffer(2, len, sr);
  const pre = Math.round(0.012 * sr);
  const bands = [            // [coupure basse, coupure haute, RT60, gain]
    [0, 450, rt60 * lowRatio, 0.9],
    [450, 3000, rt60, 1.0],
    [3000, 12000, rt60 * highRatio, 0.45]
  ];
  for (let c = 0; c < 2; c++) {
    let seed = c ? 0x68e31da4 : 0x2545f491;
    const rnd = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; return seed / 2147483648 - 1; };
    const x = buf.getChannelData(c);
    // premières réflexions : nuage dense, chaque écho étalé sur ~1 ms
    const nEarly = 260;
    for (let k = 0; k < nEarly; k++) {
      const u = (k + Math.abs(rnd())) / nEarly;
      const t = 0.01 + 0.08 * Math.sqrt(u);                 // densité croissante
      const i0 = pre + Math.round(t * sr);
      // (allégé : les réflexions géométriques de l'église viennent du worklet)
      const a = rnd() * 0.13 * Math.exp(-t / 0.07);
      const w = 8 + Math.floor(Math.abs(rnd()) * 40);
      for (let j = 0; j < w; j++) x[i0 + j] += a * Math.sin(Math.PI * (j + 0.5) / w) / Math.sqrt(w / 8);
    }
    // queue diffuse par bandes (bruit filtré, décroissance propre)
    for (const [lo, hi, rt, gain] of bands) {
      const kl = lo ? 1 - Math.exp(-2 * Math.PI * lo / sr) : 0;
      const kh = 1 - Math.exp(-2 * Math.PI * hi / sr);
      let l1 = 0, l2 = 0, h1 = 0, h2 = 0;
      for (let i = pre; i < len; i++) {
        const t = (i - pre) / sr;
        const n = rnd();
        h1 += kh * (n - h1); h2 += kh * (h1 - h2);           // passe-bas (2 pôles)
        l1 += kl * (h2 - l1); l2 += kl * (l1 - l2);          // retire les graves sous lo
        const b = lo ? h2 - l2 : h2;
        const env = Math.exp(-6.91 * t / rt) * (1 - Math.exp(-t / 0.035));
        x[i] += b * env * gain * 0.5;
      }
    }
  }
  return buf;
}
