// flac-worker.js — encodage FLAC hors du fil principal (js/flac.js).
// Reçoit { channels: Int16Array[], sampleRate, title }, renvoie
// { flac: Blob } ou { error } ; { progress } pendant l'encodage.
import { encodeFlac } from "./flac.js";

self.onmessage = (e) => {
  try {
    const { channels, sampleRate, title } = e.data;
    const bytes = encodeFlac(channels, sampleRate, {
      title,
      onProgress: (p) => self.postMessage({ progress: p })
    });
    self.postMessage({ flac: new Blob([bytes], { type: "audio/flac" }) });
  } catch (err) {
    self.postMessage({ error: String(err && err.message ? err.message : err) });
  }
};
