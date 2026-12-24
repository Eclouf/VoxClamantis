// audio-export.js — export du rendu sonore en WAV.
// La pièce est rejouée dans un OfflineAudioContext (plus vite que le temps
// réel, sans dépendre de la charge de la page) par des moteurs OrganEngine
// neufs, branchés sur les MÊMES banques : les AudioBuffer déjà décodés
// sont réutilisés, aucun téléchargement. Mêmes événements que la lecture
// (interprétation, transposition, accompagnement compris) : le fichier est
// ce que l'on entend au lecteur.

import { OrganEngine } from "./engine.js";
import { VoiceEngine } from "./voice/voice-engine.js";

const SAMPLE_RATE = 48000;   // celui des banques : aucun rééchantillonnage
const LEAD_IN = 0.1;         // s de silence avant la première note
const TAIL = 6;              // s rendues après la fin : queues réelles 2–4 s
const SILENCE = 10 ** (-72 / 20);  // seuil de fin de queue (-72 dBFS)
const PEAK_MAX = 0.98;       // la somme des pistes ne doit pas écrêter

/**
 * Rend les pistes et renvoie { buffer, peak, gain, duration }.
 * @param tracks [{ bank | voice:{choir, seed}, events, volume, transpose, releaseLead? }]
 * @param duration durée de la pièce (s)
 */
export async function renderOffline(tracks, duration) {
  const len = Math.ceil((LEAD_IN + duration + TAIL) * SAMPLE_RATE);
  const ctx = new OfflineAudioContext(2, len, SAMPLE_RATE);
  const engines = [];
  for (const t of tracks) {
    if (t.voice && t.events && t.events.length) {
      // chœur : notes accumulées puis transmises à la création du nœud
      const eng = new VoiceEngine(ctx, { choir: t.voice.choir, seed: t.voice.seed, style: t.voice.style || null, offline: true, volume: t.volume, transpose: t.transpose || 0 });
      engines.push(eng);
      await eng.prepare(t.events);
      for (const ev of t.events) if (ev.sounding && ev.midi !== null) eng.noteOn(ev, LEAD_IN + ev.start);
      await eng.commit();
      continue;
    }
    if (!t.bank || !t.events || !t.events.length) continue;
    const eng = new OrganEngine(ctx, t.bank, {
      volume: t.volume, transpose: t.transpose || 0, releaseLead: t.releaseLead ?? null
    });
    engines.push(eng);
    await eng.prepare(t.events);
    // l'horloge hors ligne est arrêtée (currentTime = 0) : toutes les notes
    // sont programmées d'avance, aucune n'arrive en retard
    for (const ev of t.events) {
      if (ev.sounding && ev.midi !== null) await eng.noteOn(ev, LEAD_IN + ev.start);
    }
  }
  const errors = engines.reduce((n, e) => n + (e.errors || 0), 0);
  const buffer = await ctx.startRendering();

  // pic de la somme : réduit seulement si la somme dépasse PEAK_MAX
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const x = buffer.getChannelData(c);
    for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > peak) peak = a; }
  }
  const gain = peak > PEAK_MAX ? PEAK_MAX / peak : 1;

  // fin : dernier échantillon audible + 0,3 s (la queue s'éteint d'elle-même)
  let last = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const x = buffer.getChannelData(c);
    for (let i = x.length - 1; i > last; i--) if (Math.abs(x[i]) > SILENCE) { last = i; break; }
  }
  const frames = Math.min(buffer.length, last + Math.round(0.3 * SAMPLE_RATE));
  return { buffer, frames, peak, gain, errors, duration: frames / SAMPLE_RATE };
}

/**
 * Échantillons 16 bits par canal (Int16Array), communs au WAV et au MP3 :
 * gain anti-écrêtage, dither triangulaire (TPDF) pour la réduction en
 * 16 bits, fondu de 20 ms sur la coupe finale.
 */
export function toInt16(buffer, frames, gain = 1) {
  const ch = Math.min(2, buffer.numberOfChannels);
  const fade = Math.min(frames, Math.round(0.02 * buffer.sampleRate));
  const out = [];
  for (let c = 0; c < ch; c++) {
    const x = buffer.getChannelData(c);
    const y = new Int16Array(frames);
    for (let i = 0; i < frames; i++) {
      const g = i >= frames - fade ? gain * (frames - i) / fade : gain;
      let v = x[i] * g + (Math.random() - Math.random()) / 32768;
      v = v < -1 ? -1 : v > 1 ? 1 : v;
      y[i] = Math.round(v * 32767);
    }
    out.push(y);
  }
  return out;
}

/** WAV PCM 16 bits (lisible partout) depuis toInt16(). */
export function encodeWav16(channels, sampleRate) {
  const ch = channels.length, frames = channels[0].length;
  const bytes = 44 + frames * ch * 2;
  const out = new DataView(new ArrayBuffer(bytes));
  const str = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); out.setUint32(4, bytes - 8, true); str(8, "WAVE");
  str(12, "fmt "); out.setUint32(16, 16, true); out.setUint16(20, 1, true);
  out.setUint16(22, ch, true); out.setUint32(24, sampleRate, true);
  out.setUint32(28, sampleRate * ch * 2, true); out.setUint16(32, ch * 2, true);
  out.setUint16(34, 16, true);
  str(36, "data"); out.setUint32(40, frames * ch * 2, true);
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < ch; c++) { out.setInt16(o, channels[c][i], true); o += 2; }
  }
  return new Blob([out.buffer], { type: "audio/wav" });
}

/**
 * MP3 (lamejs dans un Worker : la page reste réactive pendant
 * l'encodage). Les tableaux sont transférés, donc vidés côté appelant.
 */
export function encodeMp3(channels, sampleRate, { kbps = 192, onProgress = null } = {}) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL("./mp3-worker.js", import.meta.url), { type: "module" });
    w.onmessage = (e) => {
      if (e.data.progress !== undefined) { if (onProgress) onProgress(e.data.progress); return; }
      w.terminate();
      if (e.data.error) reject(new Error(e.data.error)); else resolve(e.data.mp3);
    };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || "worker MP3")); };
    const [left, right] = channels;
    w.postMessage({ left, right: right || null, sampleRate, kbps },
      [left.buffer, ...(right ? [right.buffer] : [])]);
  });
}

/**
 * FLAC sans perte (js/flac.js dans un Worker) : mêmes échantillons 16 bits
 * que le WAV, environ moitié moins lourd. Tableaux transférés.
 */
export function encodeFlacFile(channels, sampleRate, { title = "", onProgress = null } = {}) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL("./flac-worker.js", import.meta.url), { type: "module" });
    w.onmessage = (e) => {
      if (e.data.progress !== undefined) { if (onProgress) onProgress(e.data.progress); return; }
      w.terminate();
      if (e.data.error) reject(new Error(e.data.error)); else resolve(e.data.flac);
    };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || "worker FLAC")); };
    w.postMessage({ channels, sampleRate, title }, channels.map((c) => c.buffer));
  });
}
