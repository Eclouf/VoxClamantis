// test-core.mjs — tests avec assertions (sortie ≠ 0 en cas d'échec).
//   node tools/test-core.mjs
// Couvre : paroles (C2), déterminisme à graine (C3), préchargement
// complet et recalage des départs tardifs (C4).
import assert from "node:assert/strict";
import { gs, test, scoreOf, notes, finish } from "./harness.mjs";
import { SampleBank } from "../js/samplebank.js";
import { OrganEngine } from "../js/engine.js";

const GABC = `(c4) GLó(f_0gh)ri(g)a(g') *(,) in(f) ex(g')cél(h)sis(g') De(h)o,(gh..) (;) `
  + `al(gh)le(fe)(gh)lú(g.)ia.(g.) (::)`;
const score = await scoreOf(GABC);

/* ---------- C2 : paroles ---------- */
await test("C2 paroles : texte des syllabes, lettrine comprise", () => {
  const evs = notes(gs.buildTimeline(score, [], { bpm: 100 }));
  const starts = evs.filter((e) => e.syllableStart).map((e) => e.syllable);
  assert.deepEqual(starts, ["GLó", "ri", "a", "in", "ex", "cél", "sis", "De", "o,", "al", "le", "lú", "ia."]);
  assert.ok(evs.every((e) => e.syllable !== ""), "aucune note sans syllabe");
});

await test("C2 paroles : mélisme sur plusieurs neumes = même syllabe", () => {
  const evs = notes(gs.buildTimeline(score, [], { bpm: 100 }));
  const le = evs.filter((e) => e.syllable === "le");
  assert.equal(le.length, 4, "le(fe)(gh) = 4 notes");
  assert.equal(le.filter((e) => e.syllableStart).length, 1, "une seule attaque de syllabe");
  assert.equal(new Set(le.map((e) => e.syllableIndex)).size, 1);
});

await test("C2 paroles : position dans le mot et index de mot", () => {
  const evs = notes(gs.buildTimeline(score, [], { bpm: 100 })).filter((e) => e.syllableStart);
  const by = Object.fromEntries(evs.map((e) => [e.syllable, e]));
  assert.equal(by["GLó"].wordPos, "begin");
  assert.equal(by["ri"].wordPos, "middle");
  assert.equal(by["a"].wordPos, "end");
  assert.equal(by["in"].wordPos, "single");
  assert.equal(by["GLó"].wordIndex, by["a"].wordIndex);
  assert.notEqual(by["a"].wordIndex, by["in"].wordIndex);
});

/* ---------- C3 : déterminisme ---------- */
const sig = (evs) => evs.map((e) => `${e.kind}:${e.start.toFixed(9)}:${e.duration.toFixed(9)}:${e.velocity ?? ""}`).join("|");

await test("C3 même graine → timeline identique (avec expression)", () => {
  const a = gs.buildTimeline(score, [], { bpm: 100, seed: 42, expression: true });
  const b = gs.buildTimeline(score, [], { bpm: 100, seed: 42, expression: true });
  assert.equal(sig(a), sig(b));
});

await test("C3 graine différente → interprétation différente", () => {
  const a = gs.buildTimeline(score, [], { bpm: 100, seed: 1, expression: true });
  const b = gs.buildTimeline(score, [], { bpm: 100, seed: 2, expression: true });
  assert.notEqual(sig(a), sig(b));
});

await test("C3 le décalage MIDI ne change pas l'interprétation", () => {
  const a = gs.buildTimeline(score, [], { bpm: 100, seed: 7, midiOffset: 0 });
  const b = gs.buildTimeline(score, [], { bpm: 100, seed: 7, midiOffset: 5 });
  assert.equal(sig(a), sig(b));
  assert.equal(notes(b)[0].midi - notes(a)[0].midi, 5);
});

await test("C3 timeline sans chevauchement ni trou négatif", () => {
  const evs = gs.buildTimeline(score, [], { bpm: 100, seed: 3 });
  for (let k = 1; k < evs.length; k++) {
    const p = evs[k - 1];
    assert.ok(evs[k].start >= p.start + p.duration - 1e-9, `chevauchement à l'événement ${k}`);
  }
});

/* ---------- C4 : préchargement et recalage ---------- */
function fakeBank() {
  const manifest = {
    settings: { maxTransposeSemitones: 2 },
    notes: {
      "60": { variants: [
        { attack: "a60", hold: "h60", release: "r60-0" },
        { attack: "a60", hold: "h60", release: "r60-1" },
        { attack: "a60", hold: "h60", release: "r60-2" }
      ] }
    }
  };
  const fetched = [];
  globalThis.fetch = async (url) => {
    fetched.push(String(url).split("?")[0]);
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
  };
  const ctx = { decodeAudioData: async () => ({ duration: 1 }) };
  const bank = new SampleBank(ctx);
  bank.manifest = manifest;
  return { bank, fetched };
}

await test("C4 preload décode toutes les variantes d'une hauteur", async () => {
  const { bank, fetched } = fakeBank();
  assert.equal(await bank.preload(60), true);
  assert.deepEqual([...new Set(fetched)].sort(), ["a60", "h60", "r60-0", "r60-1", "r60-2"]);
  assert.equal(await bank.preload(40), false, "hauteur hors couverture");
});

await test("C4 après prepare, aucune requête pendant la lecture", async () => {
  const { bank, fetched } = fakeBank();
  const engine = new OrganEngine({ createGain: () => ({ gain: { value: 0 }, connect() {} }), destination: {}, currentTime: 0 }, bank);
  await engine.prepare([{ sounding: true, midi: 60 }, { sounding: true, midi: 61 }]);
  const n = fetched.length;
  for (let k = 0; k < 20; k++) await bank.resolve(60 + (k % 2));
  assert.equal(fetched.length, n, "resolve() ne doit plus rien télécharger");
});

await test("C4 note en retard : départ recalé, fin conservée", async () => {
  const { bank } = fakeBank();
  const ctx = { createGain: () => ({ gain: { value: 0 }, connect() {} }), destination: {}, currentTime: 10 };
  const engine = new OrganEngine(ctx, bank);
  const started = [];
  engine._startVoice = (ev, when) => { started.push({ ev, when }); return {}; };
  // prévue à 9,5 s pour 1 s : il reste 0,5 s de note
  await engine.noteOn({ sounding: true, midi: 60, duration: 1.0 }, 9.5);
  assert.equal(started.length, 1);
  assert.ok(started[0].when >= 10, "pas de départ dans le passé");
  assert.ok(Math.abs(started[0].when + started[0].ev.duration - 10.5) < 1e-9, "fin alignée sur la timeline");
  // entièrement passée : sautée
  await engine.noteOn({ sounding: true, midi: 60, duration: 0.2 }, 9.0);
  assert.equal(started.length, 1);
  assert.equal(engine.late, 1);
  // à l'heure : inchangée
  await engine.noteOn({ sounding: true, midi: 60, duration: 1.0 }, 11);
  assert.equal(started[1].when, 11);
  assert.equal(started[1].ev.duration, 1.0);
});

finish();
