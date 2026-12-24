// test-split.mjs — césure hyphen-la et séparation paroles / notes du GABC.
//   node tools/test-split.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test, finish } from "./harness.mjs";
import { compilePatterns, setHyphenPatterns, syllabify } from "../js/hyphen-la.js";
import { splitGabc, joinGabc } from "../js/gabc-split.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pats = compilePatterns(readFileSync(join(root, "vendor/hyphen-la/hyph.la.liturgical.txt"), "utf8"));
setHyphenPatterns(pats);

await test("hyphen-la : césure liturgique (réglage chant 1/1)", () => {
  const cut = (w) => syllabify(pats, w).join("-");
  assert.equal(cut("Hódie"), "Hó-di-e");
  assert.equal(cut("cælórum"), "cæ-ló-rum");
  assert.equal(cut("eléison"), "e-lé-i-son");
  assert.equal(cut("Allelúia"), "Al-le-lú-ia");
  assert.equal(cut("sanguinem"), "san-gui-nem");
  assert.equal(cut("qui"), "qui");
  assert.equal(cut("est"), "est");
});

await test("séparation : table des positions (repère de lecture)", () => {
  const src = readFileSync(join(root, "re1.gabc"), "utf8");
  const body = src.slice(/^%%[ \t]*\r?\n/m.exec(src).index + src.match(/^%%[ \t]*\r?\n/m)[0].length);
  for (const syllables of [true, false]) {
    const r = splitGabc(src, { syllables });
    assert.ok(r.map.notes.length > 50 && r.map.lyrics.length > 50, "table remplie");
    for (const sg of r.map.notes) {
      assert.equal(r.notes.substr(sg.to, sg.len), body.substr(sg.from, sg.len), "groupe reporté");
    }
    for (const sg of r.map.lyrics) {
      assert.equal(r.lyrics.substr(sg.to, sg.len).replace(/ /g, " "), body.substr(sg.from, sg.len), "syllabe reportée");
    }
  }
});

await test("séparation : aller-retour exact sur les pièces du dépôt", () => {
  for (const f of ["re1.gabc"]) {
    const src = readFileSync(join(root, f), "utf8");
    const r = splitGabc(src);
    assert.ok(r.exact, `${f} : refonte identique`);
    assert.equal(joinGabc(r.lyrics, r.notes, r.known), src);
    assert.ok(r.lyrics.trimStart().startsWith("Hó-di-e <clear>* no-bis"), "paroles lisibles");
    // la ligne n des paroles fait face à la ligne n du volet notes
    const L = r.lyrics.split("\n"), N = r.notes.split("\n");
    L.forEach((line, i) => {
      if (line.trim()) assert.ok(N[i + r.firstLine - 1].includes("("), `ligne ${i + r.firstLine} alignée`);
    });
  }
});

const SRC = "(c4) GLó(f_0gh)ri(g)a(g') *(,) in(f) ex(g')cél(h)sis(g') De(h)o,(gh..) (;) "
  + "al(gh)le(fe)(gh)lú(g.)ia.(g.) (::)";

await test("séparation : paroles, tranches de notes, mélisme collé", () => {
  const r = splitGabc(SRC);
  assert.equal(r.lyrics, "GLó-ri-a * in ex-cél-sis De-o, al-le-lú-ia.");
  assert.equal(r.notes, "(c4) (f_0gh) (g) (g') (,) (f) (g') (h) (g') (h) (gh..) (;) (gh) (fe)(gh) (g.) (g.) (::)");
  assert.ok(r.exact);
});

await test("fusion : mots sans tiret coupés par hyphen-la, annotation sur la barre", () => {
  const out = joinGabc("Hodie Christus natus est, * allelúia.",
    "name:x;\n%%\n(c4) (f) (g) (h) (g) (h) (i) (h) (g) (;) (g) (h) (gf) (e) (::)");
  assert.equal(out, "name:x;\n%%\n(c4) Ho(f)di(g)e(h) Chris(g)tus(h) na(i)tus(h) est,(g) *(;) "
    + "al(g)le(h)lú(gf)ia.(e) (::)");
});

await test("fusion : monosyllabes de la source non recoupés, « _ » = syllabe vide", () => {
  const r = splitGabc("(c4) hu(f)ic(g) cui(h) (::)");
  assert.equal(r.lyrics, "hu-ic cui");
  assert.equal(joinGabc(r.lyrics, r.notes, r.known), "(c4) hu(f)ic(g) cui(h) (::)");
  assert.equal(joinGabc("a _ b", "(c4) (f) (g) (h)"), "(c4) a(f) (g) b(h)");
});

await test("fusion : syllabes en trop ajoutées avec des groupes vides", () => {
  assert.equal(joinGabc("Ky-ri-e", "(c4) (f)"), "(c4) Ky(f)ri()e()");
});

await test("paroles sans tirets : découpage d'origine conservé, mots nouveaux coupés", () => {
  for (const f of ["re1.gabc"]) {
    const src = readFileSync(join(root, f), "utf8");
    const r = splitGabc(src, { syllables: false });
    assert.ok(r.exact, `${f} : refonte identique sans tirets`);
    assert.ok(r.lyrics.trimStart().startsWith("Hódie <clear>* nobis"), r.lyrics.slice(0, 40));
    assert.ok(r.lyrics.includes("cæléstia"), "Chri-stus / cæ-lé-sti-a gardés via la source");
    assert.equal(joinGabc(r.lyrics, r.notes, r.known), src);
  }
  const r = splitGabc("(c4) Chri(f)stus(g) (::)", { syllables: false });
  assert.equal(r.lyrics, "Christus");
  assert.equal(joinGabc(r.lyrics, r.notes, r.known), "(c4) Chri(f)stus(g) (::)", "découpage du livre, pas Chris-tus");
  assert.equal(joinGabc("natus", r.notes, r.known), "(c4) na(f)tus(g) (::)");
});

finish();
