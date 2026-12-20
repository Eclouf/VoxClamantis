// notation.js — accès communs aux notations TexSurge (hauteurs, paroles).
// Partagé par rhythm.js et gabc-score.js.

// Classes TexSurge reconnues par RÉFÉRENCE (constructeur === classe
// exportée) et non par `constructor.name`, qui ne survivrait pas à une
// minification renommant les classes.
const KNOWN_CLASSES = [
  "QuarterBar", "HalfBar", "FullBar", "DoubleBar",
  "Punctum", "Podatus", "Clivis", "Torculus", "Porrectus", "Scandicus",
  "Climacus", "Salicus", "PesQuassus", "PesSubpunctis", "PorrectusFlexus",
  "TorculusResupinus", "Distropha", "Tristropha", "Apostropha",
  "PunctaInclinata", "Oriscus", "Virga", "Bivirga", "Trivirga"
];
let classNames = null;

/** Nom de classe TexSurge d'une notation (« Punctum », « HalfBar »…). */
export function kindOf(nt) {
  if (!classNames) {
    const ex = (globalThis.window && globalThis.window.exsurge) || globalThis.exsurge || {};
    classNames = new Map();
    for (const name of KNOWN_CLASSES) if (typeof ex[name] === "function") classNames.set(ex[name], name);
  }
  return classNames.get(nt.constructor) || nt.constructor.name;
}

/** Hauteur chantée d'une note (playback pitch > pitch écrit > null). */
export function pitchOf(n, sungPitches) {
  const s = sungPitches && sungPitches.get(n);
  if (s !== undefined) return s;
  return n.pitch ? n.pitch.toInt() : null;
}

// exsurge.LyricType
const LYRIC = { Single: 0, Beginning: 1, Middle: 2, Ending: 3, Directive: 4 };
const WORD_POS = { 0: "single", 1: "begin", 2: "middle", 3: "end" };

/** Texte d'une Lyric TexSurge, lettrine comprise (retirée du texte par TexSurge). */
function lyricText(l) {
  let text = l.text || "";
  const dc = l.dropCap;
  if (dc) {
    const cap = (dc.spans && dc.spans[0] && dc.spans[0].text)
      || String(dc.sourceGabc || "").replace(/<[^>]*>/g, "");
    text = cap + text;
  }
  return text;
}

/**
 * Paroles par notation : Map<notationIndex, SyllableInfo>.
 * Les paroles sont dans `notation.lyrics[]` (et NON `annotation`, qui est
 * le texte au-dessus de la portée). Une syllabe peut couvrir plusieurs
 * notations (ex. `al(gh)le(fe)(gh)`) : les notations sans parole héritent
 * de la syllabe en cours avec `first: false`.
 *
 * SyllableInfo = { text, wordPos: single|begin|middle|end,
 *                  wordIndex, syllableIndex, first,
 *                  posInWord, wordLength, accentPos, accented }
 */
export function syllableMap(score) {
  const map = new Map();
  let cur = null;
  let wordIndex = -1, syllableIndex = -1;
  (score.notations || []).forEach((nt, i) => {
    const sounding = (nt.notes || []).some((n) => n.pitch && !n.isAccidental);
    const l = nt.lyrics && nt.lyrics[0];
    const text = l ? lyricText(l).trim() : "";
    if (l && text && l.lyricType !== LYRIC.Directive) {
      const type = l.lyricType;
      if (type === LYRIC.Single || type === LYRIC.Beginning || wordIndex < 0) wordIndex++;
      syllableIndex++;
      cur = { text, wordPos: WORD_POS[type] || "single", wordIndex, syllableIndex };
      if (sounding) map.set(i, { ...cur, first: true });
      return;
    }
    if (!sounding) return;                       // barre, clef, directive
    if (cur) map.set(i, { ...cur, first: false }); // suite de mélisme
  });

  // position dans le mot + accent tonique. Les éditions de Solesmes
  // marquent l'accent (á é í ó ú ý ǽ) sur les mots de 3 syllabes et plus ;
  // un dissyllabe non marqué est accentué sur la 1re (jamais sur la finale).
  const words = new Map();   // wordIndex -> [syllableIndex…] dans l'ordre
  const sylText = new Map(); // syllableIndex -> texte
  for (const info of map.values()) {
    if (!words.has(info.wordIndex)) words.set(info.wordIndex, []);
    const list = words.get(info.wordIndex);
    if (!list.includes(info.syllableIndex)) list.push(info.syllableIndex);
    sylText.set(info.syllableIndex, info.text);
  }
  const accentOf = new Map(); // wordIndex -> position de l'accent | null
  for (const [w, list] of words) {
    let pos = list.findIndex((si) => ACUTE.test(sylText.get(si)));
    if (pos < 0) pos = list.length === 2 ? 0 : null;
    accentOf.set(w, pos);
  }
  for (const info of map.values()) {
    const list = words.get(info.wordIndex);
    info.posInWord = list.indexOf(info.syllableIndex);
    info.wordLength = list.length;
    info.accentPos = accentOf.get(info.wordIndex);
    info.accented = info.accentPos !== null && info.posInWord === info.accentPos;
  }
  return map;
}

const ACUTE = /[áéíóúýǽÁÉÍÓÚÝǼ]/;
