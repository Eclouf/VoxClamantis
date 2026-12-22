// consonant-render.mjs — consonnes du moteur entre deux voyelles (« a s a »,
// « a ch a », « a f a », respiration), chantre par chantre, son direct seul,
// pour comparer leur spectre à la parole réelle (consonants.py).
//
//   node tools/learn/consonant-render.mjs <men|women> <out-dir>
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const SRATE = 44100;
let Proc = null;
globalThis.sampleRate = SRATE;
globalThis.currentTime = 0;
globalThis.AudioWorkletProcessor = class { constructor() { this.port = { onmessage: null, postMessage() {} }; } };
globalThis.registerProcessor = (_n, c) => { Proc = c; };
await import(pathToFileURL(resolve(import.meta.dirname, "../../js/voice/choir-worklet.js")).href);

const [choir, dir] = process.argv.slice(2);
const MIDI = choir === "women" ? 67 : 55;
const CONS = [["s", "s"], ["S", "S"], ["f", "f"], ["s", "s"], ["S", "S"], ["f", "f"]];

function wav(path, x) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SRATE, 24); b.writeUInt32LE(SRATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(x[i] * 32767))), 44 + 2 * i);
  writeFileSync(path, b);
}

mkdirSync(dir, { recursive: true });
const index = [];
for (let si = 0; si < 8; si++) {
  const notes = [], windows = [];
  let t = 0.5;
  for (const [ph, lab] of CONS) {
    // voyelle, consonne (120 ms), voyelle ; puis une respiration de 350 ms
    notes.push({ t, midi: MIDI, vel: 0.8, segs: [{ a: t - 0.12, b: t, ph }, { a: t, b: t + 0.45, ph: "a" }] });
    windows.push([t - 0.12, t, lab]);
    t += 0.6;
    notes.push({ t, midi: MIDI, vel: 0.8, segs: [{ a: t - 0.4, b: t - 0.05, ph: "breath" }, { a: t, b: t + 0.45, ph: "a" }] });
    windows.push([t - 0.4, t - 0.05, "breath"]);
    t += 0.7;
  }
  const p = new Proc({ processorOptions: { choir, voices: 8, seed: 12345, notes } });
  p.singers = [p.singers[si]];
  const s = p.singers[0];
  s.mic = { d: Int32Array.of(0), gL: Float32Array.of(1), gR: Float32Array.of(1),
    rd: new Int32Array(0), rL: new Float32Array(0), rR: new Float32Array(0) };
  s.lag = 0; s.off = 0; s.tBias = 0;
  p.outGain = 0.5;
  const N = Math.ceil((t + 0.5) * SRATE / 128), out = new Float32Array(N * 128);
  const L = new Float32Array(128), R = new Float32Array(128);
  for (let k = 0; k < N; k++) {
    globalThis.currentTime = k * 128 / SRATE;
    p.process([], [[L, R]]);
    out.set(L, k * 128);
  }
  const f = `${choir}-${si}.wav`;
  wav(resolve(dir, f), out);
  index.push({ file: f, windows });
}
writeFileSync(resolve(dir, "index.json"), JSON.stringify(index));
console.log(`${index.length} rendus → ${dir}`);
