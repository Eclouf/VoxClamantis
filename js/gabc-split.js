// gabc-split.js — sépare un GABC en « paroles » et « notes », et les refond.
//
// Paroles : les mots séparés par des blancs, les syllabes par « - »
//   (« Hó-di-e Chri-stus na-tus est »). Un mot tapé sans tiret est découpé
//   par hyphen-la (latin liturgique) au moment de la fusion.
// Notes : le préambule (jusqu'à %%) puis une « tranche » par syllabe,
//   séparées par des espaces : « (c3) (h) (hhh) (f.) () (hv_2hv_) … ».
//   Plusieurs groupes collés « (f)(gh) » = une seule syllabe. Les retours à
//   la ligne du GABC sont conservés dans le volet notes.
//
// Fusion : chaque tranche de notes reçoit la syllabe suivante des paroles,
// sauf les tranches « muettes » (clé, barres, z/Z seuls) qui ne prennent
// que les mots-annotations (« * », « † », « <i>ij.</i> », « <clear>* »).
// « _ » dans les paroles = syllabe vide (tranche de notes sans texte).

import { hyphenateWord } from "./hyphen-la.js";

const NBSP = " ";
// éléments d'un groupe sans syllabe : clé, barre, coupure de ligne, custos
const MUTE_TOKEN = /^(?:[cf]b?[1-5]|[,;:]+[0-9?']*|`[0-9]?|z0|[zZ][+-]?)$/;
// mots de ponctuation détachée (« ret : ») collés à la syllabe précédente
const TRAILING_PUNCT = /^[:;!?»”)\].,]+$/;

/** La tranche (liste de groupes) ne porte-t-elle aucune syllabe ? */
function isMute(groups) {
  if (!groups.length) return false;
  return groups.every((g) => {
    const toks = g.trim().split(/\s+/).filter(Boolean);
    return toks.length > 0 && toks.every((t) => MUTE_TOKEN.test(t));
  });
}

/** Mot-annotation : aucune lettre hors balises, ou entièrement en <i>…</i>. */
function isAnnotation(word) {
  if (/^<i>.*<\/i>[.,;:]?$/.test(word)) return true;
  const bare = word.replace(/<[^>]*>/g, "").replace(/[{}]/g, "");
  return bare !== "" && !/\p{L}/u.test(bare);
}

/** Sépare préambule et corps (le préambule inclut la ligne %% et son saut). */
function splitHeader(src) {
  const m = /^%%[ \t]*\r?\n?/m.exec(src);
  if (!m) return { header: "", body: src };
  const cut = m.index + m[0].length;
  return { header: src.slice(0, cut), body: src.slice(cut) };
}

/**
 * Découpe le corps en unités { ws, text, groups[] } :
 *   ws    = blancs/commentaires avant le texte (frontière de mot si non vide),
 *   text  = texte de la syllabe,
 *   groups= contenus des parenthèses consécutifs.
 * tail = ce qui suit le dernier groupe.
 */
function parseBody(body) {
  const units = [];
  let i = 0;
  let pending = "";
  while (i < body.length) {
    const open = indexOfOutsideComment(body, "(", i);
    if (open < 0) break;
    const close = body.indexOf(")", open + 1);
    if (close < 0) break;
    const before = pending + body.slice(i, open);
    pending = "";
    const group = body.slice(open + 1, close);
    if (before === "" && units.length) {
      units[units.length - 1].groups.push(group);
      units[units.length - 1].groupAt.push(open + 1);
    } else {
      const wsm = /^(?:\s|%[^\n]*(?:\n|$))*/.exec(before);
      const text = before.slice(wsm[0].length);
      // textAt / groupAt : positions dans le corps (repère de lecture)
      units.push({ ws: wsm[0], text, textAt: open - text.length, groups: [group], groupAt: [open + 1] });
    }
    i = close + 1;
  }
  return { units, tail: pending + body.slice(i) };
}

/** indexOf qui saute les commentaires « % … fin de ligne » du GABC. */
function indexOfOutsideComment(s, ch, from) {
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (c === "%") { const nl = s.indexOf("\n", i); if (nl < 0) return -1; i = nl; continue; }
    if (c === ch) return i;
  }
  return -1;
}

/** Séparateur d'une tranche dans le volet notes. */
function notesSep(ws) {
  if (!ws) return " ";
  return /\n|%/.test(ws) ? ws : " ";
}

/**
 * GABC → { lyrics, notes, known, exact, firstLine }.
 * opts.syllables (défaut true) : paroles avec tirets entre syllabes ; sinon
 *   texte simple (« Hódie »), le découpage d'origine étant retrouvé grâce à
 *   `known` à la refonte.
 * known : mot → syllabes tel que découpé dans la source (un mot écrit de
 *   deux façons différentes n'y figure pas et reste affiché avec tirets).
 * exact : la refonte immédiate redonne exactement la source.
 */
export function splitGabc(src, opts = {}) {
  const withHyphens = opts.syllables !== false;
  const { header, body } = splitHeader(src);
  const { units, tail } = parseBody(body);

  // --- notes ---
  // map : position dans le corps du GABC mêlé → position dans chaque volet
  // (segments { from, to, len }), pour le repère de lecture
  const map = { notes: [], lyrics: [] };
  let notes = header;
  units.forEach((u, k) => {
    if (k > 0) notes += notesSep(u.ws);
    else if (u.ws) notes += u.ws;
    u.groups.forEach((g, j) => {
      map.notes.push({ from: u.groupAt[j], to: notes.length + 1, len: g.length });
      notes += `(${g})`;
    });
  });
  notes += tail;

  // --- paroles ---
  // Mêmes sauts de ligne que le corps du volet notes : la ligne n des paroles
  // fait face à la ligne n du corps (firstLine = numéro de ligne du corps).
  const words = [];   // { sylls[], nl }
  let nl = 0;
  for (const u of units) {
    nl += (u.ws.match(/\n/g) || []).length;
    const mute = isMute(u.groups);
    const txt = u.text.replace(/ /g, NBSP);
    if (mute && !u.text) continue;
    const startsWord = !!u.ws || !words.length;
    if (startsWord) {
      words.push({ sylls: [txt === "" ? "_" : txt], at: [u.textAt], nl });
      nl = 0;
    } else {
      words[words.length - 1].sylls.push(txt);
      words[words.length - 1].at.push(u.textAt);
    }
  }
  const known = new Map();
  const ambiguous = new Set();
  const keyOf = (w) => w.sylls.join("").replaceAll(NBSP, " ");
  for (const w of words) {
    if (w.sylls.some((x) => x === "" || x.includes("-"))) continue;
    const key = keyOf(w), prev = known.get(key);
    if (prev && prev.join("-") !== w.sylls.join("-").replaceAll(NBSP, " ")) ambiguous.add(key);
    else known.set(key, w.sylls.map((x) => x.replaceAll(NBSP, " ")));
  }
  for (const k of ambiguous) known.delete(k);
  let lyrics = "";
  words.forEach((w, k) => {
    lyrics += w.nl ? "\n".repeat(w.nl) : (k ? " " : "");
    const plain = !withHyphens && w.sylls.length > 1 && known.has(keyOf(w));
    let pos = lyrics.length;
    w.sylls.forEach((x, j) => {
      if (x && x !== "_") map.lyrics.push({ from: w.at[j], to: pos, len: x.length });
      pos += x.length + (plain ? 0 : 1);
    });
    lyrics += plain ? w.sylls.join("") : w.sylls.join("-");
  });
  const firstLine = (header.match(/\n/g) || []).length + 1;

  let exact = false;
  try { exact = joinGabc(lyrics, notes, known) === src; } catch { exact = false; }
  return { lyrics, notes, known, exact, firstLine, map };
}

/** Découpe un texte en mots aux blancs, sans couper dans <i>…</i>, […] ou {…}. */
function tokenizeWords(text) {
  const words = [];
  let cur = "";
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "<") {
      const end = text.indexOf(">", i);
      if (end > 0) {
        const tag = text.slice(i, end + 1);
        if (/^<\//.test(tag)) depth = Math.max(0, depth - 1);
        else if (!/^<(clear|nlba)\b/i.test(tag) && !/\/>$/.test(tag)) depth++;
        cur += tag;
        i = end;
        continue;
      }
    }
    if (c === "[" || c === "{") depth++;
    else if ((c === "]" || c === "}") && depth > 0) depth--;
    if ((c === " " || c === "\t" || c === "\r" || c === "\n") && depth === 0) {   // pas l'insécable
      if (cur) words.push(cur);
      cur = "";
    } else cur += c;
  }
  if (cur) words.push(cur);
  return words;
}

/** Découpe un mot en syllabes : « - » explicites, découpage de la source, sinon hyphen-la. */
function wordSyllables(word, known) {
  if (word === "_") return [""];
  if (isAnnotation(word)) return [word];
  // tirets explicites hors balises
  const parts = [];
  let cur = "", depth = 0;
  for (const c of word) {
    if (c === "<" || c === "[" || c === "{") depth++;
    else if ((c === ">" || c === "]" || c === "}") && depth > 0) depth--;
    if (c === "-" && depth === 0) { parts.push(cur); cur = ""; } else cur += c;
  }
  parts.push(cur);
  if (parts.length > 1) return parts.map((p) => (p === "_" ? "" : p));
  if (known && known.has(word)) return [...known.get(word)];
  // césure automatique : lettres + ponctuation de bord seulement
  const m = /^([^\p{L}]*)([\p{L}́]+)([^\p{L}]*)$/u.exec(word);
  if (!m || /[<>[\]{}()]/.test(m[1] + m[3])) return [word];
  const sylls = hyphenateWord(m[2]);
  sylls[0] = m[1] + sylls[0];
  sylls[sylls.length - 1] += m[3];
  return sylls;
}

/** paroles + notes (+ découpage connu de la source) → GABC. */
export function joinGabc(lyrics, notes, known = null) {
  // syllabes à distribuer
  const queue = [];   // { text, wordStart, annotation }
  for (const raw of tokenizeWords(lyrics)) {
    const word = raw.replace(/ /g, " ");
    if (TRAILING_PUNCT.test(word) && queue.length) {
      queue[queue.length - 1].text += " " + word;
      continue;
    }
    wordSyllables(word, known).forEach((s, k) => {
      queue.push({ text: s, wordStart: k === 0, annotation: k === 0 && isAnnotation(word) });
    });
  }

  const { header, body } = splitHeader(notes);
  // tranches : séparateur + groupes collés
  const slices = [];
  const re = /((?:[^(%]|%[^\n]*(?:\n|$))*)((?:\([^)]*\))+)/g;
  let m, last = 0;
  while ((m = re.exec(body))) {
    slices.push({ sep: m[1], groups: m[2].slice(1, -1).split(")(") });
    last = re.lastIndex;
  }
  const tail = body.slice(last);
  if (!slices.length && body.trim() && !queue.length) return notes;   // pas de notes reconnues

  let out = header;
  let q = 0;
  slices.forEach((s, k) => {
    const mute = isMute(s.groups);
    let syl = null;
    if (q < queue.length) {
      if (!mute) syl = queue[q++];
      else if (queue[q].annotation) syl = queue[q++];
    }
    let ws;
    if (k === 0) ws = s.sep;
    else if (mute && !syl) ws = s.sep || " ";
    else if (!syl || syl.wordStart) ws = s.sep || " ";
    else ws = "";
    out += ws + (syl ? syl.text : "") + s.groups.map((g) => `(${g})`).join("");
  });
  // syllabes en trop : ajoutées avec des groupes vides, à compléter
  for (; q < queue.length; q++) {
    const syl = queue[q];
    out += (syl.wordStart ? " " : "") + syl.text + "()";
  }
  return out + tail;
}
