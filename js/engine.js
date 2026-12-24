// engine.js — moteur de lecture par échantillons (Web Audio API).
// Modèle « couches » calqué sur GrandOrgue :
//   hold  = corps principal (inclut la vraie attaque) joué depuis `when`
//   attack= fine couche de chiff (~0,3 s) par-dessus
//   release = queue réelle déclenchée releaseLead avant la fin
// (fichiers FLAC 24 bits, décodés par decodeAudioData)
// Anti-clic : rampes de gain, jamais de saut de niveau ; la tenue et le
// relâchement se chevauchent en crossfade pour que le niveau reste constant
// à la jonction (sinon « saccadement » à chaque note).
//
// Jeu « organiste » :
//  - notes IDENTIQUES consécutives -> la voix est prolongée, le son
//    continue sans ré-attaque (comme une touche tenue) ;
//  - notes différentes -> nouvelle attaque, et la queue réelle de la
//    précédente (~2–4 s) continue de sonner en dessous : les notes se
//    chevauchent naturellement.
// Toutes les transitions sont programmées sur l'horloge audio
// (AudioContext.currentTime), jamais sur setTimeout.

// Couche « chiff » : désactivée. attack.flac est découpé dans la MÊME prise
// que hold.flac (A0) : superposé en phase, il gonflait le niveau de +45 %
// pendant 0,3 s puis retombait — bosse audible à chaque changement de note.
// À réactiver seulement avec une vraie couche séparée (A1 GrandOrgue).
const ATTACK_LAYER_GAIN = 0;
const MIN_NOTE_GAP = 0.03;      // durée minimale avant le relâchement
const RELEASE_TRIM = 0.04;      // tête du release (thump mécanique)
const HOLD_FADE_MIN = 0.06;     // fondu tenue->release minimal (anti-brusque)
const LEGATO_GAP = 0.15;        // s : écart max après la fin d'une note pour
                                // qu'une note identique la prolonge
const XFADE = 0.04;             // s : chevauchement fondu tenue / montée release
const START_GUARD = 0.004;
const HOLD_STOP_PAD = 0.1;      // s : marge d'arrêt de la tenue après son fondu      // s : marge minimale avant un départ programmé
const VEL_MAX = 1.05;           // borne de vélocité = celle de expression.js
const SWEEP_MS = 500;           // ms : période du ramasse-voix unique

export class OrganEngine {
  constructor(audioCtx, bank, opts = {}) {
    this.ctx = audioCtx;
    this.bank = bank;
    this.master = audioCtx.createGain();
    this.master.gain.value = opts.volume ?? 0.9;
    // limiteur de sécurité : les queues réelles (2-4 s) se chevauchent ;
    // seuil haut et attaque rapide, il n'agit que sur les crêtes
    if (audioCtx.createDynamicsCompressor) {
      const lim = audioCtx.createDynamicsCompressor();
      lim.threshold.value = -3;
      lim.knee.value = 0;
      lim.ratio.value = 20;
      lim.attack.value = 0.003;
      lim.release.value = 0.15;
      this.master.connect(lim);
      lim.connect(audioCtx.destination);
      this.limiter = lim;
    } else {
      this.master.connect(audioCtx.destination);
    }
    this._sweepTimer = null;
    this.voices = new Set();
    this.voicesByMidi = new Map(); // midi effectif -> voix (prolongation)
    this.missing = new Map();
    this.onMissing = opts.onMissing || null;
    // transposition globale en demi-tons, modifiable à chaud (comme
    // GrandOrgue) : noteOn résout ev.midi + transpose
    this.transpose = opts.transpose ?? 0;
    // avance du relâchement sur la fin écrite (s). Par défaut celle de la
    // banque (0,12 s : articulation du chant). L'accompagnement passe une
    // valeur négative : relâchement APRÈS l'attaque suivante -> legato
    // d'organiste, sans trou de niveau entre deux accords
    this.releaseLead = opts.releaseLead ?? null;
  }

  setVolume(v) {
    this.master.gain.setTargetAtTime(Math.min(1, Math.max(0, v)), this.ctx.currentTime, 0.02);
  }

  /**
   * Pré-charge TOUTES les variantes des hauteurs du chant (transposition
   * comprise) : aucune requête réseau ni décodage pendant la lecture.
   * À rappeler après un changement de transposition ou de banque.
   */
  async prepare(events) {
    if (!this.bank) return;
    const midis = [...new Set(events
      .filter((e) => e.sounding && e.midi !== null)
      .map((e) => e.midi + this.transpose))];
    await Promise.all(midis.map((m) => this.bank.preload(m).catch(() => false)));
  }

  async noteOn(ev, when) {
    try {
      return await this._noteOn(ev, when);
    } catch (e) {
      this.errors = (this.errors || 0) + 1;
      if (this.onError) this.onError(e);
      console.error("noteOn:", e);
      return null;
    }
  }

  async _noteOn(ev, when) {
    if (!ev.sounding || ev.midi === null) return null;
    const midi = ev.midi + this.transpose; // hauteur effective (transposée)
    const ref = await this.bank.resolve(midi);
    if (!ref) {
      this.missing.set(midi, (this.missing.get(midi) || 0) + 1);
      if (this.onMissing) this.onMissing(midi);
      return null;
    }

    // ---- recalage : resolve() peut avoir attendu (buffer non préchargé,
    // changement de banque à chaud). Si `when` est passé, on démarre
    // maintenant et on raccourcit d'autant : la fin de la note reste
    // alignée sur la timeline, et aucune rampe n'est planifiée dans le passé.
    const earliest = this.ctx.currentTime + START_GUARD;
    if (when < earliest) {
      const late = earliest - when;
      if (late >= ev.duration - MIN_NOTE_GAP) {
        this.late = (this.late || 0) + 1;   // note entièrement passée : on la saute
        return null;
      }
      ev = { ...ev, duration: ev.duration - late };
      when = earliest;
    }

    // ---- prolongation : note identique juste après la précédente ----
    const active = this.voicesByMidi.get(midi);
    if (active && !active.legatoDone && when <= active.noteEnd + LEGATO_GAP) {
      // extend() refuse si la tenue est déjà arrêtée (prolongation tardive) :
      // on attaque alors une nouvelle voix
      if (active.extend(when, ev.duration) !== false) return active;
    }

    when = this._onGrid(when);
    const voice = this._startVoice(ev, when, ref);
    voice.midiKey = midi;
    this.voicesByMidi.set(midi, voice);
    return voice;
  }

  /**
   * Arrondit un instant à l'échantillon près (ex. 6,2 + 3 - 0,12 - 0,04
   * = 9,040000000000001 s) : départ de source et évènements de gain
   * tombent sur le MÊME échantillon, sans décalage d'arrondi entre eux.
   */
  _onGrid(t) {
    const sr = this.ctx.sampleRate;
    if (!sr) return t;
    // vers le haut : un départ ne recule jamais (garde START_GUARD)
    return Math.ceil(t * sr - 1e-6) / sr;
  }

  /**
   * Boucle de hold.flac. Avec une vraie boucle (points GrandOrgue au
   * sample près, raccord sans couture) elle est TOUJOURS armée dès le
   * départ, comme dans GrandOrgue : la tenue ne peut jamais arriver au
   * bout du fichier, même prolongée en cours de route ou pendant le fondu
   * de fin (avant : coupure sèche si la note finissait près de la fin
   * de la prise). Sans boucle : bouclage du buffer entier en dernier
   * recours, seulement si la note (fondu compris) dépasse la prise.
   */
  _applyHoldLoop(holdSrc, ref, neededSeconds) {
    if (ref.holdLoop) {
      if (holdSrc.loop) return;
      const { start: ls, end: le } = ref.holdLoop;
      holdSrc.loop = true;
      holdSrc.loopStart = ls;
      holdSrc.loopEnd = le;
      return;
    }
    const holdLen = ref.hold.duration / ref.rate;
    if (neededSeconds + XFADE + 0.05 <= holdLen) return;
    {
      // sans zone de boucle : rejouer le buffer entier (rare)
      holdSrc.loop = true;
      holdSrc.loopStart = 0;
      holdSrc.loopEnd = ref.hold.duration;
    }
  }

  _startVoice(ev, when, ref) {
    const ctx = this.ctx;
    const engine = this;
    const rate = ref.rate;
    // vélocité d'expression (option « Interprétation Solesmes ») : scale le
    // gain de la voix entière — attaque, palier, relâchement et toute
    // prolongation legato gardent le même niveau relatif
    const vel = Math.min(VEL_MAX, Math.max(0, ev.velocity ?? 1));
    const g = ref.gain * vel;
    const voiceGain = ctx.createGain();
    voiceGain.gain.value = 0;
    voiceGain.connect(this.master);

    const sources = [];
    const lead = this.releaseLead ?? ref.releaseLead;
    const releaseStart = Math.max(when + MIN_NOTE_GAP, when + ev.duration - lead);
    const fadeOut = Math.max(ref.releaseFade || 0.02, HOLD_FADE_MIN);

    // ---- corps (hold.flac inclut la vraie attaque, jouée depuis `when`) ----
    const holdGain = ctx.createGain();
    holdGain.gain.value = 0;   // idem relGain : pas de 1er échantillon à plein niveau
    holdGain.connect(voiceGain);
    const attackEnd = when + 0.005;
    const sustainAt = releaseStart - fadeOut;
    holdGain.gain.setValueAtTime(0, when);
    holdGain.gain.linearRampToValueAtTime(g, attackEnd);
    if (sustainAt > attackEnd + 0.004) {
      // note assez longue : palier à g puis fondu sur fadeOut,
      // prolongé de XFADE pour chevaucher la montée du release
      holdGain.gain.setValueAtTime(g, sustainAt);
      holdGain.gain.linearRampToValueAtTime(0, releaseStart + XFADE);
    } else {
      // note trop courte pour un palier : fondu direct attaque -> relâchement
      holdGain.gain.linearRampToValueAtTime(0, releaseStart + XFADE);
    }

    const holdNeeded = releaseStart - when;
    const holdSrc = ctx.createBufferSource();
    holdSrc.buffer = ref.hold;
    holdSrc.playbackRate.value = rate;
    engine._applyHoldLoop(holdSrc, ref, holdNeeded);
    holdSrc.connect(holdGain);
    holdSrc.start(when);
    // durée de queue la plus longue parmi les relâchements possibles
    const relDur = Math.max(ref.release ? ref.release.duration : 0,
      ...(ref.releases || []).map((r) => r.buffer.duration)) / rate;
    // la tenue s'arrête dès la fin de son fondu (gain déjà nul) : avant,
    // elle tournait muette jusqu'à ~7 s de plus et chargeait le calcul
    // audio en temps réel (décrochages = craquements en lecture live)
    let holdStopAt = releaseStart + XFADE + HOLD_STOP_PAD;
    holdSrc.stop(holdStopAt);
    holdSrc.onended = () => { try { holdSrc.disconnect(); holdGain.disconnect(); } catch (_) {} };
    sources.push(holdSrc);

    // ---- couche d'attaque (chiff percussif, ~0,3 s, gain réduit) ----
    if (ref.attack && ATTACK_LAYER_GAIN > 0) {
      const atkGain = ctx.createGain();
      atkGain.gain.value = 0;
      atkGain.connect(voiceGain);
      const atkDur = ref.attack.duration / rate;
      atkGain.gain.setValueAtTime(g * ATTACK_LAYER_GAIN, when);
      atkGain.gain.setValueAtTime(g * ATTACK_LAYER_GAIN, when + Math.max(0.01, atkDur - 0.03));
      atkGain.gain.linearRampToValueAtTime(0, when + atkDur);
      const atkSrc = ctx.createBufferSource();
      atkSrc.buffer = ref.attack;
      atkSrc.playbackRate.value = rate;
      atkSrc.connect(atkGain);
      atkSrc.start(when);
      atkSrc.onended = () => { try { atkSrc.disconnect(); atkGain.disconnect(); } catch (_) {} };
      sources.push(atkSrc);
    }

    const voice = {
      gain: voiceGain,
      sources,
      holdGain,
      holdSrc,
      ref,
      rate,
      g,
      fadeOut,
      releaseStart,
      noteEnd: when + ev.duration, // fin écrite de la note (pour le legato)
      holdStopAt,
      startAt: when,
      endAt: releaseStart + relDur + 0.3,
      _rel: null,           // { src, gain, at } du relâchement programmé
      legatoDone: false,

      // Programme (ou reprogramme) le relâchement à t sur l'horloge audio.
      // Un relâchement déjà programmé mais pas encore audible est annulé
      // (stop avant son start + déconnexion) ; un relâchement déjà joué
      // est laissé se terminer naturellement (queue réelle qui s'éteint).
      _scheduleRelease(t) {
        const now = ctx.currentTime;
        if (this._rel && now < this._rel.startT - 0.01) {
          try { this._rel.src.stop(now); } catch (_) {}
          try { this._rel.src.disconnect(); this._rel.gain.disconnect(); } catch (_) {}
        }
        this._rel = null;
        // relâchement choisi selon la durée réelle d'appui (début de la
        // note → fin écrite) : un relâchement « appui court » après une
        // note longue (ou l'inverse) ne correspond pas au son tenu
        const press = (t + lead) - this.startAt;
        const relBuf = ref.pickRelease ? ref.pickRelease(press) : ref.release;
        if (!relBuf) return;
        const at = Math.max(t, now + 0.004 + XFADE);
        // la source démarre AU DÉBUT du fondu (at - XFADE), gain nul : si
        // elle démarrait à `at`, le gain y vaudrait déjà g/2 et la queue
        // entrerait d'un coup -> clic à chaque relâchement
        const startT = engine._onGrid(at - XFADE);
        const relGain = ctx.createGain();
        // gain nul DÈS la création : la valeur par défaut (1) s'applique
        // jusqu'au premier évènement programmé ; si la source démarre un
        // échantillon plus tôt par arrondi, ce 1er échantillon sortirait
        // à plein niveau -> impulsion (clic) mesurée en rendu hors ligne
        relGain.gain.value = 0;
        relGain.connect(voiceGain);
        // crossfade : le release monte pendant que la tenue finit de
        // tomber -> niveau constant à la jonction, pas de trou ni de bosse
        relGain.gain.setValueAtTime(0, startT);
        relGain.gain.linearRampToValueAtTime(g, at + XFADE);
        const relSrc = ctx.createBufferSource();
        relSrc.buffer = relBuf;
        relSrc.playbackRate.value = rate;
        relSrc.connect(relGain);
        const off = Math.min(RELEASE_TRIM, relBuf.duration * 0.2);
        relSrc.start(startT, off);
        relSrc.onended = () => { try { relSrc.disconnect(); relGain.disconnect(); } catch (_) {} };
        sources.push(relSrc);
        this._rel = { src: relSrc, gain: relGain, at, startT };
      },

      // prolonge la note : la tenue continue (même buffer, même phase),
      // seul le relâchement est reporté à la fin de la nouvelle note —
      // « le son continue » sans ré-attaque.
      extend(when2, dur2) {
        // tenue arrêtée (ou sur le point de l'être) : impossible de la
        // prolonger, l'appelant attaque une nouvelle voix
        if (ctx.currentTime >= this.holdStopAt - 0.05) { this.legatoDone = true; return false; }
        const newReleaseStart = Math.max(when2 + MIN_NOTE_GAP, when2 + dur2 - lead);
        if (newReleaseStart <= this.releaseStart + 0.01) return; // rien à gagner
        this.releaseStart = newReleaseStart;
        this.noteEnd = when2 + dur2;
        const now = ctx.currentTime;
        const rg = this.holdGain.gain;
        rg.cancelScheduledValues(now);
        const cur = rg.value;
        rg.setValueAtTime(cur, now);
        const sustainT = newReleaseStart - this.fadeOut;
        if (sustainT > now + 0.05) {
          // la prolongation arrive pendant le fondu -> remonter doucement
          rg.linearRampToValueAtTime(this.g, Math.min(now + 0.05, sustainT));
          rg.setValueAtTime(this.g, sustainT);
        }
        rg.linearRampToValueAtTime(0, newReleaseStart + XFADE);
        // le fondu final de la voix suit la nouvelle fin.
        // IMPORTANT : cancelScheduledValues a effacé le setValueAtTime(1, when)
        // d'origine — si la note n'a pas encore commencé (planification en
        // avance), il faut le ré-armer sinon la voix reste muette.
        const vg = voiceGain.gain;
        vg.cancelScheduledValues(now);
        vg.setValueAtTime(vg.value, now);
        if (this.startAt > now) vg.setValueAtTime(1, this.startAt);
        this.endAt = newReleaseStart + relDur + 0.3;
        vg.setValueAtTime(1, this.endAt + 0.1);
        vg.linearRampToValueAtTime(0, this.endAt + 0.3);
        // la note prolongée peut dépasser la prise : boucle / stop à jour
        engine._applyHoldLoop(this.holdSrc, this.ref, newReleaseStart - this.startAt);
        const newHoldStop = newReleaseStart + XFADE + HOLD_STOP_PAD;
        if (newHoldStop > this.holdStopAt) {
          this.holdStopAt = newHoldStop;
          try { this.holdSrc.stop(newHoldStop); } catch (_) {}
        }
        // relâchement reporté sur l'horloge audio (annule le précédent si muet)
        this._scheduleRelease(newReleaseStart);
      },

      stop(fade = 0.01) {
        const t = ctx.currentTime;
        try {
          voiceGain.gain.cancelScheduledValues(t);
          voiceGain.gain.setValueAtTime(voiceGain.gain.value, t);
          voiceGain.gain.linearRampToValueAtTime(0, t + fade);
          sources.forEach((s) => { try { s.stop(t + fade + 0.02); } catch (_) {} });
        } catch (_) {}
        setTimeout(() => { try { voiceGain.disconnect(); } catch (_) {} }, fade * 1000 + 60);
        this.legatoDone = true;
      }
    };

    voice._scheduleRelease(releaseStart);

    // extinction de sécurité de la voix
    voiceGain.gain.setValueAtTime(1, when);
    voiceGain.gain.setValueAtTime(1, voice.endAt + 0.1);
    voiceGain.gain.linearRampToValueAtTime(0, voice.endAt + 0.3);

    this.voices.add(voice);
    this._ensureSweep();
    return voice;
  }

  /**
   * Ramasse-voix UNIQUE (au lieu d'un setInterval par voix) : libère les
   * voix éteintes, puis s'arrête de lui-même quand il n'y en a plus.
   */
  _ensureSweep() {
    if (this._sweepTimer) return;
    this._sweepTimer = setInterval(() => {
      const now = this.ctx.currentTime;
      for (const v of this.voices) {
        if (now > v.endAt + 0.5 || (v.legatoDone && now > v.endAt + 1.5)) {
          this.voices.delete(v);
          if (v.midiKey !== undefined && this.voicesByMidi.get(v.midiKey) === v) {
            this.voicesByMidi.delete(v.midiKey);
          }
          try { v.gain.disconnect(); } catch (_) {}
        }
      }
      if (!this.voices.size) { clearInterval(this._sweepTimer); this._sweepTimer = null; }
    }, SWEEP_MS);
  }

  /** Coupe toutes les voix (seek, stop). */
  stopAll(fade = 0.008) {
    for (const v of [...this.voices]) v.stop(fade);
    this.voices.clear();
    this.voicesByMidi.clear();
  }
}
