// test-interpretation.mjs — audit M7, M8, M11, M12.
//   node tools/test-interpretation.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, timeline, notes, finish } from "./harness.mjs";

const HODIE = readFileSync(new URL("../re1.gabc", import.meta.url), "utf8");
const mean = (xs) => xs.reduce((a, x) => a + x, 0) / xs.length;

// ── M7 : pas d'oriscus inventé ───────────────────────────────────────────
await test("M7 : sans `o` dans la source, aucun oriscus par défaut", async () => {
  const ns = notes(await timeline(`(c4) a(f) b(gh) c(hg) d(f) e(ghg) f(f.) (::)`));
  assert.equal(ns.filter((e) => e.rhythm.isOriscus).length, 0);
});

await test("M7 : l'oriscus écrit reste reconnu", async () => {
  const ns = notes(await timeline(`(c4) a(f) b(gho) c(g.) (::)`));
  assert.ok(ns.some((e) => e.rhythm.isOriscus));
});

// ── M8 : strophae à valeur pleine ────────────────────────────────────────
await test("M8 : distropha = 2 temps (±aléa), jamais abrégée à 0.9", async () => {
  for (let seed = 1; seed <= 5; seed++) {
    const ns = notes(await timeline(`(c4) a(f) b(gss) c(f) d(f.) (::)`, { seed }));
    const st = ns.filter((e) => e.rhythm.isStropha);
    assert.equal(st.length, 2);
    for (const e of st) assert.ok(Math.abs(e.beats / e.jitter - 1) < 1e-9, `stropha ${e.beats / e.jitter}`);
  }
});

// ── M12 : cadence finale ─────────────────────────────────────────────────
await test("M12 : finale = exactement 2 temps, sans aléa ni mora vocis", async () => {
  for (let seed = 1; seed <= 5; seed++) {
    for (const expression of [false, true]) {
      const ns = notes(await timeline(`(c4) a(f) b(g) c(h) d(g) e(f) (::)`, { seed, expression }));
      assert.equal(ns.at(-1).beats, 2, `graine ${seed}, expr ${expression}`);
      assert.equal(ns.at(-1).jitter, 1);
    }
  }
});

await test("M12 : une barre entre la pénultième et la finale — note retenue, timeline contiguë", async () => {
  const evs = await timeline(`(c4) a(f) b(g)(,) c(f) (::)`);
  const ns = notes(evs);
  const prev = ns.at(-2), fin = ns.at(-1);
  const plain = notes(await timeline(`(c4) a(f) b(g) c(f) (::)`)).at(-2);
  assert.ok(prev.beats > 1, `pénultième retenue : ${prev.beats}`);
  const rest = evs[evs.indexOf(fin) - 1];
  assert.equal(rest.kind, "rest");
  assert.ok(Math.abs(rest.start - (prev.start + prev.duration)) < 1e-9);
  assert.ok(Math.abs(fin.start - (rest.start + rest.duration)) < 1e-9);
  assert.ok(plain.beats > 1);
});

// ── M11 : règles d'interprétation (orgue si option ; voix toujours) ─────
await test("M11 : sans option, orgue brut (pas de vélocité ni d'arsis/thésis)", async () => {
  const ns = notes(await timeline(HODIE));
  assert.ok(ns.every((e) => e.velocity === undefined && e.ictusKind === undefined));
});

await test("M11 : voice=true applique l'interprétation même sans l'option orgue", async () => {
  const a = notes(await timeline(HODIE, { expression: true }));
  const v = notes(await timeline(HODIE, { voice: true }));
  assert.ok(v.every((e) => e.velocity !== undefined));
  assert.deepEqual(v.map((e) => e.beats), a.map((e) => e.beats));
});

await test("M11 B5 : épisème long au posé (thétique), léger au lever (arsique)", async () => {
  const plain = notes(await timeline(HODIE));
  const expr = notes(await timeline(HODIE, { expression: true }));
  const ratio = { arsic: [], thetic: [] };
  expr.forEach((e, i) => {
    if (e.marks.episema && e.beatKind) ratio[e.beatKind].push(e.beats / plain[i].beats);
  });
  assert.ok(ratio.arsic.length && ratio.thetic.length);
  assert.ok(mean(ratio.thetic) > 1.05 && mean(ratio.arsic) < 1, `${mean(ratio.thetic)} / ${mean(ratio.arsic)}`);
});

await test("M11 A4 : l'accent latin plus fort que les post-toniques (moyenne sur 10 graines)", async () => {
  // recto tono : ni ligne mélodique ni arche, seul le texte joue
  const g = `(c4) Dó(g)mi(g)nus(g) ló(g)cu(g)tus(g) est(g) ad(g) me(g)(,) fí(g)li(g)us(g) me(g)us(g) es(g) tu.(g) (::)`;
  const acc = [], post = [];
  for (let seed = 1; seed <= 10; seed++) {
    for (const e of notes(await timeline(g, { seed, expression: true }))) {
      if (e.finalNote || e.wordLength < 2) continue;
      (e.accented ? acc : post).push(e.velocity);
    }
  }
  assert.ok(mean(acc) > mean(post) + 0.03, `${mean(acc)} vs ${mean(post)}`);
});

await test("M11 B4 : ritardando avant une barre de phrase", async () => {
  const g = `(c4) a(g) b(g) c(g) d(g) e(g) f(g)(:) g(g) h(g.) (::)`;
  const plain = notes(await timeline(g)), expr = notes(await timeline(g, { expression: true }));
  const r = (i) => expr[i].beats / plain[i].beats;
  assert.ok(r(5) > r(1), `dernière avant « : » ${r(5)} vs ${r(1)}`);
});

await test("M11 : toujours sans chevauchement sur une pièce réelle (5 graines)", async () => {
  for (let seed = 1; seed <= 5; seed++) {
    const evs = await timeline(HODIE, { seed, voice: true });
    for (let k = 1; k < evs.length; k++) {
      assert.ok(Math.abs(evs[k].start - (evs[k - 1].start + evs[k - 1].duration)) < 1e-9, `graine ${seed} @${k}`);
    }
  }
});

finish();
