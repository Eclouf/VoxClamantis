// run-tests.mjs — lance tous les tests tools/test-*.mjs ; code de sortie ≠ 0
// si l'un échoue. Usage : npm test   (ou node tools/run-tests.mjs)
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const files = readdirSync(here).filter((f) => /^test-.*\.mjs$/.test(f)).sort();
let failed = 0;
for (const f of files) {
  const r = spawnSync(process.execPath, [join(here, f)], { encoding: "utf8" });
  const ok = r.status === 0;
  if (!ok) failed++;
  console.log(`${ok ? "✔" : "✘"} ${f}`);
  if (!ok) console.log((r.stdout || "") + (r.stderr || ""));
}
console.log(failed ? `\n${failed} fichier(s) en échec` : `\n${files.length} fichiers de tests : tout passe`);
process.exit(failed ? 1 : 0);
