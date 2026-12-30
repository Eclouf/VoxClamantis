// gregobase-ui.js — fenêtre « GregoBase » : recherche de pièces, import
// d'une messe ou d'un office entier (ordre des pages d'un livre), et
// recueil des pièces importées (liste déroulante au-dessus de la partition).
//
// Le recueil est gardé dans localStorage ; la pièce ouverte depuis le
// recueil y est réenregistrée à chaque modification (noteEdit).
import {
  GB_SITE, loadCatalog, loadSource, loadChantDetail, listSources, sourceLabel, usageLabel,
  searchChants, groupSourceEntries, fetchChantGabc, chantUrl, normText, shortenBook, bookRef,
} from "./gregobase.js";

const $ = (id) => document.getElementById(id);
const COLL_KEY = "vc-recueil";
const OPTS_KEY = "vc-gb-options";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const ui = {
  cat: null,
  loading: null,
  tab: "search",
  selection: new Map(),     // chant id → { chant, page, source }
  detailId: null,
  bookId: null,
  groups: [],               // blocs du livre affiché
  groupsOf: null,           // src.entries dont les blocs ont été calculés
  searchSeq: 0,             // dernière recherche lancée (réponses dans le désordre)
  coll: loadCollection(),   // recueil
  hooks: { openGabc: () => {}, log: () => {} },
  saveTimer: 0,
};

/* ================= Recueil ================= */

function loadCollection() {
  try {
    const c = JSON.parse(localStorage.getItem(COLL_KEY) || "null");
    if (c && Array.isArray(c.blocks)) return { blocks: c.blocks, current: null };
  } catch { /* illisible : recueil vide */ }
  return { blocks: [], current: null };
}

function saveCollection() {
  try {
    localStorage.setItem(COLL_KEY, JSON.stringify({ blocks: ui.coll.blocks }));
    return true;
  } catch {
    ui.hooks.log({ kind: "warn", title: "Recueil non enregistré",
      metaHTML: "Le stockage local du navigateur est plein : retirez des pièces du recueil." });
    return false;
  }
}

function itemLabel(it) {
  return [it.page ? `p. ${it.page}` : null, usageLabel(it.usage), it.incipit].filter(Boolean).join(" · ");
}

/** Liste déroulante « Recueil » au-dessus de la partition. */
function refreshCollectionSelect() {
  const sel = $("collection");
  if (!sel) return;
  sel.innerHTML = '<option value="">Recueil…</option>';
  ui.coll.blocks.forEach((b, bi) => {
    const og = document.createElement("optgroup");
    og.label = b.title + (b.source ? ` — ${b.source}` : "");
    b.items.forEach((it, ii) => {
      const o = document.createElement("option");
      o.value = `${bi}:${ii}`;
      o.textContent = itemLabel(it);
      og.appendChild(o);
    });
    sel.appendChild(og);
  });
  const cur = ui.coll.current;
  sel.value = cur ? `${cur.b}:${cur.i}` : "";
  const n = ui.coll.blocks.reduce((s, b) => s + b.items.length, 0);
  if ($("gb-coll-count")) $("gb-coll-count").textContent = n ? `(${n})` : "";
  $("collection-nav").hidden = !ui.coll.blocks.length;
  // position dans le recueil : « 2 / 5 »
  let k = 0, pos = 0;
  ui.coll.blocks.forEach((bl, b) => bl.items.forEach((_, i) => { k++; if (cur && cur.b === b && cur.i === i) pos = k; }));
  $("coll-pos").textContent = pos ? `${pos} / ${n}` : `${n} pièce${n > 1 ? "s" : ""}`;
}

function openCollectionItem(b, i) {
  const block = ui.coll.blocks[b];
  const it = block && block.items[i];
  if (!it) return;
  ui.coll.current = { b, i };
  refreshCollectionSelect();
  ui.hooks.openGabc(it.gabc, { fromCollection: true, title: it.incipit });
}

/** Pièce précédente / suivante du recueil (dir = ±1), d'un bloc à l'autre. */
function stepCollection(dir) {
  const flat = [];
  ui.coll.blocks.forEach((bl, b) => bl.items.forEach((_, i) => flat.push({ b, i })));
  if (!flat.length) return;
  const cur = ui.coll.current;
  let k = cur ? flat.findIndex((x) => x.b === cur.b && x.i === cur.i) : -1;
  k = k < 0 ? (dir > 0 ? 0 : flat.length - 1) : Math.max(0, Math.min(flat.length - 1, k + dir));
  openCollectionItem(flat[k].b, flat[k].i);
}

/* ================= Options d'import ================= */

function loadOptions() {
  let o = {};
  try { o = JSON.parse(localStorage.getItem(OPTS_KEY) || "{}"); } catch { o = {}; }
  return { rhythm: o.rhythm ?? "", ij: o.ij ?? "", ae: o.ae ?? "", nonabc: o.nonabc ?? true };
}
function readOptions() {
  const o = { rhythm: $("gb-opt-rhythm").value, ij: $("gb-opt-ij").value, ae: $("gb-opt-ae").value,
    nonabc: $("gb-opt-nabc").checked };
  try { localStorage.setItem(OPTS_KEY, JSON.stringify(o)); } catch { /* sans importance */ }
  return o;
}
function apiOptions() {
  const o = readOptions();
  return [o.rhythm, o.ij, o.ae, o.nonabc ? "nonabc" : ""].filter(Boolean);
}

/* ================= Catalogue ================= */

function setStatus(text, kind = "") {
  const el = $("gb-status");
  el.textContent = text;
  el.className = `gb-status ${kind}`;
}

function catalogSummary() {
  const c = ui.cat;
  const at = c.fetchedAt ? new Date(c.fetchedAt) : null;
  const when = at ? at.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" }) : "?";
  return `${c.chants.length.toLocaleString("fr-FR")} pièces · index du ${when}`;
}

async function ensureCatalog(force = false) {
  if (ui.cat && !force) return ui.cat;
  if (ui.loading && !force) return ui.loading;
  $("gb-refresh").disabled = true;
  ui.loading = (async () => {
    try {
      const cat = await loadCatalog({ force, onProgress: (t) => setStatus(t, "busy") });
      ui.cat = cat;
      fillFilters();
      setStatus(catalogSummary());
      runSearch();
      if (ui.tab === "book") showBook();
      return cat;
    } catch (err) {
      setStatus(`catalogue indisponible : ${err && err.message ? err.message : err}`, "error");
      $("gb-results").innerHTML = '<p class="gb-empty">Impossible de charger le catalogue de GregoBase. ' +
        'Vérifiez la connexion puis cliquez sur « Actualiser ».</p>';
      throw err;
    } finally {
      ui.loading = null;
      $("gb-refresh").disabled = false;
    }
  })();
  return ui.loading;
}

function fillFilters() {
  const cat = ui.cat;
  const usageSel = $("gb-usage");
  const keepU = usageSel.value;
  usageSel.innerHTML = '<option value="">Tous les types</option>';
  const counts = new Map();
  for (const c of cat.chants) counts.set(c.usage, (counts.get(c.usage) || 0) + 1);
  const codes = [...counts.keys()].filter(Boolean)
    .sort((a, b) => usageLabel(a).localeCompare(usageLabel(b), "fr"));
  for (const u of codes) {
    const o = document.createElement("option");
    o.value = u;
    o.textContent = `${usageLabel(u)} (${counts.get(u)})`;
    usageSel.appendChild(o);
  }
  usageSel.value = keepU;

  const srcs = listSources(cat);
  for (const id of ["gb-source", "gb-book"]) {
    const sel = $(id);
    const keep = sel.value;
    sel.innerHTML = id === "gb-source" ? '<option value="">Tous les livres</option>' : "";
    for (const s of srcs) {
      const o = document.createElement("option");
      o.value = s.id;
      o.textContent = `${sourceLabel(s)}${s.count != null ? ` (${s.count})` : ""}`;
      sel.appendChild(o);
    }
    if (keep) sel.value = keep;
  }
  if (!$("gb-book").value || !cat.sources.has(Number($("gb-book").value))) {
    // par défaut : le Liber Usualis s'il est là, sinon le plus fourni
    const lu = srcs.find((s) => /Liber Usualis/i.test(s.title));
    const best = lu || [...srcs].sort((a, b) => (b.count || 0) - (a.count || 0))[0];
    if (best) $("gb-book").value = best.id;
  }
}

/* ================= Rendu des listes ================= */

function chantRow(c, { page = null, extra = "", same = false } = {}) {
  const checked = ui.selection.has(c.id) ? " checked" : "";
  const active = ui.detailId === c.id ? " active" : "";
  // « same » : autre édition de la pièce de la ligne précédente (même
  // incipit, même type) — rattachée visuellement à la première
  const cls = `gb-row${active}${same ? " gb-same" : ""}`;
  return `<div class="${cls}" data-id="${c.id}" data-page="${esc(page ?? "")}"` +
    (same ? ` title="Autre édition de « ${esc(c.incipit)} » : ${esc(c.version || "source inconnue")}"` : "") + `>` +
    `<input type="checkbox" class="gb-check" aria-label="Sélectionner ${esc(c.incipit)}"${checked}>` +
    (page !== null ? `<span class="gb-page">${esc(page)}</span>` : "") +
    `<span class="gb-usage u-${esc(c.usage)}">${esc(usageLabel(c.usage))}</span>` +
    `<span class="gb-incipit">${esc(c.incipit)}${extra}</span>` +
    `<span class="gb-mode">${c.mode ? "mode " + esc(c.mode) : ""}</span>` +
    (page === null ? `<span class="gb-srcs">${esc(c.version)}</span>` : "") +
    `</div>`;
}

/** Même pièce dans une autre édition : même incipit et même type. */
function sameChant(a, b) {
  return a.norm === b.norm && a.usage === b.usage && !!a.norm;
}

async function runSearch() {
  if (!ui.cat) return;
  const seq = ++ui.searchSeq;
  const box = $("gb-results");
  let inSource = null;
  const srcId = Number($("gb-source").value);
  if (srcId) {
    try {
      if (!(ui.cat.sources.get(srcId) || {}).ids) setStatus("lecture du livre…", "busy");
      inSource = (await loadSource(ui.cat, srcId)).ids;
      setStatus(catalogSummary());
    } catch (err) {
      setStatus(`livre indisponible : ${err && err.message ? err.message : err}`, "error");
      return;
    }
    if (seq !== ui.searchSeq) return;
  }
  const { total, items } = searchChants(ui.cat, {
    query: $("gb-q").value, usage: $("gb-usage").value, mode: $("gb-mode").value,
    inSource, language: $("gb-lang").value, limit: 300,
  });
  if (!total) {
    box.innerHTML = '<p class="gb-empty">Aucune pièce ne correspond. Les mots de l\'incipit peuvent être ' +
      'tapés sans accents et dans le désordre (« natus puer »).</p>';
    return;
  }
  box.innerHTML =
    `<p class="gb-count">${total.toLocaleString("fr-FR")} pièce${total > 1 ? "s" : ""}` +
    (total > items.length ? ` — ${items.length} premières affichées, précisez la recherche` : "") + `</p>` +
    items.map((c, i) => chantRow(c, { same: i > 0 && sameChant(items[i - 1], c) })).join("");
}

/* ----- Livre : messes et offices ----- */

const KIND_LABEL = { mass: "Messe", office: "Office", ordinary: "Ordinaire", other: "Pièces" };

async function showBook(focus = null) {
  if (!ui.cat) return;
  const id = Number($("gb-book").value);
  const box = $("gb-groups");
  if (!id) { box.innerHTML = ""; return; }
  let src = ui.cat.sources.get(id);
  if (!src || !src.entries) {
    box.innerHTML = '<p class="gb-empty">Lecture du livre…</p>';
    setStatus("lecture du livre…", "busy");
    try {
      src = await loadSource(ui.cat, id);
      setStatus(catalogSummary());
    } catch (err) {
      setStatus(`livre indisponible : ${err && err.message ? err.message : err}`, "error");
      box.innerHTML = '<p class="gb-empty">Impossible de lire ce livre sur GregoBase.</p>';
      return;
    }
    if (Number($("gb-book").value) !== id) return;   // autre livre choisi entre-temps
  }
  if (ui.bookId !== id || ui.groupsOf !== src.entries) {
    ui.bookId = id;
    ui.groupsOf = src.entries;
    ui.groups = groupSourceEntries(src.entries);
  }
  const kind = $("gb-kind").value;
  const q = normText($("gb-book-q").value);
  const words = q ? q.split(" ") : [];
  const match = (c) => words.every((w) => c.norm.split(" ").some((t) => t.startsWith(w)));
  let html = "";
  let lastSection = null;
  let shown = 0;
  ui.groups.forEach((g, gi) => {
    if (kind && g.kind !== kind) return;
    const hits = words.length ? g.entries.filter((e) => match(e.chant)) : [];
    if (words.length && !hits.length) return;
    const isFocus = focus && g.entries.some((e) => e.chant.id === focus);
    if (g.sectionLabel && g.sectionLabel !== lastSection) {
      html += `<h4 class="gb-section">${esc(g.sectionLabel)}</h4>`;
    }
    lastSection = g.sectionLabel;
    shown++;
    const open = isFocus || (words.length && hits.length);
    html += `<details class="gb-group k-${g.kind}" data-g="${gi}"${open ? " open" : ""}>` +
      `<summary><input type="checkbox" class="gb-gcheck" aria-label="Sélectionner tout le bloc">` +
      `<span class="gb-gkind">${KIND_LABEL[g.kind]}</span>` +
      `<span class="gb-gtitle">${esc(g.title.replace(/^[^·]+·\s*/, ""))}</span>` +
      `<span class="gb-gsub">${esc(g.subtitle)}</span>` +
      `<button type="button" class="set-btn gb-gimport" title="Importer toutes les pièces cochées de ce bloc (toutes si aucune n'est cochée) dans le recueil">Importer le bloc</button>` +
      `</summary><div class="gb-gbody">${open ? groupRows(g) : ""}</div></details>`;
  });
  box.innerHTML = shown ? html : '<p class="gb-empty">Aucun bloc ne correspond.</p>';
  syncGroupChecks();
  if (focus) {
    const row = box.querySelector(`.gb-row[data-id="${focus}"]`);
    if (row) row.scrollIntoView({ block: "center" });
  }
}

function groupRows(g) {
  return g.entries.map((e) => chantRow(e.chant, { page: e.page })).join("");
}

function syncGroupChecks() {
  for (const d of $("gb-groups").querySelectorAll(".gb-group")) {
    const g = ui.groups[Number(d.dataset.g)];
    const n = g.entries.filter((e) => ui.selection.has(e.chant.id)).length;
    const cb = d.querySelector(".gb-gcheck");
    cb.checked = n === g.entries.length;
    cb.indeterminate = n > 0 && n < g.entries.length;
  }
}

/* ----- Recueil ----- */

function showCollection() {
  const box = $("gb-collection");
  if (!ui.coll.blocks.length) {
    box.innerHTML = '<p class="gb-empty">Le recueil est vide. Importez une pièce, une messe ou un office : ' +
      'les pièces apparaissent ici et dans la liste « Recueil » au-dessus de la partition.</p>';
    return;
  }
  const cur = ui.coll.current;
  box.innerHTML = ui.coll.blocks.map((b, bi) =>
    `<section class="gb-cblock" data-b="${bi}"><header>` +
    `<strong>${esc(b.title)}</strong><span class="gb-gsub">${esc([b.source, b.subtitle].filter(Boolean).join(" · "))}</span>` +
    `<span class="spacer"></span>` +
    `<button type="button" class="set-btn gb-cdel" title="Retirer ce bloc du recueil">Retirer</button></header>` +
    b.items.map((it, ii) =>
      `<div class="gb-crow${cur && cur.b === bi && cur.i === ii ? " active" : ""}" data-i="${ii}">` +
      `<button type="button" class="gb-copen" title="Ouvrir dans l'éditeur">${esc(itemLabel(it))}${it.mode ? ` <span class="gb-mode">mode ${esc(it.mode)}</span>` : ""}</button>` +
      `<a class="gb-ext" href="${GB_SITE}/chant/${it.chant}" target="_blank" rel="noopener" title="Voir sur GregoBase">↗</a>` +
      `<button type="button" class="gb-cidel" title="Retirer cette pièce" aria-label="Retirer">×</button></div>`).join("") +
    `</section>`).join("") +
    `<p class="gb-foot-note"><button type="button" class="set-btn" id="gb-cclear">Vider le recueil</button> ` +
    `Les modifications faites dans l'éditeur sont enregistrées dans le recueil.</p>`;
}

/* ================= Détail d'une pièce ================= */

function showDetail(id) {
  const c = ui.cat && ui.cat.byId.get(id);
  ui.detailId = id;
  for (const r of document.querySelectorAll(".gb-row.active")) r.classList.remove("active");
  for (const r of document.querySelectorAll(`.gb-row[data-id="${id}"]`)) r.classList.add("active");
  if (!c) { $("gb-detail").innerHTML = '<p class="gb-empty">Choisissez une pièce.</p>'; return; }
  renderDetail(c);
  if (!c.detail) {
    loadChantDetail(c)
      .then(() => { if (ui.detailId === c.id) renderDetail(c); })
      .catch((err) => {
        if (ui.detailId !== c.id) return;
        const ul = $("gb-detail").querySelector(".gb-srclist");
        if (ul) ul.innerHTML = `<li>détail indisponible : ${esc(err && err.message ? err.message : err)}</li>`;
      });
  }
}

function renderDetail(c) {
  const box = $("gb-detail");
  const d = c.detail;
  const meta = [usageLabel(c.usage), c.mode ? `mode ${c.mode}${d && d.modeVar ? " " + d.modeVar : ""}` : null,
    c.version ? `version ${c.version}` : null].filter(Boolean).join(" · ");
  const srcs = !d ? '<li class="gb-loading">lecture des sources…</li>' : d.sources.length ? d.sources.map((s) =>
    `<li><span>${esc(s.title)}${s.year ? ` (${s.year})` : ""}${s.page ? `, p. ${esc(s.page)}` : ""}</span>` +
    `<button type="button" class="set-btn gb-goto" data-src="${s.id}" title="Afficher la messe ou l'office de cette pièce dans ce livre">Messe / office</button></li>`).join("")
    : "<li>aucune source indiquée</li>";
  const blocked = d && (d.copyrighted || c.elements === 0);
  const multi = blocked ? `<p class="gb-note">Partition sous droits ou absente : GregoBase ne la diffuse pas.</p>`
    : c.elements > 1 ? `<p class="gb-note">Pièce en ${c.elements} parties : elles sont importées à la suite.</p>` : "";
  box.innerHTML =
    `<h3>${esc(c.incipit)}</h3><p class="gb-meta">${esc(meta)}</p>` +
    `<div class="gb-preview"><img alt="Partition de ${esc(c.incipit)} (rendu GregoBase)" loading="lazy" ` +
    `src="${GB_SITE}/chant/${c.id}/png"></div>` +
    `<div class="gb-dactions">` +
    `<button type="button" class="tool primary" id="gb-open-one"${blocked ? " disabled" : ""}>Ouvrir dans l'éditeur</button>` +
    `<button type="button" class="set-btn" id="gb-toggle-one">${ui.selection.has(c.id) ? "Retirer de la sélection" : "Ajouter à la sélection"}</button>` +
    `</div>${multi}` +
    `<h4>Sources</h4><ul class="gb-srclist">${srcs}</ul>` +
    (c.tags && c.tags.length ? `<h4>Étiquettes</h4><p class="gb-tags">${c.tags.map((t) => `<span>${esc(t)}</span>`).join("")}</p>` : "") +
    `<p class="gb-meta">${d && d.transcriber ? `Transcription : ${esc(d.transcriber)} · ` : ""}` +
    `<a href="${chantUrl(c)}" target="_blank" rel="noopener">GregoBase n° ${c.id} ↗</a></p>`;
  const img = box.querySelector("img");
  img.addEventListener("error", () => { img.closest(".gb-preview").innerHTML = '<p class="gb-empty">aperçu indisponible</p>'; });
}

/* ================= Sélection ================= */

function setSelected(chant, on, page = null, book = null) {
  if (on) ui.selection.set(chant.id, { chant, page, book });
  else ui.selection.delete(chant.id);
  for (const cb of document.querySelectorAll(`.gb-row[data-id="${chant.id}"] .gb-check`)) cb.checked = on;
  if (ui.detailId === chant.id && $("gb-toggle-one")) {
    $("gb-toggle-one").textContent = on ? "Retirer de la sélection" : "Ajouter à la sélection";
  }
  updateSelCount();
}

function updateSelCount() {
  const n = ui.selection.size;
  $("gb-selcount").textContent = n ? `${n} pièce${n > 1 ? "s" : ""} sélectionnée${n > 1 ? "s" : ""}` : "aucune sélection";
  $("gb-import").disabled = !n;
  $("gb-clear-sel").disabled = !n;
}

/* ================= Import ================= */

/** Télécharge le GABC de pièces (4 à la fois) ; renvoie les réussies. */
async function fetchAll(list) {
  const options = apiOptions();
  const out = new Array(list.length);
  const errors = [];
  let next = 0, done = 0;
  const worker = async () => {
    while (next < list.length) {
      const k = next++;
      const { chant } = list[k];
      try {
        out[k] = shortenBook(await fetchChantGabc(chant, { options }), list[k].book || null);
      } catch (err) {
        errors.push(`${chant.incipit} : ${err && err.message ? err.message : err}`);
      }
      done++;
      setStatus(`import… ${done} / ${list.length}`, "busy");
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, list.length) }, worker));
  return { gabcs: out, errors };
}

async function importBlock(list, { title, subtitle = "", source = "" }) {
  if (!list.length) return;
  $("gb-import").disabled = true;
  try {
    const { gabcs, errors } = await fetchAll(list);
    const items = [];
    list.forEach((x, k) => {
      if (!gabcs[k]) return;
      items.push({ chant: x.chant.id, incipit: x.chant.incipit, usage: x.chant.usage, mode: x.chant.mode,
        page: x.page || "", gabc: gabcs[k] });
    });
    if (!items.length) throw new Error(errors[0] || "aucune pièce reçue");
    ui.coll.blocks.push({ title, subtitle, source, at: new Date().toISOString(), items });
    saveCollection();
    const b = ui.coll.blocks.length - 1;
    setStatus(catalogSummary());
    ui.hooks.log({
      kind: errors.length ? "warn" : "ok",
      title: `GregoBase : ${items.length} pièce${items.length > 1 ? "s" : ""} importée${items.length > 1 ? "s" : ""}`,
      metaHTML: `<b>${esc(title)}</b>${source ? ` — ${esc(source)}` : ""}<br>Liste « Recueil » au-dessus de la partition, ` +
        `ou ◀ ▶ pour passer d'une pièce à l'autre.`,
      warnings: errors,
    });
    for (const x of list) ui.selection.delete(x.chant.id);
    updateSelCount();
    $("gb-dialog").close();
    openCollectionItem(b, 0);
  } catch (err) {
    setStatus(`import impossible : ${err && err.message ? err.message : err}`, "error");
  } finally {
    updateSelCount();
  }
}

async function openOne(chant) {
  setStatus("téléchargement de la pièce…", "busy");
  try {
    const gabc = shortenBook(await fetchChantGabc(chant, { options: apiOptions() }));
    setStatus(catalogSummary());
    $("gb-dialog").close();
    ui.coll.current = null;
    refreshCollectionSelect();
    ui.hooks.openGabc(gabc, { fromCollection: false, title: chant.incipit });
    ui.hooks.log({ kind: "ok", title: "GregoBase : pièce ouverte",
      metaHTML: `<b>${esc(chant.incipit)}</b> — ${esc(usageLabel(chant.usage))}` +
        `${chant.mode ? `, mode ${esc(chant.mode)}` : ""} · <a href="${chantUrl(chant)}" target="_blank" rel="noopener">n° ${chant.id}</a>` });
  } catch (err) {
    setStatus(`pièce indisponible : ${err && err.message ? err.message : err}`, "error");
  }
}

function importSelection() {
  const list = [...ui.selection.values()];
  if (!list.length) return;
  // une sélection qui est exactement un bloc du livre affiché garde son titre
  const ids = new Set(list.map((x) => x.chant.id));
  const g = ui.groups.find((gr) => gr.entries.length === ids.size && gr.entries.every((e) => ids.has(e.chant.id)));
  const src = ui.cat.sources.get(ui.bookId);
  if (g) {
    return importBlock(g.entries.map((e) => ({ chant: e.chant, page: e.page, book: src ? bookRef(src, e.page) : null })),
      { title: g.title, subtitle: g.subtitle, source: src ? sourceLabel(src) : "" });
  }
  const when = new Date().toLocaleDateString("fr-FR", { day: "numeric", month: "long" });
  return importBlock(list, { title: `Sélection du ${when}`, subtitle: `${list.length} pièce${list.length > 1 ? "s" : ""}` });
}

/* ================= Onglets et événements ================= */

function showTab(tab) {
  ui.tab = tab;
  for (const b of document.querySelectorAll("[data-gbtab]")) {
    const on = b.dataset.gbtab === tab;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", String(on));
  }
  for (const p of document.querySelectorAll("[data-gbpane]")) p.hidden = p.dataset.gbpane !== tab;
  if (tab === "book") showBook();
  if (tab === "collection") showCollection();
}

function gotoBook(chantId, srcId) {
  $("gb-book").value = String(srcId);
  $("gb-book-q").value = "";
  $("gb-kind").value = "";
  showTab("book");
  showBook(chantId);
}

function rowChant(row) {
  return ui.cat && ui.cat.byId.get(Number(row.dataset.id));
}

function bindLists() {
  // lignes de pièces (recherche et livre) : case = sélection, clic = détail
  const onRowClick = (e) => {
    const row = e.target.closest(".gb-row");
    if (!row) return;
    const c = rowChant(row);
    if (!c) return;
    if (e.target.classList.contains("gb-check")) {
      const src = ui.tab === "book" && ui.cat.sources.get(ui.bookId);
      const page = row.dataset.page || null;
      setSelected(c, e.target.checked, page, src && page ? bookRef(src, page) : null);
      syncGroupChecks();
      return;
    }
    showDetail(c.id);
  };
  $("gb-results").addEventListener("click", onRowClick);
  $("gb-groups").addEventListener("click", (e) => {
    const det = e.target.closest(".gb-group");
    if (!det) return;
    const g = ui.groups[Number(det.dataset.g)];
    const src = ui.cat.sources.get(ui.bookId);
    if (e.target.classList.contains("gb-gcheck")) {
      // la case du bloc ne doit pas replier / déplier le bloc
      const on = e.target.checked;
      for (const en of g.entries) setSelected(en.chant, on, en.page, src ? bookRef(src, en.page) : null);
      syncGroupChecks();
      return;
    }
    if (e.target.classList.contains("gb-gimport")) {
      e.preventDefault();
      const picked = g.entries.filter((en) => ui.selection.has(en.chant.id));
      const list = (picked.length ? picked : g.entries)
        .map((en) => ({ chant: en.chant, page: en.page, book: src ? bookRef(src, en.page) : null }));
      importBlock(list, { title: g.title, subtitle: picked.length && picked.length < g.entries.length
        ? `${g.subtitle} · ${picked.length} cochée${picked.length > 1 ? "s" : ""}` : g.subtitle,
      source: src ? sourceLabel(src) : "" });
      return;
    }
    onRowClick(e);
  });
  // contenu d'un bloc construit à la première ouverture
  $("gb-groups").addEventListener("toggle", (e) => {
    const det = e.target;
    if (!det.classList || !det.classList.contains("gb-group") || !det.open) return;
    const body = det.querySelector(".gb-gbody");
    if (!body.childElementCount) body.innerHTML = groupRows(ui.groups[Number(det.dataset.g)]);
  }, true);

  $("gb-detail").addEventListener("click", (e) => {
    const c = ui.cat && ui.cat.byId.get(ui.detailId);
    if (!c) return;
    if (e.target.id === "gb-open-one") openOne(c);
    else if (e.target.id === "gb-toggle-one") { setSelected(c, !ui.selection.has(c.id)); syncGroupChecks(); }
    else if (e.target.classList.contains("gb-goto")) gotoBook(c.id, Number(e.target.dataset.src));
  });

  $("gb-collection").addEventListener("click", (e) => {
    if (e.target.id === "gb-cclear") {
      if (!confirm("Vider tout le recueil ?")) return;
      ui.coll.blocks = [];
      ui.coll.current = null;
    } else {
      const sec = e.target.closest(".gb-cblock");
      if (!sec) return;
      const b = Number(sec.dataset.b);
      const row = e.target.closest(".gb-crow");
      const i = row ? Number(row.dataset.i) : -1;
      if (e.target.closest(".gb-copen")) {
        $("gb-dialog").close();
        openCollectionItem(b, i);
        return;
      }
      if (e.target.classList.contains("gb-cdel")) ui.coll.blocks.splice(b, 1);
      else if (e.target.classList.contains("gb-cidel")) {
        ui.coll.blocks[b].items.splice(i, 1);
        if (!ui.coll.blocks[b].items.length) ui.coll.blocks.splice(b, 1);
      } else return;
      ui.coll.current = null;
    }
    saveCollection();
    refreshCollectionSelect();
    showCollection();
  });
}

let searchTimer = 0;
function bindDialog() {
  for (const b of document.querySelectorAll("[data-gbtab]")) b.addEventListener("click", () => showTab(b.dataset.gbtab));
  $("gb-q").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 150); });
  for (const id of ["gb-usage", "gb-mode", "gb-source", "gb-lang"]) $(id).addEventListener("change", runSearch);
  $("gb-book").addEventListener("change", () => showBook());
  $("gb-kind").addEventListener("change", () => showBook());
  let bookTimer = 0;
  $("gb-book-q").addEventListener("input", () => { clearTimeout(bookTimer); bookTimer = setTimeout(() => showBook(), 200); });
  $("gb-refresh").addEventListener("click", () => { ui.bookId = null; ensureCatalog(true).catch(() => {}); });
  $("gb-close").addEventListener("click", () => $("gb-dialog").close());
  $("gb-import").addEventListener("click", importSelection);
  $("gb-clear-sel").addEventListener("click", () => {
    for (const { chant } of [...ui.selection.values()]) setSelected(chant, false);
    syncGroupChecks();
  });
  // clic sur le fond (hors de la fenêtre) : fermer
  $("gb-dialog").addEventListener("click", (e) => { if (e.target === $("gb-dialog")) $("gb-dialog").close(); });
  const o = loadOptions();
  $("gb-opt-rhythm").value = o.rhythm;
  $("gb-opt-ij").value = o.ij;
  $("gb-opt-ae").value = o.ae;
  $("gb-opt-nabc").checked = o.nonabc;
  for (const id of ["gb-opt-rhythm", "gb-opt-ij", "gb-opt-ae", "gb-opt-nabc"]) $(id).addEventListener("change", readOptions);
  bindLists();
  updateSelCount();
}

function openDialog(tab = null) {
  const dlg = $("gb-dialog");
  if (!dlg.open) dlg.showModal();
  if (tab) showTab(tab);
  if (!ui.cat) ensureCatalog().catch(() => {});
  else setStatus(catalogSummary());
  if (ui.tab === "search") setTimeout(() => $("gb-q").focus(), 0);
}

/* ================= Point d'entrée ================= */

/**
 * hooks.openGabc(texte, { fromCollection, title }) : charge un GABC dans
 * l'éditeur et le rend. hooks.log(entrée) : journal de la zone de sortie.
 */
export function initGregoBase(hooks) {
  Object.assign(ui.hooks, hooks);
  bindDialog();
  $("btn-gregobase").addEventListener("click", () => openDialog());
  $("collection").addEventListener("change", (e) => {
    const v = e.target.value;
    if (!v) return;
    const [b, i] = v.split(":").map(Number);
    openCollectionItem(b, i);
  });
  if ($("coll-prev")) $("coll-prev").addEventListener("click", () => stepCollection(-1));
  if ($("coll-next")) $("coll-next").addEventListener("click", () => stepCollection(1));
  if ($("coll-manage")) $("coll-manage").addEventListener("click", () => openDialog("collection"));
  refreshCollectionSelect();
}

/** À appeler à chaque saisie : la pièce du recueil ouverte suit les modifications. */
export function noteEdit(text) {
  const cur = ui.coll.current;
  if (!cur) return;
  const it = ui.coll.blocks[cur.b] && ui.coll.blocks[cur.b].items[cur.i];
  if (!it) return;
  it.gabc = text;
  clearTimeout(ui.saveTimer);
  ui.saveTimer = setTimeout(saveCollection, 800);
}

/** Le document de l'éditeur ne vient plus du recueil (exemple, fichier, nouveau). */
export function detachCollection() {
  if (!ui.coll.current) return;
  ui.coll.current = null;
  refreshCollectionSelect();
}
