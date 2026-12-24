// test-flac.mjs — encodeur FLAC (js/flac.js) : MD5, structure, et décodage
// par ffmpeg (identité échantillon par échantillon) quand ffmpeg est présent.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { test } from "./harness.mjs";
import { encodeFlac, md5 } from "../js/flac.js";

/** Signal 16 bits pseudo-aléatoire, mélange de cas difficiles. */
function signal(frames, nch, seed = 1) {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32);
  const chans = Array.from({ length: nch }, () => new Int16Array(frames));
  for (let i = 0; i < frames; i++) {
    const t = i / 48000;
    const zone = Math.floor(i / 6000) % 5;
    for (let c = 0; c < nch; c++) {
      let v;
      if (zone === 0) v = 9000 * Math.sin(2 * Math.PI * (220 + 3 * c) * t) + 300 * (rnd() - 0.5);   // voix
      else if (zone === 1) v = 0;                                                                  // silence
      else if (zone === 2) v = (rnd() - 0.5) * 65535;                                              // bruit plein
      else if (zone === 3) v = i % 2 ? 32767 : -32768;                                             // extrêmes
      else v = c ? -chans[0][i] : 12000 * Math.sin(2 * Math.PI * 440 * t);                         // stéréo opposée
      chans[c][i] = Math.max(-32768, Math.min(32767, Math.round(v)));
    }
  }
  return chans;
}

function interleave(chans) {
  const n = chans[0].length, out = Buffer.alloc(n * chans.length * 2);
  for (let i = 0, o = 0; i < n; i++) for (const c of chans) { out.writeInt16LE(c[i], o); o += 2; }
  return out;
}

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;

await test("MD5 conforme (comparé à node:crypto)", () => {
  for (const len of [0, 1, 55, 56, 64, 1000, 100003]) {
    const d = new Uint8Array(len).map((_, i) => (i * 31 + 7) & 0xff);
    assert.equal(Buffer.from(md5(d)).toString("hex"), createHash("md5").update(d).digest("hex"), `longueur ${len}`);
  }
});

await test("FLAC : en-tête, STREAMINFO et MD5 des échantillons", () => {
  const chans = signal(30000, 2);
  const f = encodeFlac(chans, 48000, { title: "Puer natus est" });
  assert.equal(Buffer.from(f.subarray(0, 4)).toString(), "fLaC");
  const dv = new DataView(f.buffer, f.byteOffset);
  assert.equal(f[4] & 0x7f, 0, "STREAMINFO en premier");
  const sr = (dv.getUint32(18) >>> 12);
  assert.equal(sr, 48000);
  assert.equal(((f[20] >> 1) & 7) + 1, 2, "2 canaux");
  assert.equal(Buffer.from(f.subarray(26, 42)).toString("hex"), createHash("md5").update(interleave(chans)).digest("hex"));
  assert.ok(Buffer.from(f).includes(Buffer.from("TITLE=Puer natus est")), "titre en VORBIS_COMMENT");
});

await test("FLAC : décodé par ffmpeg à l'identique (mono, stéréo, bloc court)" + (hasFfmpeg ? "" : " — ffmpeg absent, ignoré"), () => {
  if (!hasFfmpeg) return;
  for (const [frames, nch, rate] of [[50000, 2, 48000], [20000, 1, 44100], [1000, 2, 48000], [4096 * 3, 2, 22050], [7, 1, 48000]]) {
    const chans = signal(frames, nch, frames);
    const f = encodeFlac(chans, rate);
    const r = spawnSync("ffmpeg", ["-v", "error", "-f", "flac", "-i", "-", "-f", "s16le", "-"], { input: Buffer.from(f), maxBuffer: 1 << 28 });
    assert.equal(r.stderr.toString().trim(), "", `ffmpeg sans erreur (${frames}×${nch})`);
    assert.ok(r.stdout.equals(interleave(chans)), `échantillons identiques (${frames}×${nch} à ${rate} Hz)`);
  }
});

await test("FLAC : compression sur un signal de chant (sinus + léger bruit)", () => {
  const n = 48000 * 4, l = new Int16Array(n), r = new Int16Array(n);
  let s = 7;
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) >>> 0;
    const v = 8000 * Math.sin(2 * Math.PI * 196 * i / 48000) * (0.6 + 0.4 * Math.sin(i / 20000)) + ((s / 2 ** 32) - 0.5) * 40;
    l[i] = Math.round(v); r[i] = Math.round(v * 0.9);
  }
  const f = encodeFlac([l, r], 48000);
  const ratio = f.length / (n * 4);
  assert.ok(ratio < 0.5, `taille ${(ratio * 100).toFixed(0)} % du PCM`);
});
