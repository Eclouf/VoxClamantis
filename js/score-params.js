// score-params.js — paramètres de partition, repris de GABC-Tools-Web
// (site/assets/js/params-data.js + applyParams de preview.js).
//
// Mêmes clés et mêmes valeurs par défaut que le Typo.json de gabc-tools
// (format À PLAT clé → valeur) : un Typo.json exporté par l'un se relit
// dans l'autre. Seul un sous-ensemble « simple » est exposé : les
// dimensions TeX fines (baselineskip, spacelinestext, tweaks
// mélismatiques, relevés/décalages de lettrine, largeur de page…) sont
// laissées de côté ; si un JSON importé les contient, elles sont
// conservées telles quelles à l'export mais ignorées au rendu.

export const DEFAULT_PARAM = {
  // ---------- Mise en page ----------
  "line-breaking": "optimal",
  "lastline-justify": false,
  // ---------- Texte & polices ----------
  "size": "12pt",
  "mainfont": "EB Garamond",
  "bold": "EB Garamond",
  "italic": "EB Garamond",
  "annotation": "EB Garamond",
  "annotationsize": "9.5pt",
  "lyriccentering": "vowel",
  "modenumbersystem": "arabic",
  "translation-centering": "left",
  "firstword-smallcaps": true,
  "firstsyllableinitial-capital": false,
  // ---------- Portée & clef ----------
  "staffsize": "16",
  "stafflinethickness": "20",
  "stafflines": "",
  "clef": "visible",
  "eolcustos": "auto",
  "ledger-heuristic": true,
  // ---------- Lettrine ----------
  "initial": true,
  "initial-font": "IM Fell English",
  "initial-size": "42pt",
  "dropcap-lines": "1",
  // ---------- Couleurs ----------
  "linecolor": true,
  "divider-color": "",
  "initial-color": "ancientRed",
  "chords-color": "ancientBlue",
  "text-color": "currentColor",
  "annotation-color": "",
  // ---------- Accords (texte au-dessus de la portée) ----------
  "chords": true,
  "chords-font": "EB Garamond",
  "chords-size": "10.5pt"
};

// Panneau : [rubrique, [[clé, libellé, type, choix?, [min,max]?], …]].
// Types : text, int, bool, font, choice, color, colorline.
// Panneau « Partition » : un sous-onglet par partie de la partition, puis
// des rubriques. Clés et libellés repris de PREVIEW_PARAMS (gabc-tools).
// Entrée : [clé Typo.json, libellé, type, choix?, bornes?]
export const PREVIEW_PARAMS = [
  ["paroles", "Paroles", [
    ["Polices", [
      ["mainfont", "Police des paroles", "font"],
      ["size", "Taille du texte (pt)", "text"],
      ["bold", "Police gras (*…*)", "font"],
      ["italic", "Police italique (_…_)", "font"]
    ]],
    ["Disposition", [
      ["lyriccentering", "Centrage des paroles", "choice", ["vowel", "syllable", "firstletter"]],
      ["translation-centering", "Centrage traduction", "choice", ["left", "center"]],
      ["firstword-smallcaps", "1er mot petites capitales", "bool"],
      ["firstsyllableinitial-capital", "Initiale 1re syllabe", "bool"]
    ]],
    ["Couleur", [
      ["text-color", "Couleur du texte", "color"]
    ]]
  ]],
  ["lettrine", "Lettrine", [
    ["Lettrine", [
      ["initial", "Lettrine initiale", "bool"],
      ["initial-font", "Police lettrine", "font"],
      ["initial-size", "Taille lettrine (pt)", "text"],
      ["dropcap-lines", "Lettrine sur N lignes", "text"]
    ]],
    ["Couleur", [
      ["initial-color", "Couleur lettrine", "color"]
    ]]
  ]],
  ["annotations", "Annotations", [
    ["Police", [
      ["annotation", "Police annotations", "font"],
      ["annotationsize", "Taille annotations (pt)", "text"]
    ]],
    ["Mode", [
      ["modenumbersystem", "Numérotation des modes", "choice", ["arabic", "roman-majuscule", "roman-minuscule"]]
    ]],
    ["Couleur", [
      ["annotation-color", "Couleur annotations", "color"]
    ]]
  ]],
  ["accords", "Accords", [
    ["Affichage", [
      ["chords", "Afficher les accords", "bool"],
      ["chords-font", "Police des accords", "font"],
      ["chords-size", "Taille accords (pt)", "text"]
    ]],
    ["Couleur", [
      ["chords-color", "Couleur des accords", "color"]
    ]]
  ]],
  ["portee", "Portée", [
    ["Portée", [
      ["staffsize", "Taille de portée", "int", null, [8, 48]],
      ["stafflinethickness", "Épaisseur des lignes", "text"],
      ["stafflines", "Lignes de portée (vide = auto)", "text"],
      ["ledger-heuristic", "Lignes ajoutées auto", "bool"]
    ]],
    ["Clef & custos", [
      ["clef", "Visibilité de la clef", "choice", ["visible", "invisible"]],
      ["eolcustos", "Custos de fin de ligne", "choice", ["auto", "manual"]]
    ]],
    ["Couleurs", [
      ["linecolor", "Couleur des lignes", "colorline"],
      ["divider-color", "Couleur des barres", "color"]
    ]]
  ]],
  ["mise-en-page", "Mise en page", [
    ["Lignes", [
      ["line-breaking", "Coupure de lignes", "choice", ["optimal", "greedy"]],
      ["lastline-justify", "Justifier la dernière ligne", "bool"]
    ]]
  ]]
];

// Couleurs nommées (xcolor/GregorioTeX côté PDF, hex côté aperçu).
export const COLOR_PALETTE = [
  ["ancientRed", "#c82823"],
  ["ancientBlue", "#1e4178"],
  ["gregoriocolor", "#c82823"],
  ["black", "#1a1a1a"],
  ["red", "#cc2222"],
  ["blue", "#2050c8"],
  ["green", "#1a7a3c"],
  ["yellow", "#d4a017"],
  ["purple", "#6c3483"],
  ["orange", "#c8641e"],
  ["gray", "#566573"]
];
// linecolor n'accepte que les 3 couleurs GregorioTeX ; « False » = noir.
export const LINECOLOR_PALETTE = COLOR_PALETTE.slice(0, 3).concat([["False", null]]);

// Polices proposées (saisie libre possible). EB Garamond et
// IM Fell English sont servies par le site (vendor/fonts/).
export const FONT_SUGGESTIONS = [
  "EB Garamond", "IM Fell English", "Georgia", "Palatino Linotype",
  "Book Antiqua", "Garamond", "Times New Roman", "DejaVu Serif",
  "Noto Serif", "Arial"
];

/* ---------------- Normalisation d'un JSON importé ---------------- */

// Anciens noms « es-* » (gabc-tools) → noms actuels.
const ES_ALIASES = {
  "es-line-breaking": "line-breaking",
  "es-ledger-heuristic": "ledger-heuristic",
  "es-dropcap-lines": "dropcap-lines",
  "es-text-color": "text-color",
  "es-annotation-color": "annotation-color",
  "es-translation-centering": "translation-centering"
};

// Aplatit un JSON rangé par sections (objets imbriqués) ; ignore les
// métadonnées « _… ». Retourne toujours une carte plate clé → valeur.
export function flattenParams(obj, isRoot = true) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
  const grouped = {}, top = {};
  for (const [k0, v] of Object.entries(obj)) {
    const k = String(k0).trim();
    if (!k || k[0] === "_") continue;
    if (v && typeof v === "object" && !Array.isArray(v)) Object.assign(grouped, flattenParams(v, false));
    else (isRoot ? top : grouped)[k] = v;
  }
  const out = Object.assign(grouped, top);
  for (const [old, nw] of Object.entries(ES_ALIASES)) {
    if (out[old] !== undefined) {
      if (out[nw] === undefined) out[nw] = out[old];
      delete out[old];
    }
  }
  return out;
}

/* ---------------- Conversions ---------------- */

export function jsBool(v) {
  return v === true || v === 1 || (typeof v === "string" && /^(true|1|yes|on)$/i.test(v.trim()));
}

function ptToPx(v) {
  const m = /^\s*([0-9]*\.?[0-9]+)\s*(pt|px)?\s*$/.exec(String(v ?? ""));
  if (!m) return null;
  const n = parseFloat(m[1]);
  return m[2] === "px" ? n : n * 96 / 72;
}

const NAMED_COLORS = { ancientRed: "#c82823", ancientBlue: "#1e4178", gregoriocolor: "#c82823" };
for (const [name, hex] of COLOR_PALETTE) NAMED_COLORS[name] ??= hex;
// Couleurs acceptées : la valeur finit dans le <style> du SVG, on refuse
// tout ce qui n'est pas un hex, rgb()/hsl() ou un nom simple.
const COLOR_FORMS = [
  /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i,
  /^(?:rgb|hsl)a?\([0-9a-z.\s,%\/+\-]*\)$/i,
  /^[a-z]+$/i
];
export function cssColor(v) {
  if (v === true) return NAMED_COLORS.ancientRed;
  if (typeof v !== "string") return null;
  v = v.trim();
  if (!v) return null;
  if (NAMED_COLORS[v]) return NAMED_COLORS[v];
  return COLOR_FORMS.some((re) => re.test(v)) ? v : null;
}

/* ---------------- Polices ---------------- */

const FONT_NAME_RE = /^[\p{L}\p{N} ._+\-]+$/u;
// Polices hébergées par le site (vendor/fonts/fonts.css, licence OFL) :
// aucune requête vers un service tiers (Google Fonts), conformément au RGPD.
const WEB_FONTS = {
  "EB Garamond": ["400", "700"],
  "IM Fell English": ["400"]
};
/** Faces à charger pour une police locale (romain et italique, chaque graisse). */
function fontFaces(family) {
  return WEB_FONTS[family].flatMap((w) => [`${w} 16px "${family}"`, `italic ${w} 16px "${family}"`]);
}
const requested = new Set();
let onFontLoaded = null;
/** Rappel appelé quand une police web finit de charger (re-rendu). */
export function setFontLoadedHandler(fn) { onFontLoaded = fn; }

let fontCanvas = null;
function fontExists(family) {
  try {
    fontCanvas ||= document.createElement("canvas").getContext("2d");
    const txt = "mmmmmmmmmmlliWW@#";
    fontCanvas.font = `48px "${family}", monospace`;
    const w1 = fontCanvas.measureText(txt).width;
    fontCanvas.font = '48px "__vc_missing_font__", monospace';
    return Math.abs(w1 - fontCanvas.measureText(txt).width) > 0.5;
  } catch { return false; }
}

// Charge une police locale déclarée dans vendor/fonts/fonts.css. Si elle
// n'était pas encore prête, le rappel onFontLoaded relance la mise en page
// (les mesures de texte faites avec la police de secours sont fausses).
function requestWebFont(family) {
  if (!WEB_FONTS[family] || requested.has(family)) return;
  requested.add(family);
  const fonts = typeof document !== "undefined" && document.fonts;
  if (!fonts || !fonts.load) return;
  const faces = fontFaces(family);
  if (faces.every((f) => fonts.check(f))) return;   // déjà prête : rien à refaire
  const done = () => onFontLoaded && onFontLoaded(family);
  Promise.all(faces.map((f) => fonts.load(f))).then(done, done);
}

/**
 * Charge, avant le premier rendu, les polices locales qu'utilisent les
 * paramètres (paroles, lettrine, annotations…) : sans cela, chaque police
 * arrivée après la mise en page en relance une complète. EB Garamond sert
 * aussi de police de secours, elle est toujours chargée. Ne bloque jamais
 * plus de `timeoutMs`.
 */
export async function preloadFonts(params = {}, timeoutMs = 1500) {
  const fonts = typeof document !== "undefined" && document.fonts;
  if (!fonts || !fonts.load) return;
  const p = Object.assign({}, DEFAULT_PARAM, flattenParams(params));
  const families = new Set(["EB Garamond"]);
  for (const v of Object.values(p)) {
    if (typeof v === "string" && WEB_FONTS[v.trim()]) families.add(v.trim());
  }
  const all = [...families].flatMap(fontFaces);
  for (const f of families) requested.add(f);   // le rendu n'a pas à les redemander
  await Promise.race([
    Promise.all(all.map((f) => fonts.load(f))).catch(() => {}),
    new Promise((r) => setTimeout(r, timeoutMs))
  ]);
}

/** Nom de police (Typo.json) → pile CSS ; charge EB Garamond / IM Fell si besoin. */
export function cssFontFamily(name) {
  const fam = typeof name === "string" ? name.trim() : "";
  if (!fam || !FONT_NAME_RE.test(fam)) {
    requestWebFont("EB Garamond");
    return "'EB Garamond', Garamond, Georgia, serif";
  }
  if (!fontExists(fam)) requestWebFont(fam);
  return `'${fam}', 'EB Garamond', Garamond, Georgia, serif`;
}

/* ---------------- Paramètres → contexte TexSurge ---------------- */

/**
 * Applique les paramètres au ChantContext (avant le rendu complet).
 * Retourne { useDropCap, staffLines } pour la construction du score.
 */
export function applyParams(ctxt, params) {
  const p = Object.assign({}, DEFAULT_PARAM, flattenParams(params || {}));

  // Couleur du texte AVANT setFont : setFont recopie textColor dans
  // chaque style de texte.
  ctxt.textColor = cssColor(p["text-color"]) || "currentColor";

  // Police et taille des paroles (setFont applique aussi la police aux
  // titres, annotations, lettrine… qu'on affine ensuite).
  const size = ptToPx(p.size) || 16;
  ctxt.setFont(cssFontFamily(p.mainfont), size / 0.9);
  if (ctxt.textStyles.lyric) ctxt.textStyles.lyric.size = size;

  const ts = ctxt.textStyles;
  if (ts.annotation) {
    ts.annotation.font = cssFontFamily(p.annotation);
    const ann = ptToPx(p.annotationsize);
    if (ann) ts.annotation.size = ann;
    const ac = cssColor(p["annotation-color"]);
    if (ac) ts.annotation.color = ac;
  }

  // Gras / italique du markup GABC
  if (ctxt.fontStyleDictionary) {
    ctxt.fontStyleDictionary.b = { "font-weight": "bold", "font-family": cssFontFamily(p.bold) };
    ctxt.fontStyleDictionary.i = { "font-style": "italic", "font-family": cssFontFamily(p.italic) };
  }

  // Lettrine
  if (ts.dropCap) {
    ts.dropCap.font = cssFontFamily(p["initial-font"]);
    const ds = ptToPx(p["initial-size"]);
    if (ds) ts.dropCap.size = ds;
    const dc = cssColor(p["initial-color"]);
    if (dc) ts.dropCap.color = dc;
  }
  const dl = parseInt(p["dropcap-lines"], 10);
  if (dl >= 1 && dl <= 4) ctxt.dropCapLines = dl;

  // Accords / texte au-dessus de la portée
  if (ts.al) {
    if (jsBool(p.chords)) {
      ts.al.font = cssFontFamily(p["chords-font"]);
      const cs = ptToPx(p["chords-size"]);
      if (cs) ts.al.size = cs;
    }
    const cc = cssColor(p["chords-color"]);
    if (cc) ts.al.color = cc;
  }

  // Portée : taille, épaisseur, couleurs
  const staff = parseFloat(p.staffsize);
  if (staff >= 8 && staff <= 48) ctxt.setGlyphScaling((1 / 16) * (staff / 16));
  const stw = parseFloat(p.stafflinethickness);
  if (stw > 0 && ctxt.gregorio && "staffLineThickness" in ctxt.gregorio) {
    ctxt.gregorio.staffLineThickness = stw / 20;
  }
  let lc = p.linecolor;
  if (typeof lc === "string" && /^(false|0|no|off)?$/i.test(lc.trim())) lc = false;
  else if (typeof lc === "string" && /^(true|1|yes|on)$/i.test(lc.trim())) lc = true;
  const lineColor = (lc && cssColor(lc)) || "currentColor";
  ctxt.staffLineColor = ctxt.neumeLineColor = lineColor;
  // Les barres ne suivent pas linecolor (comme GregorioTeX), sauf divider-color.
  ctxt.dividerLineColor = cssColor(p["divider-color"]) || "currentColor";

  // Premières syllabes
  ctxt.firstWordStyle = jsBool(p["firstword-smallcaps"])
    ? { "font-variant": "small-caps", "font-variant-caps": "small-caps" } : {};
  ctxt.firstSyllableInitialStyle = jsBool(p["firstsyllableinitial-capital"])
    ? { "text-transform": "uppercase" } : {};

  // Énumérations et booléens propres au moteur
  const pick = (key, prop, allowed) => { if (allowed.includes(p[key])) ctxt[prop] = p[key]; };
  pick("line-breaking", "lineBreaking", ["optimal", "greedy"]);
  pick("lyriccentering", "lyricCentering", ["vowel", "syllable", "firstletter"]);
  pick("modenumbersystem", "modeNumberSystem", ["arabic", "roman-majuscule", "roman-minuscule"]);
  pick("translation-centering", "translationCentering", ["left", "center"]);
  pick("clef", "clefVisibility", ["visible", "invisible"]);
  pick("eolcustos", "eolCustos", ["auto", "manual"]);
  ctxt.lastLineJustified = jsBool(p["lastline-justify"]);
  ctxt.ledgerLineHeuristic = jsBool(p["ledger-heuristic"]);

  if (ctxt.clearTextCache) ctxt.clearTextCache();

  const sl = parseInt(p.stafflines, 10);
  return {
    useDropCap: jsBool(p.initial),
    staffLines: sl >= 1 && sl <= 12 ? sl : null
  };
}
