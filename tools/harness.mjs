// harness.mjs — socle commun des tests headless (DOM factice + TexSurge).
import { createRequire } from "node:module";

const ctx2d = new Proxy({ measureText: () => ({ width: 10 }), canvas: {} }, {
  get: (t, p) => (p in t ? t[p] : typeof p === "string" ? function () {} : undefined),
  set: () => true
});
const f = () => ({ getContext: () => ctx2d, style: {}, setAttribute() {}, appendChild() {}, querySelector: () => null, querySelectorAll: () => [], getElementsByTagName: () => [], cloneNode() { return f(); }, textContent: "", innerHTML: "" });
globalThis.document = globalThis.document || { createElement: f, createElementNS: f };
globalThis.window = globalThis.window || {};
const require = createRequire(import.meta.url);
window.exsurge = window.exsurge || require("../vendor/texsurge.min.js");

export const gs = await import("../js/gabc-score.js");

let failures = 0;
export async function test(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (e) { failures++; console.log(`FAIL ${name}\n     ${e.message}`); }
}

/** Score TexSurge mis en page (paroles, lettrine) à partir de GABC. */
export function scoreOf(gabc) {
  const ctxt = gs.createContext();
  const ex = window.exsurge;
  const score = new ex.ChantScore(ctxt, ex.Gabc.createMappingsFromSource(ctxt, gabc), true);
  // mise en page SYNCHRONE : la version async attend le chargement de la
  // police des paroles (~3 s en headless, sans police réelle)
  score.performLayout(ctxt);
  return Promise.resolve(score);
}

export const notes = (evs) => evs.filter((e) => e.kind === "note");

/** Notes de la timeline (graine 1 par défaut). */
export async function timeline(gabc, opts = {}) {
  return gs.buildTimeline(await scoreOf(gabc), [], { bpm: 100, seed: 1, ...opts });
}

export function finish() {
  console.log(failures ? `\n${failures} échec(s)` : "\ntous les tests passent");
  process.exit(failures ? 1 : 0);
}
