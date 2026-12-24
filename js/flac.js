// flac.js — encodeur FLAC (compression sans perte), sans dépendance.
//
// Sous-ensemble du format (https://www.rfc-editor.org/rfc/rfc9639) choisi
// pour rester court et lisible par tous les lecteurs :
//  - PCM 16 bits, 1 ou 2 canaux, blocs fixes de 4096 échantillons ;
//  - sous-trames CONSTANT, FIXED (prédicteurs d'ordre 0 à 4) ou VERBATIM,
//    la plus courte l'emporte ;
//  - stéréo : gauche/droite, gauche/côté, côté/droite ou milieu/côté, au
//    plus court ;
//  - résidus en codage de Rice partitionné (ordre de partition 0 à 6) ;
//  - STREAMINFO avec MD5 des échantillons (vérifiable par `flac -t`) et
//    VORBIS_COMMENT (titre, logiciel).
// Gain typique : 45 à 60 % de la taille du WAV 16 bits, à l'identique.

const BLOCK = 4096;

/* ---------- écriture bit à bit ---------- */

class BitWriter {
  constructor(size = 1 << 16) {
    this.buf = new Uint8Array(size);
    this.pos = 0;      // octet courant
    this.acc = 0;      // bits en attente (toujours < 8 entre deux appels)
    this.nacc = 0;
  }
  _grow(extra) {
    if (this.pos + extra < this.buf.length) return;
    const n = new Uint8Array(Math.max(this.buf.length * 2, this.pos + extra + 1024));
    n.set(this.buf.subarray(0, this.pos));
    this.buf = n;
  }
  /** n bits (n ≤ 32) de v, poids fort d'abord ; v pris non signé sur n bits. */
  write(v, n) {
    if (n > 24) {   // l'accumulateur entier tient 31 bits : deux moitiés
      this.write(Math.floor(v / 65536) & 0xffff, n - 16);
      this.write(v & 0xffff, 16);
      return;
    }
    if (this.pos + 4 >= this.buf.length) this._grow(4);
    let acc = (this.acc << n) | (v & ((1 << n) - 1));
    let nacc = this.nacc + n;
    while (nacc >= 8) { nacc -= 8; this.buf[this.pos++] = (acc >>> nacc) & 0xff; }
    this.acc = acc & ((1 << nacc) - 1);
    this.nacc = nacc;
  }
  /** Entier signé sur n bits (complément à deux). */
  writeSigned(v, n) { this.write(v < 0 ? v + 2 ** n : v, n); }
  /** q zéros puis un 1 (partie unaire du code de Rice). */
  writeUnary(q) {
    if (this.pos + (q >> 3) + 4 >= this.buf.length) this._grow((q >> 3) + 4);
    while (q >= 16) { this.write(0, 16); q -= 16; }
    this.write(1, q + 1);
  }
  alignByte() { if (this.nacc) this.write(0, 8 - this.nacc); }
  get bitLength() { return this.pos * 8 + this.nacc; }
  bytes() { return this.buf.subarray(0, this.pos); }
}

/* ---------- CRC ---------- */

const CRC8 = new Uint8Array(256), CRC16 = new Uint16Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff;
  CRC8[i] = c;
  let d = i << 8;
  for (let k = 0; k < 8; k++) d = d & 0x8000 ? ((d << 1) ^ 0x8005) & 0xffff : (d << 1) & 0xffff;
  CRC16[i] = d;
}
function crc8(b, from, to) { let c = 0; for (let i = from; i < to; i++) c = CRC8[c ^ b[i]]; return c; }
function crc16(b, from, to) { let c = 0; for (let i = from; i < to; i++) c = ((c << 8) ^ CRC16[(c >> 8) ^ b[i]]) & 0xffff; return c; }

/* ---------- MD5 (STREAMINFO) ---------- */

const MD5_S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);

/** MD5 d'un Uint8Array → 16 octets. */
export function md5(data) {
  const len = data.length;
  const total = ((len + 8) >> 6) + 1 << 6;
  const m = new Uint8Array(total);
  m.set(data);
  m[len] = 0x80;
  const dv = new DataView(m.buffer);
  dv.setUint32(total - 8, (len * 8) >>> 0, true);
  dv.setUint32(total - 4, Math.floor(len / 2 ** 29), true);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const w = new Uint32Array(16);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, true);
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f, g;
      const r = i >> 4;
      if (r === 0) { f = (b & c) | (~b & d); g = i; }
      else if (r === 1) { f = (d & b) | (~d & c); g = (5 * i + 1) & 15; }
      else if (r === 2) { f = b ^ c ^ d; g = (3 * i + 5) & 15; }
      else { f = c ^ (b | ~d); g = (7 * i) & 15; }
      const s = MD5_S[(r << 2) | (i & 3)];
      const t = (a + f + MD5_K[i] + w[g]) >>> 0;
      a = d; d = c; c = b;
      b = (b + ((t << s) | (t >>> (32 - s)))) >>> 0;
    }
    a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0; c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0;
  }
  const out = new Uint8Array(16), ov = new DataView(out.buffer);
  [a0, b0, c0, d0].forEach((v, i) => ov.setUint32(i * 4, v, true));
  return out;
}

/* ---------- prédiction et codage de Rice ---------- */

/** Résidus du prédicteur fixe d'ordre `order` (x : Int32Array). */
function fixedResidual(x, n, order, out) {
  for (let i = order; i < n; i++) {
    let p;
    switch (order) {
      case 0: p = 0; break;
      case 1: p = x[i - 1]; break;
      case 2: p = 2 * x[i - 1] - x[i - 2]; break;
      case 3: p = 3 * x[i - 1] - 3 * x[i - 2] + x[i - 3]; break;
      default: p = 4 * x[i - 1] - 6 * x[i - 2] + 4 * x[i - 3] - x[i - 4];
    }
    out[i - order] = x[i] - p;
  }
  return n - order;
}

/** Meilleur paramètre de Rice pour un segment ; coût en bits dans riceBits.
    Coût estimé : count·(k+1) + sum/2^k (partie unaire), comparé pour k-1,
    k, k+1 autour de log2(moyenne). Sans allocation : appelé très souvent. */
let riceBits = 0;
const INV = Float64Array.from({ length: 32 }, (_, k) => 2 ** -k);
function riceParam(sum, count) {
  if (count === 0) { riceBits = 0; return 0; }
  const mean = (sum / count) | 0;   // moyenne < 2^30
  const k = mean > 1 ? Math.min(29, 31 - Math.clz32(mean)) : 0;
  let bestK = k, best = count * (k + 1) + Math.floor(sum * INV[k]);
  if (k > 0) {
    const b = count * k + Math.floor(sum * INV[k - 1]);
    if (b < best) { best = b; bestK = k - 1; }
  }
  const b = count * (k + 2) + Math.floor(sum * INV[k + 1]);
  if (b < best) { best = b; bestK = k + 1; }
  riceBits = best;
  return bestK;
}

/** Plan de codage du résidu : ordre de partition, paramètres, coût. */
const MAX_PARTITION = 6;   // au-delà, gain négligeable pour beaucoup de calcul
const sumsA = new Float64Array(64), sumsB = new Float64Array(64), ksTmp = new Uint8Array(64);
function planResidual(res, count, n, order) {
  // sommes |zigzag| par plus petite partition (ordre max), puis fusion
  let maxP = 0;
  while (maxP < MAX_PARTITION && (n >> (maxP + 1)) > order && n % (1 << (maxP + 1)) === 0) maxP++;
  let sums = sumsA, other = sumsB;
  const part = n >> maxP;
  let idx = 0;
  for (let p = 0; p < (1 << maxP); p++) {
    const len = p === 0 ? part - order : part;
    let s = 0;
    for (let i = 0; i < len; i++) { const r = res[idx++]; s += r >= 0 ? 2 * r : -2 * r - 1; }
    sums[p] = s;
  }
  let best = null;
  for (let p = maxP; p >= 0; p--) {
    const np = 1 << p, plen = n >> p;
    let bits = 0, big = false;
    for (let j = 0; j < np; j++) {
      const k = riceParam(sums[j], j === 0 ? plen - order : plen);
      ksTmp[j] = k; bits += riceBits;
      if (k > 14) big = true;
    }
    bits += np * (big ? 5 : 4);
    if (!best || bits < best.bits) best = { p, ks: ksTmp.slice(0, np), bits, big };
    if (p > 0) {   // fusion deux à deux pour l'ordre inférieur
      for (let j = 0; j < np >> 1; j++) other[j] = sums[2 * j] + sums[2 * j + 1];
      const t = sums; sums = other; other = t;
    }
  }
  best.bits += 2 + 4;
  return best;
}

function writeResidual(bw, res, n, order, plan) {
  bw.write(plan.big ? 1 : 0, 2);
  bw.write(plan.p, 4);
  const plen = n >> plan.p;
  let idx = 0;
  plan.ks.forEach((k, j) => {
    bw.write(k, plan.big ? 5 : 4);
    const len = j === 0 ? plen - order : plen;
    const mask = (1 << k) - 1;
    for (let i = 0; i < len; i++) {
      const r = res[idx++];
      const u = r >= 0 ? r << 1 : (-r << 1) - 1;   // zigzag (résidus < 2^30)
      const q = u >>> k;
      if (q < 16 && k <= 8) bw.write((1 << k) | (u & mask), q + 1 + k);   // cas courant : un seul appel
      else { bw.writeUnary(q); if (k) bw.write(u & mask, k); }
    }
  });
}

/** Choisit la sous-trame la plus courte pour un canal ; renvoie { bits, write(bw) }. */
function planSubframe(x, n, bps, scratch) {
  let constant = true;
  for (let i = 1; i < n && constant; i++) if (x[i] !== x[0]) constant = false;
  if (constant) {
    return { bits: 8 + bps, write: (bw) => { bw.write(0, 8); bw.writeSigned(x[0], bps); } };
  }
  let best = { bits: 8 + n * bps, write: (bw) => {
    bw.write(0b00000010, 8);
    for (let i = 0; i < n; i++) bw.writeSigned(x[i], bps);
  } };
  for (let order = 0; order <= 4 && order < n; order++) {
    const res = scratch[order];
    const count = fixedResidual(x, n, order, res);
    const plan = planResidual(res, count, n, order);
    const bits = 8 + order * bps + plan.bits;
    if (bits < best.bits) {
      best = { bits, write: (bw) => {
        bw.write(0b00010000 | (order << 1), 8);
        for (let i = 0; i < order; i++) bw.writeSigned(x[i], bps);
        writeResidual(bw, res, n, order, plan);
      } };
    }
  }
  return best;
}

/* ---------- trames ---------- */

function utf8Number(bw, v) {
  if (v < 0x80) { bw.write(v, 8); return; }
  let n = 2;
  while (v >= 2 ** (5 * n + 1)) n++;
  bw.write(((0xff00 >> n) & 0xff) | Math.floor(v / 2 ** (6 * (n - 1))), 8);
  for (let i = n - 2; i >= 0; i--) bw.write(0x80 | (Math.floor(v / 2 ** (6 * i)) & 0x3f), 8);
}

const RATE_CODES = { 88200: 1, 176400: 2, 192000: 3, 8000: 4, 16000: 5, 22050: 6, 24000: 7, 32000: 8, 44100: 9, 48000: 10, 96000: 11 };

function encodeFrame(bw, chans, start, n, frameNo, sampleRate, scratch) {
  const nch = chans.length;
  // canaux de travail en Int32 (le côté demande 17 bits) ; chaque canal
  // candidat a ses propres tampons : les plans gardent leurs résidus
  const [L, R, S, M] = scratch;
  for (let i = 0; i < n; i++) L.x[i] = chans[0][start + i];
  let assign = 0, subs;
  if (nch === 1) {
    subs = [planSubframe(L.x, n, 16, L.res)];
  } else {
    for (let i = 0; i < n; i++) {
      const l = L.x[i], r = chans[1][start + i];
      R.x[i] = r; S.x[i] = l - r; M.x[i] = (l + r) >> 1;
    }
    const pl = planSubframe(L.x, n, 16, L.res);
    const pr = planSubframe(R.x, n, 16, R.res);
    const ps = planSubframe(S.x, n, 17, S.res);
    const pm = planSubframe(M.x, n, 16, M.res);
    const opts = [
      { a: 1, s: [pl, pr] }, { a: 8, s: [pl, ps] }, { a: 9, s: [ps, pr] }, { a: 10, s: [pm, ps] }
    ];
    let best = opts[0];
    for (const o of opts) if (o.s[0].bits + o.s[1].bits < best.s[0].bits + best.s[1].bits) best = o;
    assign = best.a; subs = best.s;
  }
  const head = bw.pos;   // trames alignées sur l'octet
  bw.write(0xfff8, 16);
  const bsCode = n === BLOCK ? 12 : 7;
  bw.write(bsCode, 4);
  bw.write(RATE_CODES[sampleRate] || 0, 4);
  bw.write(assign, 4);
  bw.write(0b100, 3);   // 16 bits
  bw.write(0, 1);
  utf8Number(bw, frameNo);
  if (bsCode === 7) bw.write(n - 1, 16);
  bw.write(crc8(bw.buf, head, bw.pos), 8);
  for (const s of subs) s.write(bw);
  bw.alignByte();
  bw.write(crc16(bw.buf, head, bw.pos), 16);
  return bw.pos - head;
}

const newRes = (n) => Array.from({ length: 5 }, () => new Int32Array(n));

/**
 * Int16Array par canal (1 ou 2) → Uint8Array du fichier FLAC.
 * opts : { title, onProgress(p) }.
 */
export function encodeFlac(channels, sampleRate, { title = "", onProgress = null } = {}) {
  const nch = channels.length, frames = channels[0].length;
  if (nch < 1 || nch > 2) throw new Error("FLAC : 1 ou 2 canaux");
  const bw = new BitWriter(Math.max(1 << 16, Math.round(frames * nch * 1.2)));
  const scratch = Array.from({ length: 4 }, () => ({ x: new Int32Array(BLOCK), res: newRes(BLOCK) }));

  // en-tête : réservé ici, STREAMINFO rempli à la fin (tailles de trame)
  const vendor = "Vox Clamantis";
  const tags = ["ENCODER=Vox Clamantis (FLAC)", ...(title ? [`TITLE=${title}`] : [])];
  const enc = new TextEncoder();
  const vbytes = enc.encode(vendor), tbytes = tags.map((t) => enc.encode(t));
  const vcLen = 4 + vbytes.length + 4 + tbytes.reduce((a, t) => a + 4 + t.length, 0);
  const headLen = 4 + 4 + 34 + 4 + vcLen;
  bw.pos = headLen;   // les octets de tête seront écrits à la fin

  let minF = Infinity, maxF = 0, frameNo = 0;
  for (let start = 0; start < frames; start += BLOCK, frameNo++) {
    const n = Math.min(BLOCK, frames - start);
    const size = encodeFrame(bw, channels, start, n, frameNo, sampleRate, scratch);
    minF = Math.min(minF, size); maxF = Math.max(maxF, size);
    if (onProgress && frameNo % 32 === 0) onProgress(start / frames);
  }
  const out = bw.bytes();

  // MD5 des échantillons entrelacés, petit-boutiens signés
  const pcm = new Uint8Array(frames * nch * 2);
  const pv = new DataView(pcm.buffer);
  for (let i = 0, o = 0; i < frames; i++) {
    for (let c = 0; c < nch; c++, o += 2) pv.setInt16(o, channels[c][i], true);
  }
  const sum = md5(pcm);

  const hw = new BitWriter(headLen + 8);
  for (const ch of "fLaC") hw.write(ch.charCodeAt(0), 8);
  hw.write(0, 1); hw.write(0, 7); hw.write(34, 24);              // STREAMINFO
  // un seul bloc court : sa taille (16 au moins, minimum imposé par le format)
  const bs = frames < BLOCK ? Math.max(16, frames) : BLOCK;
  hw.write(bs, 16); hw.write(bs, 16);
  hw.write(minF === Infinity ? 0 : minF, 24); hw.write(maxF, 24);
  hw.write(sampleRate, 20); hw.write(nch - 1, 3); hw.write(15, 5);
  hw.write(Math.floor(frames / 2 ** 32), 4); hw.write(frames >>> 0, 32);
  for (const b of sum) hw.write(b, 8);
  hw.write(1, 1); hw.write(4, 7); hw.write(vcLen, 24);            // VORBIS_COMMENT (dernier)
  const le32 = (v) => { for (let i = 0; i < 4; i++) hw.write((v >>> (8 * i)) & 0xff, 8); };
  le32(vbytes.length); for (const b of vbytes) hw.write(b, 8);
  le32(tbytes.length);
  for (const t of tbytes) { le32(t.length); for (const b of t) hw.write(b, 8); }
  out.set(hw.bytes(), 0);
  if (onProgress) onProgress(1);
  return out;
}
