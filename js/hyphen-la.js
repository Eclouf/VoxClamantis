// hyphen-la.js — césure syllabique du latin liturgique (algorithme de Liang)
// avec les motifs du projet gregorio « hyphen-la » (licence MIT) :
//   https://github.com/gregorio-project/hyphen-la
//   fichier vendor/hyphen-la/hyph.la.liturgical.txt (non modifié).
// Réglage « chant » du script officiel syllabify.py : lefthyphenmin =
// righthyphenmin = 1 (chaque voyelle initiale/finale peut porter sa syllabe :
// « e-ius », « Dé-us » → « De-us »).

const PATTERNS_URL = new URL("../vendor/hyphen-la/hyph.la.liturgical.txt", import.meta.url);

/** Compile un texte de motifs patgen (un motif par ligne ou séparés par des blancs). */
export function compilePatterns(text) {
  const map = new Map();
  let maxLen = 0;
  for (const raw of text.split(/\s+/)) {
    const pat = raw.normalize("NFC");
    if (!pat || pat.startsWith("%")) continue;
    let letters = "";
    const vals = [0];
    for (const ch of pat) {
      if (ch >= "0" && ch <= "9") vals[vals.length - 1] = +ch;
      else { letters += ch; vals.push(0); }
    }
    map.set(letters, vals);
    if (letters.length > maxLen) maxLen = letters.length;
  }
  return { map, maxLen };
}

/** Points de césure d'un mot (lettres seules) : indices i où couper avant word[i]. */
export function hyphenPoints(compiled, word, left = 1, right = 1) {
  const w = "." + word.normalize("NFC").toLowerCase() + ".";
  const pts = new Array(w.length + 1).fill(0);
  for (let i = 0; i < w.length; i++) {
    for (let j = i + 1; j <= Math.min(w.length, i + compiled.maxLen); j++) {
      const v = compiled.map.get(w.slice(i, j));
      if (!v) continue;
      for (let k = 0; k < v.length; k++) if (v[k] > pts[i + k]) pts[i + k] = v[k];
    }
  }
  // pts[k] = valeur entre w[k-1] et w[k] ; le mot commence à w[1]
  const out = [];
  const n = w.length - 2;
  for (let i = left; i <= n - right; i++) {
    if (pts[i + 1] % 2 === 1) out.push(i);
  }
  return out;
}

/** Découpe un mot (lettres seules) en syllabes. */
export function syllabify(compiled, word) {
  const pts = hyphenPoints(compiled, word);
  const res = [];
  let prev = 0;
  for (const p of pts) { res.push(word.slice(prev, p)); prev = p; }
  res.push(word.slice(prev));
  return res.filter((s) => s !== "");
}

let compiled = null;
let loading = null;

/** Charge les motifs (une seule fois). */
export function loadHyphenLa() {
  if (compiled) return Promise.resolve(compiled);
  if (!loading) {
    loading = fetch(PATTERNS_URL)
      .then((r) => { if (!r.ok) throw new Error(`motifs hyphen-la : HTTP ${r.status}`); return r.text(); })
      .then((t) => (compiled = compilePatterns(t)))
      .catch((e) => { loading = null; throw e; });
  }
  return loading;
}

/** Installe des motifs déjà compilés (tests Node). */
export function setHyphenPatterns(c) { compiled = c; }

/** Syllabes d'un mot, ou [mot] si les motifs ne sont pas chargés. */
export function hyphenateWord(word) {
  return compiled ? syllabify(compiled, word) : [word];
}
