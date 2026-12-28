// csd-render.mjs — rendu à sec d'une pièce du corpus, UN chantre, son direct
// seul (comme une prise de près du Choral Singing Dataset), avec la liste
// exacte des segments chantés : la vérité terrain pour valider le détecteur
// de consonnes de csd_consonants.py et mesurer le moteur avec lui.
//
//   node tools/learn/csd-render.mjs <jobs.json>
//   jobs.json : [{ gb_id, style, choir, bpm, shift, singer, out }]
//   → <out>.wav (mono, float32, 44,1 kHz) + <out>.json
//     { notes: [[t, dur]], segs: [{ a, b, ph, w, cd }] } (secondes absolues)
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { join, dirname } from "node:path";

const HERE = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const jobs = JSON.parse(readFileSync(process.argv[2], "utf8"));
const SRATE = 44100;
let Proc = null;
globalThis.sampleRate = SRATE;
globalThis.currentTime = 0;
globalThis.AudioWorkletProcessor = class { constructor() { this.port = { onmessage: null, postMessage() {} }; } };
globalThis.registerProcessor = (_n, c) => { Proc = c; };
const imp = (p) => import(pathToFileURL(join(HERE, p)).href);
await imp("js/voice/choir-worklet.js");
const h = await imp("tools/harness.mjs");
const { buildVoicePlan } = await imp("js/voice/voice-plan.js");
const { STYLE_PROFILES } = await imp("js/voice/style-profiles.js");
const { parseGabcHeaders } = h.gs;

function wavF32(path, x) {
  const b = Buffer.alloc(44 + x.length * 4);
  b.write("RIFF", 0); b.writeUInt32LE(36 + x.length * 4, 4); b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SRATE, 24); b.writeUInt32LE(SRATE * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(32, 34);
  b.write("data", 36); b.writeUInt32LE(x.length * 4, 40);
  Buffer.from(x.buffer, x.byteOffset, x.length * 4).copy(b, 44);
  writeFileSync(path, b);
}

for (const job of jobs) {
  const gabc = readFileSync(join(HERE, "data", "learn", "gabc", `${job.gb_id}.gabc`), "utf8");
  const style = STYLE_PROFILES[job.style] || null;
  const evs = await h.timeline(gabc, { bpm: job.bpm, voice: true, expression: true, seed: 1, style,
    officePart: parseGabcHeaders(gabc)["office-part"] });
  const plan = buildVoicePlan(evs);
  const LEAD = 0.6, notes = [], segs = [], nl = [];
  let end = 0;
  for (const ev of evs) {
    const p = plan.get(ev);
    if (!p || !ev.sounding || ev.midi === null) continue;
    const when = ev.start + LEAD;
    const ss = p.segs.map((s) => ({ ...s, a: when + s.a, b: when + s.b }));
    notes.push({ type: "note", t: when, midi: ev.midi + job.shift, vel: ev.velocity ?? 0.8, acc: !!ev.accented,
      rep: p.rep, round: !!ev.round, segs: ss });
    nl.push([when, ev.duration]);
    for (const s of ss) segs.push({ a: +s.a.toFixed(4), b: +s.b.toFixed(4), ph: s.ph, w: s.w || 0, cd: s.cd || 0 });
    end = Math.max(end, when + ev.duration);
  }
  const p = new Proc({ processorOptions: { choir: job.choir, voices: 8, seed: 20260, style, notes } });
  p.singers = [p.singers[job.singer || 0]];
  const s = p.singers[0];
  s.mic = { d: Int32Array.of(0), gL: Float32Array.of(1), gR: Float32Array.of(1),
    rd: new Int32Array(0), rL: new Float32Array(0), rR: new Float32Array(0) };
  s.lag = 0; s.off = 0;
  p.outGain = 0.5;
  const N = Math.ceil((end + 1) * SRATE / 128), out = new Float32Array(N * 128);
  const L = new Float32Array(128), R = new Float32Array(128);
  for (let k = 0; k < N; k++) {
    globalThis.currentTime = k * 128 / SRATE;
    p.process([], [[L, R]]);
    out.set(L, k * 128);
  }
  wavF32(`${job.out}.wav`, out);
  writeFileSync(`${job.out}.json`, JSON.stringify({ notes: nl, segs }));
  console.log(`${job.out} : ${nl.length} notes, ${segs.length} segments`);
}
process.exit(0);
