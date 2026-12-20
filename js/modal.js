// modal.js — repères modaux pour la transposition (finale, dominante).
import { parseGabcHeaders } from "./gabc-score.js";

// Dominante (teneur) réelle de chaque mode, en classe de hauteur
// (do = 0) telle qu'écrite sur la portée :
//   1 la · 2 fa · 3 do · 4 la · 5 do · 6 la · 7 ré · 8 do
// C'est la référence de la transposition « par dominante » : on ne la
// déduit PAS de la dernière note, qui peut être une reprise (« R/
// Hódie… ») ou une terminaison psalmodique.
export const MODE_DOMINANT_PC = { 1: 9, 2: 5, 3: 0, 4: 9, 5: 0, 6: 9, 7: 2, 8: 0 };
const PC_NAMES = ["do", "do#", "ré", "mib", "mi", "fa", "fa#", "sol", "lab", "la", "sib", "si"];
const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8 };

/** Numéro de mode (1–8) depuis l'en-tête « mode: » (5, 5., V, vi…), sinon null. */
export function modeNumber(value) {
  const v = String(value || "").trim().toLowerCase();
  const n = parseInt(v, 10);
  if (n >= 1 && n <= 8) return n;
  const r = /^(viii|vii|vi|iv|v|iii|ii|i)(?![a-z])/.exec(v);
  return r ? ROMAN[r[1]] : null;
}

/** Notes du chant hors « E u o u a e » final (terminaison psalmodique). */
export function withoutEuouae(sounding) {
  const starts = sounding.filter((e) => e.syllableStart);
  const tail = starts.slice(-6);
  const word = tail.map((e) => e.syllable.toLowerCase().replace(/[^a-zæœ]/g, "")).join("");
  if (tail.length === 6 && word === "euouae") {
    const from = sounding.indexOf(tail[0]);
    return sounding.slice(0, from);
  }
  return sounding;
}

/**
 * Repères de transposition.
 *  · first    : première note chantée ;
 *  · dominant : la dominante du mode (table ci-dessus), à l'octave où
 *    elle est le plus récitée dans la pièce.
 * `offset` = décalage MIDI appliqué aux hauteurs écrites (midiOffset de
 * buildTimeline, recentrage de registre compris) : il sert à retrouver
 * la classe de hauteur « écrite » de la dominante.
 */
export function computeRefs(events, gabc, offset = 0) {
  const sounding = events.filter((e) => e.sounding && e.midi !== null);
  const refs = { first: sounding.length ? sounding[0].midi : null, dominant: null, mode: null, dominantName: null };
  const modeNum = modeNumber(parseGabcHeaders(gabc).mode);
  if (!modeNum || !sounding.length) return refs;
  refs.mode = modeNum;
  refs.dominantName = PC_NAMES[MODE_DOMINANT_PC[modeNum]];
  const pcOf = (m) => ((m % 12) + 12) % 12;
  const domPc = pcOf(MODE_DOMINANT_PC[modeNum] + offset);
  // hors « E u o u a e » : la terminaison ne doit pas peser sur l'octave
  const body = withoutEuouae(sounding);
  const notes = body.length ? body : sounding;
  const sorted = notes.map((e) => e.midi).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  // la teneur est la note la plus récitée : octave la plus fréquente,
  // à égalité la plus proche du centre de la tessiture
  const count = new Map();
  for (const e of notes) if (pcOf(e.midi) === domPc) count.set(e.midi, (count.get(e.midi) || 0) + 1);
  if (count.size) {
    refs.dominant = [...count.entries()]
      .sort((a, b) => b[1] - a[1] || Math.abs(a[0] - median) - Math.abs(b[0] - median))[0][0];
  } else {
    // dominante jamais chantée : celle qui est la plus proche du centre
    refs.dominant = median + (((domPc - pcOf(median)) % 12) + 12) % 12;
    if (refs.dominant - median > 6) refs.dominant -= 12;
  }
  return refs;
}
