// accompaniment.js — accompagnement d'orgue d'après les accords [alt:…].
//
// Deux sortes de marques au-dessus de la portée :
//  · un NOM de note (+ chiffrage éventuel) : « sol⁶ », « Mib », « Fa »,
//    « ré⁶ »… = la BASSE de l'accord, chiffrée comme une basse continue
//    (rien = accord parfait, ⁶ = sixte, ⁶₄/4, ²…) ;
//  · un CHIFFRE seul : « 5 », « 6 », « 4 », « 2 » = intervalle de la note
//    chantée au-dessus de la basse (5 → basse une quinte dessous,
//    accord parfait ; 6 → accord de sixte ; 4 → quarte et sixte ;
//    2 → triton/seconde : accord de 7e au 3e renversement).
//
// Les noms sont souvent écrits dans une tonalité TRANSPOSÉE (celle où
// l'accompagnateur joue) : dans Hodie nobis (mode 5, dominante écrite
// do), les accords sont notés avec la dominante en si(♭) — « sol⁶ » sur
// un do écrit vaut « la⁶ » écrit. On travaille donc en DEGRÉS : décalage
// diatonique entre les noms et la portée, détecté automatiquement
// (cohérence accord/mélodie) ou imposé par la dominante des accords.
// Les chiffres seuls, relatifs à la mélodie, ne dépendent pas de cette
// transposition. Les altérations viennent de l'échelle écrite du mode
// (si ♭ ou ♮ selon le contexte), pas du nom.
//
// Un accord est tenu jusqu'au suivant (le dernier jusqu'à la fin).

import { MODE_DOMINANT_PC } from "./modal.js";

const STEP_NAMES = ["do", "ré", "mi", "fa", "sol", "la", "si"];
const STEP_PC = [0, 2, 4, 5, 7, 9, 11];
// classe de hauteur écrite → degré (sib → si, fa# → fa…)
const STEP_OF_PC = [0, 0, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];
const NAME_STEP = { do: 0, ut: 0, re: 1, "ré": 1, mi: 2, fa: 3, sol: 4, la: 5, si: 6 };
const SUPER = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9" };

const mod = (a, n) => ((a % n) + n) % n;

/**
 * Analyse le texte d'une marque. Retourne { bass: degré|null, figure,
 * interval: n|null, intervals: [degrés au-dessus de la basse] } ou null
 * si ce n'est pas un accord (texte libre, rubrique…).
 */
export function parseChord(text) {
  const t = String(text || "").trim().replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (c) => SUPER[c]);
  let m = /^(do|ut|ré|re|mi|fa|sol|la|si)\s*(?:[#♯b♭])?\s*([0-9/]*)$/i.exec(t);
  if (m) {
    const figure = m[2] || "";
    return { bass: NAME_STEP[m[1].toLowerCase()], figure, interval: null, intervals: figureIntervals(figure) };
  }
  m = /^([0-9]+)(?:\/([0-9]+))?$/.exec(t);
  if (m) {
    const n = parseInt(m[1], 10);
    if (n < 2 || n > 15) return null;
    const figure = m[2] ? `${m[1]}/${m[2]}` : m[1];
    return { bass: null, figure, interval: n, intervals: figureIntervals(figure) };
  }
  return null;
}

// Chiffrage → degrés au-dessus de la basse (0 = basse).
function figureIntervals(figure) {
  const f = figure.replace(/\s/g, "");
  if (!f || /^(5|3|8|5\/3|15)$/.test(f)) return [0, 2, 4];   // accord parfait
  if (/^(6\/4|4)$/.test(f)) return [0, 3, 5];                  // quarte et sixte
  if (/^(4\/2|2|6\/4\/2)$/.test(f)) return [0, 1, 3, 5];       // 7e, 3e renversement
  if (/^(6\/5)$/.test(f)) return [0, 2, 4, 5];                 // 7e, 1er renversement
  if (/^(4\/3)$/.test(f)) return [0, 2, 3, 5];                 // 7e, 2e renversement
  if (/^7/.test(f)) return [0, 2, 4, 6];                       // accord de 7e
  if (/^6/.test(f)) return [0, 2, 5];                          // accord de sixte
  return [0, 2, 4];
}

/**
 * Marques [alt:…] du score, rattachées à la note qu'elles précèdent.
 * TexSurge ne garde qu'un alText par note et rattache une marque écrite
 * ENTRE deux notes à la précédente : on relit donc sourceGabc.
 * Retourne [{ text, notationIndex, noteIndex }] dans l'ordre.
 */
export function extractChordMarks(score) {
  const notes = [];
  (score.notations || []).forEach((nt, i) => {
    (nt.notes || []).filter((n) => n.pitch && !n.isAccidental)
      .forEach((n, j) => notes.push({ n, notationIndex: i, noteIndex: j }));
  });
  const marks = [];
  notes.forEach((entry, k) => {
    const src = entry.n.sourceGabc || "";
    const re = /\[alt:([^\]]*)\]/g;
    let m, found = false;
    while ((m = re.exec(src))) {
      found = true;
      // une lettre de note avant la marque : elle porte sur la note suivante
      const before = src.slice(0, m.index).replace(/\[[^\]]*\]/g, "");
      const target = /[a-m]/i.test(before) ? notes[k + 1] : entry;
      if (target) marks.push({ text: m[1], notationIndex: target.notationIndex, noteIndex: target.noteIndex });
    }
    if (!found && entry.n.alText) {
      // marque en tête de neume : absente de sourceGabc, présente en alText
      for (const a of [].concat(entry.n.alText)) {
        if (a && a.text) marks.push({ text: a.text, notationIndex: entry.notationIndex, noteIndex: entry.noteIndex });
      }
    }
  });
  return marks;
}

/** Degré écrit (absolu : 7 × octave + degré) d'une hauteur écrite. */
const absStep = (pitch) => 7 * Math.floor(pitch / 12) + STEP_OF_PC[mod(pitch, 12)];

/** Degrés de l'accord (classes 0–6) ; décalage appliqué aux noms seulement. */
function chordSteps(chord, melodyPitch, shift) {
  const bass = chord.bass !== null
    ? mod(chord.bass + shift, 7)
    : mod(absStep(melodyPitch) - (chord.interval - 1), 7);
  return chord.intervals.map((iv) => mod(bass + iv, 7));
}

/**
 * Décalage diatonique (0–6) entre les noms d'accords et la portée qui
 * rend les accords les plus cohérents avec la mélodie (la note marquée
 * appartient à l'accord). À égalité : pas de transposition.
 */
export function detectShift(items) {
  const named = items.filter((it) => it.chord.bass !== null);
  if (!named.length) return 0;
  let best = 0, bestScore = -1;
  for (let s = 0; s < 7; s++) {
    let score = 0;
    for (const it of named) {
      if (chordSteps(it.chord, it.pitch, s).includes(mod(absStep(it.pitch), 7))) score++;
    }
    if (score > bestScore) { best = s; bestScore = score; }
  }
  return best;
}

/** Degré écrit de la dominante du mode (null si mode inconnu). */
export function modeDominantStep(mode) {
  const pc = MODE_DOMINANT_PC[mode];
  return pc === undefined ? null : STEP_OF_PC[pc];
}

// si ♭ ou ♮ pour un accord : pas de triton dans l'accord (si–fa → si♭,
// mi–si → si♮), sinon le dernier si chanté (ou le prochain).
function siFlat(steps, siContext) {
  if (!steps.includes(6)) return false;
  if (steps.includes(3)) return true;
  if (steps.includes(2)) return false;
  return siContext;
}

/**
 * Construit les événements d'accompagnement.
 * @param score   score TexSurge
 * @param events  timeline de la mélodie (buildTimeline)
 * @param opts {
 *   mode,              // numéro de mode (en-tête), pour la dominante
 *   chordDominant,     // "auto" ou degré 0–6 de la dominante des accords
 *   transpose,         // transposition effective du moteur (demi-tons)
 *   manual: {lo, hi},  // ambitus des accords au clavier (MIDI effectif)
 *   pedal: {lo, hi}    // hauteurs jouables du pédalier (MIDI effectif)
 * }
 * Chaque événement porte part: "manual" (accord complet au clavier, dans
 * l'ambitus manual) ou "pedal" (tonique nommée de l'accord, une octave
 * sous celle du clavier, sur un 16' : sonne deux octaves plus bas).
 * Retourne { events, shift, chordDominantStep, marks, ignored }.
 */
export function buildAccompaniment(score, events, opts = {}) {
  const notes = events.filter((e) => e.kind === "note" && e.sounding && e.midi !== null);
  const byPos = new Map(notes.map((e) => [`${e.notationIndex}:${e.noteIndex}`, e]));
  const marks = extractChordMarks(score);
  const items = [], ignored = [];
  for (const mk of marks) {
    const chord = parseChord(mk.text);
    const ev = byPos.get(`${mk.notationIndex}:${mk.noteIndex}`);
    if (!chord || !ev) { ignored.push(mk.text); continue; }
    items.push({ chord, ev, pitch: ev.pitch, text: mk.text });
  }
  items.sort((a, b) => a.ev.start - b.ev.start);

  // décalage noms → portée
  const domStep = modeDominantStep(opts.mode);
  let shift;
  if (opts.chordDominant === undefined || opts.chordDominant === "auto" || domStep === null) {
    shift = detectShift(items);
  } else {
    shift = mod(domStep - opts.chordDominant, 7);
  }

  const out = [];
  if (!items.length) return { events: out, shift, chordDominantStep: domStep === null ? null : mod(domStep - shift, 7), marks: 0, ignored };

  const transpose = opts.transpose || 0;
  const man = opts.manual || MANUAL_RANGE;
  const ped = opts.pedal || null;
  const offset = notes[0].midi - notes[0].pitch;   // midi = pitch + offset
  const end = notes[notes.length - 1].start + notes[notes.length - 1].duration;

  // contexte du si : dernier si chanté avant la marque (sinon le premier après)
  const siNotes = notes.filter((e) => STEP_OF_PC[mod(e.pitch, 12)] === 6);
  const siContextAt = (t) => {
    let flat = null;
    for (const e of siNotes) {
      if (e.start <= t + 1e-6) flat = mod(e.pitch, 12) === 10;
      else { if (flat === null) flat = mod(e.pitch, 12) === 10; break; }
    }
    return !!flat;
  };

  let prevMean = (man.lo + man.hi) / 2;
  items.forEach((it, k) => {
    const start = it.ev.start;
    const stop = k + 1 < items.length ? items[k + 1].ev.start : end;
    if (stop - start < 0.02) return;
    const steps = chordSteps(it.chord, it.pitch, shift);
    const flat = siFlat(steps, siContextAt(start));
    const pcs = steps.map((s) => mod(STEP_PC[s] - (s === 6 && flat ? 1 : 0) + offset + transpose, 12));
    const voices = voiceManual(pcs, man, prevMean);
    prevMean = voices.reduce((a, v) => a + v, 0) / voices.length;
    const push = (v, part) => out.push({
      kind: "chord", part, sounding: true,
      midi: v - transpose,          // domaine timeline (le moteur ajoute transpose)
      start, duration: stop - start,
      velocity: 0.8,
      chord: it.text, chordId: k
    });
    for (const v of voices) push(v, "manual");
    if (ped) {
      // tonique (note nommée) du clavier, touche une octave plus bas
      const root = voices.find((v) => mod(v, 12) === pcs[0]);
      let p = root - 24;
      while (p < ped.lo) p += 12;
      while (p > ped.hi) p -= 12;
      if (p >= ped.lo) push(p, "pedal");
    }
  });
  out.sort((a, b) => a.start - b.start);
  return { events: out, shift, chordDominantStep: domStep === null ? null : mod(domStep - shift, 7), marks: items.length, ignored };
}

/**
 * Accord complet au clavier, toutes les notes dans [lo, hi] : position
 * serrée, la plus proche de l'accord précédent (moyenne prevMean).
 */
function voiceManual(pcs, { lo, hi }, prevMean) {
  const uniq = [...new Set(pcs)];
  const cands = uniq.map((pc) => {
    const c = [];
    for (let v = lo + mod(pc - lo, 12); v <= hi; v += 12) c.push(v);
    return c.length ? c : [lo + mod(pc - lo, 12)];
  });
  let best = null, bestCost = Infinity;
  const walk = (i, acc) => {
    if (i === cands.length) {
      const spread = Math.max(...acc) - Math.min(...acc);
      const mean = acc.reduce((a, v) => a + v, 0) / acc.length;
      const cost = spread + 0.7 * Math.abs(mean - prevMean);
      if (cost < bestCost) { bestCost = cost; best = acc.slice(); }
      return;
    }
    for (const v of cands[i]) { acc.push(v); walk(i + 1, acc); acc.pop(); }
  };
  walk(0, []);
  return best.sort((a, b) => a - b);
}

// Ambitus par défaut des accords au clavier : do4 (261 Hz) → ré5 (587 Hz),
// c.-à-d. du do sous le la 440 au ré au-dessus.
export const MANUAL_RANGE = { lo: 60, hi: 74 };

export { STEP_NAMES };
