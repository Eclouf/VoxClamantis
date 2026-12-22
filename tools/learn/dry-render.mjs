// dry-render.mjs — rendu hors navigateur du moteur vocal, chantre par
// chantre, son direct seul (ni sol, ni réflexions, ni réverbération) : le
// pendant d'une prise de près, pour comparer la voix du moteur à des
// enregistrements de voix seules (tools/learn/vocalset.py).
//
//   node tools/learn/dry-render.mjs <men|women> <out-dir> [styleJson|-] [ptJson]
//   ptJson : table de timbre selon la hauteur imposée ({oq, fc, br} : nombre
//   ou tableau de 19 valeurs, cf. PITCH_TIMBRE) ; VOX_VOWELS=ai : voyelles
//
// Pour chaque chantre (8) et chaque voyelle, une note tenue de 1,6 s à
// chaque demi-ton de la tessiture du pupitre → <out-dir>/<choir>-<i>-<v>.wav
// (mono, 44,1 kHz, 16 bits) + index.json { file, singer, vowel, midis[], t0 }.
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

// tessitures (MIDI) couvertes : celles des chants (hommes ≈ ré2–fa4,
// femmes ≈ ré3–fa5 ; dominante ≈ la3 / la4)
export const RANGE = { men: [45, 66], women: [57, 78] };
const NOTE = 1.6, GAP = 0.25;

function wav(path, x) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SRATE, 24); b.writeUInt32LE(SRATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(x[i] * 32767))), 44 + 2 * i);
  writeFileSync(path, b);
}

export function render(choir, vowel, singer, style, pt) {
  const [lo, hi] = RANGE[choir];
  const notes = [];
  for (let m = lo, t = 0.3; m <= hi; m++, t += NOTE + GAP)
    notes.push({ t, midi: m, vel: 0.8, segs: [{ a: t, b: t + NOTE, ph: vowel }] });
  const p = new Proc({ processorOptions: { choir, voices: 8, seed: 12345, style, notes } });
  // un seul chantre, son direct seul
  p.singers = [p.singers[singer]];
  const s = p.singers[0];
  s.mic = { d: Int32Array.of(0), gL: Float32Array.of(1), gR: Float32Array.of(1),
    rd: new Int32Array(0), rL: new Float32Array(0), rR: new Float32Array(0) };
  s.lag = 0; s.off = 0;
  if (pt) {
    const arr = (v) => Array.isArray(v) ? v : new Array(19).fill(v || 0);
    s.pt = { oq: arr(pt.oq), fc: arr(pt.fc), br: arr(pt.br) };
  }
  p.outGain = 0.5;
  const total = notes.at(-1).t + NOTE + 0.4, N = Math.ceil(total * SRATE / 128);
  const out = new Float32Array(N * 128), L = new Float32Array(128), R = new Float32Array(128);
  for (let k = 0; k < N; k++) {
    globalThis.currentTime = k * 128 / SRATE;
    p.process([], [[L, R]]);
    out.set(L, k * 128);
  }
  return { x: out, notes: notes.map((n) => [n.t, n.midi]) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [choir, dir, sj, pj] = process.argv.slice(2);
  const style = sj && sj !== "-" ? JSON.parse(readFileSync(sj, "utf8")) : null;
  const pt = pj ? JSON.parse(pj.trim().startsWith("{") ? pj : readFileSync(pj, "utf8"))[choir] || JSON.parse(pj.trim().startsWith("{") ? pj : readFileSync(pj, "utf8")) : null;
  const vowels = process.env.VOX_VOWELS || "aeiou";
  mkdirSync(dir, { recursive: true });
  const index = [];
  for (let i = 0; i < 8; i++) for (const v of vowels) {
    const { x, notes } = render(choir, v, i, style, pt);
    const f = `${choir}-${i}-${v}.wav`;
    wav(resolve(dir, f), x);
    index.push({ file: f, singer: i, vowel: v, notes, dur: NOTE });
  }
  writeFileSync(resolve(dir, "index.json"), JSON.stringify(index));
  console.log(`${index.length} fichiers → ${dir}`);
}
