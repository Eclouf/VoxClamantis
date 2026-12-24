// test-gregobase.mjs — catalogue GregoBase : pages, recherche, messes et
// offices reconstitués d'après l'ordre d'un livre (réponses de l'API
// synthétiques, sans réseau).   node tools/test-gregobase.mjs
import assert from "node:assert/strict";
import { test, finish } from "./harness.mjs";
import { normText, pageKey, buildCatalog, attachSource, attachChantDetail, searchChants, groupSourceEntries,
  listSources, shortenBook, bookRef } from "../js/gregobase.js";

// pièces au format de l'API (https://gregobase.net/api/), avec leur page
let nextId = 1;
const LU = { id: 3, title: "The Liber Usualis", editor: "Solesmes", year: 1961 };
const GR = { id: 2, title: "Graduale Romanum", editor: "Solesmes", year: 1961 };
function chant(incipit, usage, page, sequence = 1, { mode = "1", tags = [], src = LU, extra = {} } = {}) {
  return { id: nextId++, incipit, usage, mode, version: "Solesmes", languages: ["la"], duplicate_of: null,
    page, sequence, src: src.id, tags, ...extra };
}
const all = [
    chant("Kyrie IV", "ky", "25", 2, { tags: ["Kyrie", "Ordinarium IV"] }),
    chant("Gloria IV", "ky", "26", 1, { tags: ["Gloria", "Ordinarium IV"] }),
    chant("Kyrie XII", "ky", "48", 1),
    chant("Agnus XII", "ky", "50", 1),
    chant("Ad te levavi", "in", "318"),
    chant("Universi", "gr", "319"),
    chant("Ostende nobis", "al", "320"),
    chant("Ad te Domine", "of", "320", 2),
    chant("Dominus dabit", "co", "321"),
    chant("In illa die", "an", "323"),
    chant("Jucundare filia Sion", "an", "323", 2),
    chant("Creator alme siderum", "hy", "324"),
    chant("Spiritus Sanctus in te", "an", "325"),
    chant("Ne timeas Maria", "an", "326"),     // heure suivante
    chant("Populus Sion", "in", "327"),
    chant("Gaudete", "in", "334", 1, { src: GR }),
    chant("Asperges me", "an", "1*", 1, { src: GR }),
    chant("Statuit", "in", "[3]", 1, { src: GR }),
    chant("Puer natus est", "in", "408"),
    chant("Doublon", "in", "409", 1, { extra: { duplicate_of: 1 } }),
];
// /api/chants (sans la page) et /api/sources/{id} (avec la page)
const summary = (c) => ({ id: c.id, incipit: c.incipit, usage: c.usage, mode: c.mode, version: c.version,
  languages: c.languages, duplicate_of: c.duplicate_of });
const sourceDetail = (src) => ({ ...src, chants: all.filter((c) => c.src === src.id)
  .map((c) => ({ ...summary(c), page: c.page, sequence: c.sequence })) });

await test("normText : accents, ligatures, j/i, ponctuation", () => {
  assert.equal(normText("Cælórum, Jesu!"), "caelorum iesu");
  assert.equal(normText("  Ave   María… "), "ave maria");
});

await test("pageKey : sections et suffixes dans l'ordre du livre", () => {
  const pages = ["12", "[3]", "1*", "487B", "487", "2**", "(5)", "1681.1", "Add3 1"];
  const sorted = [...pages].sort((a, b) => {
    const x = pageKey(a), y = pageKey(b);
    return x.rank - y.rank || x.num - y.num || (x.suffix < y.suffix ? -1 : x.suffix > y.suffix ? 1 : 0);
  });
  assert.deepEqual(sorted, ["[3]", "12", "487", "487B", "1681.1", "1*", "2**", "(5)", "Add3 1"]);
});

const cat = buildCatalog({ sources: [{ ...LU, chants: 19 }, { ...GR, chants: 3 }, { id: 9, title: "Vide", chants: 0 }],
  chants: all.map(summary) });
attachSource(cat, sourceDetail(LU));
attachSource(cat, sourceDetail(GR));
// tags connus par le détail d'une pièce (/api/chants/{id})
for (const c of all.filter((x) => x.tags.length)) {
  attachChantDetail(cat.byId.get(c.id), { tags: c.tags.map((tag, id) => ({ id, tag })), sources: [],
    gabc: { storage: "string", elements: [{ type: "gabc", content: "(c4) A(f)" }] } });
}

await test("catalogue : doublons écartés, livres vides masqués", () => {
  assert.equal(cat.chants.length, all.length - 1);
  assert.ok(!cat.chants.some((c) => c.incipit === "Doublon"));
  assert.ok(!cat.sources.get(3).ids.has(all.find((c) => c.incipit === "Doublon").id));
  assert.deepEqual(listSources(cat).map((s) => s.id).sort(), [2, 3]);
  assert.equal(cat.byId.get(1).elements, 1);
});

await test("recherche : mots dans le désordre, sans accents, filtres", () => {
  assert.deepEqual(searchChants(cat, { query: "natus puer" }).items.map((c) => c.incipit), ["Puer natus est"]);
  assert.deepEqual(searchChants(cat, { query: "iucundare" }).items.map((c) => c.incipit), ["Jucundare filia Sion"]);
  const intr = searchChants(cat, { usage: "in", inSource: cat.sources.get(2).ids }).items.map((c) => c.incipit);
  assert.deepEqual(intr.sort(), ["Gaudete", "Statuit"]);
  // l'incipit qui commence par la requête passe devant
  assert.equal(searchChants(cat, { query: "ad te" }).items[0].incipit, "Ad te Domine");
});

await test("blocs : ordinaires (tags ou incipit), messe, offices (Liber Usualis)", () => {
  const g = groupSourceEntries(cat.sources.get(3).entries);
  const summary = g.map((x) => `${x.kind}:${x.entries.map((e) => e.chant.incipit).join("|")}`);
  assert.deepEqual(summary, [
    "ordinary:Kyrie IV|Gloria IV",
    "ordinary:Kyrie XII|Agnus XII",
    "mass:Ad te levavi|Universi|Ostende nobis|Ad te Domine|Dominus dabit",
    "office:In illa die|Jucundare filia Sion|Creator alme siderum|Spiritus Sanctus in te",
    "office:Ne timeas Maria",
    "mass:Populus Sion",
    "mass:Puer natus est",
  ]);
  assert.equal(g[0].title, "Ordinaire · Messe IV");
  assert.equal(g[2].title, "Messe · Ad te levavi");
  assert.match(g[2].subtitle, /^p\. 318–321 · 5 pièces/);
});

await test("blocs : un changement de section de pages coupe le bloc", () => {
  const g = groupSourceEntries(cat.sources.get(2).entries);
  assert.deepEqual(g.map((x) => x.entries[0].page), ["[3]", "334", "1*"]);
  assert.equal(g[0].sectionLabel, "Pages [ ]");
});

await test("en-tête book: réduit au livre d'origine, liste complète en commentaire", () => {
  const src = "% https://gregobase.net/chant/1225\nname: Gaudete;\n" +
    "book: Graduale Romanum, 1961, p. 6 & The Liber Usualis, 1961, p. 334;\n%%\n(c4) A(f)";
  assert.equal(shortenBook(src, bookRef(LU, "334")),
    "% https://gregobase.net/chant/1225\nname: Gaudete;\nbook: The Liber Usualis, 1961, p. 334;\n" +
    "% book (GregoBase): Graduale Romanum, 1961, p. 6 & The Liber Usualis, 1961, p. 334\n%%\n(c4) A(f)");
  assert.match(shortenBook(src), /^book: Graduale Romanum, 1961, p\. 6;$/m);
  const one = "name: X;\nbook: Liber, 1961, p. 2;\n%%\n(c4)";
  assert.equal(shortenBook(one), one);
});

finish();
