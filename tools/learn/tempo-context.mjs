// tempo-context.mjs — pour chaque partition du corpus, marque les notes des
// passages syllabiques et des versets (℣, Glória Patri, psaumes), avec la
// détection du moteur (js/expression.js), dans l'ordre des notes de
// data/learn/timelines/<id>.json. Sert à tempo_context.py.
//   node tools/learn/tempo-context.mjs [--force]
// Sortie : data/learn/tempo_ctx/<id>.json  { n, syl, verse, skip: [0|1…], officePart }
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DATA = join(ROOT, "data", "learn");
const h = await import("../harness.mjs");
const { parseGabcHeaders } = await import("../../js/gabc-score.js");

const corpus = JSON.parse(readFileSync(join(DATA, "corpus.json"), "utf8")).items;
const ids = [...new Set(corpus.filter((e) => e.gb_id).map((e) => e.gb_id))];
mkdirSync(join(DATA, "tempo_ctx"), { recursive: true });
let ok = 0, fail = 0, mismatch = 0;
for (const id of ids) {
  const out = join(DATA, "tempo_ctx", `${id}.json`);
  if (existsSync(out) && !process.argv.includes("--force")) { ok++; continue; }
  try {
    const gabc = readFileSync(join(DATA, "gabc", `${id}.gabc`), "utf8");
    const officePart = parseGabcHeaders(gabc)["office-part"] || "";
    const evs = await h.timeline(gabc, { bpm: 60, voice: true, seed: 1, neutralTempo: true, officePart });
    const ns = evs.filter((e) => e.kind === "note" && e.sounding && e.midi !== null);
    const tlp = join(DATA, "timelines", `${id}.json`);
    if (existsSync(tlp) && JSON.parse(readFileSync(tlp, "utf8")).notes.length !== ns.length) { mismatch++; continue; }
    // Glória Patri abrégé (« Glória Patri. E u o u a e ») : le chœur chante
    // la doxologie entière, l'alignement n'y vaut rien → notes écartées
    const plain = (t) => String(t || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z]/g, "");
    const starts = ns.map((e, i) => [i, e]).filter(([, e]) => e.syllableStart);
    const skip = new Array(ns.length).fill(0);
    for (let k = 0; k + 5 < starts.length; k++) {
      if (starts.slice(k, k + 6).map(([, e]) => plain(e.syllable)).join(",") !== "e,u,o,u,a,e") continue;
      let from = starts[k][0];
      for (let m = k - 1; m >= 0 && m >= k - 8; m--) if (plain(starts[m][1].syllable).endsWith("glo")) { from = starts[m][0]; break; }
      for (let i = from; i < ns.length; i++) skip[i] = 1;
      break;
    }
    writeFileSync(out, JSON.stringify({
      n: ns.length, officePart, skip,
      syl: ns.map((e) => (e.syllabic ? 1 : 0)),
      verse: ns.map((e) => (e.verse ? 1 : 0))
    }));
    ok++;
  } catch (e) {
    fail++;
    console.log(`échec ${id} : ${e.message}`);
  }
}
console.log(`${ok} pièces, ${fail} échecs, ${mismatch} timelines à régénérer (nombre de notes différent)`);
process.exit(0);
