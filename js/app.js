// app.js — UI : import GABC, rendu TexSurge, lecture par échantillons.
import { createContext, renderScore, updateScore, notationGroups, buildTimeline, PAGE_WIDTH_PX, parseGabcHeaders } from "./gabc-score.js";
import { initGabcEditor, getGabc, setGabc, scrollGabcTop, selectAllGabc, markPlaying, clearPlayingMark } from "./gabc-editor.js";
import { SampleBank } from "./samplebank.js";
import { OrganEngine } from "./engine.js";
import { VoiceEngine } from "./voice/voice-engine.js";
import { MultiEngine } from "./voice/multi-engine.js";
import { STYLE_PROFILES } from "./voice/style-profiles.js";
import { VERSION } from "./version.js";
import { Player } from "./playback.js";
import { computeRefs } from "./modal.js";
import { buildAccompaniment, extractChordMarks, STEP_NAMES } from "./accompaniment.js";
import { renderOffline, toInt16, encodeWav16, encodeMp3, encodeFlacFile } from "./audio-export.js";
import { initGregoBase, noteEdit, detachCollection } from "./gregobase-ui.js";
import { DEFAULT_PARAM, PREVIEW_PARAMS, COLOR_PALETTE, LINECOLOR_PALETTE, FONT_SUGGESTIONS,
         flattenParams, applyParams, cssColor, setFontLoadedHandler, preloadFonts } from "./score-params.js";

// Une valeur « @fichier.gabc » charge le fichier par fetch ; sinon la
// valeur est le code GABC lui-même.
// Uniquement des pièces authentiques, sourcées (en-têtes GABC : livre, page).
const EXAMPLES = {
  "Hodie nobis caelorum — Répons, mode 5 (Liber Usualis p. 375)": "@re1.gabc",
  "Kyrie VII ad lib. Splendor aeterne — mode 1 (Liber Usualis p. 84)": "@kyrie7.gabc"
};

const $ = (id) => document.getElementById(id);
const LS = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} }
};

/* Brouillon : le code GABC est gardé dans ce navigateur (localStorage,
   rien n'est envoyé ailleurs) et restauré au chargement suivant. */
const DRAFT_KEY = "vc-gabc";
let draftWarned = false;
function saveDraft() {
  const text = getGabc();
  try {
    localStorage.setItem(DRAFT_KEY, text);
    draftWarned = false;
  } catch {
    if (draftWarned) return;   // une seule alerte tant que ça échoue
    draftWarned = true;
    addLog({ kind: "warn", title: "Brouillon non enregistré",
      metaHTML: "Le stockage local du navigateur est plein ou désactivé : " +
        "enregistrez la pièce en fichier (Ctrl+S) pour ne pas la perdre." });
  }
}
function loadDraft() {
  try { return localStorage.getItem(DRAFT_KEY); } catch { return null; }
}

const state = {
  ctxt: null,
  score: null,
  svg: null,             // premier SVG de page (compat)
  svgs: [],              // un SVG par page A4
  exportSvg: null,       // SVG complet (toutes pages) pour l'export
  zoom: 1,
  groups: [],
  events: [],
  banks: {},          // rankId -> SampleBank
  player: null,
  engine: null,
  audioCtx: null,
  rankId: "bordone-8",
  choirVolume: parseFloat(LS.get("vc-choir-vol", "0.9")),
  // style d'interprétation appris sur un chœur réel (tools/learn/) :
  // repos, retenues, legato, nuances, couleur des voyelles — "" = moteur seul
  styleId: LS.get("vc-style", "Dom Gajard"),
  // qui joue la mélodie : orgue et/ou chœurs de synthèse (js/voice/),
  // combinables — au moins une partie
  parts: loadParts(),
  voiceEngines: {},       // "men" / "women" → VoiceEngine (créés à la demande)
  lastMissing: [],
  refs: { first: null, dominant: null },
  livePreview: true, // partition toujours actualisée pendant la saisie
  seed: parseInt(LS.get("vc-seed", "1"), 10) || 0,
  scoreScale: parseFloat(LS.get("vc-score-scale", "1")) || 1,
  // Paramètres de partition au format Typo.json (clés de gabc-tools),
  // seulement les valeurs qui diffèrent des défauts + clés importées.
  params: (() => { try { return flattenParams(JSON.parse(LS.get("vc-score-params", "{}"))); } catch { return {}; } })(),
  scoreOpts: { useDropCap: true, staffLines: null },
  // accompagnement : accords [alt:…] joués par un second moteur
  accEngine: null,        // clavier d'accompagnement (accords)
  pedEngine: null,        // pédalier (tonique de l'accord, 16')
  accRank: LS.get("vc-acc-rank", "bordone-8"),
  accPedal: LS.get("vc-acc-ped", "1") === "1",
  accOn: LS.get("vc-acc-on", "0") === "1",
  accDominant: LS.get("vc-acc-dom", "auto"),      // "auto" ou degré 0–6
  accVolume: parseFloat(LS.get("vc-acc-vol", "0.5")) || 0.5,
  theme: LS.get("vc-theme", "") ||
    (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
};

// Valeur effective d'un paramètre (choix de l'utilisateur, sinon défaut).
const paramValue = (k) => (state.params[k] !== undefined ? state.params[k] : DEFAULT_PARAM[k]);

// Applique les paramètres « Partition » au contexte TexSurge fraîchement
// créé (polices, tailles, couleurs, options de mise en page).
function applyScorePrefs(ctxt) {
  state.scoreOpts = applyParams(ctxt, state.params);
}

/* ================= Audio / rendu (inchangé) ================= */

const ACC_RELEASE_LEAD = -0.03;   // s (voir initAudio)

// Crée l'AudioContext et le moteur SANS les démarrer : autorisé sans geste
// utilisateur (le contexte naît « suspended »). Le rendu en a besoin pour
// charger et décoder la banque ; seule la lecture exige ensureAudio().
function initAudio() {
  if (!state.audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    // Robustesse en lecture (mesuré : 25 décrochages en 40 s avec les
    // réglages par défaut) :
    //  - 48 kHz = fréquence des banques : sinon CHAQUE voix est
    //    rééchantillonnée en temps réel (sortie à 44,1 kHz) ;
    //  - « playback » : tampon de sortie plus long que « interactive »
    //    (latence sans importance ici, tout est programmé 1,5 s d'avance).
    try {
      state.audioCtx = new AC({ latencyHint: "playback", sampleRate: 48000 });
    } catch (_) {
      state.audioCtx = new AC({ latencyHint: "playback" });
    }
    state.engine = new OrganEngine(state.audioCtx, null, {
      onMissing: (midi) => { state.lastMissing.push(midi); renderMissing(); },
      onError: (e) => { $("diag").textContent += ` | ERREUR moteur: ${e && e.message}`; }
    });
    // 2e clavier (accords, Bordone 8' par défaut) et pédalier
    // (Subbasso 16') : moteurs séparés, volume d'accompagnement commun
    const accErr = (e) => { $("diag").textContent += ` | ERREUR accompagnement: ${e && e.message}`; };
    // releaseLead négatif : l'accord quitté se relâche 30 ms APRÈS l'attaque
    // du suivant (legato d'organiste) — sans trou de niveau au changement
    const accOpts = { volume: state.accVolume, onError: accErr, releaseLead: ACC_RELEASE_LEAD };
    state.accEngine = new OrganEngine(state.audioCtx, null, accOpts);
    state.pedEngine = new OrganEngine(state.audioCtx, null, accOpts);
    applyTranspose();
  }
  return state.audioCtx;
}

/* Parties de la mélodie : { organ, men, women } (booléens). */
function loadParts() {
  const raw = LS.get("vc-parts", null) ?? LS.get("vc-voice", "organ");   // ancien réglage unique
  const set = new Set(String(raw).split(","));
  const p = { organ: set.has("organ"), men: set.has("men"), women: set.has("women") };
  if (!p.organ && !p.men && !p.women) p.organ = true;
  return p;
}
const CHOIRS = ["men", "women"];
const PART_NAMES = { organ: "Orgue", men: "Chœur d'hommes", women: "Chœur de femmes" };
const activeChoirs = () => CHOIRS.filter((c) => state.parts[c]);
const anyChoir = () => activeChoirs().length > 0;
/** Libellé des parties actives (journal) ; l'orgue avec son registre. */
/** Transposition en clair : « hauteur écrite », « transposé +2 demi-tons ». */
function transposeLabel(st) {
  const n = Math.round(Number(st) || 0);
  if (!n) return "hauteur écrite";
  return `transposé ${n > 0 ? "+" : "−"}${Math.abs(n)} demi-ton${Math.abs(n) > 1 ? "s" : ""}`;
}

function partsLabel() {
  return [
    ...(state.parts.organ ? [$("rank").selectedOptions[0].textContent] : []),
    ...activeChoirs().map((c) => PART_NAMES[c])
  ].join(" + ");
}

/** Profil de style actif (ou null). */
function currentStyle() {
  return STYLE_PROFILES[state.styleId] || null;
}

function voiceEngine(choir) {
  let eng = state.voiceEngines[choir];
  if (!eng) {
    eng = state.voiceEngines[choir] = new VoiceEngine(state.audioCtx, {
      choir, volume: state.choirVolume, seed: choir === "men" ? 20260 : 31415, style: currentStyle()
    });
    eng.onError = (e) => { $("diag").textContent += ` | ERREUR voix: ${e && e.message}`; };
  }
  eng.transpose = state.engine ? state.engine.transpose : 0;
  return eng;
}

/** Moteur de la mélodie : orgue et/ou chœurs, joués ensemble. */
function melodyEngine() {
  const list = [
    ...(state.parts.organ ? [state.engine] : []),
    ...activeChoirs().map(voiceEngine)
  ];
  return list.length === 1 ? list[0] : new MultiEngine(list);
}

async function ensureAudio() {
  initAudio();
  if (state.audioCtx.state === "suspended") await state.audioCtx.resume();
  return state.audioCtx;
}


async function loadBank(rankId) {
  if (state.banks[rankId]) return state.banks[rankId];
  const bank = new SampleBank(initAudio());
  await bank.load(`samples/bank-${rankId}.json`);
  state.banks[rankId] = bank;
  return bank;
}

/** Force un rendu complet au prochain render() (police, taille des paroles…). */
function resetScore() {
  // différé au début du prochain renderOnce() : un rendu en cours (ex.
  // police web arrivée pendant la mise en page) garde son score intact
  state.needsReset = true;
}

/* Un seul rendu à la fois : les demandes pendant un rendu sont fusionnées. */
let renderBusy = null, renderAgain = false;
async function render() {
  clearTimeout(state._renderTimer);
  if (renderBusy) { renderAgain = true; return renderBusy; }
  renderBusy = (async () => {
    do { renderAgain = false; await renderOnce(); } while (renderAgain);
  })();
  try { await renderBusy; } finally { renderBusy = null; }
}

async function renderOnce() {
  const gabc = getGabc();
  saveDraft();
  const status = $("status");
  try {
    // stoppe l'ancienne lecture : sans ça, l'ancien player continuait de
    // jouer l'ancienne timeline en parallèle du nouveau rendu
    if (state.player) state.player.stop();
    if (state.engine) state.engine.missing.clear();
    state.accReady = false;   // score/timeline en cours de reconstruction
    status.textContent = "rendu…";
    // Le contexte TexSurge porte le registre des glyphes (<defs>) : la mise
    // à jour incrémentale réutilise les glyphes des notations inchangées,
    // enregistrés dans CE contexte. Recréer un contexte à chaque rendu
    // vidait le <defs> → notes invisibles dès le 2ᵉ rendu. On ne le
    // recrée donc que pour un rendu complet (resetScore()).
    if (state.needsReset) {
      state.needsReset = false;
      state.score = null;
      state.ctxt = null;
    }
    if (!state.ctxt || !state.score) {
      state.ctxt = createContext();
      applyScorePrefs(state.ctxt);
      state.score = null;
    }
    let result;
    if (state.score) {
      result = await updateScore($("score"), state.score, gabc, state.ctxt);
    } else {
      result = await renderScore($("score"), gabc, state.ctxt, state.scoreOpts);
      state.score = result.score;
    }
    state.svg = result.svgs[0] || null;
    state.svgs = result.svgs;
    state.exportSvg = result.exportSvg;
    if (state.autoFit) fitWidth(); else applyZoom();
    state.groups = result.svgs.flatMap(notationGroups);
    status.textContent = `rendu ok — ${state.groups.length} groupes, ${state.score.notations.length} notations`;

    // timeline : midi = hauteur de base (pitch + offset) ; la transposition
    // est appliquée à chaud par le moteur (engine.transpose), comme
    // GrandOrgue — pas besoin de re-rendre la partition
    const bpm = parseFloat($("bpm").value) || 108;
    // la hauteur absolue est fixée par le recentrage de registre puis par
    // la transposition (onglet Son) — plus de décalage MIDI manuel
    const userOffset = 0;
    applyTranspose();

    // la banque borne le centrage de registre : on la charge avant la
    // timeline (mise en cache après le premier rendu). initAudio() d'abord :
    // la banque décode avec l'AudioContext et le moteur doit exister.
    initAudio();
    const bank = await loadBank(state.rankId);
    state.engine.bank = bank;

    const expr = !!($("expr") && $("expr").checked);
    // même graine pour les deux passes : le recentrage de registre ne
    // change que les hauteurs, pas l'interprétation
    const seed = state.seed;
    const voice = anyChoir();
    state.events = buildTimeline(state.score, state.svgs, {
      bpm,
      midiOffset: userOffset,
      expression: expr,
      voice,
      seed,
      style: currentStyle(),
      officePart: parseGabcHeaders(getGabc())["office-part"]
    });
    // centrage automatique : le milieu de la tessiture vise la4 = 440 Hz,
    // clampé pour rester dans la couverture exacte de la banque
    const shift = registerShift(bank, state.events);
    if (shift !== 0) {
      state.events = buildTimeline(state.score, state.svgs, {
        bpm,
        midiOffset: userOffset + shift,
        expression: expr,
        voice,
        seed,
        style: currentStyle(),
        officePart: parseGabcHeaders(getGabc())["office-part"]
      });
    }
    const sounding = state.events.filter((e) => e.sounding).length;
    status.textContent += ` — ${sounding} notes, ${state.events.length} événements, graine ${seed}` +
      (shift ? ` — registre ${shift > 0 ? "+" : ""}${shift} st (la4 = 440 Hz)` : "");

    // références de transposition (note de départ, dominante modale)
    state.refs = computeRefs(state.events, gabc, userOffset + shift);
    state.refOffset = userOffset + shift;   // midi timeline = hauteur écrite + refOffset
    applyTranspose();

    // player
    state.player = new Player(melodyEngine(), bank);
    state.player.onProgress = updateProgress;
    state.player.onEnded = () => { setPlayIcon(false); };
    state.player.onNote = markPlaying;   // repère de la note jouée dans le GABC
    await state.player.load(state.events, { groups: state.groups, bpm, chordMarks: extractChordMarks(state.score) });
    state.player.wireClicks();
    state.accReady = true;
    await updateAccompaniment();
    updateProgress(0, state.player.duration);
    renderCoverage();
    renderDiag();

    const missing = await coverageMissing(bank);
    addLog({
      kind: missing.length ? "warn" : "ok",
      title: "Partition rendue",
      metaHTML:
        `<b>Durée</b> ${fmt(state.player.duration)} · ${sounding} notes &nbsp;·&nbsp; ` +
        `<b>Joué par</b> ${escapeHtml(partsLabel())} · tempo ${bpm} &nbsp;·&nbsp; ` +
        `<b>Hauteur</b> ${transposeLabel(applyTranspose.last ?? parseInt($("transpose").value, 10))}`,
      warnings: missing.length
        ? [`${missing.length} note(s) trop graves ou trop aiguës pour ce jeu d'orgue : ${missing.map(midiName).join(", ")}`]
        : [],
      actions: [
        { label: "Exporter…", fn: openExportTab },
        { label: "Relancer", fn: render }
      ]
    });
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    status.textContent = "erreur : " + msg;
    console.error(e);
    addLog({
      kind: "error",
      title: "Échec du rendu",
      metaHTML: `<b>Erreur</b> ${escapeHtml(msg)}`,
      actions: [{ label: "Relancer", fn: render }]
    });
  }
}

/* Hauteurs du chant non couvertes par la banque (transposition moteur incluse). */
async function coverageMissing(bank) {
  if (!bank || !state.events.length) return [];
  const transpose = state.engine ? state.engine.transpose : 0;
  const midis = [...new Set(state.events.filter((e) => e.sounding && e.midi !== null).map((e) => e.midi + transpose))];
  const refs = await Promise.all(midis.map((m) => bank.resolve(m)));
  return midis.filter((m, i) => !refs[i]).sort((a, b) => a - b);
}

function updateProgress(pos, dur) {
  $("progress").max = dur || 0;
  $("progress").value = pos || 0;
  $("time").textContent = `${fmt(pos)} / ${fmt(dur)}`;
}

function fmt(s) {
  s = Math.max(0, Math.floor(s || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Vrai si la touche doit aller à l'élément (saisie, bouton, liste…). */
function isTypingTarget(el) {
  if (!el || el === document.body) return false;
  if (el.isContentEditable || el.closest(".CodeMirror, dialog")) return true;
  return /^(INPUT|TEXTAREA|SELECT|BUTTON|SUMMARY|A)$/.test(el.tagName);
}

async function togglePlay() {
  await ensureAudio();
  if (!state.player) { $("status").textContent = "rends d'abord la partition"; return; }
  if (state.player.playing) {
    await state.player.pause();
    setPlayIcon(false);
  } else {
    await state.player.play();
    setPlayIcon(true);
  }
}

function setPlayIcon(playing) {
  $("btn-play").classList.toggle("playing", playing);
}

function renderMissing() {
  const bank = state.banks[state.rankId];
  const el = $("missing");
  if (!bank) { el.innerHTML = ""; return; }
  const midis = [...state.engine.missing.keys()].sort((a, b) => a - b);
  const parts = [];
  if (midis.length) {
    parts.push(`<b>Notes sans échantillon (${midis.length}) :</b> ` +
      midis.map((m) => `${midiName(m)} (${m})`).join(", "));
  }
  const avail = bank.availableNotes();
  parts.push(`<b>Couverture :</b> ${avail.length} notes (${midiName(avail[0])}–${midiName(avail[avail.length - 1])}), ` +
    `hits ${bank.stats.hits}, transposées ${bank.stats.transposed}, manquantes ${bank.stats.missing}`);
  el.innerHTML = parts.join("<br>");
}

async function renderCoverage() {
  const bank = state.banks[state.rankId];
  const el = $("coverage");
  if (!bank || !state.events.length) { el.innerHTML = ""; return; }
  const missing = await coverageMissing(bank);
  el.innerHTML = missing.length
    ? `Notes du chant hors couverture : ${missing.map((m) => `${midiName(m)} (${m})`).join(", ")} — transposition bornée ou silence.`
    : "Toutes les notes du chant ont un échantillon.";
}

async function renderDiag() {
  const bank = state.banks[state.rankId];
  const el = $("diag");
  if (!bank || !state.events.length) { el.textContent = ""; return; }
  const transpose = state.engine ? state.engine.transpose : 0;
  const midis = [...new Set(state.events.filter((e) => e.sounding && e.midi !== null).map((e) => e.midi + transpose))];
  const results = await Promise.all(midis.map((m) => bank.resolve(m).then((r) => !!r)));
  const ok = results.filter(Boolean).length;
  el.textContent = `diag : ${state.events.length} événements, ${midis.length} hauteurs, ${ok} résolues, ${midis.length - ok} manquantes — banque ${state.rankId}`;
}

// Hauteur de référence : la4 = 440 Hz (MIDI 69). Le milieu de la tessiture
// du chant est recentré dessus, dans la limite de la couverture exacte de
// la banque (clés du manifeste − midiOffset propre à la banque).
const REGISTER_TARGET = 69;

function bankRange(bank) {
  const keys = bank.availableNotes();
  if (!keys.length) return null;
  const off = (bank.manifest.settings && bank.manifest.settings.midiOffset) || 0;
  return { lo: keys[0] - off, hi: keys[keys.length - 1] - off };
}

/** Décalage (demi-tons) pour centrer la tessiture sur REGISTER_TARGET. */
function registerShift(bank, events) {
  const midis = events.filter((e) => e.sounding && e.midi !== null).map((e) => e.midi);
  if (!midis.length) return 0;
  const sorted = [...midis].sort((a, b) => a - b);
  const lo = sorted[0], hi = sorted[sorted.length - 1];
  const center = (lo + hi) / 2;
  const range = bankRange(bank);
  if (!range) return Math.round(REGISTER_TARGET - center);
  const minShift = range.lo - lo;   // au-delà, la note la plus grave sort
  const maxShift = range.hi - hi;   // au-delà, la plus aiguë sort
  let shift;
  if (minShift <= maxShift) {
    // tessiture plus étroite que la banque : viser la4 puis clamper
    shift = Math.max(minShift, Math.min(REGISTER_TARGET - center, maxShift));
  } else {
    // tessiture plus large que la banque : recentrer au mieux
    shift = (range.lo + range.hi) / 2 - center;
  }
  return Math.round(shift);
}

function midiName(m) {
  const names = ["do", "do#", "ré", "ré#", "mi", "fa", "fa#", "sol", "sol#", "la", "la#", "si"];
  return names[m % 12] + (Math.floor(m / 12) - 1);
}

/* ================= Zone de sortie : journal structuré ================= */

function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function addLog(entry) {
  const log = $("output-log");
  const el = document.createElement("article");
  el.className = `log-entry ${entry.kind || "info"}`;
  const time = new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  el.innerHTML =
    `<header><span class="log-dot" aria-hidden="true"></span>` +
    `<strong></strong><span class="log-time">${time}</span></header>` +
    `<div class="log-meta"></div>`;
  el.querySelector("strong").textContent = entry.title || "Information";
  el.querySelector(".log-meta").innerHTML = entry.metaHTML || "";
  if (entry.warnings && entry.warnings.length) {
    const ul = document.createElement("ul");
    ul.className = "log-warnings";
    for (const w of entry.warnings) {
      const li = document.createElement("li");
      li.textContent = w;
      ul.appendChild(li);
    }
    el.appendChild(ul);
  }
  if (entry.actions && entry.actions.length) {
    const div = document.createElement("div");
    div.className = "log-actions";
    for (const a of entry.actions) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = a.label;
      b.addEventListener("click", a.fn);
      div.appendChild(b);
    }
    el.appendChild(div);
  }
  log.prepend(el);
  while (log.children.length > 30) log.lastChild.remove();
  markOutputAlert(entry.kind);
}

// Le panneau Sortie est fermé par défaut : une erreur ou un avertissement
// allume une pastille sur son bouton, qu'un rendu réussi (erreur) ou
// l'ouverture du panneau éteint.
function markOutputAlert(kind) {
  const btn = $("btn-toggle-output");
  if (kind === "ok") btn.classList.remove("alert");
  if (kind !== "error" && kind !== "warn") return;
  if (panelOpen($("output-panel"))) return;
  btn.classList.add("alert");
  btn.title = kind === "error" ? "Sortie : erreur — cliquer pour voir le détail"
                               : "Sortie : avertissement — cliquer pour voir le détail";
}

/* ================= Exports ================= */

function scoreFilename() {
  const m = /^[ \t]*name\s*:\s*(.+)$/m.exec(getGabc());
  const raw = m ? m[1].trim() : "partition";
  const clean = raw.normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").toLowerCase();
  return clean || "partition";
}

function download(blob, filename) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function exportSVG() {
  const svg = state.exportSvg || state.svg;
  if (!svg) { $("status").textContent = "aucune partition rendue"; return; }
  const xml = new XMLSerializer().serializeToString(svg);
  download(new Blob([xml], { type: "image/svg+xml;charset=utf-8" }), `${scoreFilename()}.svg`);
  $("status").textContent = `export SVG : ${scoreFilename()}.svg`;
}

async function exportPNG() {
  const src = state.exportSvg || state.svg;
  if (!src) { $("status").textContent = "aucune partition rendue"; return; }
  try {
    const clone = src.cloneNode(true);
    const vb = clone.viewBox && clone.viewBox.baseVal;
    const w = (vb && vb.width) || parseFloat(clone.getAttribute("width")) || 1200;
    const h = (vb && vb.height) || parseFloat(clone.getAttribute("height")) || 800;
    clone.setAttribute("width", w);
    clone.setAttribute("height", h);
    const xml = new XMLSerializer().serializeToString(clone);
    const url = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml;charset=utf-8" }));
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    canvas.toBlob((blob) => {
      if (blob) {
        download(blob, `${scoreFilename()}.png`);
        $("status").textContent = `export PNG : ${scoreFilename()}.png`;
      }
    }, "image/png");
  } catch (e) {
    $("status").textContent = `export PNG impossible : ${e && e.message ? e.message : e}`;
  }
}

// Rendu sonore -> WAV ou MP3 : mêmes événements, même jeu, même
// transposition et même accompagnement que le lecteur, rendus hors ligne
// (audio-export.js). MP3 encodé dans un Worker (lamejs).
const MP3_KBPS = 192;
let exportBusy = false;
async function exportAudio(format = "wav") {
  const btns = [$("btn-export-wav"), $("btn-export-flac"), $("btn-export-mp3")].filter(Boolean);
  if (exportBusy) return;
  if (!state.player || !state.events.length || !state.engine || !state.engine.bank) {
    $("status").textContent = "aucune partition rendue à exporter";
    return;
  }
  exportBusy = true;
  btns.forEach((b) => { b.disabled = true; });
  const label = format.toUpperCase();
  $("status").textContent = `export ${label} : rendu audio en cours…`;
  try {
    const vol = parseFloat($("volume").value);
    const tracks = [
      ...(state.parts.organ ? [{ bank: state.engine.bank, events: state.events, volume: vol, transpose: state.engine.transpose }] : []),
      ...activeChoirs().map((choir) => ({
        voice: { choir, seed: choir === "men" ? 20260 : 31415, style: currentStyle() },
        events: state.events, volume: state.choirVolume, transpose: state.engine.transpose
      }))
    ];
    const nMelody = tracks.length;
    // accompagnement tel que le lecteur le joue (vide si désactivé)
    for (const t of state.player.accTracks) {
      tracks.push({
        bank: t.engine.bank, events: t.events, volume: state.accVolume,
        transpose: t.engine.transpose, releaseLead: t.engine.releaseLead
      });
    }
    const t0 = performance.now();
    const r = await renderOffline(tracks, state.player.duration);
    const pcm = toInt16(r.buffer, r.frames, r.gain);
    const sr = r.buffer.sampleRate;
    let blob;
    if (format === "mp3") {
      $("status").textContent = "export MP3 : encodage…";
      blob = await encodeMp3(pcm, sr, {
        kbps: MP3_KBPS,
        onProgress: (p) => { $("status").textContent = `export MP3 : encodage ${Math.round(p * 100)} %`; }
      });
    } else if (format === "flac") {
      $("status").textContent = "export FLAC : encodage…";
      const m = /^[ \t]*name\s*:\s*([^;\n]*)/m.exec(getGabc());
      blob = await encodeFlacFile(pcm, sr, {
        title: m ? m[1].trim() : "",
        onProgress: (p) => { $("status").textContent = `export FLAC : encodage ${Math.round(p * 100)} %`; }
      });
    } else {
      blob = encodeWav16(pcm, sr);
    }
    const name = `${scoreFilename()}.${format}`;
    download(blob, name);
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    $("status").textContent = `export ${label} : ${name}`;
    addLog({
      kind: r.errors ? "warn" : "info",
      title: "Rendu audio exporté",
      metaHTML:
        `<b>Fichier</b> ${escapeHtml(name)} &nbsp;·&nbsp; ` +
        `<b>Format</b> ${format === "mp3" ? `MP3 ${MP3_KBPS} kb/s` : format === "flac" ? "FLAC 16 bits (sans perte)" : "WAV 16 bits"} stéréo ${sr / 1000} kHz &nbsp;·&nbsp; ` +
        `<b>Durée</b> ${fmt(r.duration)} · ${(blob.size / 1048576).toFixed(1)} Mo &nbsp;·&nbsp; ` +
        `<b>Contenu</b> ${partsLabel()}` +
        (tracks.length > nMelody ? ` + accompagnement` : "") +
        ` &nbsp;·&nbsp; <b>Calcul</b> ${secs} s`,
      warnings: [
        ...(r.gain < 1 ? [`niveau réduit de ${(-20 * Math.log10(r.gain)).toFixed(1)} dB pour éviter l'écrêtage`] : []),
        ...(r.errors ? [`${r.errors} note(s) n'ont pas pu être jouées`] : [])
      ],
      actions: [
        { label: "WAV", fn: () => exportAudio("wav") },
        { label: "FLAC", fn: () => exportAudio("flac") },
        { label: "MP3", fn: () => exportAudio("mp3") }
      ]
    });
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    $("status").textContent = `export ${label} impossible : ${msg}`;
    console.error(e);
  } finally {
    exportBusy = false;
    btns.forEach((b) => { b.disabled = false; });
  }
}

/** Enregistre le code GABC dans un fichier .gabc (téléchargement). */
function saveGabcFile() {
  const text = getGabc();
  if (!text.trim()) { $("status").textContent = "rien à enregistrer : le document est vide"; return; }
  const name = `${scoreFilename()}.gabc`;
  download(new Blob([text], { type: "text/plain;charset=utf-8" }), name);
  $("status").textContent = `enregistré : ${name}`;
}

async function copyGabc() {
  const text = getGabc();
  try {
    await navigator.clipboard.writeText(text);
    $("status").textContent = "code GABC copié";
  } catch {
    selectAllGabc();
    $("status").textContent = "copie impossible — code sélectionné, Ctrl+C";
  }
}

/* ================= Zoom & navigation (pages A4) ================= */

function setZoom(z) {
  state.zoom = Math.min(3, Math.max(0.3, z));
  applyZoom();
}

function applyZoom() {
  // le zoom s'applique à la page entière (CSS zoom : layout + scroll corrects)
  const eff = state.zoom * state.scoreScale;
  document.querySelectorAll("#score .page").forEach((p) => { p.style.zoom = String(eff); });
  const pct = `${Math.round(eff * 100)} %`;
  $("score-zoom").textContent = pct;
}

function zoomBy(f) { state.autoFit = false; setZoom(state.zoom * f); }

function fitWidth() {
  const vp = $("viewport");
  const cs = getComputedStyle(vp);
  const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  const avail = Math.max(240, vp.clientWidth - pad);
  setZoom(avail / (PAGE_WIDTH_PX * state.scoreScale));
}

// Sur petit écran, la page A4 suit la largeur de la fenêtre tant que
// l'utilisateur n'a pas zoomé lui-même (« Ajuster » rétablit le suivi).
function fitWidthOn() { state.autoFit = true; fitWidth(); }

/** Va à la page A4 précédente/suivante. */
function pageScroll(dir) {
  const pages = [...document.querySelectorAll("#score .page")];
  const vp = $("viewport");
  if (!pages.length) return;
  const vr = vp.getBoundingClientRect();
  const limit = vr.top + Math.min(80, vr.height * 0.15);
  let idx = pages.findIndex((p) => p.getBoundingClientRect().top >= limit);
  if (idx < 0) idx = pages.length;          // on est sous la dernière page
  const target = pages[Math.min(pages.length - 1, Math.max(0, idx - 1 + dir))];
  if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
}

/* ================= Éditeur : surlignage + aperçu ================= */

// Changement du code source (via CodeMirror, voir js/gabc-editor.js) :
// stats + aperçu en direct débouncé.
function updateStats() {
  const src = getGabc();
  const lines = src ? src.split("\n").length : 0;
  $("gabc-stats").textContent = `${lines} ligne${lines > 1 ? "s" : ""} · ${src.length} car.`;
}
// saisie utilisateur uniquement (setGabc() est silencieux)
function onGabcChange() {
  updateStats();
  saveDraft();
  noteEdit(getGabc()); // pièce du recueil GregoBase : modifications gardées
  clearPlayingMark();
  if (state.livePreview) {
    clearTimeout(state._renderTimer);
    state._renderTimer = setTimeout(render, 700);
  }
}

/* ================= Accueil (première visite) ================= */

function showWelcome() {
  const box = $("welcome");
  if (!box) return;
  const close = () => { box.hidden = true; LS.set("vc-welcome", "vu"); };
  box.hidden = false;
  $("welcome-close").addEventListener("click", close);
  $("welcome-gb").addEventListener("click", () => { close(); $("btn-gregobase").click(); });
  $("welcome-listen").addEventListener("click", () => {
    close();
    if (panelOpen($("code-panel"))) togglePanel("code");
  });
  // la première lecture vaut découverte : l'accueil a servi
  $("btn-play").addEventListener("click", close, { once: true });
}

/* ================= Panneaux latéraux ================= */

const mqMobile = window.matchMedia("(max-width: 900px)");
const mqMid = window.matchMedia("(max-width: 1280px)");
state.autoFit = mqMobile.matches;
mqMobile.addEventListener("change", (e) => { if (e.matches) fitWidthOn(); });

function panelOpen(panel) {
  return mqMobile.matches ? panel.classList.contains("mobile-open")
                          : !panel.classList.contains("is-collapsed");
}

function togglePanel(which) {
  const panel = which === "code" ? $("code-panel") : $("output-panel");
  const btn = which === "code" ? $("btn-toggle-code") : $("btn-toggle-output");
  const wb = $("workbench");
  if (mqMobile.matches) {
    panel.classList.toggle("mobile-open");
  } else {
    const collapsed = panel.classList.toggle("is-collapsed");
    wb.classList.toggle(which === "code" ? "no-code" : "no-output", collapsed);
    LS.set(which === "code" ? "vc-code-open" : "vc-out-open", collapsed ? "0" : "1");
  }
  btn.setAttribute("aria-pressed", String(panelOpen(panel)));
  if (which === "output" && panelOpen(panel)) {
    btn.classList.remove("alert");
    btn.title = "Afficher / masquer la sortie";
  }
}

function restorePanels() {
  const wb = $("workbench");
  for (const [which, panel] of [["code", $("code-panel")], ["output", $("output-panel")]]) {
    const open = which === "code" ? LS.get("vc-code-open", "1") : LS.get("vc-out-open", "0");
    if (open === "0" && !mqMobile.matches) {
      panel.classList.add("is-collapsed");
      wb.classList.add(which === "code" ? "no-code" : "no-output");
    }
    const btn = which === "code" ? $("btn-toggle-code") : $("btn-toggle-output");
    btn.setAttribute("aria-pressed", String(panelOpen(panel)));
  }
}

/* redimensionnement du panneau code */
function initResizer() {
  const resizer = $("code-resizer");
  const panel = $("code-panel");
  const setW = (w) => {
    const clamped = Math.min(560, Math.max(200, w));
    document.documentElement.style.setProperty("--code-w", `${clamped}px`);
    LS.set("vc-code-w", String(clamped));
  };
  const saved = parseInt(LS.get("vc-code-w", ""), 10);
  if (saved) setW(saved);

  resizer.addEventListener("pointerdown", (e) => {
    if (mqMobile.matches) return;
    e.preventDefault();
    resizer.setPointerCapture(e.pointerId);
    resizer.classList.add("dragging");
    const startX = e.clientX;
    const startW = panel.getBoundingClientRect().width;
    const move = (ev) => setW(startW + ev.clientX - startX);
    const up = () => {
      resizer.classList.remove("dragging");
      resizer.removeEventListener("pointermove", move);
      resizer.removeEventListener("pointerup", up);
    };
    resizer.addEventListener("pointermove", move);
    resizer.addEventListener("pointerup", up);
  });
  resizer.addEventListener("keydown", (e) => {
    const cur = panel.getBoundingClientRect().width;
    if (e.key === "ArrowLeft") setW(cur - 16);
    else if (e.key === "ArrowRight") setW(cur + 16);
    else return;
    e.preventDefault();
  });
}

/* ================= Câblage UI ================= */

$("btn-test").addEventListener("click", async () => {
  await ensureAudio();
  if (anyChoir()) {
    for (const c of activeChoirs()) {
      const eng = voiceEngine(c);
      await eng.ready;
      eng.testNote(57, state.audioCtx.currentTime + 0.1);
    }
    $("diag").textContent = `test : ${activeChoirs().map((c) => PART_NAMES[c].toLowerCase()).join(" + ")}, « A » sur la3`;
    if (!state.parts.organ) return;
  }
  const bank = await loadBank(state.rankId);
  state.engine.bank = bank;
  const ref = await bank.resolve(57); // la3
  $("diag").textContent = ref
    ? `test : échantillon m57 trouvé (${ref.semitones} st, gain ${ref.gain})`
    : `test : AUCUN échantillon m57 — ${bank.lastError || "raison inconnue"}`;
  if (ref) {
    state.engine.noteOn({ sounding: true, midi: 57, duration: 1.6 }, state.audioCtx.currentTime + 0.05);
  }
});
$("btn-play").addEventListener("click", togglePlay);
$("btn-stop").addEventListener("click", async () => { await ensureAudio(); state.player && state.player.stop(); setPlayIcon(false); });
$("progress").addEventListener("input", async (e) => {
  if (state.player) await state.player.seek(parseFloat(e.target.value));
});
$("volume").addEventListener("input", (e) => {
  if (state.engine) state.engine.setVolume(parseFloat(e.target.value));
});
// parties de la mélodie : boutons combinables (au moins un actif) —
// re-rend (la timeline vocale applique toujours l'interprétation Solesmes,
// et le lecteur change de moteur)
function showParts() {
  for (const b of document.querySelectorAll("#voice-parts [data-part]")) {
    const on = !!state.parts[b.dataset.part];
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", String(on));
  }
  $("rank").disabled = !state.parts.organ;
}
for (const b of document.querySelectorAll("#voice-parts [data-part]")) {
  b.addEventListener("click", () => {
    const k = b.dataset.part;
    const next = { ...state.parts, [k]: !state.parts[k] };
    if (!next.organ && !next.men && !next.women) return;   // au moins une partie
    state.parts = next;
    LS.set("vc-parts", Object.keys(next).filter((p) => next[p]).join(","));
    showParts();
    render();
  });
}
showParts();
// Transposition : trois modes —
//  · « dominante » : la teneur du mode (mode: du préambule GABC) est
//    alignée sur la note cible ; finale = dernière note de la pièce hors
//    « E u o u a e » (repli : table des 8 modes) ;
//  · « depart »   : la première note chantée est alignée sur la cible ;
//  · « semitones »: décalage manuel (comportement historique).
// « Réglage » ajoute toujours un ajustement fin en demi-tons.
function applyTranspose() {
  const mode = $("transpose-mode").value;
  const manual = parseFloat($("transpose").value);
  const adj = Number.isFinite(manual) ? manual : 0;
  let base = 0;
  if (mode !== "semitones") {
    const target = targetMidi();
    const ref = mode === "dominante" ? state.refs.dominant : state.refs.first;
    if (ref != null && Number.isFinite(target)) base = target - ref;
  }
  const t = base + adj;
  applyTranspose.last = t;
  showTransposeInfo(mode, base);
  for (const v of Object.values(state.voiceEngines)) v.transpose = t;
  if (state.engine && state.engine.transpose !== t) {
    state.engine.transpose = t;
    if (state.accEngine) state.accEngine.transpose = t;
    if (state.pedEngine) state.pedEngine.transpose = t;
    // le voicing des accords dépend de la hauteur effective : recalcul
    updateAccompaniment();
    // nouvelles hauteurs effectives : précharger leurs échantillons
    // maintenant plutôt qu'en pleine lecture
    if (state.engine.bank && state.events.length) state.engine.prepare(state.events);
  }
}
// Note visée : la classe de hauteur choisie, placée dans l'octave la plus
// proche de la4 = 440 Hz (MIDI 69), soit entre ré#4 (63) et ré5 (74).
// « real » (défaut) : la référence garde sa VRAIE note écrite (mode 5 :
// dominante do → do), seule l'octave est choisie près du la 440.
function targetMidi() {
  const sel = $("transpose-target").value;
  let pc;
  if (sel === "real") {
    const ref = $("transpose-mode").value === "dominante" ? state.refs.dominant : state.refs.first;
    if (ref == null) return NaN;
    pc = ref - (state.refOffset || 0);
  } else pc = parseInt(sel, 10);
  if (!Number.isFinite(pc)) return NaN;
  return REGISTER_TARGET + ((((pc - 9) % 12) + 18) % 12) - 6;
}
// Rappel de la référence utilisée : dominante du mode → note visée.
function showTransposeInfo(mode, base) {
  const el = $("transpose-info");
  if (!el) return;
  const r = state.refs;
  const target = midiName(targetMidi());
  if (mode === "dominante") {
    el.textContent = r.dominant == null
      ? "mode inconnu (en-tête mode:) — pas de transposition"
      : `dominante du mode ${r.mode} : ${r.dominantName} → jouée ${target} (${transposeLabel(base)})`;
  } else if (mode === "depart") {
    el.textContent = r.first == null ? "" : `première note → jouée ${target} (${transposeLabel(base)})`;
  } else el.textContent = "";
}
/* ---------- Accompagnement (accords [alt:…]) ---------- */
// Recalcule les accords (option, transposition, jeu, dominante des
// accords) et les confie au lecteur. Sans effet tant que rien n'est rendu.
async function updateAccompaniment() {
  const info = $("acc-info");
  if (!state.accReady || !state.player || !state.score || !state.accEngine) return;
  if (!state.accOn) {
    await state.player.setAccompaniment([]);
    info.textContent = "";
    return;
  }
  const [manBank, pedBank] = await Promise.all([
    loadBank(state.accRank),
    state.accPedal ? loadBank("subbasso-16") : null
  ]);
  state.accEngine.bank = manBank;
  if (pedBank) state.pedEngine.bank = pedBank;
  const res = buildAccompaniment(state.score, state.events, {
    mode: state.refs.mode,
    chordDominant: state.accDominant === "auto" ? "auto" : parseInt(state.accDominant, 10),
    transpose: state.engine.transpose,
    pedal: pedBank ? bankRange(pedBank) : null
  });
  await state.player.setAccompaniment([
    { engine: state.accEngine, events: res.events.filter((e) => e.part === "manual") },
    { engine: state.pedEngine, events: res.events.filter((e) => e.part === "pedal") }
  ]);
  if (!res.marks) {
    info.textContent = "aucun accord [alt:…] dans la partition";
  } else {
    const dom = res.chordDominantStep === null ? "" :
      ` · notés avec la dominante en ${STEP_NAMES[res.chordDominantStep]}` +
      (state.accDominant === "auto" ? " (détectée)" : "") +
      (state.refs.mode ? ` → ${state.refs.dominantName} (mode ${state.refs.mode})` : "");
    info.textContent = `${res.marks} accords${dom}` +
      (res.ignored.length ? ` · ${res.ignored.length} marque(s) non reconnue(s)` : "");
  }
}

$("acc-on").checked = state.accOn;
$("acc-dominant").value = state.accDominant;
$("acc-volume").value = String(state.accVolume);
if (!Number.isFinite(state.choirVolume)) state.choirVolume = 0.9;
$("choir-volume").value = String(state.choirVolume);
$("choir-volume").addEventListener("input", (e) => {
  state.choirVolume = parseFloat(e.target.value);
  LS.set("vc-choir-vol", String(state.choirVolume));
  for (const v of Object.values(state.voiceEngines)) v.setVolume(state.choirVolume);
});
// style d'interprétation : menu rempli depuis les profils appris
if ($("style")) {
  const sel = $("style");
  for (const [id, p] of Object.entries(STYLE_PROFILES)) {
    const o = document.createElement("option");
    o.value = id; o.textContent = p.label;
    o.title = `${p.pieces} pièces mesurées · ≈ ${p.bpm} BPM`;
    sel.appendChild(o);
  }
  if (!(state.styleId in STYLE_PROFILES)) state.styleId = "";
  sel.value = state.styleId;
  sel.addEventListener("change", () => {
    state.styleId = sel.value;
    LS.set("vc-style", state.styleId);
    const st = currentStyle();
    for (const v of Object.values(state.voiceEngines)) v.setStyle(st);
    // tempo propre au chœur (mesuré) — reste réglable ensuite
    if (st && st.bpm) $("bpm").value = String(st.bpm);
    render();
  });
}
// (garde : une page index.html restée en cache sans ces contrôles ne doit
// pas faire échouer tout le script — lecture comprise)
if ($("acc-rank")) {
  $("acc-rank").value = state.accRank;
  $("acc-rank").addEventListener("change", (e) => {
    state.accRank = e.target.value;
    LS.set("vc-acc-rank", state.accRank);
    updateAccompaniment();
  });
}
if ($("acc-pedal")) {
  $("acc-pedal").checked = state.accPedal;
  $("acc-pedal").addEventListener("change", (e) => {
    state.accPedal = e.target.checked;
    LS.set("vc-acc-ped", state.accPedal ? "1" : "0");
    updateAccompaniment();
  });
}
$("acc-on").addEventListener("change", (e) => {
  state.accOn = e.target.checked;
  LS.set("vc-acc-on", state.accOn ? "1" : "0");
  updateAccompaniment();
});
$("acc-dominant").addEventListener("change", (e) => {
  state.accDominant = e.target.value;
  LS.set("vc-acc-dom", state.accDominant);
  updateAccompaniment();
});
$("acc-volume").addEventListener("input", (e) => {
  state.accVolume = parseFloat(e.target.value);
  LS.set("vc-acc-vol", String(state.accVolume));
  if (state.accEngine) state.accEngine.setVolume(state.accVolume);
  if (state.pedEngine) state.pedEngine.setVolume(state.accVolume);
});

$("transpose").addEventListener("input", applyTranspose);
$("transpose-mode").addEventListener("change", () => {
  $("transpose-target").disabled = $("transpose-mode").value === "semitones";
  applyTranspose();
});
$("transpose-target").addEventListener("change", () => {
  LS.set("vc-transpose-target", $("transpose-target").value);
  applyTranspose();
});
// changement de jeu à chaud : on remplace juste la banque du moteur,
// les voix déjà programmées gardent leurs échantillons, les suivantes
// utilisent le nouveau timbre (comme changer de registre GrandOrgue)
$("rank").addEventListener("change", async (e) => {
  state.rankId = e.target.value;
  const bank = await loadBank(state.rankId);
  state.engine.bank = bank;
  if (state.player) state.player.bank = bank;
  state.engine.missing.clear();
  updateAccompaniment();
  if (state.events.length) await state.engine.prepare(state.events);
  renderMissing();
  renderCoverage();
  renderDiag();
});
$("bpm").addEventListener("change", render);
// interprétation chant (accentuation, ligne dynamique) : option, elle
// re-rend la timeline — les vélocités sont cuites dans les événements
if ($("expr")) $("expr").addEventListener("change", render);
// graine de l'exécution : même graine = même interprétation (reproductible)
function setSeed(v) {
  state.seed = Math.max(0, Math.min(999999, Math.floor(v) || 0));
  $("seed").value = String(state.seed);
  LS.set("vc-seed", String(state.seed));
}
setSeed(state.seed);
$("seed").addEventListener("change", (e) => { setSeed(parseFloat(e.target.value)); render(); });
$("btn-reseed").addEventListener("click", () => { setSeed(1 + Math.floor(Math.random() * 999999)); render(); });

/* Fichier */
$("btn-preamble").addEventListener("click", () => {
  const PREAMBLE =
    "name: ;\ndate: ;\n\nbook: ;\nlanguage: ;\n\n" +
    "office-part: ;\nannotation:Resp.;\nannotation:1.;\n" +
    "mode:1;\nmode-differentia:;\ncommentary: ;\n\n%%\n";
  const cur = getGabc();
  if (/^\s*name\s*:/m.test(cur)) {
    $("status").textContent = "un préambule (name:) est déjà présent";
    scrollGabcTop();
    return;
  }
  setGabc(PREAMBLE + cur); // vue en haut : le préambule inséré est visible
  updateStats();
  render();
});
$("btn-open").addEventListener("click", () => $("file-input").click());
$("file-input").addEventListener("change", async (e) => {
  const f = e.target.files && e.target.files[0];
  e.target.value = "";
  if (!f) return;
  detachCollection();
  setGabc(await f.text());
  updateStats();
  render();
});
$("btn-clear").addEventListener("click", () => {
  if (state.player) state.player.stop();
  detachCollection();
  setGabc("");
  saveDraft();
  updateStats();
  $("score").innerHTML = "";
  resetScore();
  state.svg = null;
  state.svgs = [];
  state.exportSvg = null;
  state.events = [];
  state.player = null;
  $("status").textContent = "prêt";
  addLog({ kind: "info", title: "Nouveau document", metaHTML: "<b>Document</b> vide — saisissez du GABC ou chargez un exemple." });
});

/* Affichage */
$("btn-zoom-fit").addEventListener("click", fitWidthOn);
$("score-zoom").addEventListener("click", fitWidthOn);
let fitTimer = 0;
window.addEventListener("resize", () => {
  if (!state.autoFit) return;
  clearTimeout(fitTimer);
  fitTimer = setTimeout(fitWidth, 120);
});
$("zoom-dec").addEventListener("click", () => zoomBy(1 / 1.2));
$("zoom-inc").addEventListener("click", () => zoomBy(1.2));
$("page-prev").addEventListener("click", () => pageScroll(-1));
$("page-next").addEventListener("click", () => pageScroll(1));

/* Export */
$("btn-export-svg").addEventListener("click", exportSVG);
$("btn-export-png").addEventListener("click", exportPNG);
if ($("btn-export-wav")) $("btn-export-wav").addEventListener("click", () => exportAudio("wav"));
if ($("btn-export-flac")) $("btn-export-flac").addEventListener("click", () => exportAudio("flac"));
if ($("btn-export-mp3")) $("btn-export-mp3").addEventListener("click", () => exportAudio("mp3"));
$("btn-copy-gabc").addEventListener("click", copyGabc);
$("btn-save").addEventListener("click", saveGabcFile);
if ($("btn-save-gabc")) $("btn-save-gabc").addEventListener("click", saveGabcFile);

/* Panneaux */
$("btn-toggle-code").addEventListener("click", () => togglePanel("code"));
$("btn-toggle-output").addEventListener("click", () => togglePanel("output"));
// Réglages : quatre onglets (Son / Interprétation / Partition / Export), chacun
// associé à un panneau .settings[data-tab]
function showSettingsTab(tab) {
  document.querySelectorAll(".stab").forEach((b) => {
    const on = b.dataset.tab === tab;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", String(on));
  });
  document.querySelectorAll(".settings[data-tab]").forEach((p) => p.classList.toggle("hidden", p.dataset.tab !== tab));
}
/** Ouvre les réglages sur l'onglet Export (partition, audio, GABC). */
function openExportTab() {
  setSettingsOpen(true);
  LS.set("vc-settings-open", "1");
  showSettingsTab("export");
  document.querySelector('.stab[data-tab="export"]')?.focus();
}

// Réglages fermés par défaut ; l'ouverture est retenue d'une visite à l'autre.
function setSettingsOpen(open) {
  const tabs = document.querySelector(".settings-tabs");
  if (open) {
    tabs.classList.remove("hidden");
    showSettingsTab(document.querySelector(".stab.active")?.dataset.tab || "sound");
  } else {
    tabs.classList.add("hidden");
    document.querySelectorAll(".settings[data-tab]").forEach((p) => p.classList.add("hidden"));
  }
  $("btn-settings").setAttribute("aria-expanded", String(open));
  $("btn-settings").classList.toggle("on", open);
}
$("btn-settings").addEventListener("click", () => {
  const open = document.querySelector(".settings-tabs").classList.contains("hidden");
  setSettingsOpen(open);
  LS.set("vc-settings-open", open ? "1" : "0");
});
setSettingsOpen(LS.get("vc-settings-open", "0") === "1");

/* Réglages « Partition » : paramètres Typo.json (comme GABC-Tools-Web) */
$("score-scale").value = String(state.scoreScale);
$("score-scale").addEventListener("change", (e) => {
  state.scoreScale = parseFloat(e.target.value) || 1;
  LS.set("vc-score-scale", e.target.value);
  if (state.autoFit) fitWidth(); else applyZoom();
});

// Tout changement de paramètre demande un rendu complet (nouveau
// contexte) : regroupé pour ne pas re-rendre à chaque frappe.
let paramsTimer = null;
function paramsChanged() {
  // ne garder que ce qui diffère des défauts (+ clés inconnues importées)
  for (const k of Object.keys(state.params)) {
    if (k in DEFAULT_PARAM && String(state.params[k]) === String(DEFAULT_PARAM[k])) delete state.params[k];
  }
  LS.set("vc-score-params", JSON.stringify(state.params));
  refreshParamsStatus();
  clearTimeout(paramsTimer);
  paramsTimer = setTimeout(() => { resetScore(); render(); }, 250);
}
function refreshParamsStatus() {
  const n = Object.keys(state.params).length;
  $("params-status").textContent = n ? `${n} paramètre${n > 1 ? "s" : ""} modifié${n > 1 ? "s" : ""}` : "valeurs par défaut";
  // pastille par sous-onglet : nombre de réglages modifiés dans la partie
  for (const [id, , groups] of PREVIEW_PARAMS) {
    const badge = document.querySelector(`#ptab-${id} .ptab-count`);
    if (!badge) continue;
    const k = groups.flatMap(([, entries]) => entries).filter(([key]) => key in state.params).length;
    badge.textContent = k;
    badge.hidden = !k;
    badge.title = `${k} réglage${k > 1 ? "s" : ""} modifié${k > 1 ? "s" : ""}`;
  }
}
// une police web (EB Garamond, IM Fell English) arrivée après le rendu
// fausse les mesures de texte : on refait la mise en page une fois
setFontLoadedHandler(() => { resetScore(); render(); });

const paramWidgets = {};   // clé → { el, kind, sw }

function displayValue(key, kind) {
  let v = paramValue(key);
  // linecolor est un booléen dans Typo.json : affiché comme un nom
  if (kind === "colorline") {
    const low = String(v).trim().toLowerCase();
    if (v === true || ["true", "1", "yes", "on"].includes(low)) v = "ancientRed";
    else if (v === false || ["false", "0", "no", "off", ""].includes(low)) v = "False";
  }
  return v;
}

function syncWidget(key) {
  const w = paramWidgets[key];
  if (!w) return;
  const v = displayValue(key, w.kind);
  if (w.kind === "bool") w.el.checked = v === true || /^(true|1|yes|on)$/i.test(String(v));
  else w.el.value = v == null ? "" : String(v);
  if (w.sw) {
    const cur = String(w.el.value).toLowerCase();
    w.sw.querySelectorAll(".swatch").forEach((b) => b.classList.toggle("active", (b.dataset.name || "").toLowerCase() === cur));
    if (w.picker) {
      const hex = cssColor(w.el.value);
      if (hex && /^#[0-9a-f]{6}$/i.test(hex)) w.picker.value = hex;
    }
  }
}

function setParam(key, kind, raw) {
  let v = raw;
  if (kind === "bool") v = !!raw;
  else if (kind === "colorline") {
    const t = String(raw).trim();
    v = /^(false|)$/i.test(t) ? false : t === "ancientRed" ? true : t;
  } else v = String(raw).trim();
  state.params[key] = v;
  syncWidget(key);
  paramsChanged();
}

function buildParamsPane() {
  const pane = $("params-pane");
  pane.innerHTML = "";
  // suggestions de polices (saisie libre possible)
  const dl = document.createElement("datalist");
  dl.id = "param-fonts";
  for (const f of FONT_SUGGESTIONS) { const o = document.createElement("option"); o.value = f; dl.appendChild(o); }
  pane.appendChild(dl);

  // sous-onglets : une partie de la partition par onglet
  const tabs = $("params-tabs");
  tabs.innerHTML = "";
  const current = LS.get("vc-params-tab", PREVIEW_PARAMS[0][0]);
  for (const [id, tabTitle, groups] of PREVIEW_PARAMS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ptab";
    btn.id = "ptab-" + id;
    btn.dataset.ptab = id;
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-controls", "ppanel-" + id);
    btn.innerHTML = `<span>${tabTitle}</span><span class="ptab-count" hidden></span>`;
    btn.addEventListener("click", () => showParamsTab(id));
    tabs.appendChild(btn);

    const panel = document.createElement("div");
    panel.className = "params-panel";
    panel.id = "ppanel-" + id;
    panel.dataset.ptab = id;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", btn.id);
    for (const [title, entries] of groups) {
      const sec = document.createElement("section");
      sec.className = "param-section";
      const h = document.createElement("h5");
      h.textContent = title;
      sec.appendChild(h);
      for (const [key, label, kind, choices, range] of entries) {
        const row = document.createElement("div");
        row.className = "param-row";
        const lab = document.createElement("label");
        lab.textContent = label;
        lab.title = key;
        row.appendChild(lab);
        let w;
        if (kind === "bool") {
          w = document.createElement("input");
          w.type = "checkbox";
        } else if (kind === "choice") {
          w = document.createElement("select");
          for (const c of choices) { const o = document.createElement("option"); o.value = o.textContent = c; w.appendChild(o); }
        } else if (kind === "int") {
          w = document.createElement("input");
          w.type = "number";
          w.min = range ? range[0] : 0;
          w.max = range ? range[1] : 999;
        } else {
          w = document.createElement("input");
          w.type = "text";
          w.spellcheck = false;
          if (kind === "font") w.setAttribute("list", "param-fonts");
        }
        w.id = "param-" + key.replace(/[^a-z0-9]+/gi, "-");
        lab.htmlFor = w.id;
        w.addEventListener("change", () => setParam(key, kind, kind === "bool" ? w.checked : w.value));
        row.appendChild(w);

        let sw = null, picker = null;
        if (kind === "color" || kind === "colorline") {
          sw = document.createElement("span");
          sw.className = "param-swatches";
          for (const [name, hex] of kind === "colorline" ? LINECOLOR_PALETTE : COLOR_PALETTE) {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "swatch";
            if (hex) b.style.background = hex;
            else { b.textContent = "∅"; b.classList.add("swatch-none"); }
            b.title = name;
            b.dataset.name = name;
            b.setAttribute("aria-label", `${label} : ${name}`);
            b.addEventListener("click", () => setParam(key, kind, name));
            sw.appendChild(b);
          }
          if (kind === "color") {
            // couleur libre (hex) en plus des couleurs nommées
            picker = document.createElement("input");
            picker.type = "color";
            picker.className = "swatch-picker";
            picker.title = "Couleur libre";
            picker.setAttribute("aria-label", `${label} : couleur libre`);
            picker.addEventListener("input", () => setParam(key, kind, picker.value));
            sw.appendChild(picker);
          }
          row.appendChild(sw);
        }
        sec.appendChild(row);
        paramWidgets[key] = { el: w, kind, sw, picker };
        syncWidget(key);
      }
      panel.appendChild(sec);
    }
    pane.appendChild(panel);
  }
  showParamsTab(PREVIEW_PARAMS.some((t) => t[0] === current) ? current : PREVIEW_PARAMS[0][0]);
  refreshParamsStatus();
}
buildParamsPane();

function showParamsTab(id) {
  LS.set("vc-params-tab", id);
  document.querySelectorAll("#params-tabs .ptab").forEach((b) => {
    const on = b.dataset.ptab === id;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
    b.tabIndex = on ? 0 : -1;
  });
  document.querySelectorAll("#params-pane .params-panel").forEach((p) => { p.hidden = p.dataset.ptab !== id; });
}
// flèches gauche/droite entre sous-onglets (motif ARIA tablist)
$("params-tabs").addEventListener("keydown", (e) => {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  const btns = [...document.querySelectorAll("#params-tabs .ptab")];
  const i = btns.findIndex((b) => b.classList.contains("active"));
  const next = btns[(i + (e.key === "ArrowRight" ? 1 : btns.length - 1)) % btns.length];
  showParamsTab(next.dataset.ptab);
  next.focus();
  e.preventDefault();
});

function reloadParamWidgets() {
  for (const k of Object.keys(paramWidgets)) syncWidget(k);
  paramsChanged();
}

$("params-reset").addEventListener("click", () => {
  state.params = {};
  reloadParamWidgets();
  addLog({ kind: "info", title: "Paramètres réinitialisés", metaHTML: "Valeurs par défaut de gabc-tools." });
});
document.querySelectorAll(".stab").forEach((btn) => {
  btn.addEventListener("click", () => showSettingsTab(btn.dataset.tab));
});

/* Éditeur CodeMirror */
$("version-badge").textContent = `v${VERSION}`;
initGabcEditor({ onChange: onGabcChange, onSubmit: render, onStatus: (m) => { $("status").textContent = m; } });

/* Thème clair / sombre */
function applyTheme() {
  document.documentElement.dataset.theme = state.theme;
  $("btn-theme").querySelector(".ic-moon").hidden = state.theme === "dark";
  $("btn-theme").querySelector(".ic-sun").hidden = state.theme !== "dark";
  $("btn-theme").title = state.theme === "dark" ? "Thème sombre — cliquer pour le clair" : "Thème clair — cliquer pour le sombre";
}
$("btn-theme").addEventListener("click", () => {
  state.theme = state.theme === "dark" ? "light" : "dark";
  LS.set("vc-theme", state.theme);
  applyTheme();
});
applyTheme();

// dernière sauvegarde du brouillon en quittant (frappe encore non transmise)
window.addEventListener("pagehide", saveDraft);
document.addEventListener("visibilitychange", () => { if (document.hidden) saveDraft(); });

/* Raccourcis clavier globaux */
window.addEventListener("keydown", (e) => {
  // Espace : lecture / pause, sauf dans un champ, un bouton ou l'éditeur
  if (e.key === " " && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && !isTypingTarget(e.target)) {
    e.preventDefault();
    togglePlay();
    return;
  }
  if (!(e.ctrlKey || e.metaKey)) return;
  if (e.key === "s" || e.key === "S") { e.preventDefault(); saveGabcFile(); }
  if (e.key === "`") { e.preventDefault(); togglePanel("code"); }
});

for (const [name, src] of Object.entries(EXAMPLES)) {
  const opt = document.createElement("option");
  opt.value = src;
  opt.textContent = name;
  $("examples").appendChild(opt);
}

// « @fichier » → fetch ; sinon la valeur est le code GABC inline.
async function loadExampleSrc(src) {
  if (!src.startsWith("@")) return src;
  const r = await fetch(src.slice(1));
  if (!r.ok) throw new Error(`${src.slice(1)} introuvable (${r.status})`);
  return r.text();
}
$("examples").addEventListener("change", async (e) => {
  if (!e.target.value) return;
  try {
    detachCollection();
    setGabc(await loadExampleSrc(e.target.value));
    updateStats();
    render();
  } catch (err) {
    $("status").textContent = `exemple illisible : ${err && err.message ? err.message : err}`;
  }
});

// GregoBase : pièces, messes et offices importés (js/gregobase-ui.js)
initGregoBase({
  openGabc(text) {
    if (state.player) state.player.stop();
    $("examples").value = "";
    setGabc(text);
    scrollGabcTop();
    updateStats();
    render();
  },
  log: addLog,
});

// Pas de re-rendu au redimensionnement : les pages ont une largeur A4
// fixe (CONTENT_W), seul le zoom CSS dépend de la fenêtre.

// init : contexte + rangs
(async () => {
  initResizer();
  restorePanels();
  // notes cibles de transposition : nom de note seul (classe de hauteur) ;
  // l'octave est toujours celle la plus proche de la4 = 440 Hz (targetMidi)
  const targetSel = $("transpose-target");
  const real = document.createElement("option");
  real.value = "real";
  real.textContent = "sa note réelle";
  targetSel.appendChild(real);
  ["do", "do#", "ré", "mi♭", "mi", "fa", "fa#", "sol", "la♭", "la", "si♭", "si"].forEach((n, pc) => {
    const o = document.createElement("option");
    o.value = pc;
    o.textContent = n;
    targetSel.appendChild(o);
  });
  targetSel.value = LS.get("vc-transpose-target", "real");
  if (!targetSel.value) targetSel.value = "real";
  // contexte audio + moteur : un seul point de création (initAudio)
  if (window.AudioContext || window.webkitAudioContext) initAudio();
  // reprend le brouillon de la dernière session ; sinon le premier exemple,
  // pour que l'espace de travail ne soit pas vide
  const draft = loadDraft();
  const first = Object.values(EXAMPLES)[0];
  if (!(draft && draft.trim()) && LS.get("vc-welcome", "") !== "vu") showWelcome();
  if (draft && draft.trim()) {
    setGabc(draft);
    addLog({ kind: "info", title: "Dernière pièce reprise",
      metaHTML: "Le code GABC de la dernière session a été restauré : il est gardé dans ce navigateur " +
        "et n'est envoyé nulle part. « Nouveau » repart d'un document vide." });
  } else if (!getGabc()) {
    try {
      setGabc(await loadExampleSrc(first));
      $("examples").value = first;
    } catch (err) {
      $("status").textContent = `exemple illisible : ${err && err.message ? err.message : err}`;
    }
  }
  updateStats();
  // polices locales prêtes avant la mise en page : un seul rendu
  await preloadFonts(state.params);
  render();
})();
