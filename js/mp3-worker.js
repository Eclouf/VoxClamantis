// mp3-worker.js — encodage MP3 hors du fil principal (lamejs, LGPL,
// vendor/lamejs.js non modifié). Reçoit { left, right, sampleRate, kbps }
// (Int16Array transférés), renvoie { mp3: Blob } ou { error }.
import { Mp3Encoder } from "../vendor/lamejs.js";

const BLOCK = 1152 * 8;   // multiple de la trame MP3 (1152 échantillons)

self.onmessage = (e) => {
  try {
    const { left, right, sampleRate, kbps } = e.data;
    const enc = new Mp3Encoder(right ? 2 : 1, sampleRate, kbps);
    const parts = [];
    for (let i = 0; i < left.length; i += BLOCK) {
      const l = left.subarray(i, i + BLOCK);
      const out = right ? enc.encodeBuffer(l, right.subarray(i, i + BLOCK)) : enc.encodeBuffer(l);
      if (out.length) parts.push(new Uint8Array(out));
      if ((i / BLOCK) % 40 === 0) self.postMessage({ progress: i / left.length });
    }
    const end = enc.flush();
    if (end.length) parts.push(new Uint8Array(end));
    self.postMessage({ mp3: new Blob(parts, { type: "audio/mpeg" }) });
  } catch (err) {
    self.postMessage({ error: String(err && err.message ? err.message : err) });
  }
};
