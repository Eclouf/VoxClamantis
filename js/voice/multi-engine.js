// multi-engine.js — plusieurs moteurs de mélodie joués ensemble (orgue,
// chœur d'hommes, chœur de femmes) derrière l'interface d'un seul moteur
// (ctx / prepare / noteOn / stopAll / setVolume / transpose / bank) :
// playback.js n'a pas à savoir combien de « parties » chantent.

export class MultiEngine {
  constructor(engines) {
    this.engines = engines.filter(Boolean);
    this.ctx = this.engines[0].ctx;
  }

  get bank() { return this.engines.find((e) => e.bank)?.bank ?? null; }
  get missing() { return this.engines.find((e) => e.missing)?.missing ?? new Map(); }
  get errors() { return this.engines.reduce((n, e) => n + (e.errors || 0), 0); }
  set transpose(t) { for (const e of this.engines) e.transpose = t; }
  get transpose() { return this.engines[0].transpose; }

  async prepare(events) { await Promise.all(this.engines.map((e) => e.prepare(events))); }

  noteOn(ev, when) {
    let r = null;
    for (const e of this.engines) r = e.noteOn(ev, when) || r;
    return r;
  }

  stopAll(fade) { for (const e of this.engines) e.stopAll(fade); }
  setVolume(v) { for (const e of this.engines) e.setVolume(v); }
  setStyle(st) { for (const e of this.engines) e.setStyle(st); }
}
