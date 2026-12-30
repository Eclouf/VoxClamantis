// gregobase.js — catalogue de GregoBase (https://gregobase.net, CC0) par
// son API publique : index de recherche, livres (pièces dans l'ordre des
// pages) et regroupement en messes / offices. Aucune dépendance au DOM ;
// le réseau passe par fetch et la copie locale par Cache Storage.
//
// L'API n'a pas de recherche plein texte : l'index (id, incipit, usage,
// mode, version, langues de ~20 000 pièces) est lu une fois par
// /api/chants (pages de 1000), puis gardé une semaine. Un livre est lu à
// la demande par /api/sources/{id} (pages et ordre de chaque pièce), le
// détail d'une pièce par /api/chants/{id}. Le GABC est demandé au moment
// de l'import (/api/chants/{id}/gabc) : en-tête généré par GregoBase
// (name, office-part, mode, book…) et options de graphie choisies.
// (Le dump nocturne gregobase.json.gz n'a pas d'en-tête CORS sur GET :
// inutilisable depuis une page web.)

export const GB_SITE = "https://gregobase.net";
export const GB_API = `${GB_SITE}/api`;
const CACHE_NAME = "vc-gregobase";
const INDEX_KEY = `${GB_API}/chants?vc-index=1`;   // clé de l'index en cache
const CACHE_MAX_AGE = 7 * 24 * 3600 * 1000;       // une semaine

// Libellés français des usages GregoBase (code → libellé)
export const USAGE_FR = {
  al: "Alléluia", an: "Antienne", ca: "Cantique", co: "Communion", gr: "Graduel",
  hy: "Hymne", in: "Introït", im: "Impropères", ky: "Kyriale", lc: "Leçon",
  of: "Offertoire", pa: "Prose", ps: "Psaume", re: "Répons", rb: "Répons bref",
  rh: "Rythme", se: "Séquence", su: "Supplication", tr: "Trait", tp: "Trope",
  vs: "Verset", or: "Tons communs", pr: "Préfaces", va: "Divers",
};
// usages qui appartiennent au propre de la messe
const MASS_USAGES = new Set(["in", "gr", "al", "tr", "se", "of", "co"]);
// usages de l'office
const OFFICE_USAGES = new Set(["an", "hy", "re", "rb", "ps", "ca", "vs", "lc"]);

/* ================= Texte ================= */

/** Forme de recherche : minuscules, sans accents, æ→ae, j→i, ponctuation → espace. */
export function normText(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/æ/g, "ae").replace(/œ/g, "oe")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/j/g, "i").replace(/y/g, "i")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/* ================= Pages ================= */

// rang des sections d'un livre d'après la décoration du numéro de page :
// « [12] » préliminaires, « 12 » corps, « 12* » et « 12** » parties à part
// (Kyriale, propres), « (5) », autres formes à la fin.
const SECTION_RANK = { "[]": 0, "": 1, "*": 2, "**": 3, "()": 4 };
const SECTION_LABEL = { "[]": "Pages [ ]", "": "", "*": "Pages *", "**": "Pages **", "()": "Pages ( )" };

/**
 * Clé de tri d'un numéro de page : [rang de section, nombre, suffixe].
 * « 7 » → [1, 7, ""], « 28* » → [2, 28, ""], « 487B » → [1, 487, "b"],
 * « [126] » → [0, 126, ""], « 1681.1 » → [1, 1681.1, ""].
 */
export function pageKey(page) {
  const p = String(page ?? "").trim();
  let m = /^\[(\d+(?:\.\d+)?)([a-z]*)\]$/i.exec(p);
  if (m) return { section: "[]", rank: 0, num: parseFloat(m[1]), suffix: m[2].toLowerCase() };
  m = /^\((\d+(?:\.\d+)?)\)$/.exec(p);
  if (m) return { section: "()", rank: 4, num: parseFloat(m[1]), suffix: "" };
  m = /^(\d+(?:\.\d+)?)(?:-\d+)?([a-z]*)(\**)$/i.exec(p);
  if (m) {
    const sec = m[3];
    return { section: sec, rank: SECTION_RANK[sec] ?? 5, num: parseFloat(m[1]), suffix: m[2].toLowerCase() };
  }
  m = /^\*(\d+)$/.exec(p);
  if (m) return { section: "*", rank: 2, num: parseFloat(m[1]), suffix: "" };
  // « Add3 1 », « sup.joa4 », chiffres romains… : à la fin, par ordre alphabétique
  return { section: "~" + p.replace(/\d+.*$/, ""), rank: 9, num: parseFloat((/\d+/.exec(p) || [0])[0]) || 0, suffix: p.toLowerCase() };
}

function compareEntries(a, b) {
  const ka = a.key, kb = b.key;
  return ka.rank - kb.rank
    || (ka.section < kb.section ? -1 : ka.section > kb.section ? 1 : 0)
    || ka.num - kb.num
    || (ka.suffix < kb.suffix ? -1 : ka.suffix > kb.suffix ? 1 : 0)
    || (a.sequence || 0) - (b.sequence || 0)
    || a.chant.id - b.chant.id;
}

/* ================= Catalogue ================= */

function makeChant(c) {
  return {
    id: c.id,
    incipit: c.incipit || `#${c.id}`,
    usage: c.usage || "",
    mode: c.mode == null ? "" : String(c.mode),
    version: c.version || "",
    languages: c.languages || [],
    norm: normText(c.incipit),
    // connus après loadChantDetail : sources (pages), tags, transcripteur,
    // nombre d'éléments GABC (0 = pas de partition ou sous droits)
    detail: null,
    tags: null,
    elements: null,
  };
}

/**
 * Catalogue à partir des réponses de l'API : `sources` = items de
 * /api/sources, `chants` = items de /api/chants (sans les doublons).
 */
export function buildCatalog({ sources = [], chants = [], fetchedAt = null } = {}) {
  const srcMap = new Map();
  for (const s of sources) {
    srcMap.set(s.id, { id: s.id, title: s.title || "", editor: s.editor || "", year: s.year ?? null,
      period: s.period || null, description: s.description || null, url: s.url || `${GB_SITE}/source/${s.id}`,
      count: s.chants ?? null, entries: null, ids: null });
  }
  const list = [];
  const byId = new Map();
  for (const c of chants) {
    if (c.duplicate_of != null) continue;
    const ch = makeChant(c);
    list.push(ch);
    byId.set(ch.id, ch);
  }
  return { fetchedAt, chants: list, byId, sources: srcMap };
}

/**
 * Range les pièces d'un livre (réponse de /api/sources/{id}) dans l'ordre
 * des pages : src.entries = [{ chant, page, sequence, key }], src.ids.
 */
export function attachSource(cat, detail) {
  let src = cat.sources.get(detail.id);
  if (!src) {
    src = { id: detail.id, title: detail.title || "", editor: detail.editor || "", year: detail.year ?? null,
      period: detail.period || null, url: detail.url || `${GB_SITE}/source/${detail.id}`, count: null };
    cat.sources.set(src.id, src);
  }
  const entries = [];
  for (const c of detail.chants || []) {
    if (c.duplicate_of != null) continue;
    let chant = cat.byId.get(c.id);
    if (!chant) {               // pièce plus récente que l'index
      chant = makeChant(c);
      cat.byId.set(chant.id, chant);
      cat.chants.push(chant);
    }
    const page = c.page == null ? "" : String(c.page);
    entries.push({ chant, page, sequence: c.sequence || 0, key: pageKey(page) });
  }
  entries.sort(compareEntries);
  src.entries = entries;
  src.ids = new Set(entries.map((e) => e.chant.id));
  src.count = entries.length;
  return src;
}

/** Complète une pièce avec son détail (/api/chants/{id}). */
export function attachChantDetail(chant, d) {
  chant.detail = {
    sources: (d.sources || []).map((s) => ({ id: s.id, title: s.title || "", year: s.year ?? null,
      page: s.page == null ? "" : String(s.page), sequence: s.sequence || 0 })),
    transcriber: d.transcriber || "",
    modeVar: d.mode_var || "",
    commentary: d.commentary || "",
    copyrighted: d.copyrighted === true,
    lastChange: d.last_change || null,
  };
  chant.tags = (d.tags || []).map((t) => t.tag);
  const els = d.gabc && Array.isArray(d.gabc.elements) ? d.gabc.elements : [];
  chant.elements = els.filter((e) => e.type === "gabc").length;
  return chant;
}

/** Sources triées par année puis titre, avec leur nombre de pièces. */
export function listSources(cat) {
  return [...cat.sources.values()]
    .filter((s) => s.count == null || s.count > 0)
    .sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999) || a.title.localeCompare(b.title));
}

export function sourceLabel(s) {
  const yr = s.year ? `${s.year}` : (s.period || "");
  return [yr, s.editor, s.title].filter(Boolean).join(" · ");
}

export function usageLabel(code) {
  return USAGE_FR[code] || code || "—";
}

/**
 * Recherche : chaque mot de la requête doit être le début d'un mot de
 * l'incipit (ordre libre) ; les pièces dont l'incipit commence par la
 * requête viennent d'abord. Filtres facultatifs : usage, mode, langue,
 * inSource (ensemble des ids d'un livre, src.ids).
 */
export function searchChants(cat, { query = "", usage = "", mode = "", inSource = null, language = "", limit = 300 } = {}) {
  const q = normText(query);
  const words = q ? q.split(" ") : [];
  const out = [];
  for (const c of cat.chants) {
    if (usage && c.usage !== usage) continue;
    if (mode && String(c.mode).replace(/\D.*$/, "") !== String(mode)) continue;
    if (language && !c.languages.includes(language)) continue;
    if (inSource && !inSource.has(c.id)) continue;
    // pièce sans incipit (« #21160 ») : seulement dans la liste d'un livre
    if (!c.norm && !inSource) continue;
    let score = 0;
    if (words.length) {
      const toks = c.norm.split(" ");
      let ok = true;
      for (const w of words) {
        if (!toks.some((t) => t.startsWith(w))) { ok = false; break; }
      }
      if (!ok) continue;
      if (c.norm === q) score = 3;
      else if (c.norm.startsWith(q)) score = 2;
      else if (toks[0].startsWith(words[0])) score = 1;
    }
    out.push({ c, score });
  }
  out.sort((a, b) => b.score - a.score
    || a.c.norm.localeCompare(b.c.norm)
    || a.c.id - b.c.id);
  return { total: out.length, items: out.slice(0, limit).map((r) => r.c) };
}

/* ================= Messes et offices ================= */

const ORDINARIUM_RE = /^Ordinarium\s+([IVXL]+)\b/i;

// « Kyrie XII », « Agnus XII », « Agnus Dei XVIIb », « Kyrie XVII C »,
// « Ite IIa », « Benedicamus Domino IV » (le Credo a sa propre
// numérotation : il n'est pas rattaché à un ordinaire)
const KYRIALE_RE = /^(?:Kyrie|Gloria|Sanctus|Agnus(?: Dei)?|Ite(?: missa est)?|Benedicamus(?: Domino)?)\s+([IVXL]+)\s?[a-c]?$/i;

function ordinariumOf(chant) {
  for (const t of chant.tags || []) {
    const m = ORDINARIUM_RE.exec(t);
    if (m) return `Ordinarium ${m[1].toUpperCase()}`;
  }
  if (chant.usage === "ky") {
    const m = KYRIALE_RE.exec(chant.incipit.trim());
    if (m) return `Ordinarium ${m[1].toUpperCase()}`;
  }
  return null;
}

function kindOf(usage) {
  if (MASS_USAGES.has(usage)) return "mass";
  if (OFFICE_USAGES.has(usage)) return "office";
  return "other";
}

/**
 * Découpe les pièces d'un livre, dans l'ordre des pages, en blocs qui
 * correspondent le plus souvent à une messe ou à un office. GregoBase ne
 * dit pas à quelle fête appartient une pièce : on se sert de l'ordre du
 * livre et des usages.
 *  · un introït ouvre une messe ;
 *  · une pièce de la messe après des pièces de l'office (et réciproquement,
 *    une fois la communion passée) ouvre un nouveau bloc ;
 *  · un ordinaire du Kyriale (tag « Ordinarium IV »…) forme son propre
 *    bloc ;
 *  · dans l'office, l'antienne qui suit l'hymne et l'antienne du cantique
 *    évangélique (Magnificat, Benedictus) ouvre une nouvelle heure ;
 *  · un changement de section de pages (« 12 » → « 1* ») coupe aussi.
 */
export function groupSourceEntries(entries) {
  const groups = [];
  let g = null;
  const open = (e, kind, ordinarium) => {
    g = { kind, ordinarium, entries: [], usages: [], section: e.key.section };
    groups.push(g);
  };
  for (const e of entries) {
    const u = e.chant.usage;
    const ord = ordinariumOf(e.chant);
    const kind = ord ? "ordinary" : kindOf(u);
    let cut = !g;
    if (g && !cut) {
      const has = (x) => g.usages.includes(x);
      if (e.key.section !== g.section) cut = true;
      else if (ord) cut = g.ordinarium !== ord;
      else if (g.kind === "ordinary") cut = true;
      // deux introïts au choix sur la même page restent ensemble
      else if (u === "in") cut = g.usages.some((x) => x !== "in") || g.entries[g.entries.length - 1].page !== e.page;
      // après la communion, une pièce de la messe (sauf une autre communion)
      // ouvre la messe suivante, même sans introït imprimé (Quatre-Temps…)
      else if (kind === "mass") cut = g.kind === "office" || (g.kind === "other" && g.usages.length >= 3)
        || (has("co") && u !== "co");
      else if (kind === "other") cut = g.kind === "mass" && has("co");
      else if (kind === "office") {
        if (g.kind === "mass") cut = has("co") || has("of");
        else if (g.kind === "office") {
          // … hymne, (verset,) antienne du cantique | antienne suivante
          cut = (u === "an" || u === "re" || u === "hy") && /(^|,)hy,(vs,)?an$/.test(g.usages.slice(-3).join(","));
        }
      }
      if (!cut && g.kind === "other" && kind !== "other") g.kind = kind;
    }
    if (cut) open(e, kind, ord);
    g.entries.push(e);
    g.usages.push(u);
  }
  for (const grp of groups) describeGroup(grp);
  return groups;
}

/** Titre et sous-titre d'un bloc (type, pages, première pièce, tag commun). */
function describeGroup(g) {
  const first = g.entries[0];
  const last = g.entries[g.entries.length - 1];
  const pages = first.page === last.page ? `p. ${first.page}` : `p. ${first.page}–${last.page}`;
  const n = { mass: 0, office: 0, other: 0 };
  for (const e of g.entries) n[kindOf(e.chant.usage)]++;
  g.kind = g.ordinarium ? "ordinary"
    : g.usages.includes("in") ? "mass"
    : n.mass >= n.office && n.mass >= n.other ? "mass"
    : n.office >= n.other ? "office" : "other";
  // tag partagé par au moins la moitié des pièces (fête, temps…)
  const counts = new Map();
  for (const e of g.entries) for (const t of new Set(e.chant.tags || [])) counts.set(t, (counts.get(t) || 0) + 1);
  const shared = [...counts.entries()]
    .filter(([t, n]) => n * 2 >= g.entries.length && !/^(Kyrie|Gloria|Sanctus|Agnus Dei|Ite|Benedicamus|Credo)$/i.test(t))
    .sort((a, b) => b[1] - a[1])[0];
  const kindLabel = { mass: "Messe", office: "Office", ordinary: "Ordinaire", other: "Pièces" }[g.kind];
  const lead = g.entries.find((e) => e.chant.usage === "in") || first;
  g.title = g.ordinarium
    ? `${kindLabel} · ${g.ordinarium.replace(/^Ordinarium/i, "Messe")}`
    : `${kindLabel} · ${lead.chant.incipit}`;
  g.subtitle = [pages, `${g.entries.length} pièce${g.entries.length > 1 ? "s" : ""}`, shared ? shared[0] : null]
    .filter(Boolean).join(" · ");
  g.sectionLabel = SECTION_LABEL[g.section] ?? (g.section.startsWith("~") ? "Autres pages" : "");
}

/* ================= Réseau ================= */

async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) {
    let msg = `${r.status} ${r.statusText}`;
    try { const j = await r.json(); if (j && j.error) msg = j.error; } catch { /* corps non JSON */ }
    throw new Error(`GregoBase : ${msg}`);
  }
  return r.json();
}

async function openCache() {
  try { return await caches.open(CACHE_NAME); } catch { return null; }   // contexte non sécurisé
}

async function cacheGet(cache, key, maxAge) {
  if (!cache) return null;
  try {
    const res = await cache.match(key);
    if (!res) return null;
    const at = Number(res.headers.get("x-vc-fetched") || 0);
    return { at, stale: Date.now() - at > maxAge, read: () => res.json() };
  } catch { return null; }
}

async function cachePut(cache, key, data, at = Date.now()) {
  if (!cache) return;
  try {
    await cache.put(key, new Response(JSON.stringify(data), {
      headers: { "content-type": "application/json", "x-vc-fetched": String(at) } }));
  } catch { /* quota dépassé : tant pis, on relira le réseau */ }
}

/** Index complet : /api/sources + toutes les pages de /api/chants (4 à la fois). */
async function downloadIndex(onProgress) {
  onProgress("lecture des livres…");
  const sources = (await getJson(`${GB_API}/sources`)).items || [];
  const per = 1000;
  const first = await getJson(`${GB_API}/chants?per_page=${per}&page=1`);
  const pages = Math.max(1, Math.ceil((first.total || 0) / per));
  const chunks = new Array(pages);
  chunks[0] = first.items || [];
  let done = 1, next = 2;
  onProgress(`index des pièces… ${Math.round((done / pages) * 100)} %`);
  const worker = async () => {
    while (next <= pages) {
      const p = next++;
      chunks[p - 1] = (await getJson(`${GB_API}/chants?per_page=${per}&page=${p}`)).items || [];
      done++;
      onProgress(`index des pièces… ${Math.round((done / pages) * 100)} %`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, pages - 1) }, worker));
  // forme compacte : [id, incipit, usage, mode, version, langues]
  const chants = chunks.flat().filter((c) => c.duplicate_of == null)
    .map((c) => [c.id, c.incipit, c.usage, c.mode, c.version, c.languages]);
  return { sources, chants };
}

/**
 * Charge le catalogue : copie locale si elle a moins d'une semaine, sinon
 * l'API (en cas d'échec, la vieille copie sert encore). `force` ignore la
 * copie locale. `onProgress(texte)` reçoit l'avancement.
 */
export async function loadCatalog({ force = false, onProgress = () => {} } = {}) {
  const cache = await openCache();
  const hit = force ? null : await cacheGet(cache, INDEX_KEY, CACHE_MAX_AGE);
  let data = null, at = null;
  if (hit && !hit.stale) { data = await hit.read(); at = hit.at; }
  if (!data) {
    try {
      data = await downloadIndex(onProgress);
      at = Date.now();
      await cachePut(cache, INDEX_KEY, data, at);
    } catch (err) {
      const old = await cacheGet(cache, INDEX_KEY, Infinity);
      if (!old) throw err;
      data = await old.read(); at = old.at;
    }
  }
  onProgress("indexation…");
  return buildCatalog({
    sources: data.sources,
    chants: data.chants.map(([id, incipit, usage, mode, version, languages]) =>
      ({ id, incipit, usage, mode, version, languages, duplicate_of: null })),
    fetchedAt: at,
  });
}

/** Pièces d'un livre dans l'ordre des pages (copie locale d'une semaine). */
export async function loadSource(cat, id, { force = false } = {}) {
  const src = cat.sources.get(id);
  if (src && src.entries && !force) return src;
  const url = `${GB_API}/sources/${id}`;
  const cache = await openCache();
  const hit = force ? null : await cacheGet(cache, url, CACHE_MAX_AGE);
  let detail;
  if (hit && !hit.stale) detail = await hit.read();
  else {
    try {
      const d = await getJson(url);
      // seuls les champs utiles sont gardés
      detail = { id: d.id, title: d.title, editor: d.editor, year: d.year, period: d.period, url: d.url,
        chants: (d.chants || []).map((c) => ({ id: c.id, incipit: c.incipit, usage: c.usage, mode: c.mode,
          version: c.version, languages: c.languages, duplicate_of: c.duplicate_of, page: c.page, sequence: c.sequence })) };
      await cachePut(cache, url, detail);
    } catch (err) {
      const old = await cacheGet(cache, url, Infinity);
      if (!old) throw err;
      detail = await old.read();
    }
  }
  return attachSource(cat, detail);
}

/** Détail d'une pièce : sources et pages, tags, nombre d'éléments GABC. */
export async function loadChantDetail(chant) {
  if (chant.detail) return chant;
  return attachChantDetail(chant, await getJson(`${GB_API}/chants/${chant.id}`));
}

/**
 * GABC d'une pièce, tel que le télécharge le site (en-tête généré par
 * GregoBase). Une pièce en plusieurs éléments (ex. Gloria laus) est
 * importée en entier : un seul en-tête, les partitions à la suite.
 * `options` : options de graphie de l'API (« norhythm », « j », « lig »…).
 */
export async function fetchChantGabc(chant, { options = [] } = {}) {
  const get = async (elem) => {
    const qs = new URLSearchParams();
    if (elem) qs.set("elem", String(elem));
    if (options.length) qs.set("options", options.join(","));
    const r = await fetch(`${GB_API}/chants/${chant.id}/gabc${qs.toString() ? "?" + qs : ""}`);
    if (r.ok) return { text: await r.text() };
    let msg = `${r.status} ${r.statusText}`;
    try { const j = await r.json(); if (j && j.error) msg = j.error; } catch { /* corps non JSON */ }
    return { status: r.status, msg };
  };
  let n = chant.elements;
  if (!n || n === 1) {
    const one = await get(null);
    if (one.text != null) return one.text;
    // « This chant has 6 GABC elements: choose one with ?elem=1 to 6 »
    const m = /has (\d+) GABC elements/i.exec(one.msg || "");
    if (one.status !== 400 || !m) {
      throw new Error(one.status === 403 ? "partition sous droits, non diffusée" : `GregoBase : ${one.msg}`);
    }
    n = Number(m[1]);
    chant.elements = n;
  }
  const parts = [];
  for (let k = 1; k <= n; k++) {
    const r = await get(k);
    if (r.text == null) throw new Error(`GregoBase : ${r.msg}`);
    parts.push(r.text);
  }
  const [head, ...rest] = parts;
  return head.replace(/\s*$/, "\n") + rest.map((p) => {
    const i = p.indexOf("%%");
    return i >= 0 ? p.slice(i + 2).replace(/^\s*\n/, "") : p;
  }).join("\n");
}

export function chantUrl(chant) { return `${GB_SITE}/chant/${chant.id}`; }

/** Référence au livre, au format de l'en-tête GregoBase : « Graduale Romanum, 1961, p. 6 ». */
export function bookRef(src, page) {
  return [src.title, src.year, page ? `p. ${page}` : null].filter((x) => x != null && x !== "").join(", ");
}

/**
 * L'en-tête « book: » de GregoBase énumère toutes les éditions (« A, 1961,
 * p. 6 & B, 1961, p. 334 & … ») : trop long pour le titre de la partition.
 * On garde le livre d'origine (`book`), à défaut la première édition ; la
 * liste complète reste dans un commentaire.
 */
export function shortenBook(gabc, book = null) {
  const m = /^([ \t]*book[ \t]*:[ \t]*)([^\n;]*);[ \t]*$/m.exec(gabc);
  if (!m) return gabc;
  const all = m[2].split(/\s+&\s+/).map((x) => x.trim()).filter(Boolean);
  if (all.length < 2 && !book) return gabc;
  const line = `${m[1]}${book || all[0]};` + (all.length > 1 ? `\n% book (GregoBase): ${m[2].trim()}` : "");
  return gabc.slice(0, m.index) + line + gabc.slice(m.index + m[0].length);
}
