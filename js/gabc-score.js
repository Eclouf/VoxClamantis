// gabc-score.js — rendu TexSurge + construction de la timeline MusicalEvent.
// Le même tableau d'événements sert au moteur audio et au surlignage.
// Adapté de Chant-Of-The-Day playback.js (MIT) pour la logique de groupes SVG
// et de durées ; la source sonore est ici confiée au moteur d'échantillons.
import { analyzeRhythm } from "./rhythm.js";
import { applyExpression } from "./expression.js";
import { createRng, wobble, DEFAULT_SEED } from "./rng.js";
import { pitchOf, syllableMap } from "./notation.js";

export const DEFAULT_BPM = 100;          // tempo orgue (plus lent que la voix)
const DEFAULT_BEAT = 1.0;
const MORA_BEATS = 2.0;
const EPISEMA_EXTRA = 0.4;   // l'épisème est un signe d'expression : légère tenue, pas un temps doublé (Gajard §B5)
const PRE_QUILISMA_BEATS = 1.8;
const PUNCTUM_JITTER = 0.12; // ±12 % : valeur humaine des punctums, bornée des deux côtés
const FINAL_HOLD_BEATS = 0.3;  // la note qui précède la cadence finale est retenue un peu
const FINAL_NOTE_BEATS = 2.0;  // la note finale = deux temps pleins (Gajard §B9)
// Phase 2 — valeurs propres aux neumes et à la jonction (Mocquereau) :
const ORISCUS_FACTOR = 0.9;    // oriscus : note élevée, légère, de transition
const STROPHA_BEATS = 1.0;     // strophae = valeur pleine (distropha = 2 temps, tristropha = 3),
                               // répercussion légère, jamais prolongée au-delà (audit M8)
const LIQUESCENT_EXTRA = 0.2;  // temps suffisant pour articuler la liquescente (Gajard §B7)
const QUASSUS_BEATS = 1.5;     // pes quassus : 1re note appuyée et allongée (NM I §73-75)
// mora vocis : disjonction = retard de la voix sur la dernière note du
// groupe ; ×~2 en fin d'incise/membre, ×~3 en fin de phrase/pièce ;
// cadence féminine (groupe-temps sans ictus final) : simple nuance
const MORA_VOCIS = { 1: 1.8, 2: 1.8, 3: 2.6, 4: 2.6 };
const FEMININE_FACTOR = 1.15;
// repos hiérarchisés : incise < membre < phrase < pièce (barres , ; : ::)
// les niveaux 3-4 sont des valeurs provisoires : le repos de phrase est
// « dans le rythme » — ajusté après coup selon l'ictus de la note suivante
// (au posé → ~2 temps, au lever → ~1 temps), voir la passe finale
const REST_BY_LEVEL = { 0: 0.4, 1: 0.5, 2: 0.7, 3: 1.5, 4: 1.8 };

/**
 * Crée un ChantContext TexSurge prêt pour le rendu écran.
 */
export function createContext() {
  const exsurge = window.exsurge;
  const ctxt = new exsurge.ChantContext();
  ctxt.setFont("'Georgia', 'Times New Roman', serif", 18);
  ctxt.textMeasuringStrategy = exsurge.TextMeasuringStrategy.Canvas;
  ctxt.minLyricWordSpacing = ctxt.hyphenWidth * 0.7;
  ctxt.lyricFontSize = 15;
  return ctxt;
}

/**
 * TexSurge clone ctxt.defsNode dans le SVG AVANT de créer les nœuds de
 * notation — or les glyphes de notes n'y sont enregistrés que pendant
 * createSvgNode. Sans resynchronisation, le <defs> exporté ne contient
 * que les glyphes créés lors du layout (clefs) et les <use> des notes
 * restent irrésolus → partition sans notes. On réinjecte donc defsNode
 * une fois le SVG construit.
 */
function syncGlyphDefs(svg, ctxt) {
  const defs = svg.querySelector("defs");
  if (!defs || !ctxt.defsNode) return;
  const style = defs.querySelector("style");
  const fresh = ctxt.defsNode.cloneNode(true);
  defs.textContent = "";
  while (fresh.firstChild) defs.appendChild(fresh.firstChild);
  if (style) defs.appendChild(style);
}

/* ===== Mise en page « page A4 » =====
   Largeur A4 à 96 dpi (210 mm) ; marges ~16 mm. Les systèmes sont
   regroupés par page via score.copyLines() (API de pagination TexSurge). */
export const PAGE_WIDTH_PX = 794;          // 210 mm à 96 dpi
const PAGE_HEIGHT_PX = 1123;               // 297 mm
const PAGE_MARGIN = 60;                    // ~16 mm
const CONTENT_W = PAGE_WIDTH_PX - 2 * PAGE_MARGIN;   // 674
const CONTENT_H = PAGE_HEIGHT_PX - 2 * PAGE_MARGIN - 10; // marge de sécurité

/** En-têtes GABC (name:, book:, annotation:…) → titres TexSurge. */
export function parseGabcHeaders(src) {
  const h = { annotation: [] };
  for (const raw of String(src).split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (/^\s*\(/.test(line)) break;            // fin de l'en-tête (ligne de clef)
    const m = /^\s*([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].replace(/;\s*$/, "").trim();
    if (k === "annotation") h.annotation.push(v);
    else h[k] = v;
  }
  return h;
}

function applyHeaders(score, ctxt, gabcSource) {
  const t = score.titles;
  if (!t) return;
  const h = parseGabcHeaders(gabcSource);
  const clean = (s) => (s || "").replace(/[;\s]+$/, "").trim();
  t.setTitle(ctxt, clean(h.name) || null);
  const mode = h.mode ? `mode ${h.mode}` : "";
  const subtitle = [h["office-part"] || h.occas, [mode, h["mode-differentia"]].filter(Boolean).join(" ")]
    .filter(Boolean).join(" · ");
  t.setSubtitle(ctxt, subtitle || null);
  t.setTextLeft(ctxt, null);
  setHeaderAnnotations(score, ctxt, h.annotation);
  t.setTextRight(ctxt, clean(h.book) || null);
}

/**
 * `annotation:` du préambule → annotation native TexSurge, placée au-dessus
 * de la lettrine comme \gregorioannotation : une ligne, ou deux lignes
 * empilées (1re en haut) — au-delà, GregorioTeX n'en garde que deux aussi.
 */
function setHeaderAnnotations(score, ctxt, list) {
  const ex = window.exsurge;
  const items = list.map((a) => a.trim()).filter(Boolean).slice(0, 2);
  if (!items.length) { score.annotation = null; return; }
  // annotationraise (GregorioTeX, −0,2 cm) : avec la lettrine EB Garamond la
  // 2e ligne touche le haut de l'initiale → on la remonte un peu.
  const d = ctxt.distances;
  if (d && !ctxt._vcAnnRaise && d.has("annotationraise")) {
    const s = d.spec("annotationraise");
    d.set("annotationraise", { ...s, value: s.value + 0.8 });
    ctxt._vcAnnRaise = true;
  }
  score.annotation = items.length === 1
    ? new ex.Annotation(ctxt, items[0])
    : new ex.Annotations(ctxt, ...items);
  score.needsLayout = true;
}

/** Répartit les systèmes (score.lines) en pages de hauteur ≤ CONTENT_H. */
function paginateLines(score, ctxt) {
  const lines = score.lines || [];
  const gap = 1.5 * (ctxt.staffInterval || 12.5);
  const adv = (l) => ((l.bounds && l.bounds.height) || 40) + gap;
  const titlesH = ((score.titles && score.titles.bounds && score.titles.bounds.height) || 0) + gap;
  const ranges = [];
  let cur = null, h = 0, first = true;
  lines.forEach((l, idx) => {
    const a = adv(l) + (first ? titlesH : 0);
    if (cur && h + a > CONTENT_H) { ranges.push(cur); cur = null; h = 0; }
    if (!cur) cur = { start: idx, end: idx + 1 }; else cur.end = idx + 1;
    h += a; first = false;
  });
  if (cur) ranges.push(cur);
  return ranges;
}

/**
 * Construit les SVG de pages (un par plage de systèmes) + un SVG complet
 * pour l'export. Chaque SVG reçoit la classe « chant-score » EN PLUS des
 * classes TexSurge (Exsurge ChantScore) — indispensable pour que les
 * styles intégrés (tailles de texte, lettrine) s'appliquent.
 */
function buildPages(score, ctxt) {
  const svgs = [];
  const ranges = paginateLines(score, ctxt);
  for (const r of ranges.length ? ranges : [{ start: 0, end: (score.lines || []).length }]) {
    const sub = ranges.length ? score.copyLines(r.start, r.end) : score;
    const svg = sub.createSvgNode(ctxt);
    svg.setAttribute("class", `${svg.getAttribute("class") || ""} chant-score`.trim());
    syncGlyphDefs(svg, ctxt);
    svgs.push(svg);
  }
  const exportSvg = score.createSvgNode(ctxt);
  exportSvg.setAttribute("class", `${exportSvg.getAttribute("class") || ""} chant-score`.trim());
  syncGlyphDefs(exportSvg, ctxt);
  return { svgs, exportSvg };
}

function mountPages(container, svgs) {
  container.innerHTML = "";
  for (const svg of svgs) {
    const page = document.createElement("div");
    page.className = "page";
    page.appendChild(svg);
    container.appendChild(page);
  }
}

/**
 * Annotations au-dessus de la portée ([alt:…], chiffrages d'accompagnement) :
 * TexSurge ne gère pas leurs collisions. Une annotation qui chevauche une
 * voisine déjà placée monte d'une rangée (alignée sur sa note) ; si la
 * place manque, elle glisse juste à droite de l'annotation gênante. Les mêmes décalages
 * sont reportés sur le SVG d'export (mêmes textes, même ordre).
 * Nécessite des SVG montés (mesures du navigateur).
 */
function applyShift(el, { dx, dy }) {
  if (dx) el.setAttribute("x", String(parseFloat(el.getAttribute("x") || 0) + dx));
  if (dy) el.setAttribute("y", String(parseFloat(el.getAttribute("y") || 0) + dy));
}

function declutterAboveLines(svgs, exportSvg) {
  const PAD = 3;          // px d'écran entre deux annotations
  const ALT_HUG = 6;      // unités SVG : rapproche les annotations de la portée
  const shifts = [];
  for (const svg of svgs) {
    const texts = [...svg.querySelectorAll("text.aboveLinesText")];
    if (!texts.length || typeof texts[0].getBBox !== "function") continue;
    const items = texts.map((el) => ({ el, r: el.getBoundingClientRect(), shift: null }));
    if (!items.some((it) => it.r.width > 0)) continue;   // non affiché : rien à mesurer
    // obstacles : annotations déjà placées + tout autre texte (paroles,
    // titres…) — une annotation ne doit jamais monter dans les paroles du
    // système précédent
    const placed = [...svg.querySelectorAll("text:not(.aboveLinesText)")]
      .map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
    const hits = (a) => placed.some((b) => a.left < b.right + PAD && b.left < a.right + PAD
      && a.top < b.bottom && b.top < a.bottom);
    for (const it of [...items].sort((a, b) => a.r.left - b.r.left)) {
      const local = it.el.getBBox().height || 12;
      const scale = it.r.height / local || 1;
      const row = it.r.height * 1.05;
      const at = (dx, dy) => ({ left: it.r.left + dx, right: it.r.right + dx, top: it.r.top + dy, bottom: it.r.bottom + dy });
      // position de base : collée à la portée (ALT_HUG) → si ça entre en
      // collision, une rangée au-dessus, sinon glissement à droite
      const hug = ALT_HUG * scale;
      let dx = 0, dy = hug, rect = at(0, dy);
      if (hits(rect)) {
        if (!hits(at(0, dy - row))) { dy -= row; }
        else {
          const blockers = placed.filter((b) => b.top < rect.bottom && rect.top < b.bottom);
          dx = Math.max(0, ...blockers.map((b) => b.right + PAD - it.r.left));
        }
        rect = at(dx, dy);
      }
      it.shift = { dx: dx / scale, dy: dy / scale };
      applyShift(it.el, it.shift);
      placed.push(rect);
    }
    for (const it of items) shifts.push(it.shift);
  }
  if (exportSvg) {
    const ex = [...exportSvg.querySelectorAll("text.aboveLinesText")];
    if (ex.length === shifts.length) {
      ex.forEach((el, i) => { if (shifts[i]) applyShift(el, shifts[i]); });
    }
  }
}

/**
 * Rend du GABC dans `container` (un div .page par page A4).
 * opts : { useDropCap, staffLines } (voir score-params.applyParams).
 * Retourne { score, svgs, exportSvg } ou jette une erreur exploitable.
 */
export function renderScore(container, gabcSource, ctxt, opts = {}) {
  const exsurge = window.exsurge;
  const mappings = exsurge.Gabc.createMappingsFromSource(ctxt, gabcSource);
  const score = new exsurge.ChantScore(ctxt, mappings, opts.useDropCap !== false);
  // « stafflines » (paramètres) prime sur l'en-tête : la valeur doit aller
  // sur le SCORE, initializeLayout() en recopie le contexte.
  if (opts.staffLines) {
    ctxt.staffLineCount = opts.staffLines;
    score.staffLineCount = opts.staffLines;
  }
  applyHeaders(score, ctxt, gabcSource);
  return new Promise((resolve, reject) => {
    score.performLayoutAsync(ctxt, () => {
      score.layoutChantLines(ctxt, CONTENT_W, () => {
        const { svgs, exportSvg } = buildPages(score, ctxt);
        mountPages(container, svgs);
        declutterAboveLines(svgs, exportSvg);
        resolve({ score, svgs, exportSvg });
      });
    });
  });
}

/**
 * Réédite le GABC à chaud sur un score existant puis re-rend.
 */
export function updateScore(container, score, gabcSource, ctxt) {
  const exsurge = window.exsurge;
  exsurge.Gabc.updateMappingsFromSource(ctxt, score.mappings, gabcSource);
  score.updateNotations(ctxt);
  applyHeaders(score, ctxt, gabcSource);
  return new Promise((resolve, reject) => {
    score.performLayoutAsync(ctxt, () => {
      score.layoutChantLines(ctxt, CONTENT_W, () => {
        const { svgs, exportSvg } = buildPages(score, ctxt);
        mountPages(container, svgs);
        declutterAboveLines(svgs, exportSvg);
        resolve({ score, svgs, exportSvg });
      });
    });
  });
}

/**
 * Groupes <g class="ChantNotationElement"> alignés 1:1 avec score.notations.
 * Les clefs et custodes automatiques (glyphes Clef / Custod) sont exclus.
 * (Adapté de playback.js de Chant-Of-The-Day, MIT.)
 */
export function notationGroups(svg) {
  const all = Array.prototype.slice.call(svg.querySelectorAll("g.ChantNotationElement"));
  return all.filter((g) => {
    const uses = g.getElementsByTagName("use");
    for (const use of uses) {
      const href = use.getAttribute("xlink:href") || use.getAttribute("href") || "";
      if (/Clef|Custod/.test(href)) return false;
    }
    return true;
  });
}

/** Têtes de notes (<use>) d'un groupe, dans l'ordre d'exécution. */
function noteGlyphs(group) {
  return group ? Array.prototype.slice.call(group.querySelectorAll("use")) : [];
}

/**
 * Groupe SVG d'une notation, par lien direct : chaque <g class="ChantNotationElement">
 * porte `.source` = l'objet ChantNotationElement (QuickSvg.createNode), donc
 * `notationIndex` → groupe, sans dépendre du comptage positionnel.
 */
function groupMapFor(svg) {
  const map = new Map();
  const list = Array.isArray(svg) ? svg : [svg];
  for (const s of list) {
    if (!s) continue;
    for (const g of notationGroups(s)) {
      const ni = g.source && g.source.notationIndex;
      if (ni !== undefined && ni !== null) map.set(ni, g);
    }
  }
  return map;
}

/** <use> exact d'une note : attribut element-index = note.elementIndex. */
function noteElement(group, note, fallbackGlyphs, j, glyphsAligned) {
  if (note.elementIndex !== undefined && group) {
    const el = group.querySelector(`use[element-index="${note.elementIndex}"]`);
    if (el) return el;
  }
  return glyphsAligned ? fallbackGlyphs[j] : null;
}

/** Position et longueur de la syllabe (paroles) d'une notation dans le GABC. */
function syllableSource(nt) {
  const ly = nt && nt.lyrics && nt.lyrics[0];
  if (!ly || typeof ly.sourceIndex !== "number" || ly.sourceIndex < 0) return null;
  const len = (ly.sourceGabc && ly.sourceGabc.length) || (ly.originalText && ly.originalText.length) || 0;
  return len ? { index: ly.sourceIndex, len } : null;
}

/**
 * Construit le tableau MusicalEvent[] à partir du score TexSurge et du SVG.
 * opts: { bpm, midiOffset, expression, voice, seed, implicitOriscus }
 *  - expression : interprétation Solesmes pour l'ORGUE (option utilisateur)
 *  - voice      : moteur vocal — l'interprétation y est TOUJOURS appliquée
 *  - implicitOriscus : heuristique expérimentale, désactivée (audit M7)
 * (La transposition n'est pas ici : elle est appliquée à chaud par le
 * moteur — engine.transpose — sans reconstruire la timeline.)
 * Déterministe : même score + mêmes opts (seed comprise) → même timeline.
 */
export function buildTimeline(score, svg, opts = {}) {
  const exsurge = window.exsurge;
  const bpm = opts.bpm || DEFAULT_BPM;
  const quarterSec = 60 / bpm;
  const midiOffset = opts.midiOffset !== undefined ? opts.midiOffset : 24;
  // aléa à graine : toute variation « humaine » passe par rand()
  const rand = createRng(opts.seed ?? DEFAULT_SEED);
  // profil de style appris (tools/learn/profile.py) : repos et retenue des
  // fins de membre mesurés sur un chœur réel — sinon valeurs par défaut
  const style = opts.style || null;
  const restBeats = (lvl) => (style && style.restBeats && style.restBeats[lvl] != null
    ? style.restBeats[lvl] : REST_BY_LEVEL[lvl]);
  const finalFactor = (lvl) => (style && style.finalLengthening && style.finalLengthening[lvl] != null
    ? style.finalLengthening[lvl] : 1);

  // groupes SVG par notationIndex (lien direct via g.source, pas positionnel)
  const groupMap = groupMapFor(svg);

  // hauteurs chantées (demi-tons, corrigées des changements de clef)
  const sungPitches = score.getPlaybackPitches ? score.getPlaybackPitches() : new Map();

  const QUIL = exsurge.NoteShape ? exsurge.NoteShape.Quilisma : 3;

  // analyse rythmique Solesmes (Mocquereau) : ictus, temps composés,
  // hiérarchie des barres — annotations par note, consommées par les
  // phases durées/expression suivantes
  const rhythm = analyzeRhythm(score, { implicitOriscus: !!opts.implicitOriscus });
  // paroles : notation.lyrics[] (+ lettrine), propagées aux mélismes
  const syllables = syllableMap(score);

  const events = [];
  let lastNote = null;
  let t = 0;

  score.notations.forEach((nt, i) => {
    if (nt.isClef) return; // sécurité : les clefs ne sont pas des événements
    // altération (bémol « gx », bécarre « gy ») ou guidon : signe sans durée
    // — auparavant compté comme un repos de 0,4 temps, qui coupait la phrase
    // au milieu des mots
    if (nt.accidentalType !== undefined || (exsurge.Accidental && nt instanceof exsurge.Accidental) ||
        (exsurge.Custos && nt instanceof exsurge.Custos)) return;

    const group = groupMap.get(i) || null;
    const sounding = (nt.notes || []).filter((n) => n.pitch && !n.isAccidental);

    const push = (ev) => {
      ev.id = events.length;
      ev.start = t;
      ev.duration = ev.beats * quarterSec;
      events.push(ev);
      t += ev.duration;
      return ev;
    };

    if (!sounding.length) {
      // barre / directive : repos hiérarchisé selon le niveau de ponctuation
      const lvl = rhythm.barLevel.get(i) || 0;
      push({
        kind: "rest", pitch: null, midi: null,
        // léger flottement : le repos n'est pas mathématique non plus
        beats: restBeats(lvl) * wobble(rand, 0.1),
        syllable: "", syllableStart: false, notationIndex: i, groupIndex: group ? i : null,
        noteIndex: null, noteEl: null, marks: {}, sounding: false,
        barLevel: rhythm.barLevel.get(i) || 0
      });
      lastNote = null;
      return;
    }

    const glyphs = sounding.length > 1 ? noteGlyphs(group) : [];
    const glyphsAligned = glyphs.length === sounding.length;

    sounding.forEach((n, j) => {
      let nominal = DEFAULT_BEAT;
      // morae = points rythmiques ; episemata = épisèmes horizontaux
      // (l'épisème vertical est `n.ictus`, traité par rhythm.js)
      const mora = (n.morae || []).length > 0;
      const episema = (n.episemata || []).length > 0;
      if (episema) nominal += EPISEMA_EXTRA;
      if (mora) nominal = Math.max(nominal, MORA_BEATS);

      // valeurs propres aux neumes (Mocquereau) — l'ictus vertical `'`
      // n'est PAS un signe de durée : il marque l'appui rythmique, son
      // effet sonore relève de la dynamique (Phase 3)
      const rh = rhythm.byNote.get(`${i}:${j}`) || null;
      if (rh) {
        if (rh.isOriscus && !mora) nominal *= ORISCUS_FACTOR; // légère, jamais ictique
        if (rh.isStropha) nominal = Math.min(nominal, STROPHA_BEATS);
        if (rh.isQuassus) nominal = Math.max(nominal, QUASSUS_BEATS);
      }
      if (n.liquescent) nominal += LIQUESCENT_EXTRA;

      // imperfection humaine : chaque punctum varie dans une plage bornée,
      // sans jamais dépasser le seuil dans un sens comme dans l'autre
      const jitter = wobble(rand, PUNCTUM_JITTER);
      let beats = nominal * jitter;

      // mora vocis : la dernière note d'un groupe avant une barre est
      // retenue — ×~2 (incise/membre) ou ×~3 (phrase/pièce) si le groupe
      // est un groupe-rythme (ictus final = cadence masculine) ;
      // cadence féminine (groupe-temps) : simple nuance. Un point rythmique
      // existant suffit déjà, on ne cumule pas.
      // Pas de mora vocis si la barre est ENJAMBÉE (le temps composé
      // continue de l'autre côté) : il n'y a pas de disjonction.
      if (rh && rh.unitLevelAfter && !rh.enjambedAfter && !mora) {
        if (rh.ictic) {
          beats *= MORA_VOCIS[rh.unitLevelAfter] * wobble(rand, 0.05);
        } else {
          beats *= FEMININE_FACTOR;
        }
        beats *= finalFactor(rh.unitLevelAfter);
      }
      const quilisma = n.shape === QUIL;
      if (quilisma && lastNote) {
        // la note précédant le quilisma s'allonge : son contenu ET le
        // curseur temporel avancent ensemble, sinon elle chevaucherait la
        // note suivante (deux voix simultanées)
        const prevDur = lastNote.duration;
        lastNote.beats = Math.max(lastNote.beats, PRE_QUILISMA_BEATS * (lastNote.jitter || 1));
        lastNote.duration = lastNote.beats * quarterSec;
        t += lastNote.duration - prevDur;
      }

      const pitch = pitchOf(n, sungPitches);
      const syl = syllables.get(i) || null;

      const ev = push({
        kind: "note",
        pitch,
        // pitch = demi-tons depuis do octave 0 (exsurge Pitch.toInt()).
        // +midiOffset place la tessiture grégorien dans le domaine MIDI
        // des échantillons (défaut +24 ≈ do2–la4 pour les chants courants).
        midi: pitch !== null ? pitch + midiOffset : null,
        beats,
        jitter,
        // paroles : texte de la syllabe, 1re note de la syllabe (attaque
        // des consonnes), position dans le mot (accent latin, G2P)
        syllable: syl ? syl.text : "",
        syllableStart: !!(syl && syl.first && j === 0),
        wordPos: syl ? syl.wordPos : null,
        wordIndex: syl ? syl.wordIndex : null,
        syllableIndex: syl ? syl.syllableIndex : null,
        posInWord: syl ? syl.posInWord : null,
        wordLength: syl ? syl.wordLength : null,
        accented: !!(syl && syl.accented),
        notationIndex: i,
        groupIndex: group ? i : null,
        noteIndex: j,
        noteEl: noteElement(group, n, glyphs, j, glyphsAligned),
        // position de la note dans le texte GABC (repère dans l'éditeur)
        srcIndex: typeof n.sourceIndex === "number" ? n.sourceIndex : null,
        srcLen: (n.sourceGabc && n.sourceGabc.length) || 1,
        lyricSrc: syllableSource(nt),
        marks: {
          mora, episema, quilisma,
          liquescent: n.liquescent || 0
        },
        rhythm: rhythm.byNote.get(`${i}:${j}`) || null,
        ornament: !!(n.shape && n.shape !== exsurge.NoteShape.Default),
        sounding: true
      });
      lastNote = ev;
    });
  });

  // Repos « dans le rythme » (Mocquereau : les rythmes enjambent les
  // barres, la mesure n'est pas la respiration) :
  //  a) ENJAMBEMENT — si la note avant et la note après la barre
  //     appartiennent au MÊME temps composé (même beatId), la barre
  //     tombe au milieu du rythme : quasi-pas de pause, les notes
  //     restent liées ;
  //  b) sinon, repos de phrase/pièce selon la position de départ —
  //     au posé (note suivante ictique) → ~2 temps ; au lever → ~1 ;
  //  c) incise/membre : valeur hiérarchisée de la passe de poussée.
  // Valeurs approchées, jamais mathématiques (±10 %).
  {
    let shift = 0;
    for (let k = 0; k < events.length; k++) {
      const ev = events[k];
      ev.start += shift;
      if (ev.kind !== "rest") continue;
      let prevN = null, nextN = null;
      for (let m = k - 1; m >= 0; m--) {
        if (events[m].kind === "note") { prevN = events[m]; break; }
      }
      for (let m = k + 1; m < events.length; m++) {
        if (events[m].kind === "note") { nextN = events[m]; break; }
      }
      // même critère que la mora vocis (rhythm.js → enjambedAfter)
      const enjambed = !!(prevN && nextN && prevN.rhythm && prevN.rhythm.enjambedAfter);
      let nb = null;
      if (enjambed) {
        // temps composé coupé par la barre : aucune pause, liaison totale
        nb = 0.03 * wobble(rand, 0.1);
      } else if (ev.barLevel >= 3 && nextN) {
        const icticNext = nextN.rhythm && nextN.rhythm.ictic;
        // profil appris : durée médiane mesurée, répartie posé/lever (4:2)
        const learned = style && style.restBeats && style.restBeats[ev.barLevel];
        nb = (learned != null ? learned * (icticNext ? 1.33 : 0.67) : (icticNext ? 2.0 : 1.0)) * wobble(rand, 0.1);
      }
      if (nb === null) continue;
      const delta = nb * quarterSec - ev.duration;
      ev.beats = nb;
      ev.duration = nb * quarterSec;
      shift += delta;
    }
  }

  // Cadence finale (Gajard §B9, audit M12) : la dernière NOTE (pas le
  // dernier événement : une barre peut s'intercaler) qui précède la finale
  // est retenue un peu ; la finale vaut exactement FINAL_NOTE_BEATS —
  // sans aléa ni mora vocis : c'est la conclusion de tout le mouvement.
  const lastIdx = events.map((e) => e.kind).lastIndexOf("note");
  if (lastIdx >= 0) {
    const fin = events[lastIdx];
    fin.jitter = 1;
    fin.beats = FINAL_NOTE_BEATS;
    fin.duration = fin.beats * quarterSec;
    fin.finalNote = true;
    let prevIdx = -1;
    for (let m = lastIdx - 1; m >= 0; m--) {
      if (events[m].kind === "note") { prevIdx = m; break; }
    }
    if (prevIdx >= 0) {
      const prev = events[prevIdx];
      prev.beats += FINAL_HOLD_BEATS;
      prev.duration = prev.beats * quarterSec;
    }
    // tout ce qui suit (repos intermédiaire, finale, barres de fin) est recalé
    relayout(events, prevIdx >= 0 ? prevIdx + 1 : lastIdx + 1);
  }

  // Interprétation (Gajard / Mocquereau) : arsis-thésis, ligne dynamique,
  // accent latin, épisèmes selon la position, tempo souple… (expression.js).
  // Orgue : seulement si l'option est cochée ; voix : toujours.
  if (opts.expression || opts.voice) applyExpression(events, rand, { voice: !!opts.voice, style, officePart: opts.officePart, neutralTempo: !!opts.neutralTempo });

  return events;
}

/** Recale les départs à partir de `from` : la timeline reste contiguë. */
export function relayout(events, from = 1) {
  for (let k = Math.max(1, from); k < events.length; k++) {
    events[k].start = events[k - 1].start + events[k - 1].duration;
  }
}

export function totalDuration(events) {
  return events.length ? events[events.length - 1].start + events[events.length - 1].duration : 0;
}
