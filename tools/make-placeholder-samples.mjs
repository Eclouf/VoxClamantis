// make-placeholder-samples.mjs — génère des WAV placeholder + bank-*.json.
// ⚠️  CE SONT DES PLACEHOLDERS DE DÉVELOPPEMENT (synthèse additive simple),
// PAS des enregistrements d'orgue réels. Remplacer par de vraies prises
// (voir docs/03-schemas.md et docs/04-plan.md étape 1).
// Usage : node tools/make-placeholder-samples.mjs

import { writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "samples", "audio");
const SR = 22050;

const NAMES = ["do", "do#", "ré", "ré#", "mi", "fa", "fa#", "sol", "sol#", "la", "la#", "si"];
const midiName = (m) => `${NAMES[m % 12]}${Math.floor(m / 12) - 1}`;
const freq = (m) => 440 * Math.pow(2, (m - 69) / 12);

// harmoniques type orgue (amplitudes relatives)
const HARMONICS = [
  [1, 1.0], [2, 0.55], [3, 0.28], [4, 0.16], [5, 0.09], [6, 0.05]
];

function* tone(freqHz, durSec, { attack = 0.01, decay = null, chiff = 0 } = {}) {
  const n = Math.floor(SR * durSec);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    let env;
    if (decay) env = Math.exp(-t / decay);
    else {
      env = Math.min(1, t / attack);
      env = env * env * (3 - 2 * env); // smoothstep
    }
    let s = 0;
    for (const [h, a] of HARMONICS) s += a * Math.sin(2 * Math.PI * freqHz * h * t + h * 0.3);
    // léger « souffle » d'anche en attaque
    if (chiff > 0 && t < 0.08) s += chiff * (Math.random() * 2 - 1) * (1 - t / 0.08);
    yield s * env * 0.22;
  }
}

function wavBuffer(samples) {
  const n = samples.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  return buf;
}

function writeWav(path, samples) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, wavBuffer([...samples]));
}

const ATTACK_DUR = 0.4, HOLD_DUR = 2.6, RELEASE_DUR = 1.4;
const LOOP_START = 0.8, LOOP_END = 2.2;   // zone stable de la tenue

// tessiture placeholder : la3 (midi 57) ±. On couvre 45–79 chromatique.
const MIDIS = [];
for (let m = 45; m <= 79; m++) MIDIS.push(m);

const notes = {};
for (const m of MIDIS) {
  const dir = join(OUT, `m${m}`);
  const f = freq(m);
  const slug = midiName(m).replace("#", "s");
  writeWav(join(dir, `attack_${slug}.wav`), tone(f, ATTACK_DUR, { attack: 0.05, chiff: 0.15 }));
  writeWav(join(dir, `hold_${slug}.wav`), tone(f, HOLD_DUR, { attack: 0.01 }));
  writeWav(join(dir, `release_${slug}.wav`), tone(f, RELEASE_DUR, { decay: 0.45 }));
  const rel = `samples/audio/m${m}/release_${slug}.wav`;
  notes[String(m)] = {
    midi: m,
    frequency: +f.toFixed(2),
    name: midiName(m),
    variants: [{
      attack: `samples/audio/m${m}/attack_${slug}.wav`,
      hold: `samples/audio/m${m}/hold_${slug}.wav`,
      release: rel,
      holdLoop: { start: LOOP_START, end: LOOP_END },
      holdLoopFade: 0.02,
      releaseLead: 0.06,
      releaseFade: 0.02,
      attackFade: 0.008,
      gain: 0.85
    }]
  };
}

const bank = {
  version: 1,
  name: "PLACEHOLDER — synthèse additive, pas un vrai orgue",
  license: "Généré localement par tools/make-placeholder-samples.mjs — à remplacer par des enregistrements réels",
  sampleRate: SR,
  settings: { maxTransposeSemitones: 6, defaultRank: "principal" },
  notes
};

mkdirSync(join(ROOT, "samples"), { recursive: true });
writeFileSync(join(ROOT, "samples", "bank-principal.json"), JSON.stringify(bank, null, 2));
const bankPos = { ...bank, name: "PLACEHOLDER Positif — mêmes fichiers que Principal" };
writeFileSync(join(ROOT, "samples", "bank-positif.json"), JSON.stringify(bankPos, null, 2));

console.log(`OK : ${MIDIS.length} notes × 3 WAV → samples/audio/, banks écrites.`);
