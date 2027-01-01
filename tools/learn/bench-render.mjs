// bench-render.mjs — banc d'essai : rendu hors navigateur d'une pièce du
// corpus par le moteur vocal, avec le style du chœur qui l'a chantée, pour
// la comparer à l'enregistrement réel (tools/learn/bench.py).
//
//   node tools/learn/bench-render.mjs <jobs.json> [--root <arbre>]
//
// jobs.json : [{ gb_id, style, choir: "men"|"women", bpm, shift, out }]
//   bpm   : tempo de la timeline (celui mesuré sur l'enregistrement)
//   shift : transposition (demi-tons) de la timeline vers la hauteur chantée
//   noVowelEq : (option) style sans vowelEq (référence de vowel_calib.py)
//   VOX_RD (variable d'environnement) : facteur de Rd de la source imposé
//   VOX_VEQ : fichier JSON { style: vowelEq } (essais de vowel_loop.py)
//   VOX_STY : fichier JSON { style: { hf, cons, fmt… } } (essais de brillance,
//             de formants)
//   out   : préfixe de sortie → <out>.f32 (stéréo entrelacé, float32, son
//           direct + premières réflexions du worklet, 44,1 kHz) et
//           <out>-ir.f32 (réponse de l'église, stéréo) + <out>.json (méta)
// --root : arbre d'une autre version (git archive) — moteur, timeline et
//   profils de cette version ; la partition et l'église restent communes.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { resolve, join, dirname } from "node:path";

const HERE = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const ri = args.indexOf("--root");
const ROOT = ri >= 0 ? resolve(args[ri + 1]) : HERE;
const jobs = JSON.parse(readFileSync(args[0], "utf8"));
const DATA = join(HERE, "data", "learn");

const SRATE = 44100;
let Proc = null;
globalThis.sampleRate = SRATE;
globalThis.currentTime = 0;
globalThis.AudioWorkletProcessor = class { constructor() { this.port = { onmessage: null, postMessage() {} }; } };
globalThis.registerProcessor = (_n, c) => { Proc = c; };
const imp = (p) => import(pathToFileURL(join(ROOT, p)).href);
await imp("js/voice/choir-worklet.js");
const h = await imp("tools/harness.mjs");
const { buildVoicePlan } = await imp("js/voice/voice-plan.js");
const { STYLE_PROFILES } = await imp("js/voice/style-profiles.js");
const { abbeyImpulse } = await import(pathToFileURL(join(HERE, "js/voice/voice-engine.js")).href);
const { parseGabcHeaders } = h.gs;

/** contexte factice pour abbeyImpulse */
const fakeCtx = { sampleRate: SRATE, createBuffer: (c, n) => { const ch = [...Array(c)].map(() => new Float32Array(n)); return { getChannelData: (i) => ch[i], ch }; } };

for (const job of jobs) {
  const t0 = Date.now();
  const gabc = readFileSync(join(DATA, "gabc", `${job.gb_id}.gabc`), "utf8");
  let style = STYLE_PROFILES[job.style] || null;
  // rendu de référence pour vowel_calib.py : sans la correction de couleur
  if (style && job.noVowelEq) style = { ...style, vowelEq: null };
  // essai de la source : facteur de Rd imposé (VOX_RD), cf. style.rd
  if (process.env.VOX_RD) style = { ...(style || {}), rd: Number(process.env.VOX_RD) };
  // essai de couleur des voyelles : vowelEq par style lu dans un fichier
  // (VOX_VEQ, cf. tools/learn/vowel_loop.py)
  if (process.env.VOX_VEQ && style) {
    const veq = JSON.parse(readFileSync(process.env.VOX_VEQ, "utf8"))[job.style];
    if (veq) style = { ...style, vowelEq: veq };
  }
  // essai de brillance par chœur : { style: { hf, cons } } (VOX_STY)
  if (process.env.VOX_STY && style) {
    const o = JSON.parse(readFileSync(process.env.VOX_STY, "utf8"))[job.style];
    if (o) style = { ...style, ...o };
  }
  const evs = await h.timeline(gabc, { bpm: job.bpm, voice: true, expression: true, seed: 1, style,
    officePart: parseGabcHeaders ? parseGabcHeaders(gabc)["office-part"] : undefined });
  const plan = buildVoicePlan(evs);
  const LEAD = 0.6;
  const notes = [];
  let end = 0;
  for (const ev of evs) {
    const p = plan.get(ev);
    if (!p || !ev.sounding || ev.midi === null) continue;
    const when = ev.start + LEAD;
    // même message que VoiceEngine.noteOn (tous les champs des segments)
    notes.push({ type: "note", t: when, midi: ev.midi + job.shift, vel: ev.velocity ?? 0.8, acc: !!ev.accented, rep: p.rep,
      round: !!ev.round, segs: p.segs.map((s) => ({ ...s, a: when + s.a, b: when + s.b })) });
    end = Math.max(end, when + ev.duration);
  }
  const p = new Proc({ processorOptions: { choir: job.choir, voices: 8, seed: 20260, style, notes } });
  const N = Math.ceil((end + 1.5) * SRATE / 128);
  const out = new Float32Array(N * 256), L = new Float32Array(128), R = new Float32Array(128);
  for (let k = 0; k < N; k++) {
    globalThis.currentTime = k * 128 / SRATE;
    p.process([], [[L, R]]);
    for (let i = 0; i < 128; i++) { out[2 * (k * 128 + i)] = L[i]; out[2 * (k * 128 + i) + 1] = R[i]; }
  }
  writeFileSync(`${job.out}.f32`, Buffer.from(out.buffer));
  const ac = (style && style.acoustics) || {};
  const rt = ac.rt60 ?? 3.8, wet = ac.wet ?? 0.42;
  const ir = abbeyImpulse(fakeCtx, rt, ac.lowRatio ?? 1.12, ac.highRatio ?? 0.5);
  const n = ir.ch[0].length, il = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) { il[2 * i] = ir.ch[0][i]; il[2 * i + 1] = ir.ch[1][i]; }
  writeFileSync(`${job.out}-ir.f32`, Buffer.from(il.buffer));
  writeFileSync(`${job.out}.json`, JSON.stringify({ sr: SRATE, wet, rt60: rt, lead: LEAD, notes: notes.length, dur: end }));
  console.log(`${job.gb_id} ${job.style} ${(end).toFixed(0)} s rendu en ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
process.exit(0);
