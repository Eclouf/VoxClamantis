// test-accompaniment.mjs — accords [alt:…] : lecture, transposition, tenue.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, finish, scoreOf, gs } from "./harness.mjs";
import { parseChord, extractChordMarks, buildAccompaniment } from "../js/accompaniment.js";

const pc = (m) => ((m % 12) + 12) % 12;
const pcsOf = (evs, id) => [...new Set(evs.filter((e) => e.chordId === id).map((e) => pc(e.midi)))].sort((a, b) => a - b);
const build = async (gabc, opts = {}) => {
  const score = await scoreOf(gabc);
  const events = gs.buildTimeline(score, [], { bpm: 100, seed: 1, midiOffset: 48 });
  const mode = parseInt((/mode:\s*(\d)/.exec(gabc) || [])[1], 10) || null;
  return { events, acc: buildAccompaniment(score, events, { mode, pedal: { lo: 24, hi: 53 }, ...opts }) };
};

await test("parseChord : noms, chiffrages, chiffres seuls, texte libre", () => {
  assert.deepEqual(parseChord("sol⁶"), { bass: 4, figure: "6", interval: null, intervals: [0, 2, 5] });
  assert.equal(parseChord("Mib").bass, 2);
  assert.deepEqual(parseChord("Mib").intervals, [0, 2, 4]);
  assert.equal(parseChord("ré⁶").bass, 1);
  assert.equal(parseChord("5").interval, 5);
  assert.deepEqual(parseChord("4").intervals, [0, 3, 5]);
  assert.deepEqual(parseChord("2").intervals, [0, 1, 3, 5]);
  assert.equal(parseChord("Ps. 92"), null);
  assert.equal(parseChord("ad lib."), null);
});

await test("marque entre deux notes : rattachée à la note SUIVANTE", async () => {
  const score = await scoreOf("(c4) a(e'[alt:do]/f) b([alt:fa]g) (::)");
  const marks = extractChordMarks(score);
  assert.deepEqual(marks.map((m) => [m.text, m.notationIndex, m.noteIndex]),
    [["do", 1, 0], ["fa", 2, 0]]);   // e' / f : la marque porte sur f
});

// c4 : d ré, e mi, f fa, g sol, h la, i si♭/si, j do
await test("noms non transposés : accord sur la basse nommée", async () => {
  const { acc } = await build(`mode:8;
%%
(c4) a([alt:do]j) b([alt:fa]h) c([alt:sol]g) d(g) (::)`, { chordDominant: 0 });
  assert.equal(acc.shift, 0);
  assert.deepEqual(pcsOf(acc.events, 0), [0, 4, 7]);   // do mi sol
  assert.deepEqual(pcsOf(acc.events, 1), [0, 5, 9]);   // fa la do
  assert.deepEqual(pcsOf(acc.events, 2), [2, 7, 11]);  // sol si ré
});

await test("noms transposés (dominante des accords en si, mode 5 en do) : adaptés d'un degré", async () => {
  // mode 5 écrit : dominante do. Accords notés une seconde plus bas :
  // « Mib » = fa écrit (fa la do), « Sib » = do écrit (do mi sol).
  const gabc = `mode:5;
%%
(c4) a([alt:Mib]f) b([alt:Sib]j) c([alt:Mib]h) d([alt:Sib]j) e(f) (::)`;
  const auto = (await build(gabc)).acc;
  assert.equal(auto.shift, 1, "décalage détecté");
  assert.equal(auto.chordDominantStep, 6, "dominante des accords : si");
  assert.deepEqual(pcsOf(auto.events, 0), [0, 5, 9]);
  assert.deepEqual(pcsOf(auto.events, 1), [0, 4, 7]);
  // même résultat en imposant la dominante des accords (si = degré 6)
  const forced = (await build(gabc, { mode: 5, chordDominant: 6 })).acc;
  assert.equal(forced.shift, 1);
  assert.deepEqual(pcsOf(forced.events, 0), [0, 5, 9]);
});

await test("chiffres seuls : basse sous la mélodie, indépendants de la transposition", async () => {
  const { acc } = await build(`mode:5;
%%
(c4) a([alt:5]j) b([alt:6]j) c([alt:4]j) d(j) (::)`, { mode: 5, chordDominant: 3 });
  assert.deepEqual(pcsOf(acc.events, 0), [0, 5, 9]);   // 5 sous do : fa la do
  assert.deepEqual(pcsOf(acc.events, 1), [0, 4, 7]);   // 6 sous do : mi sol do
  assert.deepEqual(pcsOf(acc.events, 2), [0, 4, 7]);   // 4 sous do : sol do mi
});

await test("si ♭ dans un accord qui contient fa (pas de triton)", async () => {
  const { acc } = await build("(c4) a([alt:sol⁶]j) b(j) (::)", { mode: 8, chordDominant: 0 });
  // sol⁶ = sol si mi ; aucun fa → contexte ; ici pas de si chanté → si♮
  assert.deepEqual(pcsOf(acc.events, 0), [4, 7, 11]);
  const flat = (await build("(c4) a([alt:sol⁷]j) b(j) (::)", { mode: 8, chordDominant: 0 })).acc;
  assert.ok(pcsOf(flat.events, 0).includes(10), "sol si♭ ré fa");
});

await test("un accord est tenu jusqu'au suivant, le dernier jusqu'à la fin", async () => {
  const { events, acc } = await build("(c4) a([alt:do]j) b(h) c(g) (,) d([alt:fa]h) e(f.) (::)", { chordDominant: 0 });
  const notes = events.filter((e) => e.kind === "note");
  const first = acc.events.filter((e) => e.chordId === 0);
  const second = acc.events.filter((e) => e.chordId === 1);
  assert.ok(first.every((e) => Math.abs(e.start + e.duration - second[0].start) < 1e-9), "tenu jusqu'à fa");
  const end = notes.at(-1).start + notes.at(-1).duration;
  assert.ok(second.every((e) => Math.abs(e.start + e.duration - end) < 1e-9), "dernier : jusqu'à la fin");
});

await test("Hodie nobis (re1.gabc) : accords notés en si, adaptés au mode 5", async () => {
  const gabc = readFileSync(new URL("../re1.gabc", import.meta.url), "utf8");
  const { acc } = await build(gabc, { mode: 5 });
  assert.equal(acc.shift, 1);
  assert.equal(acc.chordDominantStep, 6);
  assert.ok(acc.marks > 50, `${acc.marks} accords`);
  assert.deepEqual(acc.ignored, []);
  // 1er accord « sol⁶ » sur le do écrit = la⁶ écrit : fa majeur, basse la
  const ped = acc.events.filter((e) => e.chordId === 0 && e.part === "pedal");
  assert.equal(ped.length, 1);
  assert.equal(pc(ped[0].midi), 9, "pédale : basse la");
  assert.deepEqual(pcsOf(acc.events, 0), [0, 5, 9]);
});

await test("voicing : accords complets entre do4 et ré5, pédale = tonique une octave sous le clavier (16')", async () => {
  const gabc = readFileSync(new URL("../re1.gabc", import.meta.url), "utf8");
  const T = -20;
  const { acc } = await build(gabc, { mode: 5, transpose: T });
  const ids = [...new Set(acc.events.map((e) => e.chordId))];
  for (const id of ids) {
    const evs = acc.events.filter((e) => e.chordId === id);
    const man = evs.filter((e) => e.part === "manual").map((e) => e.midi + T);
    const ped = evs.filter((e) => e.part === "pedal").map((e) => e.midi + T);
    assert.ok(man.length >= 3, `accord ${id} complet`);
    for (const m of man) assert.ok(m >= 60 && m <= 74, `clavier ${m}`);
    assert.equal(ped.length, 1);
    assert.ok(ped[0] >= 24 && ped[0] <= 53, `pédale ${ped[0]}`);
    // la tonique (note nommée) est au clavier, la pédale deux octaves sous
    // (16') — une seule octave quand le pédalier n'a pas la note (la, si)
    assert.ok(man.includes(ped[0] + 24) || man.includes(ped[0] + 12), `tonique de ${ped[0]} au clavier`);
  }
});

finish();
