// timelines.mjs — timeline Vox Clamantis (interprétation Solesmes, comme
// pour le chœur) de chaque partition GregoBase du corpus, à 60 BPM : les
// durées valent donc des temps. Sert de référence à l'alignement.
//   node tools/learn/timelines.mjs
// Entrée : data/learn/corpus.json, data/learn/gabc/<id>.gabc
// Sortie : data/learn/timelines/<id>.json
//   { notes: [[start, dur, midi, syllableIndex, wordIndex, voyelle|null,
//              posInWord, wordLength, accentPos|-1, velocity, syllableStart]],
//     rests: [[start, dur, barLevel]] }
//   --force : régénère tout
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DATA = join(ROOT, "data", "learn");
const h = await import("../harness.mjs");
const { syllablePhones } = await import("../../js/voice/voice-plan.js");

const corpus = JSON.parse(readFileSync(join(DATA, "corpus.json"), "utf8")).items;
const ids = [...new Set(corpus.filter((e) => e.gb_id).map((e) => e.gb_id))];
mkdirSync(join(DATA, "timelines"), { recursive: true });
let ok = 0, fail = 0;
for (const id of ids) {
  const out = join(DATA, "timelines", `${id}.json`);
  if (existsSync(out) && !process.argv.includes("--force")) { ok++; continue; }
  try {
    const gabc = readFileSync(join(DATA, "gabc", `${id}.gabc`), "utf8");
    const evs = await h.timeline(gabc, { bpm: 60, voice: true, seed: 1, neutralTempo: true });
    const ph = syllablePhones(evs);
    const r3 = (x) => Math.round(x * 1000) / 1000;
    const notes = [], rests = [];
    // accent tonique par mot (même règle que expression.js)
    const accOf = new Map();
    for (const e of evs) {
      if (e.kind !== "note" || e.wordIndex == null || accOf.has(e.wordIndex)) continue;
      const info = e.rhythm && e.rhythm.syllableInfo;
      if (info && info.accentPos != null) accOf.set(e.wordIndex, info.accentPos);
    }
    for (const e of evs) {
      if (e.kind === "note" && e.accented && e.wordIndex != null && !accOf.has(e.wordIndex)) accOf.set(e.wordIndex, e.posInWord);
    }
    for (const e of evs) {
      if (e.kind === "note" && e.sounding && e.midi !== null) {
        const p = ph.get(e.syllableIndex);
        const v = p && p.nuc && p.nuc.length === 1 ? p.nuc[0] : null;
        notes.push([r3(e.start), r3(e.duration), e.midi, e.syllableIndex ?? -1, e.wordIndex ?? -1, v,
          e.posInWord ?? -1, e.wordLength ?? 1, accOf.has(e.wordIndex) ? accOf.get(e.wordIndex) : -1,
          r3(e.velocity ?? 0.8), e.syllableStart ? 1 : 0]);
      } else if (e.kind === "rest") rests.push([r3(e.start), r3(e.duration), e.barLevel || 0]);
    }
    if (!notes.length) throw new Error("aucune note");
    writeFileSync(out, JSON.stringify({ notes, rests }));
    ok++;
  } catch (e) {
    fail++;
    console.log(`échec ${id} : ${e.message}`);
  }
}
console.log(`${ok} timelines, ${fail} échecs`);
process.exit(0);
