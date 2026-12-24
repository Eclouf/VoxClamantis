// gabc-editor.js — éditeur GABC basé sur CodeMirror 5 (vendor/codemirror).
// Mode « gabc » : coloration discrète inspirée de GABC-Tools-Web
// (commentaires %, parenthèses/clefs/barres, notes, accidentals, ornements,
// clés d'en-tête name:/book:/mode:…). Palette d'insertion de symboles.

import { loadHyphenLa } from "./hyphen-la.js";
import { splitGabc, joinGabc } from "./gabc-split.js";

let cm = null;
let onChangeCb = null;
let onSubmitCb = null;

/* ---------- mode GABC ---------- */

function parenKind(inner) {
  if (/^[=^_]*[a-l]+[=^_']*$/.test(inner)) return "gabc-note";   // (d) (f') note/groupe
  if (/^[,;:*]+$/.test(inner)) return "gabc-orn";               // (,) (;) (:) (::)
  return "gabc-annot";                                          // (cb4) directives
}

CodeMirror.defineMode("gabc", () => ({
  token(stream) {
    if (stream.eatSpace()) return null;
    // en début de ligne : clé d'en-tête « name: », « mode: »…
    if (stream.sol()) {
      const hm = stream.match(/[A-Za-z_][\w-]*\s*:/);
      if (hm) return "gabc-header";
    }
    let m;
    if ((m = stream.match(/%[^\n]*/))) return "comment";
    if ((m = stream.match(/\([^)\n]*\)/))) return parenKind(m.slice(1, -1));
    if ((m = stream.match(/(?<![\p{L}])[=^_]*[a-l][=^_']*(?![\p{L}])/u))) return "gabc-note";
    if ((m = stream.match(/[A-Za-z_][\w-]*\s*:/))) return "gabc-header";
    if ((m = stream.match(/[=^_]/))) return "gabc-orn";
    if ((m = stream.match(/[,;:*]/))) return "gabc-orn";
    stream.next();
    return null;
  }
}));

/* Les jetons deviennent des classes cm-* (cm-comment, cm-gabc-note…) —
   colorés discrètement dans css/style.css. */

/* Paroles du mode séparé : tirets de syllabes, insécables, « _ », annotations. */
CodeMirror.defineMode("gabc-lyrics", () => ({
  token(stream) {
    if (stream.match(/<[^>]*>/)) return "lyr-annot";
    const c = stream.next();
    if (c === "-") return "lyr-hyph";
    if (c === " ") return "lyr-nbsp";
    if (c === "_") return "lyr-empty";
    if (c === "*" || c === "†") return "lyr-annot";
    return null;
  }
}));

/* ---------- API ---------- */

const KEYS = (submit) => ({
  "Ctrl-Enter": () => { flushJoin(); submit(); },
  "Cmd-Enter": () => { flushJoin(); submit(); },
  Tab: (ed) => ed.replaceSelection("  ", "end")
});

/**
 * Initialise l'éditeur dans #gabc-editor (+ mode séparé paroles / notes).
 * opts: { onChange(), onSubmit(), onStatus(msg) }
 */
export function initGabcEditor(opts = {}) {
  onChangeCb = opts.onChange || null;
  onSubmitCb = opts.onSubmit || null;
  onStatusCb = opts.onStatus || null;
  cm = CodeMirror(document.getElementById("gabc-editor"), {
    value: "",
    mode: "gabc",
    lineNumbers: true,
    lineWrapping: true,
    indentUnit: 2,
    extraKeys: KEYS(() => onSubmitCb && onSubmitCb())
  });
  let timer = null;
  cm.on("change", () => {
    if (silent) return;   // setGabc() programmatique : l'appelant rend lui-même
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => onChangeCb && onChangeCb(), 120);
  });
  initSplitUi();
  return cm;
}

export function getGabc() {
  flushJoin();
  return cm ? cm.getValue() : "";
}

let silent = false;
export function setGabc(text, cursorEnd = false) {
  if (!cm) return;
  silent = true;
  try { cm.setValue(text); } finally { silent = false; }
  // curseur en haut par défaut : le préambule GABC reste visible
  if (cursorEnd) cm.execCommand("goDocEnd");
  else cm.execCommand("goDocStart");
  if (splitOn) fillSplit();
}

/** Replace le curseur sur une ligne (0-based) et focalise l'éditeur. */
export function gotoGabcLine(line) {
  if (!cm) return;
  if (splitOn) setSplitMode(false);   // les numéros de ligne sont ceux du GABC mêlé
  cm.setCursor({ line: Math.max(0, line), ch: 0 });
  cm.focus();
}

/** Ramène la vue en haut du document (preamble visible). */
export function scrollGabcTop() {
  if (!cm) return;
  const ed = splitOn ? notesCm : cm;
  ed.scrollTo(null, 0);
  ed.focus();
}

export function refreshGabc() {
  if (cm) cm.refresh();
  if (lyricsCm) lyricsCm.refresh();
  if (notesCm) notesCm.refresh();
}

/** Repli quand le presse-papiers est indisponible : sélectionne tout. */
export function selectAllGabc() {
  if (!cm) return;
  if (splitOn) setSplitMode(false);
  cm.execCommand("selectAll");
  cm.focus();
}

/* ---------- mode séparé : paroles (haut) / notes (bas) ----------
   Le GABC mêlé (cm) reste la seule source de vérité : chaque saisie dans
   l'un des deux volets est refondue (joinGabc) dans cm, puis la partition
   est rendue comme d'habitude. Voir js/gabc-split.js. */

let onStatusCb = null;
let lyricsCm = null;
let notesCm = null;
let splitOn = false;
let splitKnown = null;    // mot → syllabes tel que découpé dans la source
let showSyllables = true; // paroles avec tirets (sinon texte simple)
let splitSilent = false;
let joinTimer = null;
const SPLIT_KEY = "vc-gabc-view";

function lsGet(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch { /* privé */ } }

function makeSplitEditors() {
  if (lyricsCm) return;
  const common = { lineNumbers: true, lineWrapping: true, indentUnit: 2,
                   extraKeys: KEYS(() => onSubmitCb && onSubmitCb()) };
  lyricsCm = CodeMirror(document.getElementById("gabc-lyrics"), { ...common, mode: "gabc-lyrics", value: "" });
  notesCm = CodeMirror(document.getElementById("gabc-notes"), { ...common, mode: "gabc", value: "" });
  for (const ed of [lyricsCm, notesCm]) {
    ed.on("change", () => {
      if (splitSilent) return;
      if (joinTimer) clearTimeout(joinTimer);
      joinTimer = setTimeout(() => { flushJoin(); onChangeCb && onChangeCb(); }, 120);
    });
  }
}

/** Refond paroles + notes dans le GABC mêlé (si une saisie est en attente). */
function flushJoin(force = false) {
  if (!joinTimer && !force) return;
  clearTimeout(joinTimer);
  joinTimer = null;
  if (!splitOn || !lyricsCm) return;
  const src = joinGabc(lyricsCm.getValue(), notesCm.getValue(), splitKnown);
  if (src === cm.getValue()) return;
  silent = true;
  try {
    const cur = cm.getCursor();
    cm.setValue(src);
    cm.setCursor(cur);
  } finally { silent = false; }
}

/** Remplit les deux volets depuis le GABC mêlé. */
function fillSplit() {
  if (!lyricsCm) return;
  if (joinTimer) { clearTimeout(joinTimer); joinTimer = null; }
  const r = splitGabc(cm.getValue(), { syllables: showSyllables });
  splitKnown = r.known;
  splitSilent = true;
  try {
    const lc = lyricsCm.getCursor(), nc = notesCm.getCursor();
    lyricsCm.setOption("firstLineNumber", r.firstLine);   // face au corps des notes
    lyricsCm.setValue(r.lyrics);
    notesCm.setValue(r.notes);
    lyricsCm.setCursor(lc);
    notesCm.setCursor(nc);
  } finally { splitSilent = false; }
  const warn = document.getElementById("split-warn");
  warn.hidden = r.exact;
  warn.textContent = r.exact ? "" :
    "Séparation approximative : ce GABC contient du texte que le mode séparé ne sait pas " +
    "reproduire à l'identique (texte sur une barre, commentaire dans un mot…). " +
    "Vérifiez le résultat, ou repassez en « Mêlé » pour ces passages.";
}

/** Active / désactive le mode séparé. */
export async function setSplitMode(on) {
  clearPlayingMark();   // le repère appartient à l'éditeur quitté
  on = !!on;
  if (on) {
    try { await loadHyphenLa(); }
    catch (e) { onStatusCb && onStatusCb(`césure hyphen-la indisponible (${e.message}) : seuls les tirets explicites coupent les mots`); }
    makeSplitEditors();
  } else {
    flushJoin();
  }
  splitOn = on;
  document.querySelector(".code-panel .editor").classList.toggle("is-split", on);
  document.getElementById("gabc-split").hidden = !on;
  for (const [id, act] of [["btn-view-mixed", !on], ["btn-view-split", on]]) {
    const b = document.getElementById(id);
    b.classList.toggle("active", act);
    b.setAttribute("aria-pressed", String(act));
  }
  lsSet(SPLIT_KEY, on ? "split" : "mixed");
  if (on) {
    fillSplit();
    lyricsCm.refresh(); notesCm.refresh();
  } else {
    cm.refresh();
  }
}

export function isSplitMode() { return splitOn; }

/* ---------- repère de lecture ----------
   Pendant la lecture, la note jouée (et sa syllabe) est colorée dans le
   GABC. Les positions de TexSurge comptent depuis le début du corps (après
   la ligne « %% »). En mode séparé, la table de splitGabc (map) les
   reporte dans les volets notes et paroles ; une position dont le texte ne
   correspond plus (volet retouché, pas encore relu) n'est pas marquée. */
let playMarks = [];
const playScrollAt = new WeakMap();
let splitMapCache = { key: null, map: null };

function bodyOffset(text) {
  const m = /^%%[ \t]*\r?\n/m.exec(text);
  return m ? m.index + m[0].length : 0;
}

export function clearPlayingMark() {
  for (const m of playMarks) m.clear();
  playMarks = [];
}

/** Marque [a, a+len[ dans un éditeur ; renvoie la position de début. */
function markIn(ed, a, len, cls) {
  const doc = ed.getDoc();
  const total = doc.getValue().length;
  if (a < 0 || a >= total) return null;
  const from = doc.posFromIndex(a);
  playMarks.push(doc.markText(from, doc.posFromIndex(Math.min(total, a + Math.max(1, len))), { className: cls }));
  return from;
}

/** Garde la position visible sans voler le focus ni sauter à chaque note. */
function follow(ed, pos) {
  if (!pos || ed.hasFocus()) return;
  const now = performance.now();
  if (now - (playScrollAt.get(ed) || 0) < 400) return;
  const r = ed.charCoords(pos, "local"), info = ed.getScrollInfo();
  if (r.top < info.top + 20 || r.bottom > info.top + info.clientHeight - 20) {
    playScrollAt.set(ed, now);
    ed.scrollTo(null, Math.max(0, r.top - info.clientHeight / 3));
  }
}

/** Position du corps mêlé → position dans un volet (segments {from,to,len}). */
function mapIndex(segs, i) {
  for (const sg of segs) {
    if (i >= sg.from && i < sg.from + sg.len) return sg.to + (i - sg.from);
  }
  return -1;
}

function currentSplitMap() {
  const src = cm.getValue();
  const key = (showSyllables ? "1" : "0") + src;
  if (splitMapCache.key !== key) splitMapCache = { key, map: splitGabc(src, { syllables: showSyllables }).map };
  return splitMapCache.map;
}

/** note : { srcIndex, srcLen, lyricSrc:{index,len} } ou null pour effacer. */
export function markPlaying(note) {
  clearPlayingMark();
  if (!cm || !note || note.srcIndex == null) return;
  const src = cm.getValue();
  const body = src.slice(bodyOffset(src));
  if (!splitOn) {
    const base = bodyOffset(src);
    if (note.lyricSrc) markIn(cm, base + note.lyricSrc.index, note.lyricSrc.len, "cm-playing-syl");
    follow(cm, markIn(cm, base + note.srcIndex, note.srcLen, "cm-playing-note"));
    return;
  }
  if (!lyricsCm || joinTimer) return;   // saisie en cours dans un volet
  const map = currentSplitMap();
  // volet notes : même texte de note attendu à la position reportée
  const n = mapIndex(map.notes, note.srcIndex);
  const want = body.substr(note.srcIndex, Math.max(1, note.srcLen));
  if (n >= 0 && notesCm.getValue().substr(n, want.length) === want) {
    follow(notesCm, markIn(notesCm, n, want.length, "cm-playing-note"));
  }
  // volet paroles : la syllabe (début de syllabe → segment entier)
  if (note.lyricSrc) {
    const seg = map.lyrics.find((sg) => note.lyricSrc.index >= sg.from && note.lyricSrc.index < sg.from + sg.len);
    if (seg) {
      const ly = lyricsCm.getValue().substr(seg.to, seg.len).replace(/ /g, " ");
      if (ly === body.substr(seg.from, seg.len)) follow(lyricsCm, markIn(lyricsCm, seg.to, seg.len, "cm-playing-syl"));
    }
  }
}

function initSplitUi() {
  const mixed = document.getElementById("btn-view-mixed");
  if (!mixed) return;
  mixed.addEventListener("click", () => setSplitMode(false));
  document.getElementById("btn-view-split").addEventListener("click", () => setSplitMode(true));
  // « Couper » : réécrit les paroles avec les tirets (= syllabes réellement appliquées)
  // case « Syllabes » : paroles avec tirets ou texte simple
  const syl = document.getElementById("lyrics-syllables");
  const applySylUi = () => {
    document.getElementById("btn-syllabify").textContent = showSyllables ? "Couper" : "Réaligner";
    document.getElementById("btn-syllabify").title = showSyllables
      ? "Réécrire les paroles avec les coupures de syllabes (tirets) appliquées"
      : "Relire les paroles depuis le GABC (réaligne les lignes, mémorise le découpage)";
    document.getElementById("lyrics-hint").textContent = showSyllables
      ? "tiret = syllabe · sans tiret : césure auto"
      : "texte simple · mots nouveaux : césure auto";
  };
  showSyllables = lsGet("vc-lyrics-syll", "1") !== "0";
  syl.checked = showSyllables;
  applySylUi();
  syl.addEventListener("change", () => {
    showSyllables = syl.checked;
    lsSet("vc-lyrics-syll", showSyllables ? "1" : "0");
    applySylUi();
    if (!splitOn) return;
    const before = cm.getValue();
    flushJoin();
    if (cm.getValue() !== before) onChangeCb && onChangeCb();
    fillSplit();
  });
  document.getElementById("btn-syllabify").addEventListener("click", () => {
    if (!splitOn) return;
    const before = cm.getValue();
    flushJoin(true);
    if (cm.getValue() !== before) onChangeCb && onChangeCb();
    fillSplit();
    lyricsCm.focus();
  });
  // poignée paroles / notes
  const rz = document.getElementById("split-resizer");
  const host = document.getElementById("gabc-split");
  const setH = (pct) => {
    const c = Math.min(80, Math.max(12, pct));
    host.style.setProperty("--lyrics-h", `${c}%`);
    lsSet("vc-lyrics-h", String(c));
  };
  const saved = parseFloat(lsGet("vc-lyrics-h", ""));
  if (saved) setH(saved);
  rz.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    rz.setPointerCapture(e.pointerId);
    rz.classList.add("dragging");
    const r = host.getBoundingClientRect();
    const move = (ev) => setH(((ev.clientY - r.top) / r.height) * 100);
    const up = () => {
      rz.classList.remove("dragging");
      rz.removeEventListener("pointermove", move);
      rz.removeEventListener("pointerup", up);
      refreshGabc();
    };
    rz.addEventListener("pointermove", move);
    rz.addEventListener("pointerup", up);
  });
  rz.addEventListener("keydown", (e) => {
    const cur = parseFloat(getComputedStyle(host).getPropertyValue("--lyrics-h")) || 38;
    if (e.key === "ArrowUp") { setH(cur - 4); refreshGabc(); }
    else if (e.key === "ArrowDown") { setH(cur + 4); refreshGabc(); }
  });
  if (lsGet(SPLIT_KEY, "mixed") === "split") setSplitMode(true);
}
