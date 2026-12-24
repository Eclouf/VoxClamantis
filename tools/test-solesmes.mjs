// test-solesmes.mjs — règles d'interprétation (audit M1-M4, M6, M9).
//   node tools/test-solesmes.mjs
// Sources : Gajard, The Solesmes Method (1960) ; Mocquereau, Le Nombre
// musical grégorien, t. I.
import assert from "node:assert/strict";
import { test, timeline, notes, finish } from "./harness.mjs";
import { computeRefs } from "../js/modal.js";

const tl = async (gabc, opts) => notes(await timeline(gabc, opts));
const beatsOf = (ns) => {
  const m = new Map();
  for (const e of ns) {
    if (!m.has(e.rhythm.beatId)) m.set(e.rhythm.beatId, []);
    m.get(e.rhythm.beatId).push(e);
  }
  return [...m.values()];
};

/* ---------- M1 : temps composés comptés en temps premiers ---------- */
await test("M1 une suite sans marque est découpée en 2 et 3 (jamais > 3 temps)", async () => {
  const ns = await tl(`(c4) a(f'gfgfgfgf)`);   // ictus noté puis 7 notes sans marque
  const temps = beatsOf(ns).map((b) => b[0].rhythm.beatTemps);
  assert.ok(temps.every((t) => t === 2 || t === 3), `temps : ${temps}`);
  assert.equal(temps.reduce((a, t) => a + t, 0), 9);
  assert.ok(ns.some((e) => e.rhythm.ictusInferred), "ictus déduits");
});

await test("M1 une note pointée compte 2 temps dans le temps composé", async () => {
  const ns = await tl(`(c4) a(f.) b(g) c(h')`);
  const b0 = beatsOf(ns)[0];
  assert.equal(b0.length, 2);
  assert.equal(b0[0].rhythm.beatTemps, 3, "point (2) + note (1) = ternaire");
  assert.equal(b0[0].rhythm.groupKind, "ternary");
});

await test("M1 en syllabique, l'ictus déduit va de préférence sur une syllabe finale", async () => {
  // 7 syllabes entre deux ictus notés : les ictus déduits tombent sur des
  // syllabes finales (tur, nus) ou sur l'accent du dactyle (Dó)
  const ns = await tl(`(c4) Ló(f')qui(f)tur(f) Dó(f)mi(f)nus(f) in(f) pa(f')ce(f.) (::)`);
  const inferred = ns.filter((e) => e.rhythm.ictusInferred).map((e) => e.syllable);
  assert.equal(inferred.length, 2, `ictus déduits : ${inferred}`);
  assert.ok(inferred.every((s) => ["tur", "Dó", "nus"].includes(s)), `ictus déduits : ${inferred}`);
});

/* ---------- M2 : enjambement ⇒ pas de mora vocis ---------- */
await test("M2 barre enjambée : ni mora vocis ni pause", async () => {
  const evs = await timeline(`(c4) a(f') b(g)(,) c(f) d(g')`);
  const k = evs.findIndex((e) => e.kind === "rest");
  assert.ok(evs[k - 1].rhythm.enjambedAfter, "la virgule tombe dans le temps composé");
  assert.ok(evs[k - 1].beats < 1.2, `pas de mora vocis : ${evs[k - 1].beats}`);
  assert.ok(evs[k].beats < 0.1, `quasi pas de pause : ${evs[k].beats}`);
});

await test("M2 barre non enjambée : mora vocis appliquée", async () => {
  const evs = await timeline(`(c4) a(f') b(g')(;) c(f') d(g)`);
  const k = evs.findIndex((e) => e.kind === "rest");
  assert.ok(!evs[k - 1].rhythm.enjambedAfter);
  assert.ok(evs[k - 1].beats > 1.5, `mora vocis : ${evs[k - 1].beats}`);
});

/* ---------- M3 / M4 : expression (Gajard pp. 53-58) ---------- */
const PHRASE = `(c4) a(d')b(e) c(g')d(h) e(j')f(h) g(f')h(e) i(d.) (::)`;

await test("M3 ictus en montée = arsique ; ictus final d'unité = thétique", async () => {
  const ic = (await tl(PHRASE, { expression: true })).filter((e) => e.rhythm.ictic);
  assert.equal(ic[0].ictusKind, "arsic");
  assert.equal(ic[ic.length - 1].ictusKind, "thetic");
});

await test("M3 ictus arsique plus fort que le thétique, temps thétique plus retenu", async () => {
  const ns = await tl(PHRASE, { expression: true, seed: 5 });
  const mean = (k, f) => { const x = ns.filter((e) => e.ictusKind === k); return x.reduce((a, e) => a + f(e), 0) / x.length; };
  assert.ok(mean("arsic", (e) => e.velocity) > mean("thetic", (e) => e.velocity));
  const plain = await tl(PHRASE, { seed: 5 });
  // (phrase syllabique : tout le passage est plus allant — on compare donc
  // le temps thétique au temps arsique, chacun rapporté à la lecture sans
  // expression)
  const th = ns.findIndex((e) => e.ictusKind === "thetic" && e !== ns[ns.length - 1]);
  const ar = ns.findIndex((e) => e.ictusKind === "arsic");
  assert.ok(ns[th].duration / plain[th].duration > ns[ar].duration / plain[ar].duration, "ralenti thétique");
});

await test("B10 passage syllabique plus allant, mélisme inchangé", async () => {
  const syl = `(c4) a(g)b(h)c(g)d(h)e(g)f(h)g(g.) (::)`;
  const mel = `(c4) a(ghghghg.) (::)`;
  const dur = async (g, o) => (await tl(g, { seed: 2, ...o })).slice(0, -2).reduce((a, e) => a + e.duration, 0);
  const s1 = await dur(syl, { expression: true }), s0 = await dur(syl, {});
  const m1 = await dur(mel, { expression: true }), m0 = await dur(mel, {});
  assert.ok(s1 / s0 < m1 / m0 - 0.03, `syllabique ${(s1 / s0).toFixed(3)} vs mélisme ${(m1 / m0).toFixed(3)}`);
  assert.ok((await tl(syl, { expression: true })).every((e) => e.syllabic), "notes marquées syllabiques");
});

await test("B10 verset (℣), Glória Patri et psaume reconnus", async () => {
  const g = `(c4) Hó(g)di(hg)e(g.) (::) <sp>V/</sp> Ex(g)cél(hg)sis(g.) (::) Gló(g)ri(h)a(g) Pa(h)tri(g.) (::) <sp>R/</sp> Hó(g)di(hg)e(g.) (::)`;
  const ns = await tl(g, { expression: true });
  const flags = ns.filter((e) => e.syllableStart).map((e) => [e.syllable, !!e.verse]);
  assert.deepEqual(flags.map((f) => f[1]), [false, false, false, true, true, true, true, true, true, true, true, false, false, false], JSON.stringify(flags));
  const ps = await tl(`(c4) Di(g)xit(h) Dó(g)mi(h)nus(g.) (::)`, { expression: true, officePart: "Psalmus" });
  assert.ok(ps.every((e) => e.verse), "psaume : toute la pièce");
});

await test("M3 la timeline reste contiguë après élan / retenue", async () => {
  const evs = await timeline(PHRASE, { expression: true });
  for (let k = 1; k < evs.length; k++) {
    assert.ok(evs[k].start >= evs[k - 1].start + evs[k - 1].duration - 1e-9, `chevauchement à ${k}`);
  }
});

await test("M4 la nuance est proportionnelle à l'ambitus", async () => {
  const span = (ns) => Math.max(...ns.map((e) => e.velocity)) - Math.min(...ns.map((e) => e.velocity));
  let narrow = 0, wide = 0;
  for (let seed = 1; seed <= 5; seed++) {
    narrow += span(await tl(`(c4) a(f)b(g)c(f)d(g)e(f)f(g)g(f.) (::)`, { expression: true, seed }));
    wide += span(await tl(`(c4) a(c)b(e)c(g)d(j)e(g)f(e)g(c.) (::)`, { expression: true, seed }));
  }
  assert.ok(narrow < wide, `seconde ${narrow.toFixed(3)} vs octave ${wide.toFixed(3)}`);
});

/* ---------- M6 : ictus des neumes ---------- */
await test("M6 scandicus : ictus sur la 1re note", async () => {
  const ns = await tl(`(c4) a(fgh)`);
  assert.equal(ns[0].rhythm.neumeKind, "Scandicus");
  assert.ok(ns[0].rhythm.ictic && !ns[1].rhythm.ictic);
});

await test("M6 pes quassus : 1re note appuyée (ictus) et allongée (NM I §73-75)", async () => {
  const ns = await tl(`(c4) a(f) b(goh) c(g)`);
  const q = ns.find((e) => e.rhythm.isQuassus);
  assert.ok(q && q.rhythm.ictic, "ictus sur la 1re note du pes quassus");
  assert.ok(q.beats > 1.25, `allongée : ${q.beats}`);
});

await test("M6 pas d'ictus par défaut juste avant un ictus noté (Gajard p. 43)", async () => {
  const ns = await tl(`(c4)VE(d)ni,(f') ve(h)ni(h)`);
  assert.ok(!ns[0].rhythm.ictic && ns[1].rhythm.ictic);
});

await test("M6 distropha en notations séparées : un seul ictus", async () => {
  const ns = await tl(`(c4) a(f) b(hs)(hs) c(g)`);
  const strophae = ns.filter((e) => e.rhythm.isStropha);
  assert.equal(strophae.length, 2);
  assert.equal(strophae.filter((e) => e.rhythm.ictic).length, 1);
});

/* ---------- M9 : dominante modale ---------- */
const pc = (m) => ((m % 12) + 12) % 12;
const refsOf = async (gabc) => computeRefs(await timeline(gabc, { midiOffset: 0 }), gabc);

// clé c4 (do sur la 4e ligne = j) : d ré, e mi, f fa, g sol, h la, j do
for (const [mode, body, interval, name] of [
  [1, "(c4) a(d) b(h) c(h) d(h) e(d.)", 7, "ré → la"],
  [3, "(c4) a(e) b(j) c(j) d(j) e(e.)", 8, "mi → do"],
  [4, "(c4) a(e) b(h) c(h) d(h) e(e.)", 5, "mi → la"],
  [8, "(c4) a(g) b(j) c(j) d(j) e(g.)", 5, "sol → do"]
]) {
  await test(`M9 mode ${mode} : dominante ${name}`, async () => {
    const gabc = `mode:${mode};
%%
${body} (::)`;
    const evs = await timeline(gabc, { midiOffset: 0 });
    const r = computeRefs(evs, gabc);
    const fin = notes(evs).at(-1).midi;
    assert.notEqual(r.dominant, null);
    assert.equal(pc(r.dominant - fin), interval);
  });
}

await test("M9 differentia ≠ finale ; « E u o u a e » ignoré", async () => {
  // finale ré (d) → dominante la (h). Si l'Euouae (qui finit sur sol)
  // était pris pour la fin, on trouverait ré, présent aussi.
  const gabc = `mode:1;
mode-differentia:a;
%%
(c4) a(d) b(h) c(h) d(h) e(d.) (::) E(h) u(h) o(g) u(f) a(d) e.(g.) (::)`;
  const evs = await timeline(gabc, { midiOffset: 0 });
  const r = computeRefs(evs, gabc);
  assert.equal(pc(r.dominant), pc(notes(evs)[1].midi), "dominante = la");
});

// Dominante réelle de chaque mode (classe de hauteur écrite, do = 0)
for (const [mode, domPc, name] of [
  [1, 9, "la"], [2, 5, "fa"], [3, 0, "do"], [4, 9, "la"],
  [5, 0, "do"], [6, 9, "la"], [7, 2, "ré"], [8, 0, "do"]
]) {
  await test(`M9 mode ${mode} : dominante réelle ${name}`, async () => {
    const gabc = `mode:${mode};
%%
(c4) a(d) b(e) c(f) d(g) e(h) f(i) g(j) h(k) i(d.) (::)`;
    const r = await refsOf(gabc);
    assert.equal(pc(r.dominant), domPc);
    assert.equal(r.dominantName, name);
  });
}

await test("M9 mode 5 : une reprise finale (« R/ Hódie… ») ne fausse pas la dominante", async () => {
  // c3 : h = do, f = la, d = fa. La pièce finit sur fa puis la reprise
  // se termine sur la : l'ancienne méthode (dernière note + quinte)
  // donnait mi.
  const gabc = `mode:5;
%%
(c3) Hó(h)di(hhh)e(f.) no(h)bis(h) est(d.) (::) R/ Hó(h)di(hhh)e...(f.) (::)`;
  const r = await refsOf(gabc);
  assert.equal(pc(r.dominant), 0, "dominante = do");
  assert.equal(r.dominantName, "do");
});

await test("M9 dominante : octave la plus récitée, décalage de registre pris en compte", async () => {
  const gabc = `mode:8;
%%
(c4) a(g) b(j) c(j) d(j) e(c) f(g.) (::)`;
  const evs = await timeline(gabc, { midiOffset: 5 });
  const r = computeRefs(evs, gabc, 5);
  const j = notes(evs)[1].midi;   // do récité (j), pas le do grave (c)
  assert.equal(r.dominant, j);
});

await test("M9 mode absent ou irrégulier : pas de dominante", async () => {
  const r = await refsOf(`mode:irregularis;
%%
(c4) a(g) b(j) (::)`);
  assert.equal(r.dominant, null);
});

finish();
