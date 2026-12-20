// inspect.mjs — affiche la timeline d'un chant (diagnostic, sans assertion).
// Remplace les anciens scripts d'affichage (test-enj*, test-rests,
// test-rhythm, test-expression, probe-semi).
//
//   node tools/inspect.mjs re1.gabc
//   node tools/inspect.mjs -e "(c4) Ky(f)ri(gh)e(g.) (::)" --expr --seed 7
//
// Colonnes : syllabe, source GABC, neume, ictus (↗ arsique, ↘ thétique,
// • sans expression ; * = déduit), temps composé id/pos/temps, durée en
// temps, vélocité. Les repos indiquent leur niveau et l'enjambement.
import { readFileSync } from "node:fs";
import { timeline } from "./harness.mjs";

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const inline = opt("-e");
const file = args.find((a, i) => !a.startsWith("-") && args[i - 1] !== "-e" && args[i - 1] !== "--seed");
if (!inline && !file) {
  console.log("usage : node tools/inspect.mjs <fichier.gabc> | -e \"<gabc>\" [--expr] [--seed n]");
  process.exit(2);
}
const gabc = inline || readFileSync(file, "utf8");
const expression = args.includes("--expr");
const seed = Number(opt("--seed") || 1);

const evs = await timeline(gabc, { expression, seed });
const pad = (s, n) => String(s ?? "").padEnd(n);
for (const e of evs) {
  if (e.kind === "rest") {
    const prev = evs.slice(0, e.id).reverse().find((x) => x.kind === "note");
    const enj = prev && prev.rhythm && prev.rhythm.enjambedAfter;
    console.log(`   ── repos niv.${e.barLevel} ${e.beats.toFixed(2)} t${enj ? "  (enjambé)" : ""}`);
    continue;
  }
  const r = e.rhythm || {};
  const ic = r.ictic ? (e.ictusKind === "arsic" ? "↗" : e.ictusKind === "thetic" ? "↘" : "•") + (r.ictusInferred ? "*" : " ") : "  ";
  console.log(
    `${ic} ${pad(e.syllableStart ? e.syllable : "·", 8)} ${pad(r.sourceGabc, 6)} ${pad(r.neumeKind, 14)} ` +
    `t${pad(`${r.beatId}/${r.beatPos}/${r.beatTemps}`, 9)} ${e.beats.toFixed(2)} t` +
    (e.velocity !== undefined ? `  vel ${e.velocity.toFixed(2)}` : "")
  );
}
const notes = evs.filter((e) => e.kind === "note");
console.log(`\n${notes.length} notes, ${evs.length - notes.length} repos, ` +
  `${(evs.at(-1).start + evs.at(-1).duration).toFixed(2)} s à 100 BPM, graine ${seed}`);
