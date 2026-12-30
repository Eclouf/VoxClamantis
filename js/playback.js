// playback.js — ordonnanceur + synchronisation partition/audio.
// Un seul tableau MusicalEvent[] sert au son et au surlignage.
// Adapté de Chant-Of-The-Day playback.js (MIT) pour le highlight et le
// clic-to-seek ; le scheduler est réécrit sur AudioContext.currentTime.
//
// Pause = ctx.suspend() : l'horloge audio gèle, toutes les notes déjà
// programmées dans l'horizon restent valides et reprennent exactement où
// elles en étaient — aucune ré-attaque, aucune coupe. Seek/stop = stopAll
// + réarmement des drapeaux _sched (les notes passées sont ignorées par
// PAST_TOLERANCE, celles à cheval sur la position sont ré-attaquées,
// ce qui est voulu : un saut de lecture ré-articule).

import { totalDuration } from "./gabc-score.js";

const LOOKAHEAD_MS = 25;      // fréquence du scheduler
const HORIZON_S = 1.5;        // marge de programmation audio (couvre le
                              // throttling ~1 s des timers en onglet caché)
const START_LATENCY = 0.08;   // délai avant la première note (départ à 0)
const PAST_TOLERANCE = 0.05;  // une note finie depuis > 50 ms n'est pas re-jouée
const SCROLL_MIN_INTERVAL = 700; // ms entre deux auto-scrolls

export class Player {
  /**
   * @param engine OrganEngine
   * @param bank   SampleBank (pour prepare)
   */
  constructor(engine, bank) {
    this.engine = engine;
    this.bank = bank;
    this.ctx = engine.ctx;
    this.events = [];
    this.svg = null;
    this.bpm = 100;
    this.duration = 0;
    this.origin = 0;           // currentTime correspondant à t=0 du chant
    this.playing = false;
    this.ended = false;
    this.timer = null;
    this.activeGroup = null;
    this.activeNoteEl = null;
    // surlignage persistant : paroles (vert) tant que la syllabe dure,
    // accords [alt:] (bleu) jusqu'à l'accord suivant
    this.lyricSpans = [];      // [{ start, els[] }] triés
    this.chordSpans = [];      // [{ start, el }] triés
    this.activeLyric = null;
    this.activeChord = null;
    this.onProgress = null;    // (posSec, durSec) => void
    this.onEnded = null;
    this.groupsByIndex = new Map();
    this._pausedPos = 0;
    this._lastScroll = 0;
    // accompagnement : pistes {engine, events} (accords au clavier,
    // basse au pédalier), chacune sur son propre moteur
    this.accTracks = [];
  }

  /**
   * Accompagnement (accompaniment.js) : liste de pistes {engine, events},
   * chacune jouée par son moteur. Remplaçable à chaud (transposition,
   * option) : les notes déjà programmées sont coupées, celles en cours
   * ré-attaquées.
   */
  async setAccompaniment(tracks) {
    for (const t of this.accTracks) t.engine.stopAll(0.05);
    // ancienne signature (engine, events) tolérée (app.js resté en cache)
    if (tracks && !Array.isArray(tracks)) tracks = [{ engine: tracks, events: arguments[1] }];
    this.accTracks = (tracks || []).filter((t) => t && t.engine && t.events && t.events.length);
    for (const t of this.accTracks) for (const ev of t.events) ev._sched = false;
    await Promise.all(this.accTracks.map((t) => t.engine.prepare(t.events)));
  }

  _accReset(release) {
    for (const t of this.accTracks) {
      t.engine.stopAll(release);
      for (const ev of t.events) ev._sched = false;
    }
  }

  async load(events, { svg = null, groups = null, bpm = 100, chordMarks = [] } = {}) {
    this.stop();
    this.events = events;
    for (const ev of events) ev._sched = false;
    this.svg = svg;
    this.bpm = bpm;
    this.duration = totalDuration(events);
    this.ended = false;
    this.groupsByIndex = new Map();
    // clé = notationIndex (via g.source) : insensible à tout décalage
    // positionnel entre groupes SVG et score.notations
    if (groups) {
      for (const g of groups) {
        const ni = g.source && g.source.notationIndex;
        if (ni !== undefined && ni !== null) this.groupsByIndex.set(ni, g);
      }
    }
    this._buildSpans(chordMarks);
    await this.engine.prepare(events);
    return events.length > 0;
  }

  /**
   * Éléments SVG à surligner dans le temps :
   *  - paroles : le(s) <text class="lyric"> de la syllabe (dans le 1er groupe
   *    de la syllabe qui en porte), lettrine comprise pour la 1re syllabe ;
   *  - accords : le <text class="aboveLinesText"> de chaque marque [alt:]
   *    (extractChordMarks), choisi par proximité horizontale avec sa note
   *    dans son groupe ou le précédent (TexSurge rattache une marque écrite
   *    entre deux notes à la précédente).
   */
  _buildSpans(chordMarks) {
    this.lyricSpans = [];
    this.chordSpans = [];
    const notes = this.events.filter((e) => e.kind === "note");
    // --- paroles ---
    const bySyl = new Map();
    for (const ev of notes) {
      if (ev.syllableIndex === null || ev.syllableIndex === undefined) continue;
      let s = bySyl.get(ev.syllableIndex);
      if (!s) { s = { start: ev.start, els: null }; bySyl.set(ev.syllableIndex, s); }
      if (!s.els) {
        const g = this.groupsByIndex.get(ev.groupIndex);
        const lyr = g ? [...g.querySelectorAll("text.lyric")].filter((t) => !t.classList.contains("directive")) : [];
        if (lyr.length) s.els = lyr;
      }
    }
    let first = true;
    for (const s of [...bySyl.values()].sort((a, b) => a.start - b.start)) {
      if (!s.els) continue;
      if (first) {
        const dc = s.els[0].ownerSVGElement && s.els[0].ownerSVGElement.querySelector("text.dropCap");
        if (dc) s.els = [dc, ...s.els];
        first = false;
      }
      this.lyricSpans.push(s);
    }
    // --- accords ---
    const byPos = new Map(notes.map((e) => [`${e.notationIndex}:${e.noteIndex}`, e]));
    const used = new Set();
    const xOf = (el) => { const r = el.getBoundingClientRect(); return r.left; };
    for (const mk of chordMarks || []) {
      const ev = byPos.get(`${mk.notationIndex}:${mk.noteIndex}`);
      if (!ev) continue;
      const cands = [];
      for (const ni of [mk.notationIndex, mk.notationIndex - 1]) {
        const g = this.groupsByIndex.get(ni);
        if (g) cands.push(...g.querySelectorAll("text.aboveLinesText"));
      }
      const free = cands.filter((t) => !used.has(t));
      if (!free.length) continue;
      const nx = ev.noteEl ? xOf(ev.noteEl) : xOf(free[0]);
      let best = free[0], bd = Infinity;
      for (const t of free) { const d = Math.abs(xOf(t) - nx); if (d < bd) { bd = d; best = t; } }
      used.add(best);
      this.chordSpans.push({ start: ev.start, el: best });
    }
    this.chordSpans.sort((a, b) => a.start - b.start);
  }

  /** Dernier élément d'une liste triée par start avec start ≤ pos. */
  static _spanAt(spans, pos) {
    let lo = 0, hi = spans.length - 1, res = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (spans[mid].start <= pos + 1e-6) { res = spans[mid]; lo = mid + 1; } else hi = mid - 1;
    }
    return res;
  }

  position() {
    if (!this.playing && !this.ended) return this._pausedPos || 0;
    return Math.max(0, this.ctx.currentTime - this.origin);
  }

  async play() {
    if (this.playing || !this.events.length) return;
    if (this.ctx.state === "suspended") await this.ctx.resume();
    const pos = this._pausedPos || 0;
    if (pos >= this.duration - 0.05) {
      this._pausedPos = 0;
      return this.seek(0).then(() => this.play());
    }
    // Reprise (pos > 0) : pas de START_LATENCY — les notes déjà programmées
    // dans l'horizon (horloge audio gelée par suspend) doivent rester
    // alignées sur la timeline ; un délai les décalerait vers le passé.
    this.origin = this.ctx.currentTime + (pos > 0.001 ? 0 : START_LATENCY) - pos;
    this.playing = true;
    this.ended = false;
    this._timer();
  }

  async pause() {
    if (!this.playing) return;
    // position() lit l'horloge audio AVANT le suspend (figée ensuite)
    this._pausedPos = this.position();
    this.playing = false;
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    this.clearHighlight();
    if (this.ctx.state === "running") await this.ctx.suspend();
  }

  async seek(seconds) {
    const wasPlaying = this.playing;
    this._pausedPos = Math.max(0, Math.min(seconds, this.duration));
    // réarme tout : les notes passées seront ignorées par PAST_TOLERANCE,
    // celles à cheval sur la nouvelle position sont ré-attaquées (voulu)
    for (const ev of this.events) ev._sched = false;
    this.engine.stopAll(0.01);
    this._accReset(0.01);
    this.clearHighlight();
    this.ended = false;
    if (wasPlaying) {
      if (this.ctx.state === "suspended") await this.ctx.resume();
      this.origin = this.ctx.currentTime + START_LATENCY - this._pausedPos;
      this.playing = true;
      this._timer();
    } else {
      this.playing = false;
      if (this.timer) { clearInterval(this.timer); this.timer = null; }
      // si le contexte tourne (jamais joué / pause par stop), on le fige
      // pour que le prochain play() reparte d'une base propre
      if (this.ctx.state === "running") await this.ctx.suspend();
    }
  }

  /** Clic sur la partition : seek ET lecture depuis cet evenement. */
  async playFromEvent(ev) {
    const wasPlaying = this.playing;
    await this.seek(ev ? ev.start : 0);
    if (!wasPlaying) await this.play();
  }

  stop() {
    this.playing = false;
    this.ended = false;
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    this.engine.stopAll(0.01);
    this._accReset(0.01);
    this.clearHighlight();
    this._pausedPos = 0;
    for (const ev of this.events) ev._sched = false;
  }

  _timer() {
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => this._tick(), LOOKAHEAD_MS);
    this._tick();
  }

  _tick() {
    if (!this.playing) return;
    const now = this.ctx.currentTime;
    const pos = now - this.origin;

    // progresse le surlignage et la barre
    this._updateHighlight(pos);
    if (this.onProgress) this.onProgress(Math.max(0, pos), this.duration);

    // programme les notes dans l'horizon : drapeau _sched par evenement,
    // réarmé par seek()/stop() pour les notes tuées par stopAll
    const horizonPos = pos + HORIZON_S;
    for (const ev of this.events) {
      if (ev.start > horizonPos) break;
      if (!ev.sounding || ev.midi === null || ev._sched) continue;
      if (ev.start + ev.duration <= pos - PAST_TOLERANCE) continue;
      ev._sched = true;
      const when = Math.max(this.origin + ev.start, now + 0.004);
      this.engine.noteOn(ev, when);
    }
    // accompagnement : même logique, un moteur par piste
    for (const t of this.accTracks) {
      for (const ev of t.events) {
        if (ev.start > horizonPos) break;
        if (ev._sched) continue;
        if (ev.start + ev.duration <= pos - PAST_TOLERANCE) continue;
        ev._sched = true;
        t.engine.noteOn(ev, Math.max(this.origin + ev.start, now + 0.004));
      }
    }

    if (pos >= this.duration) {
      this.playing = false;
      this.ended = true;
      if (this.timer) { clearInterval(this.timer); this.timer = null; }
      this.clearHighlight();
      this._pausedPos = 0;
      if (this.onEnded) this.onEnded();
    }
  }

  // ---------- surlignage ----------

  _updateHighlight(pos) {
    // paroles et accords : persistants jusqu'au changement
    const lyr = Player._spanAt(this.lyricSpans, pos);
    if (lyr !== this.activeLyric) {
      if (this.activeLyric) this.activeLyric.els.forEach((e) => e.classList.remove("chant-lyric-active"));
      this.activeLyric = lyr;
      if (lyr) lyr.els.forEach((e) => e.classList.add("chant-lyric-active"));
    }
    const ch = Player._spanAt(this.chordSpans, pos);
    if (ch !== this.activeChord) {
      if (this.activeChord) this.activeChord.el.classList.remove("chant-chord-active");
      this.activeChord = ch;
      if (ch) ch.el.classList.add("chant-chord-active");
    }
    this._updateNoteHighlight(pos);
  }

  _updateNoteHighlight(pos) {
    let current = null;
    for (const ev of this.events) {
      if (pos >= ev.start && pos < ev.start + ev.duration) { current = ev; break; }
      if (ev.start > pos) break;
    }
    if (current !== this._lastEv) {
      this._lastEv = current;
      if (this.onNote) this.onNote(current && current.kind === "note" ? current : null);
    }
    if (!current || current.kind !== "note" || current.groupIndex === null) {
      if (this.activeGroup || this.activeNoteEl) this._clearNotes();
      return;
    }
    const group = this.groupsByIndex.get(current.groupIndex);
    if (!group) { this._clearNotes(); return; }
    if (group !== this.activeGroup) {
      this._clearNotes();
      this.activeGroup = group;
      group.classList.add("chant-active-syllable");
      this._scrollGroupIntoView(group);
    }
    const noteEl = current.noteEl;
    if (noteEl && noteEl !== this.activeNoteEl) {
      if (this.activeNoteEl) this.activeNoteEl.classList.remove("chant-note-active");
      this.activeNoteEl = noteEl;
      noteEl.classList.add("chant-note-active");
    }
  }

  _scrollGroupIntoView(group) {
    // scroll doux, throttle : uniquement si le groupe sort de la zone centrale
    const now = performance.now();
    if (now - this._lastScroll < SCROLL_MIN_INTERVAL) return;
    // zone visible = la vue de la partition (sous les barres d'outils et
    // les réglages), pas toute la fenêtre
    const r = group.getBoundingClientRect();
    const vp = group.closest(".viewport");
    const box = vp ? vp.getBoundingClientRect() : { top: 0, height: window.innerHeight };
    if (r.top < box.top + box.height * 0.2 || r.bottom > box.top + box.height * 0.85) {
      this._lastScroll = now;
      group.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
    }
  }

  clearHighlight() {
    this._clearNotes();
    if (this._lastEv) { this._lastEv = null; if (this.onNote) this.onNote(null); }
    if (this.activeLyric) {
      this.activeLyric.els.forEach((e) => e.classList.remove("chant-lyric-active"));
      this.activeLyric = null;
    }
    if (this.activeChord) {
      this.activeChord.el.classList.remove("chant-chord-active");
      this.activeChord = null;
    }
  }

  _clearNotes() {
    if (this.activeGroup) {
      this.activeGroup.classList.remove("chant-active-syllable");
      this.activeGroup.classList.remove("chant-active");
      this.activeGroup = null;
    }
    if (this.activeNoteEl) {
      this.activeNoteEl.classList.remove("chant-note-active");
      this.activeNoteEl = null;
    }
  }

  /** Câble le clic-to-seek sur les groupes SVG. */
  wireClicks() {
    // premier événement de chaque groupe
    const firstForGroup = new Map();
    this.events.forEach((ev) => {
      if (ev.groupIndex !== null && !firstForGroup.has(ev.groupIndex)) firstForGroup.set(ev.groupIndex, ev);
    });
    firstForGroup.forEach((ev, gi) => {
      const g = this.groupsByIndex.get(gi);
      if (!g) return;
      g.classList.add("chant-clickable");
      g.addEventListener("click", () => this.playFromEvent(ev));
    });
  }
}
