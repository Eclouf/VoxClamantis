// ensemble-render.mjs — hauteur de chaque chantre du moteur, relevée dans
// le moteur lui-même (pas de suivi de hauteur), sur des mélodies données :
// pour comparer les écarts entre chantres aux chœurs réels (ensemble.py).
//
//   node tools/learn/ensemble-render.mjs <men|women> <notes.lab> <out.json>
//   notes.lab : lignes « début  f0moyen(Hz)  durée » (format du Choral
//   Singing Dataset) ; la hauteur est arrondie au demi-ton, transposée
//   d'octave si besoin dans la tessiture du pupitre ; chaque note sur « a ».
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const SRATE = 44100;
let Proc = null;
globalThis.sampleRate = SRATE;
globalThis.currentTime = 0;
globalThis.AudioWorkletProcessor = class { constructor() { this.port = { onmessage: null, postMessage() {} }; } };
globalThis.registerProcessor = (_n, c) => { Proc = c; };
await import(pathToFileURL(resolve(import.meta.dirname, "../../js/voice/choir-worklet.js")).href);

const [choir, lab, out] = process.argv.slice(2);
const RANGE = { men: [45, 66], women: [57, 78] };
const rows = readFileSync(lab, "utf8").split(/\r?\n/).map((l) => l.trim().split(/\s+/).map(Number)).filter((r) => r.length === 3 && r[1] > 0);
const notes = rows.map(([t, f, d]) => {
  let m = Math.round(69 + 12 * Math.log2(f / 440));
  while (m < RANGE[choir][0]) m += 12;
  while (m > RANGE[choir][1]) m -= 12;
  return { t: t + 0.5, midi: m, vel: 0.8, segs: [{ a: t + 0.5, b: t + 0.5 + d, ph: "a" }] };
});
const p = new Proc({ processorOptions: { choir, voices: 8, seed: 12345, notes } });
for (const s of p.singers) s.mic = { d: Int32Array.of(0), gL: Float32Array.of(1), gR: Float32Array.of(1),
  rd: new Int32Array(0), rL: new Float32Array(0), rR: new Float32Array(0) };
p.synth = () => {};      // seule la conduite de la hauteur nous intéresse
const total = notes.at(-1).t + notes.at(-1).segs[0].b - notes.at(-1).t + 0.5;
const N = Math.ceil(total * SRATE / 128), L = new Float32Array(128), R = new Float32Array(128);
const T = [], F = p.singers.map(() => []);
for (let k = 0; k < N; k++) {
  globalThis.currentTime = k * 128 / SRATE;
  p.process([], [[L, R]]);
  T.push(+(currentTime - 0.5).toFixed(4));
  p.singers.forEach((s, i) => F[i].push(s.av > 0.3 ? +s.f0.toFixed(3) : 0));
}
writeFileSync(out, JSON.stringify({ t: T, f0: F, notes: rows.map(([t, , d]) => [t, d]) }));
console.log(`${notes.length} notes, ${p.singers.length} chantres → ${out}`);
