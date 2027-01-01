// choir-worklet.js — chœur à l'unisson par synthèse formantique (AudioWorklet).
//
// Chaque chanteur est un modèle source-filtre complet (d'après Klatt 1980 /
// KLGLOTT88) :
//  - source glottique : dérivée du débit (impulsion polynomiale, quotient
//    ouvert variable avec l'effort), avec les irrégularités d'une vraie
//    voix — jitter et shimmer corrélés d'un cycle à l'autre, souffle
//    pulsé (bruit aigu modulé par le débit glottique), dérive lente de justesse, vibrato quasi nul (monastique)
//    qui ne s'installe que sur les notes tenues, « scoop » d'attaque ;
//  - conduit vocal : 6 formants en cascade + paire pôle/zéro nasale, dont
//    les cibles suivent l'articulation avec des constantes de temps de
//    coarticulation (transitions consonne ↔ voyelle, glissement entre
//    voyelles) ;
//  - bruit d'articulation en parallèle : fricatives (s, ʃ, f, v), bruits
//    d'explosion des occlusives selon le lieu (lèvres, dents, voile),
//    affriquées (tʃ, dʒ, ts, dz), battement du r, inspirations.
// L'unisson naît des différences entre chanteurs : pupitres mêlés (basses,
// barytons, ténors / altos, sopranos) chantant tous la même note avec leur
// propre conduit vocal et leur aisance selon la tessiture, léger désaccord,
// retard d'attaque propre, conduite de la hauteur « en ressort » (glissé en
// S, erreur d'intonation corrigée à l'oreille), micro-instabilité de la
// hauteur et des formants, place stéréo. Dans un mot, les consonnes
// marquées w=1 gardent la voix portée (legato).
//
// Schola en arc de cercle (une ou deux rangées en quinconce) prise par une
// paire de micros selon un protocole de prise réelle (ORTF, paire espacée,
// ou paire + renfort central) : chaque chantre a ses trajets propres
// (distance, directivité, réflexion du sol), sa puissance, son
// minutage (anticipe / retient chaque note), la longueur de ses consonnes
// et ses respirations.
//
// Messages (port) : { type: "note", t, midi, vel, acc, rep, round, segs:[{a,b,ph,amp}] }
// (round : sommet de torculus, arrondi)
// (temps absolus du contexte), { type: "stop" }, { type: "choir", choir }.
// processorOptions : { choir, voices, seed, style, mics, notes } (notes : rendu
// hors ligne ; mics : "ortf" | "ab" | "abc").

const SR = sampleRate;
const CTRL = 32;                 // pas de contrôle (0,67 ms à 48 kHz)
const DT = CTRL / SR;
const TAU2 = 2 * Math.PI;

// ---- source glottique LF (Fant 1995), pilotée par le seul Rd ----
// Rd (0,3 voix pressée … 2,7 voix soufflée) fixe ensemble quotient ouvert,
// asymétrie et phase de retour : Ra = (4,8 Rd − 1)/100, Rk = (22,4 + 11,8 Rd)/100,
// Rg = Rk / (4 (0,11 Rd / (0,5 + 1,2 Rk) − Ra)). Une période de la dérivée du
// débit (g) et du débit (u, max 1) est tabulée pour RD_K valeurs de Rd
// (espacement logarithmique) ; lecture interpolée en phase et en Rd.
const LF_N = 1024, RD_MIN = 0.3, RD_MAX = 2.7, RD_K = 49;
const RD_LOG = Math.log(RD_MAX / RD_MIN) / (RD_K - 1);
const LF_G = new Float32Array(RD_K * LF_N), LF_U = new Float32Array(RD_K * LF_N);
const LF_TE = new Float32Array(RD_K);
(function buildLF() {
  for (let k = 0; k < RD_K; k++) {
    const Rd = RD_MIN * Math.exp(k * RD_LOG);
    const Ra = (-1 + 4.8 * Rd) / 100, Rk = (22.4 + 11.8 * Rd) / 100;
    const Rg = 0.25 * Rk / (0.11 * Rd / (0.5 + 1.2 * Rk) - Ra);
    const tp = 1 / (2 * Rg), te = tp * (1 + Rk), ta = Ra, T = 1 - te;
    let eps = 1 / ta;                       // ε·ta = 1 − exp(−ε(1 − te))
    for (let i = 0; i < 60; i++) {
      const e = Math.exp(-eps * T);
      eps -= (eps * ta - 1 + e) / (ta - T * e);
    }
    const wg = Math.PI / tp, eT = Math.exp(-eps * T);
    const R = -((1 - eT) / eps - T * eT) / (eps * ta);      // aire du retour
    const area = (a) => {                   // aire de la phase ouverte (g(te) = −1)
      const E0 = -1 / (Math.exp(a * te) * Math.sin(wg * te));
      return E0 * (Math.exp(a * te) * (a * Math.sin(wg * te) - wg * Math.cos(wg * te)) + wg) / (a * a + wg * wg);
    };
    let lo = -30, hi = 120, flo = area(lo) + R;           // α : débit nul en fin de période
    for (let i = 0; i < 100; i++) {
      const m = (lo + hi) / 2, fm = area(m) + R;
      if ((fm > 0) === (flo > 0)) { lo = m; flo = fm; } else hi = m;
    }
    const a = (lo + hi) / 2, E0 = -1 / (Math.exp(a * te) * Math.sin(wg * te));
    const gt = (t) => t < te ? E0 * Math.exp(a * t) * Math.sin(wg * t)
      : -(Math.exp(-eps * (t - te)) - eT) / (eps * ta);
    const g = new Float64Array(LF_N), u = new Float64Array(LF_N);
    let acc = 0, umax = 0;
    for (let i = 0; i < LF_N; i++) {
      g[i] = gt(i / LF_N);
      for (let j = 0; j < 8; j++) acc += gt((i + j / 8) / LF_N) / (LF_N * 8);
      u[i] = acc; if (acc > umax) umax = acc;
    }
    for (let i = 0; i < LF_N; i++) { LF_G[k * LF_N + i] = g[i] / umax; LF_U[k * LF_N + i] = Math.max(0, u[i] / umax); }
    LF_TE[k] = te;
  }
})();
// Rd de référence (effort moyen, quotient ouvert moyen du pupitre). Le
// timbre des versions ≤ 0.28 (source polynomiale + filtre d'inclinaison)
// correspondait à Rd ≈ 0,7 (hommes) et 1,25 (femmes) ; au banc d'essai
// (0.29), une voix plus timbrée se rapproche du réel : ×0,8 chez les hommes,
// ×0,65 chez les femmes (sifflantes et aigus des chœurs de femmes).
// Gain : même niveau de fondamentale qu'avant.
const RD_BASE = { men: 0.56, women: 0.81 }, RD_OQ = { men: 0.54, women: 0.69 };
const LF_GAIN = { men: 0.080, women: 0.1135 };
const kOf = (tau) => 1 - Math.exp(-DT / Math.max(1e-4, tau));

// formants (Hz) et largeurs de bande des voyelles latines, voix d'hommes
// et de femmes (voyelles pures, jamais réduites). Couleur ajustée par
// mesure sur Solesmes (Dom Gajard, Hodie) : u = « ou » détendu (F2 ≈ 1050 Hz),
// i moins pincé, e un peu plus ouvert, 3e formant groupé vers 2,5–2,65 kHz ;
// o ouvert [ɔ] (« or »), jamais fermé comme « ô » (0.27, à l'écoute).
const VOWELS = {
  men: {
    a: { F: [710, 1300, 2600, 3300, 3900], B: [80, 90, 120, 130, 170] },   // F2 1150 → 1300 Hz (0.30 : creux à 1,25–1,5 kHz face aux vrais chœurs)
    e: { F: [440, 1700, 2540, 3300, 3900], B: [70, 90, 120, 130, 170] },
    i: { F: [330, 2080, 2650, 3400, 4000], B: [55, 90, 130, 130, 170] },
    o: { F: [560, 900, 2550, 3300, 3900], B: [75, 85, 120, 130, 170] },
    u: { F: [340, 950, 2400, 3250, 3850], B: [65, 85, 120, 130, 170] }
  },
  women: {
    a: { F: [880, 1300, 2850, 3900, 4700], B: [90, 100, 140, 180, 220] },
    e: { F: [500, 1950, 2900, 3900, 4700], B: [80, 100, 140, 180, 220] },
    i: { F: [350, 2500, 3050, 4000, 4700], B: [60, 100, 150, 180, 220] },
    o: { F: [630, 1010, 2800, 3900, 4700], B: [85, 95, 140, 180, 220] },
    u: { F: [380, 1050, 2750, 3900, 4700], B: [70, 95, 140, 180, 220] }
  }
};

// spectres de bruit : deux passe-bande [F, largeur, gain] + part passe-haut.
// s, ch, f et respiration : FORME apprise sur une lecture latine (LibriVox,
// prononciation ecclésiastique ; tools/learn/consonants.py, noise_fit.json) —
// s centré vers 5,5 kHz et retombant au-delà (moins sifflant), ch vers
// 3,4 kHz sans médium, f plat, respiration sombre (pic vers 1,7 kHz) ;
// puissance totale inchangée (niveaux réglés à l'oreille)
const NOISE = {
  s:      { b1: [5813, 1938, 1.0], b2: [5790, 1930, 2.31], hp: 0.35, g: 0.134 },   // −1,5 dB (CSD, 0.28)
  S:      { b1: [3400, 1133, 1.0], b2: [3600, 1200, 0.9], hp: 0.06, g: 0.492 },
  f:      { b1: [2438, 6411, 1.0], b2: [2438, 6411, 1.25], hp: 0.67, g: 0.065 },
  lab:    { b1: [900, 1000, 1.0], b2: [2400, 2500, 0.35], hp: 0, g: 1.1 },
  alv:    { b1: [4300, 1800, 1.0], b2: [6200, 2600, 0.5], hp: 0.15, g: 0.95 },
  velF:   { b1: [2900, 900, 1.0], b2: [4200, 1600, 0.4], hp: 0, g: 1.4 },
  velB:   { b1: [1600, 700, 1.0], b2: [3000, 1600, 0.4], hp: 0, g: 1.4 },
  breath: { b1: [800, 269, 1.0], b2: [1662, 554, 1.39], hp: 0.17, g: 0.321 },
};

// consonnes : type, voisement, lieu / bruit, cibles
const CONS = {
  p: { k: "stop", vo: 0, pl: "lab" }, b: { k: "stop", vo: 1, pl: "lab" },
  t: { k: "stop", vo: 0, pl: "alv" }, d: { k: "stop", vo: 1, pl: "alv" },
  k: { k: "stop", vo: 0, pl: "vel" }, g: { k: "stop", vo: 1, pl: "vel" },
  tS: { k: "affr", vo: 0, pl: "alv", nz: "S" }, dZ: { k: "affr", vo: 1, pl: "alv", nz: "S" },
  ts: { k: "affr", vo: 0, pl: "alv", nz: "s" }, dz: { k: "affr", vo: 1, pl: "alv", nz: "s" },
  f: { k: "fric", vo: 0, pl: "lab", nz: "f" }, v: { k: "fric", vo: 1, pl: "lab", nz: "f" },
  s: { k: "fric", vo: 0, pl: "alv", nz: "s" }, S: { k: "fric", vo: 0, pl: "pal", nz: "S" },
  m: { k: "nasal", pl: "lab", F2: 1100, Z: 1000 },
  n: { k: "nasal", pl: "alv", F2: 1600, Z: 1750 },
  J: { k: "nasal", pl: "pal", F2: 2150, Z: 2400 },
  l: { k: "liq" }, r: { k: "tap" }, R: { k: "trill" },
  j: { k: "glide", v: "i" }, w: { k: "glide", v: "u" }
};
// Égalisation d'intensité : un chantre « place » ses voyelles, i et u ne
// s'effondrent pas face à a et o, et une voyelle dont un formant tombe sur
// une harmonique n'explose pas. On MESURE la puissance de la voyelle que
// produit chaque chanteur (par unité de voisement et de niveau, lissée sur
// 50 ms) et on la ramène PARTIELLEMENT vers une référence — fiable à toute
// hauteur, quel que soit le conduit du pupitre.
const VGAIN = { a: 1, e: 0.95, i: 0.9, o: 1, u: 0.88 };   // intensité propre
const EQ_P = 0.42;                       // gain ∝ (réf / puissance)^0,42 : il reste ~15 % de l'écart (en dB)
const POW_REF = { men: 0.63, women: 0.75 }; // puissance médiane mesurée des voyelles
const KPOW = 1 - Math.exp(-DT / 0.05);   // lissage de la mesure de puissance
// plateau des aigus (style.hf) : passe-haut du second ordre à 6 kHz ajouté
// au signal. 0.31 : premier ordre à 3 kHz, qui éclaircissait aussi les
// voyelles (+2 à +4 dB à 2,6–4 kHz, forme des voyelles 3,96 → 4,63 dB) ;
// il ne doit toucher que le souffle et les sifflantes, au-dessus de 4 kHz
const HS_C = (() => {
  const w = TAU2 * 6000 / SR, cw = Math.cos(w), al = Math.sin(w) / (2 * Math.SQRT1_2), a0 = 1 + al;
  return [(1 + cw) / 2 / a0, -(1 + cw) / a0, (1 + cw) / 2 / a0, -2 * cw / a0, (1 - al) / a0];
})();
// grave de la prise (style.low, 0.34) : passe-bas du second ordre ajouté à
// la voix (≈ plateau grave). Au banc d'essai, la voix du moteur manquait de
// 5 à 13 dB vers 150–250 Hz (fondamentale des hommes) sur TOUTES les
// voyelles, d'un chœur à l'autre (ICRSS non) : une couleur de prise (salle,
// micros) plus qu'une voix, qu'une source moins pressée ne comble pas
const LS_F = { men: 200, women: 300 };
const LS_C = {};
for (const k in LS_F) {
  const w = TAU2 * LS_F[k] / SR, cw = Math.cos(w), al = Math.sin(w) / (2 * Math.SQRT1_2), a0 = 1 + al;
  LS_C[k] = [(1 - cw) / 2 / a0, (1 - cw) / a0, (1 - cw) / 2 / a0, -2 * cw / a0, (1 - al) / a0];
}
// voie parallèle entre F2 et F3 (0.30) : une cascade de formants creuse plus
// que la voix réelle le creux entre F2 et F3 (hommes : −5 à −9 dB vers
// 1,5 kHz sur a, e, o au banc d'essai, que ni la largeur ni la dispersion
// des formants ne comblent). Un passe-bande en parallèle, nourri par la même
// source, le remplit : son gain est recalculé à chaque bloc d'après la
// réponse complexe de la cascade à sa fréquence, pour donner exactement le
// relèvement voulu (g, dB) quelle que soit la phase — sinon il creuserait
// certaines voyelles au lieu de les remplir
const PAR_FILL = { men: { F: 1500, BW: 700, g: { a: 5, e: 5, i: 0, o: 5, u: 3 } }, women: null };
// asp : souffle pulsé (bruit aigu modulé par le débit glottique), réglé sur
// les vrais chœurs puis à l'oreille — hommes : harmonicité 2–5 kHz côté
// net de la fourchette réelle 4,7–8,8 (plus, c'était trop soufflé ;
// sans lui 16 dB, harmoniques aiguës trop « parfaites ») ; femmes : déjà au
// niveau d'Argentan, souffle surtout large bande (breath)
// sti : interaction source-conduit — glotte ouverte, le conduit perd de
// l'énergie par la glotte : F1 monte un peu (+4 %) et s'élargit (+70 %)
// à mesure que le débit croît, puis se resserre à la fermeture ; une petite
// vie dans chaque cycle (suivie au débit, continu : un basculement brusque
// ajoutait du bruit aigu)
// largeurs de bande en voix chantée : les pertes à la glotte ouverte et
// dans les parois amortissent les résonances (des formants trop étroits
// « sonnent » comme un filtre de synthétiseur)
const BWX = [1.5, 1.3, 1.2, 1.15, 1.1];
// Timbre propre à chaque chœur — mesuré (spectre moyen à long terme) sur
// Dom Gajard / Triors / Fontgombault (hommes) et Argentan (moniales) :
//  hommes : « formant du chanteur » (plateau 2,5–3,5 kHz), fermeture
//           glottique franche ;
//  femmes : voix plus douce, résonances hautes amorties (−5 à −8 dB entre
//           1 et 4,5 kHz par rapport aux hommes), plus de souffle (air
//           au-dessus de 5 kHz), quotient ouvert plus grand.
const TIMBRE = {
  men:   { bwx: [1, 1, 1.4, 0.9, 0.7], f1Min: 1.08, flut: 0.01, breath: [0.018, 0.02], air: 0.006, taAdd: -0.004, fc: [2600, 4500], asp: 0.22, sti: [0.04, 0.7] },
  women: { bwx: [1.5, 1.6, 2.2, 2.2, 2.2], f1Min: 1.18, flut: 0.024, breath: [0.035, 0.025], air: 0.01, taAdd: 0.016, fc: [1400, 2400], asp: 0.015, sti: [0.02, 0.25] }
};
// Timbre selon la hauteur, appris sur VocalSet (20 chanteurs, voix droite ;
// tools/learn/vocalset.py, vocalset_trends.json) : correction de notre
// moteur, par demi-ton de -9 à +9 autour du centre du pupitre (TYPES.c),
// pour qu'il suive les TENDANCES des voix réelles (la couleur absolue reste
// celle apprise sur les chœurs grégoriens) : oq = quotient ouvert ajouté,
// fc = log du facteur sur la coupure de l'éclat, br = log du facteur sur le
// souffle. (Remplie par tools/learn/vocalset_fit.py ; hausse du souffle dans
// l'aigu ramenée à 60 % après écoute : trop d'air.)
const PT_D0 = -9;
const PITCH_TIMBRE = {
  men: {
    oq: [0.069, 0.04, 0.028, 0.035, 0.041, 0.04, 0.027, 0.017, 0.01, 0, 0.01, 0.034, 0.033, 0.011, 0.015, 0.054, 0.084, 0.093, 0.106],
    fc: [-0.167, -0.132, -0.079, -0.014, 0.01, -0.002, 0.017, 0.028, 0.011, 0, -0.01, 0.016, 0.025, -0.033, -0.079, -0.131, -0.193, -0.211, -0.234],
    br: [-0.204, -0.114, -0.029, -0.008, -0.025, -0.028, 0.0024, 0.0216, 0.0138, 0, -0.02, -0.048, -0.021, 0.0318, 0.09, 0.147, 0.157, 0.158, 0.212]
  },
  women: {
    oq: [0.062, 0.052, 0.041, 0.043, 0.042, 0.016, -0.011, -0.013, -0.009, 0, 0.028, 0.058, 0.076, 0.091, 0.102, 0.105, 0.105, 0.097, 0.081],
    fc: [0.201, 0.294, 0.355, 0.304, 0.182, 0.169, 0.21, 0.124, 0.003, 0, 0.076, 0.029, -0.138, -0.188, -0.145, -0.224, -0.34, -0.305, -0.174],
    br: [-0.596, -0.538, -0.519, -0.453, -0.229, -0.097, -0.127, -0.066, 0.009, 0, 0.0018, 0.0192, 0.0528, 0.0996, 0.131, 0.211, 0.277, 0.236, 0.187]
  }
};
function ptAt(a, d) {
  const x = Math.min(a.length - 1, Math.max(0, d - PT_D0)), i = Math.min(a.length - 2, Math.floor(x));
  return a[i] + (a[i + 1] - a[i]) * (x - i);
}
// Voyelles chantées selon le pupitre et la hauteur, apprises sur VocalSet
// (CC BY 4.0 ; tools/learn/vocalset_formants.py, en boucle fermée sur nos
// rendus à sec). Par sexe et voyelle, pour F1, F2, F3 (log du facteur sur
// VOWELS) : a = couleur (laissée à 0 : celle des solistes lyriques assombrit
// le chœur), b = écart par demi-ton de centre de pupitre (propre à chaque
// voyelle), f = accord à la hauteur chantée, du bas au haut de VT_RANGE (nul
// à la dominante). Femmes : null (F1 tenu par f1Min ; pas de gain mesuré).
// VOWEL_TUNE:BEGIN
const VT_RANGE = { men: [45, 66], women: [57, 78] };
const VT_CREF = { men: 55, women: 66 };
const VOWEL_TUNE = {
  men: {
    a: { a: [0, 0, 0], b: [0.015, -0.0037, -0.0091],
      f: [[-0.06, -0.06, -0.0499, -0.0377, -0.0271, -0.0181, -0.0107, -0.005, -0.0008, 0.0018, 0.0028, 0.0022, -0, -0.0038, -0.0092, -0.0162, -0.0248, -0.035, -0.0469, -0.06, -0.06, -0.06], [0.0102, 0.0106, 0.0108, 0.0108, 0.0105, 0.01, 0.0093, 0.0083, 0.0071, 0.0057, 0.004, 0.0021, -0, -0.0024, -0.0049, -0.0078, -0.0108, -0.0141, -0.0176, -0.0214, -0.0253, -0.0296], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]] },
    e: { a: [0, 0, 0], b: [0.015, 0.004, -0.0032],
      f: [[-0.06, -0.06, -0.06, -0.06, -0.06, -0.0589, -0.0486, -0.0388, -0.0298, -0.0213, -0.0136, -0.0065, 0, 0.0058, 0.011, 0.0154, 0.0193, 0.0225, 0.025, 0.0269, 0.0281, 0.0287], [0.032, 0.0302, 0.0283, 0.0262, 0.0239, 0.0215, 0.0189, 0.0162, 0.0133, 0.0102, 0.007, 0.0036, -0, -0.0037, -0.0076, -0.0116, -0.0159, -0.0202, -0.0248, -0.0294, -0.0343, -0.0393], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]] },
    i: { a: [0, 0, 0], b: [-0.0087, -0.0043, -0.0057],
      f: [[0.0667, 0.0537, 0.0421, 0.0318, 0.0229, 0.0153, 0.009, 0.0041, 0.0006, -0.0016, -0.0024, -0.0019, 0, 0.0032, 0.0078, 0.0137, 0.021, 0.0296, 0.0396, 0.051, 0.0637, 0.0777], [0.0271, 0.0248, 0.0225, 0.0202, 0.0179, 0.0156, 0.0134, 0.0111, 0.0089, 0.0066, 0.0044, 0.0022, 0, -0.0022, -0.0044, -0.0065, -0.0087, -0.0108, -0.0129, -0.015, -0.0171, -0.0192], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]] },
    o: { a: [0, 0, 0], b: [0.015, -0.0106, -0.0116],
      f: [[-0.06, -0.06, -0.06, -0.06, -0.06, -0.06, -0.06, -0.06, -0.06, -0.0522, -0.0332, -0.0158, 0, 0.0142, 0.0268, 0.0378, 0.0472, 0.055, 0.0612, 0.0658, 0.0688, 0.0702], [-0.0648, -0.0682, -0.07, -0.0702, -0.0688, -0.0658, -0.0612, -0.055, -0.0472, -0.0378, -0.0268, -0.0142, 0, 0.0158, 0.0332, 0.0522, 0.0728, 0.08, 0.08, 0.08, 0.08, 0.08], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]] },
    u: { a: [0, 0, 0], b: [-0.0092, -0.015, -0.015],
      f: [[0.0107, 0.001, -0.0071, -0.0136, -0.0185, -0.0218, -0.0235, -0.0235, -0.022, -0.0189, -0.0142, -0.0079, 0, 0.0095, 0.0206, 0.0333, 0.0476, 0.0635, 0.0811, 0.1002, 0.1209, 0.1432], [-0.0035, -0.012, -0.0189, -0.0242, -0.0279, -0.03, -0.0305, -0.0295, -0.0268, -0.0225, -0.0166, -0.0091, 0, 0.0107, 0.023, 0.0369, 0.0524, 0.0694, 0.08, 0.08, 0.08, 0.08], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]] }
  },
  women: null
};
// VOWEL_TUNE:END
function vtAt(f, m, lo) {
  const x = Math.min(f.length - 1, Math.max(0, m - lo)), i = Math.min(f.length - 2, Math.floor(x));
  return f[i] + (f[i + 1] - f[i]) * (x - i);
}

// transitions de formants selon le lieu d'articulation : les lèvres sont
// plus lentes que la pointe de la langue (facteur sur la durée)
const PLACE_T = { lab: 1.3, alv: 0.85, pal: 1, vel: 1.1 };
// nasalisation anticipée de la voyelle devant m / n : durée et degré
const NAS_LEAD = 0.11, NAS_ANT = 0.25;

// loci de F2 / F3 (transitions consonne → voyelle)
const LOCUS = { lab: [900, 2300], alv: [1750, 2750], pal: [2200, 2900] };

// Pupitres : tous chantent la MÊME note, mais avec leur propre instrument.
//  fs : longueur du conduit (F1, F2) ; hi : formants hauts F3–F5 (« formant
//  du chanteur », plus bas et plus sombre chez la basse) ; c : centre de
//  tessiture (MIDI réel) — au-dessus, la voix se tend et s'éclaircit,
//  au-dessous elle se voile et s'affaiblit ; oq : quotient ouvert
//  (voix plus ronde / plus timbrée) ; br : brillance propre.
const TYPES = {
  men: [
    { name: "basse", fs: 0.93, hi: 0.91, c: 50, oq: 0.58, br: -0.12, lev: 1.05 },
    { name: "baryton", fs: 0.98, hi: 0.96, c: 55, oq: 0.54, br: 0, lev: 1 },
    { name: "ténor", fs: 1.05, hi: 1.02, c: 60, oq: 0.5, br: 0.12, lev: 0.95 }
  ],
  women: [
    { name: "alto", fs: 0.95, hi: 0.95, c: 62, oq: 0.72, br: -0.06, lev: 1.05 },
    { name: "soprano", fs: 1.04, hi: 1.01, c: 70, oq: 0.66, br: 0.1, lev: 0.95 }
  ]
};
// répartition dans le chœur (pupitres mêlés dans l'espace stéréo)
const ROSTER = { men: [0, 2, 1, 0, 2, 1, 0, 2], women: [0, 1, 0, 1, 1, 0, 1, 0] };

/* ---------- aléa reproductible ---------- */
function rngFrom(seed) {
  let x = (seed >>> 0) || 0x9e3779b9;
  return () => {
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    return x / 4294967296;
  };
}

/* ---------- filtres ---------- */
// résonateur de Klatt (gain unité en continu) : y = A x + B y1 + C y2
// couleur des voyelles : bandes des filtres en cloche (Hz, Q), cf. profile.py
const VEQ_BANDS = [[380, 1.2], [1000, 1.2], [2100, 1.0], [3400, 1.0]];
const VEQ_ZERO = [0, 0, 0, 0];
/** filtre en cloche RBJ : b0 b1 b2 a1 a2 (normalisés) */
function peakCoef(out, o, F, Q, gDb) {
  const A = Math.pow(10, gDb / 40), w = TAU2 * F / SR, al = Math.sin(w) / (2 * Q), cw = Math.cos(w);
  const a0 = 1 + al / A;
  out[o] = (1 + al * A) / a0; out[o + 1] = -2 * cw / a0; out[o + 2] = (1 - al * A) / a0;
  out[o + 3] = -2 * cw / a0; out[o + 4] = (1 - al / A) / a0;
}
function resCoef(out, o, F, BW) {
  const C = -Math.exp(-TAU2 * BW / SR);
  const B = 2 * Math.exp(-Math.PI * BW / SR) * Math.cos(TAU2 * Math.min(F, SR * 0.45) / SR);
  out[o] = 1 - B - C; out[o + 1] = B; out[o + 2] = C;
}
// passe-bande RBJ à gain crête unité
function bpCoef(out, o, F, BW) {
  const w = TAU2 * Math.min(F, SR * 0.45) / SR;
  const q = Math.max(0.3, F / BW);
  const al = Math.sin(w) / (2 * q);
  const a0 = 1 + al;
  out[o] = al / a0; out[o + 1] = -2 * Math.cos(w) / a0; out[o + 2] = (1 - al) / a0;
}

/* ---------- schola en arc, prise de son (protocole de prise réelle) ----------
 * Chœur de 5 à 10 voix en un arc serré, chacune à distance à peu près égale
 * de la paire de micros (le chœur est un seul instrument) : une rangée
 * jusqu'à 6 voix, au-delà deux rangées, la seconde dans les interstices de
 * la première. Chanteurs espacés de ~0,9 m ; voix les plus fortes au fond et
 * sur les bords, jamais juste devant un micro. Micros à 2,3 m de haut, à
 * ~2 m du premier rang, inclinés de 35° vers les chanteurs.
 */
// ligne à retard par chantre : ≥ 150 ms (réflexion du mur derrière les micros)
const DL_LEN = 1 << Math.ceil(Math.log2(sampleRate * 0.15)), DL_MASK = DL_LEN - 1;
const SOUND = 343;                              // m/s
const MIC_Z = 2.3, MIC_DIST = 2.0, MIC_TILT = 35, ROW_GAP = 0.6, SPACING = 0.9;
const MOUTH_Z = 1.6, FLOOR_G = 0.35, REF_D = 1.0;
const deg = Math.PI / 180;
/** micro : position (m), axe (azimut / site, degrés), directivité (0 omni, 1 cardioïde), sortie [G, D] */
const mic = (x, y, az, pat, out) => ({ x, y, z: MIC_Z, az, el: -MIC_TILT, pat, out });
const MIC_SETUPS = {
  // ORTF : 2 cardioïdes à 17 cm, ouverts à 110°
  ortf: [mic(-0.085, 0, -55, 1, [1, 0]), mic(0.085, 0, 55, 1, [0, 1])],
  // paire espacée : 2 omnis à 50 cm, plus d'ambiance
  ab: [mic(-0.25, 0, 0, 0, [1, 0]), mic(0.25, 0, 0, 0, [0, 1])],
  // paire espacée + cardioïde central de renfort, mélangé discrètement
  abc: [mic(-0.25, 0, 0, 0, [1, 0]), mic(0.25, 0, 0, 0, [0, 1]), mic(0, 0.05, 0, 1, [0.45, 0.45])]
};
const DEFAULT_MICS = "ortf";   // corrélation G/D ≈ 0,35, comme les prises modernes du corpus (0,13–0,64)
/**
 * Places de la schola, de la plus exposée (premier rang, centre) à la moins
 * exposée (fond, bords). Arcs centrés sur la paire de micros.
 */
function scholaLayout(n, gauss) {
  const nBack = n <= 6 ? 0 : Math.ceil(n / 2) + 1, nFront = n - nBack;
  const R1 = MIC_DIST, R2 = MIC_DIST + ROW_GAP;
  const pos = [];
  const put = (R, th, row) => {
    const r = R + gauss() * 0.06, t = th + gauss() * 0.02;
    pos.push({ x: r * Math.sin(t), y: r * Math.cos(t), row, edge: Math.abs(th) });
  };
  const st2 = (SPACING + 0.1) / R2;            // quinconce : ~0,8 m en diagonale
  if (nBack) {
    for (let j = 0; j < nBack; j++) put(R2, (j - (nBack - 1) / 2) * st2, 1);
    // premier rang dans les interstices du second (milieux des intervalles) ;
    // pour un nombre pair de voix, l'ensemble est légèrement dissymétrique
    const j0 = Math.floor((nBack - 1 - nFront) / 2);
    for (let j = 0; j < nFront; j++) put(R1, (j0 + j + 0.5 - (nBack - 1) / 2) * st2, 0);
  } else {
    const st1 = SPACING / R1;
    for (let j = 0; j < nFront; j++) put(R1, (j - (nFront - 1) / 2) * st1, 0);
  }
  return pos.sort((a, b) => (a.row - b.row) || (a.edge - b.edge));
}
/** gain d'un micro pour une source vue dans la direction (ux, uy, uz) */
function micGain(m, ux, uy, uz) {
  const ca = Math.cos(m.el * deg);
  const ax = Math.sin(m.az * deg) * ca, ay = Math.cos(m.az * deg) * ca, az = Math.sin(m.el * deg);
  const c = ux * ax + uy * ay + uz * az;
  return (1 - m.pat) + m.pat * 0.5 * (1 + c);
}
/*
 * Église : premières réflexions par sources-images (pierre, voûte). Le chœur
 * est dans le chœur de l'église, dos à un mur ; les micros regardent le
 * chœur, la nef s'étend derrière eux. Une voix rayonne surtout vers l'avant :
 * le mur derrière les chanteurs renvoie moins que les murs latéraux. La
 * queue diffuse reste celle de la réverbération du moteur.
 */
const ROOM = {
  side: 5.5,      // demi-largeur (murs latéraux à ±5,5 m)
  back: 4.6,      // mur derrière le chœur
  front: -13,     // fond de nef, derrière les micros
  vault: 11,      // voûte
  rho: { side: 0.85, back: 0.85, front: 0.6, vault: 0.8 }   // pierre (amplitude) ; nef (bancs, fidèles) plus absorbante
};
/** directivité d'une voix : 1 vers l'avant, ~0,3 vers l'arrière */
const voiceDir = (c) => 0.65 + 0.35 * c;
/**
 * Trajets d'un chantre vers chaque micro : direct + sol (taps d, gL, gR) et
 * premières réflexions (taps rd, rL, rR) ; retards en échantillons.
 */
function singerPaths(p, mics, gauss, scale = 1) {
  const sz = MOUTH_Z + gauss() * 0.06;
  // le chantre regarde la paire de micros
  const fh = Math.hypot(p.x, p.y) || 1, fx = -p.x / fh, fy = -p.y / fh;
  const d = [], gL = [], gR = [], rd = [], rL = [], rR = [];
  // taille de l'église (apprise par lieu) : murs, voûte et nef à l'échelle ;
  // le mur derrière le chœur reste proche
  const W = ROOM.side * scale, rho = ROOM.rho;
  const front = ROOM.front * scale, vault = MOUTH_Z + (ROOM.vault - MOUTH_Z) * scale;
  // images : [x, y, z, coefficient] ; le sol double les réflexions latérales
  const imgs = [
    [p.x, p.y, -sz, FLOOR_G, 0],
    [2 * W - p.x, p.y, sz, rho.side, 1], [-2 * W - p.x, p.y, sz, rho.side, 1],
    [2 * W - p.x, p.y, -sz, rho.side * FLOOR_G, 1], [-2 * W - p.x, p.y, -sz, rho.side * FLOOR_G, 1],
    [p.x, 2 * ROOM.back - p.y, sz, rho.back, 1], [p.x, 2 * ROOM.back - p.y, -sz, rho.back * FLOOR_G, 1],
    [p.x, 2 * front - p.y, sz, rho.front, 1],
    [p.x, p.y, 2 * vault - sz, rho.vault, 1]
  ];
  for (const m of mics) {
    const tap = (ix, iy, iz, k, refl) => {
      const vx = ix - m.x, vy = iy - m.y, vz = iz - m.z;          // micro → source (ou image)
      const dist = Math.sqrt(vx * vx + vy * vy + vz * vz);
      // direction d'émission : du chantre vers l'image du micro par les mêmes
      // plans (x → 2c − x sur chaque axe réfléchi, c = plan entre S et son image)
      const mx = Math.abs(ix - p.x) > 1e-6 ? ix + p.x - m.x : m.x;
      const my = Math.abs(iy - p.y) > 1e-6 ? iy + p.y - m.y : m.y;
      const ex = mx - p.x, ey = my - p.y;
      const eh = Math.hypot(ex, ey) || 1;
      const g = k * micGain(m, vx / dist, vy / dist, vz / dist) * voiceDir((ex * fx + ey * fy) / eh) / dist;
      const del = Math.round((dist - REF_D) / SOUND * sampleRate);
      (refl ? rd : d).push(del);
      (refl ? rL : gL).push(g * m.out[0]); (refl ? rR : gR).push(g * m.out[1]);
    };
    tap(p.x, p.y, sz, 1, 0);
    for (const im of imgs) tap(im[0], im[1], im[2], im[3], im[4]);
  }
  return { d: Int32Array.from(d), gL: Float32Array.from(gL), gR: Float32Array.from(gR),
    rd: Int32Array.from(rd), rL: Float32Array.from(rL), rR: Float32Array.from(rR) };
}

/* ---------- un chanteur ---------- */
class Singer {
  constructor(rand, choir, idx, n) {
    this.rand = rand;
    this.gauss = () => { let s = 0; for (let i = 0; i < 4; i++) s += rand(); return (s - 2) * 1.73; };
    this.choir = choir;
    const ty = TYPES[choir][ROSTER[choir][idx % 8] % TYPES[choir].length];
    this.type = ty;
    // personnalité (pupitre + individu)
    // retard d'attaque (s) : resserré — un chœur exercé attaque ensemble ;
    // un étalement plus large émiettait les consonnes en « frottement »
    this.lag = 0.003 + rand() * 0.015;
    this.detune = this.gauss() * (choir === "women" ? 3.5 : 7);   // cents
    this.fscale = ty.fs * (1 + this.gauss() * 0.02);   // longueur du conduit
    this.hiScale = ty.hi * (1 + this.gauss() * 0.015);
    // écarts entre chantres : à mi-chemin de ceux de VocalSet (H1−H2 ±4 dB,
    // éclat ±5–6 dB entre solistes) — un chœur se fond, des solistes non
    this.oq0 = ty.oq + this.gauss() * 0.065;      // quotient ouvert
    const tb = TIMBRE[choir];
    this.timbre = tb;
    this.pt = PITCH_TIMBRE[choir];
    this.dRel = 0; this.pBr = 1; this.pFc = 1; this.pOq = 0;
    this.breathy = tb.breath[0] + rand() * tb.breath[1];   // souffle
    // signature vocale individuelle : chacun a SA façon de former les
    // voyelles (écarts propres de chaque formant), une voix plus ou moins
    // résonante, claire ou sombre, voilée ou rugueuse, parfois un peu nasale
    this.fOff = [0, 1, 2, 3].map(() => 1 + this.gauss() * 0.035);
    this.bwS = 0.8 + rand() * 0.55;               // résonance (largeurs de bande)
    this.brOff = this.gauss() * 0.16;             // clarté propre
    this.jitA = 0.003 + rand() * 0.006;           // rugosité : jitter
    this.shimA = 0.02 + rand() * 0.04;            //            shimmer
    this.nasBase = rand() < 0.3 ? 0.12 + rand() * 0.1 : 0;   // timbre légèrement nasal
    // conduite de la hauteur : ressort amorti (glissé en S, léger
    // dépassement) — pas le saut instantané d'un correcteur de justesse
    // Changement de note NET et LIÉ : la voix passe d'une note à l'autre en
    // ~40 ms sans glissando audible ni dépassement (amortissement critique),
    // la voix restant continue — c'est le legato, pas le portamento.
    // Glissé mesuré chez Dom Gajard ≈ 200–250 ms (20→80 %) ; on vise ≈ 120 ms :
    // la voix « porte » d'une note à l'autre sans traîner (amortissement
    // critique, jamais de dépassement), milieu du passage sur le changement.
    // glissé 20→80 % mesuré entre choristes réels (Choral Singing Dataset,
    // un micro par chanteur) : ≈ 65 ms (hommes) à 85 ms (femmes) ; ≈ 85 ms ici
    this.pw = TAU2 * (3.6 + rand() * 0.7);        // pulsation (rad/s)
    this.pz = 0.98 + rand() * 0.04;               // amortissement (≈ critique)
    this.pLead = 0.05 + rand() * 0.025;           // départ anticipé : passage centré
    this.onJ = 0.7 + 0.6 * ((idx * 0.381966 + 0.11) % 1);   // ampleur propre de l'attaque par-dessous
    this.pv = 0;                                  // vitesse (demi-tons/s)
    this.noteErr = 0;                             // erreur d'intonation, corrigée peu à peu
    this.flut = [rand() * TAU2, rand() * TAU2, rand() * TAU2];
    this.fw = [0, 0]; this.fwT = [0, 0]; this.fwTimer = 0;   // micro-variation F1/F2
    this.restT = 1;                               // s passées sans chanter
    this.asp = 0; this.aspT = 0;                  // aspiration après p/t/k
    this.ta = 0.03;                               // phase de retour glottique
    this.vibRate = 4.6 + rand() * 1.2;
    // vibrato monastique, seulement sur les tenues (essayé plus présent chez
    // les femmes : la fondamentale balayant F1 accentue les creux de niveau)
    this.vibDepth = rand() < 0.25 ? 0.01 : 0.03 + rand() * 0.08;   // demi-tons (certains sans vibrato)
    this.tremRate = 1.1 + rand() * 0.9;           // fluctuation lente d'intensité
    this.tremPhase = rand() * TAU2;
    this.sinceOn = 1;                             // s depuis la dernière attaque
    // ---- place dans la schola : arc de cercle, paire de micros ----
    // Des voix presque à l'unisson, additionnées en un seul point, s'annulent
    // par moments (battements) : creux de niveau, « pff » de souffle. Chaque
    // micro est à une distance différente de chaque chantre et entend donc
    // une autre combinaison des voix : quand elles s'annulent pour l'un,
    // elles ne s'annulent pas pour les autres — comme dans un vrai
    // enregistrement. Trajet direct + réflexion sur le sol, par micro.
    this.mic = null;                              // trajets : placés par setChoir
    this.vox = Math.pow(10, this.gauss() * 1.2 / 20);   // puissance propre de la voix
    this.dl = new Float32Array(DL_LEN);
    this.dlPos = 0;
    // ---- individualité du chantre ----
    // minutage : tendance propre (anticipe / retient) + écart propre à chaque note
    this.tBias = this.gauss() * 0.008;
    this.off = this.tBias; this.offT = this.tBias; this.offNote = -1;
    // longueur propre des consonnes d'attaque (×0,8 à ×1,2)
    this.consK = 0.8 + rand() * 0.4;
    // relâchement propre en fin de phrase : la voix s'éteint en 70 à 140 ms
    // (tiré à part : ne décale pas les autres tirages du chantre)
    this.relTau = 0.07 + 0.07 * ((idx * 0.6180339887 + 0.31) % 1);
    // respirations : propres à chacun (moment, ampleur, parfois sautée)
    this.brSeg = null; this.brSkip = false; this.brAmp = 1; this.brShift = 0;
    this.relSeg = null; this.relEarly = 0;
    // état articulatoire
    this.F = [500, 1500, 2500, 3300, 3850];
    this.vF = [0, 0, 0, 0, 0];      // vitesse des formants (trajectoires en S)
    this.B = [80, 90, 120, 160, 200];
    this.av = 0; this.an = 0; this.nas = 0; this.level = 0.7; this.effort = 0.5;
    this.f0m = 57; this.vibPhase = rand() * TAU2; this.held = 0; this.lastMidi = null;
    this.drift = 0; this.driftT = 0; this.driftTimer = 0;
    this.phase = rand(); this.jit = 1; this.shim = 1;
    this.jitS = 0; this.shimS = 0;                // irrégularités corrélées d'un cycle à l'autre
    // souffle pulsé propre au chanteur (tiré à part : ne décale pas les autres tirages)
    this.aspK = 0.7 + 0.6 * ((idx * 0.7548776662 + 0.17) % 1);
    this.aspPrev = 0;
    // ---- articulation propre ----
    // chacun forme chaque voyelle à sa façon (au-delà de la longueur de son
    // conduit), colore ses consonnes et roule son r à sa manière. Écarts
    // volontairement modérés : des chantres d'un même chœur, qui
    // s'accordent, pas des voix étrangères. Tirage à part (n'affecte pas
    // les autres traits du chantre).
    const ar = rngFrom((idx * 7919 + 13) >>> 0);
    const ag = () => { let v = 0; for (let i = 0; i < 4; i++) v += ar(); return (v - 2) * 1.73; };
    const clip = (v, a) => Math.max(1 - a, Math.min(1 + a, v));
    this.vOff = {};
    // (femmes : F1 presque fixe — sa place par rapport à la fondamentale
    // règle les battements entre voix, cf. f1Min)
    const f1s = choir === "women" ? 0.008 : 0.025;
    for (const v of ["a", "e", "i", "o", "u"])
      this.vOff[v] = [clip(1 + ag() * f1s, 0.06), clip(1 + ag() * 0.03, 0.07), clip(1 + ag() * 0.02, 0.05)];
    // voyelles du pupitre (VOWEL_TUNE) : couleur et écart propre au pupitre
    const vt = VOWEL_TUNE && VOWEL_TUNE[choir];
    this.vTune = null;
    if (vt) {
      this.vTune = {};
      for (const [v, t] of Object.entries(vt))
        this.vTune[v] = { k: t.a.map((a, i) => Math.exp(a + t.b[i] * (ty.c - VT_CREF[choir]))), f: t.f };
    }
    this.nzK = clip(1 + ag() * 0.04, 0.08);      // couleur des sifflantes, explosions
    // force du bruit des consonnes : plus douce chez certains, jamais
    // beaucoup plus forte (sinon les sifflantes « soufflent »)
    this.nzG = Math.min(1.1, clip(1 + ag() * 0.12, 0.3));
    this.burstK = clip(1 + ag() * 0.15, 0.3);    // netteté des occlusives
    this.trillHz = 23 + ar() * 6;                // r roulé : vitesse et profondeur
    this.trillDepth = 0.28 + ar() * 0.12;
    // place du bruit du s, propre au chanteur : mesurée sur « Locus iste »
    // (CSD, 12 chanteurs : pic médian de 3,4 à 7,6 kHz selon le chanteur)
    this.sibK = Math.max(0.72, Math.min(1.35, Math.exp(ag() * 0.2)));
    this.lastVowel = "a";
    this.nzF = 1000; this.burst = 0; this.burstKey = null;
    this.noiseKey = "";   // vide : la 1re consonne bruitée calcule ses filtres (sinon un 1er « s » restait non filtré)
    // filtres
    this.rc = new Float64Array(6 * 3);  this.rs = new Float64Array(6 * 2);
    this.rcO = new Float64Array(3);                // F1 glotte ouverte (interaction)
    // couleur apprise des voyelles : 4 filtres en cloche (gains courants,
    // coefficients, états)
    this.veqG = [0, 0, 0, 0]; this.veqDone = [9, 9, 9, 9];
    this.veqC = new Float64Array(20); this.veqS = new Float64Array(16); this.veqOn = false;
    // 6e formant fixe (≈ 4,5 kHz) : la voix réelle garde de l'énergie au-dessus
    // de F5 — sans lui le haut du spectre s'effondre (son étouffé)
    resCoef(this.rc, 15, (choir === "women" ? 5000 : 4100) * this.hiScale, choir === "women" ? 500 : 380);
    // pôles supérieurs du conduit (≈ 5,5 et 6,6 kHz chez les hommes, +17 %
    // chez les femmes) : une cascade arrêtée à F6 étouffe la voix (Klatt :
    // « higher-pole correction »). Sans eux, la voix à sec manquait de
    // 10 dB vers 2,4–4 kHz et de 15–20 dB au-dessus de 4 kHz face aux
    // chanteurs de « Locus iste » (0.29 ; banc d'essai : aigus −13,6 → −5,6 dB)
    this.hpc = new Float64Array(6); this.hps = new Float64Array(4);
    const hk = (choir === "women" ? 1.17 : 1) * this.hiScale;
    resCoef(this.hpc, 0, 5500 * hk, 450); resCoef(this.hpc, 3, 6600 * hk, 550);
    this.pf = PAR_FILL[choir]; this.pfc = new Float64Array(3); this.pfs = new Float64Array(4);
    this.pfT = 0; this.pfG = 0; this.hsS = new Float64Array(4); this.airS = new Float64Array(4); this.lsS = new Float64Array(4);
    if (this.pf) bpCoef(this.pfc, 0, this.pf.F * this.hiScale, this.pf.BW);
    this.npc = new Float64Array(3); this.nps = new Float64Array(2);
    this.nzc = new Float64Array(3); this.nzs = new Float64Array(2);
    this.bc = new Float64Array(6); this.bs = new Float64Array(8);
    this.nb = [1, 0.5, 0.15];
    this.tilt = 0; this.kt = 0.5; this.hpPrev = 0; this.airPrev = 0;
    this.powV = {};                     // puissance mesurée par voyelle (égalisation)
    this.avPrev = 0; this.anPrev = 0; this.levPrev = 0.7;
    this.seed = (rand() * 4294967296) >>> 0 || 1;
    this.segPtr = 0; this.notePtr = 0;
  }

  noise() {   // bruit blanc rapide (xorshift), ±1
    let x = this.seed;
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    this.seed = x;
    return x / 2147483648 - 1;
  }
}

class ChoirProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = (options && options.processorOptions) || {};
    this.nVoices = Math.max(1, Math.min(16, o.voices || 8));
    this.seed = o.seed || 12345;
    this.mics = MIC_SETUPS[o.mics] ? o.mics : DEFAULT_MICS;
    this.eL = new Float32Array(128); this.eR = new Float32Array(128);   // réflexions (bloc)
    this.reflLp = [0, 0]; this.reflK = 1 - Math.exp(-2 * Math.PI * 4500 / sampleRate);
    this.quiet = 0;
    this.segs = [];     // { a, b, ph, amp, note }
    this.notes = [];    // { t, midi, vel, acc, rep }
    this.setStyle(o.style || null);
    this.setChoir(o.choir || "men");
    this.lastPrune = 0;
    const crand = rngFrom((this.seed * 7 + 3) >>> 0);
    this.cp = { rand: crand, gauss: () => { let q = 0; for (let i = 0; i < 4; i++) q += crand(); return (q - 2) * 1.73; },
      timer: 0, target: 0, slow: 0, ptr: 0, note: 0, noteNow: 0, lastMidi: null };
    this.common = 0;
    this.dc = new Float64Array(4);
    for (const n of o.notes || []) this.addNote(n, true);
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === "note") this.addNote(m, false);
      else if (m.type === "stop") this.stop();
      else if (m.type === "choir") this.setChoir(m.choir);
      else if (m.type === "style") { this.setStyle(m.style); this.placeSingers(); }
    };
  }

  /**
   * Profil de style appris (tools/learn/profile.py) : F2/F3 des voyelles
   * mesurés sur un chœur réel (rapport à nos tables, pondéré par la netteté
   * de la mesure, appliqué aux deux pupitres), profondeur des consonnes liées
   * et ampleur des nuances. null → valeurs du moteur.
   */
  setStyle(st) {
    const ac = st && st.acoustics;
    this.roomScale = ac && ac.room ? Math.max(0.6, Math.min(1.6, ac.room)) : 1;
    const V = {};
    for (const g of ["men", "women"]) {
      V[g] = {};
      for (const [v, d] of Object.entries(VOWELS[g])) V[g][v] = { F: d.F.slice(), B: d.B.slice() };
    }
    const vt = (st && st.vowels) || {};
    for (const [v, m] of Object.entries(vt)) {
      if (!VOWELS.men[v]) continue;
      const base = VOWELS[st.choir === "women" ? "women" : "men"][v].F;
      for (const [i, Fk, wk] of [[1, "F2", "w2"], [2, "F3", "w3"]]) {
        if (!m[Fk] || !m[wk]) continue;
        const r = 1 + m[wk] * (m[Fk] / base[i] - 1);
        const rc = Math.max(0.85, Math.min(1.15, r));      // garde-fou
        V.men[v].F[i] *= rc; V.women[v].F[i] *= rc;
      }
    }
    // place de F1 et F2 par voyelle, apprise en boucle fermée hors banc
    // (0.37, style.fmt, log du facteur, tools/learn/fmt_loop.py) : les
    // cloches de vowelEq changent le niveau d'une bande, pas la place d'un pic
    const fm = (st && st.fmt) || {};
    for (const [v, k] of Object.entries(fm)) {
      if (!VOWELS.men[v] || !Array.isArray(k)) continue;
      for (let i = 0; i < 2; i++) {
        const r = Math.exp(Math.max(-0.2, Math.min(0.2, k[i] || 0)));
        V.men[v].F[i] *= r; V.women[v].F[i] *= r;
      }
    }
    this.vowels = V;
    this.legatoDepth = st && st.legatoDepth ? Math.max(0.4, Math.min(1.4, st.legatoDepth)) : 1;
    this.dynExp = 4.8 * (st && st.dynScale ? Math.max(0.5, Math.min(1.6, st.dynScale)) : 1);
    // couleur des voyelles apprise sur le chœur (écart à notre moteur, voyelle
    // par voyelle, en 4 bandes — profile.py, vowel_calib.json)
    this.vowelEq = st && st.vowelEq ? st.vowelEq : null;
    // source : facteur de Rd propre au chœur (appris au banc d'essai, 0.29)
    this.rdK = st && st.rd > 0 ? st.rd : 1;
    // brillance de la prise, apprise par chœur (0.31) : aigus de la voix
    // au-dessus de ~5 kHz (style.hf, dB, plateau du second ordre) et bruit
    // des consonnes (style.cons, dB). Chaque enregistrement a la sienne
    // (micros, distance, époque) ; le moteur la ratait toujours dans le même
    // sens (hommes trop sourds, Argentan trop brillant)
    this.hfK = Math.pow(10, Math.max(-9, Math.min(9, (st && st.hf) || 0)) / 20) - 1;
    this.consG = Math.pow(10, Math.max(-9, Math.min(9, (st && st.cons) || 0)) / 20);
    // souffle (0.33, style.air, dB) : souffle rayonné, relevé au-dessus de
    // 6 kHz seulement — dans un vrai chœur, les aigus au-delà de 4 kHz
    // viennent surtout du souffle ; les relever par la voix (0.31–0.32), ou
    // relever tout le souffle et l'aspiration, éclaircissait les voyelles
    this.airG = Math.pow(10, Math.max(-12, Math.min(12, (st && st.air) || 0)) / 20);
    // grave de la prise (0.34, style.low, dB) : voix relevée sous ~250 Hz
    this.lowK = Math.pow(10, Math.max(-9, Math.min(9, (st && st.low) || 0)) / 20) - 1;
    // attaque après un silence, apprise sur le chœur (transitions.py) :
    // par-dessous (−50 à −90 cents mesurés ; repris à 60 %), posée plus
    // lentement — sans style : 12 cents sous la note
    const tr = st && st.transitions;
    this.onsetSt = tr && tr.onsetCents != null ? Math.max(-0.6, Math.min(0.1, 0.6 * tr.onsetCents / 100)) : -0.12;
    this.onsetK = tr && tr.onsetSettleMs ? Math.max(0.45, Math.min(1.2, 70 / Math.max(40, tr.onsetSettleMs - 50))) : 1;
  }

  setChoir(choir) {
    this.choir = choir === "women" ? "women" : "men";
    this.lfGain = LF_GAIN[this.choir];
    const rand = rngFrom(this.seed);
    this.singers = [];
    for (let i = 0; i < this.nVoices; i++) this.singers.push(new Singer(rand, this.choir, i, this.nVoices));
    this.placeSingers();
    // somme de voix partiellement corrélées
    this.outGain = 0.55 / Math.sqrt(this.nVoices);
  }

  /** places dans la schola, trajets vers les micros et réflexions de l'église */
  placeSingers() {
    if (!this.singers || !this.singers.length) return;
    // places : les voix les plus fortes au fond et sur les bords
    const pr = rngFrom((this.seed * 13 + 5) >>> 0);
    const pg = () => { let v = 0; for (let i = 0; i < 4; i++) v += pr(); return (v - 2) * 1.73; };
    const places = scholaLayout(this.nVoices, pg);
    const byVox = this.singers.slice().sort((p, q) => p.vox - q.vox);
    byVox.forEach((s, i) => { s.mic = singerPaths(places[i], MIC_SETUPS[this.mics], pg, this.roomScale); });
    // niveau moyen de la prise identique quelle que soit la géométrie
    // (sur le son direct et le sol : les réflexions s'y ajoutent, comme dans l'église)
    let E = 0;
    for (const s of this.singers) {
      const m = s.mic;
      for (let i = 0; i < m.d.length; i++) E += (m.gL[i] ** 2 + m.gR[i] ** 2) * s.vox * s.vox;
    }
    const k = Math.sqrt(2 * this.nVoices / E);
    for (const s of this.singers) {
      const m = s.mic, ks = k * s.vox;
      for (const a of [m.gL, m.gR, m.rL, m.rR]) for (let i = 0; i < a.length; i++) a[i] *= ks;
    }
  }

  stop() {
    this.segs = []; this.notes = [];
    this.cp.ptr = 0;
    for (const s of this.singers) { s.segPtr = 0; s.notePtr = 0; }
  }

  addNote(m, offline) {
    const now = offline ? 0 : currentTime;
    const note = { t: m.t, midi: m.midi, vel: m.vel, acc: !!m.acc, rep: m.rep || 0, round: !!m.round };
    // w : consonne liée (1 dans le mot, 2 dans la phrase) — transmis depuis
    // la 0.25 (perdu jusque-là : le legato des consonnes restait inactif) ;
    // cd : consonne finale ; nob : occlusive sans explosion ; hold : tenue
    // ajoutée avant une affriquée ; soft : s adouci entre deux voyelles
    let segs = m.segs.map((s) => ({ a: s.a, b: s.b, ph: s.ph, amp: s.amp || 1, w: s.w || 0, cd: s.cd || 0,
      nob: s.nob || 0, hold: s.hold || 0, soft: s.soft || 0, note }));
    // attaque déjà partiellement passée (départ de lecture, retard) :
    // les consonnes sont comprimées entre maintenant et le temps
    const pre = segs.filter((s) => s.b <= note.t + 1e-6 && s.ph !== "breath");
    const start = pre.length ? Math.min(...pre.map((s) => s.a)) : note.t;
    segs = segs.filter((s) => !(s.ph === "breath" && s.a < now));
    if (start < now) {
      if (note.t <= now + 0.01) segs = segs.filter((s) => !pre.includes(s));
      else {
        const f = (note.t - now) / (note.t - start);
        for (const s of pre) { s.a = note.t - (note.t - s.a) * f; s.b = note.t - (note.t - s.b) * f; }
      }
    }
    // début du groupe de consonnes d'attaque (longueur propre à chaque chantre)
    const ons = segs.filter((s) => s.b <= note.t + 1e-6 && s.ph !== "breath" && !VOWELS.men[s.ph]);
    if (ons.length) note.onA = Math.min(...ons.map((s) => s.a));
    insertSorted(this.notes, note, (x) => x.t);
    for (const s of segs) insertSorted(this.segs, s, (x) => x.a);
  }

  prune(now) {
    if (now - this.lastPrune < 1) return;
    this.lastPrune = now;
    const keepS = this.segs.findIndex((s) => s.b > now - 0.5);
    const cutS = keepS < 0 ? this.segs.length : keepS;
    // les notes servent à la hauteur : on garde la dernière commencée
    let cutN = 0;
    while (cutN + 1 < this.notes.length && this.notes[cutN + 1].t < now - 0.5) cutN++;
    if (cutS > 0) this.segs.splice(0, cutS);
    if (cutN > 0) { this.notes.splice(0, cutN); this.cp.ptr = Math.max(0, this.cp.ptr - cutN); }
    for (const s of this.singers) {
      s.segPtr = Math.max(0, s.segPtr - cutS);
      s.notePtr = Math.max(0, s.notePtr - cutN);
    }
  }

  /**
   * Hauteur commune du chœur (demi-tons) : une très légère respiration
   * d'ensemble (±4 cents, lente) — de la vie sur les tenues, mais chaque
   * note reste presque juste : le pupitre entier place chaque note à ±5 cents
   * près (choristes réels : ≈ 13–17 cents ; repris en partie).
   */
  choirPitch(t) {
    const c = this.cp;
    c.timer -= DT;
    if (c.timer <= 0) { c.target = c.gauss() * 0.04; c.timer = 0.4 + c.rand() * 0.6; }
    c.slow += (c.target - c.slow) * kOf(0.3);
    while (c.ptr < this.notes.length && this.notes[c.ptr].t <= t) {
      if (this.notes[c.ptr].midi !== c.lastMidi) { c.note = c.gauss() * 0.05; c.lastMidi = this.notes[c.ptr].midi; }
      c.ptr++;
    }
    c.noteNow += (c.note - c.noteNow) * kOf(0.12);
    this.common = c.slow + c.noteNow;
  }

  /** Segment actif à l'instant tv (pointeur du chanteur). */
  activeSeg(s, tv) {
    const segs = this.segs;
    while (s.segPtr < segs.length && segs[s.segPtr].b <= tv) s.segPtr++;
    let best = null;
    for (let j = s.segPtr; j < segs.length && segs[j].a <= tv; j++) {
      if (segs[j].b > tv && (!best || segs[j].a >= best.a)) { best = segs[j]; s.segIdx = j; }
    }
    // consonnes d'attaque à la longueur propre du chantre : le groupe
    // [onA, t] de la note est étiré/comprimé vers le temps (la voyelle reste
    // sur la note) ; plus court → la voyelle précédente dure un peu plus
    const k = s.consK;
    if (Math.abs(k - 1) < 0.02) return best;
    const notes = this.notes;
    for (let j = s.notePtr; j < Math.min(notes.length, s.notePtr + 3); j++) {
      const n = notes[j];
      if (n.onA === undefined || n.t <= tv) continue;
      const span = n.t - n.onA, start = n.t - span * k;
      if (tv >= start) return this.segAt(s, n.t - (n.t - tv) / k);
      if (k < 1 && tv >= n.onA) return this.segAt(s, n.onA - 1e-4);
      break;
    }
    return best;
  }

  /** Segment à l'instant tq (proche du pointeur, sans le déplacer). */
  segAt(s, tq) {
    const segs = this.segs;
    let best = null;
    for (let j = Math.max(0, s.segPtr - 8); j < Math.min(segs.length, s.segPtr + 10); j++) {
      const g = segs[j];
      if (g.a <= tq && g.b > tq && (!best || g.a >= best.a)) { best = g; s.segIdx = j; }
    }
    return best;
  }

  /** Prochaine voyelle après (ou autour de) un segment : coarticulation. */
  vowelNear(seg, s) {
    const segs = this.segs;
    const i = segs[s.segIdx] === seg ? s.segIdx : segs.indexOf(seg);
    for (let j = i + 1; j < Math.min(segs.length, i + 6); j++) {
      if (VOWELS.men[segs[j].ph]) return segs[j].ph;
      if (segs[j].ph === "breath") break;
    }
    return s.lastVowel;
  }

  control(s, tv) {
    const V = this.vowels[this.choir];
    const women = this.choir === "women";
    // ---- note courante (hauteur, effort) ----
    const notes = this.notes;
    while (s.notePtr + 1 < notes.length && notes[s.notePtr + 1].t <= tv + 0.012) s.notePtr++;
    const note = notes.length && notes[s.notePtr].t <= tv + 0.012 ? notes[s.notePtr] : null;
    // minutage propre : à chaque note, le chantre anticipe ou retient un peu
    // (±20–30 ms au total avec sa tendance), sans à-coup (glissement continu)
    // (mesuré entre choristes réels : ≈ 35 ms d'écart à chaque note, 12 ms de
    // tendance propre ; repris à mi-chemin — une schola sans chef est plus
    // libre, mais un étalement trop large émiette les consonnes)
    if (s.notePtr !== s.offNote) { s.offNote = s.notePtr; s.offT = s.tBias + s.gauss() * 0.019; }
    s.off += (Math.max(-0.045, Math.min(0.045, s.offT)) - s.off) * kOf(0.15);
    // hauteur visée : la note suivante dès le début du glissé (centré sur
    // le changement de note, comme un chanteur qui « porte » la voix)
    const nx = notes[s.notePtr + 1];
    // sommet de torculus (note.round) : on le quitte un peu plus tôt — la
    // descente s'amorce en douceur, le sommet est « pris en passant »
    // glissé ralenti selon l'écart : seconde inchangée ; au-delà, la montée
    // s'allonge de 12 % par demi-ton (au plus +70 %), la descente de 6 %
    // (au plus +35 %) — un passage plus lent part d'autant plus tôt, pour
    // que le milieu du glissé tombe sur la note
    let gk = 1;
    if (note && nx && nx.midi !== note.midi) {
      const d = nx.midi - note.midi, over = Math.max(0, Math.abs(d) - 2);
      gk = 1 / (1 + (d > 0 ? Math.min(0.7, 0.12 * over) : Math.min(0.35, 0.06 * over)));
    }
    const lead0 = s.pLead / gk;
    const lead = note && note.round ? lead0 * 1.5 : lead0;
    const pnote = note && nx && nx.t <= tv + lead && nx.t - (note.t + 0) > 0.08 ? nx : note;
    if (pnote !== note) s.gkNow = gk;
    // montée vers le sommet et descente : conduite de hauteur adoucie
    s.pwNow = ((pnote && pnote.round) || (note && note.round && pnote !== note) ? s.pw * 0.75 : s.pw) * (s.gkNow || 1)
      * (s.sinceOn < 0.25 ? this.onsetK : 1);
    const seg = this.activeSeg(s, tv);

    let Ft = s.F, Bt = s.B, avT = 0, anT = 0, nasT = 0, noiseKey = s.noiseKey;
    s.nzPulse = false;
    let tauF = 0.04, tauAvUp = 0.012, tauAvDn = 0.05, tauAn = 0.004, aspT = 0;
    const ph = seg ? seg.ph : null;
    const fs = s.fscale, hs = s.hiScale;
    // accord à la hauteur : suit la hauteur chantée (glissés compris)
    const vtLo = VT_RANGE[s.choir][0];
    const vow = (v) => {
      const d = V[v];
      const t = s.vTune && s.vTune[v];
      return {
        F: d.F.map((f, i) => (i < 2 ? f * fs : f * hs) * (i < 4 ? s.fOff[i] : 1) * (i < 3 && s.vOff[v] ? s.vOff[v][i] : 1)
          * (t && i < 3 ? t.k[i] * Math.exp(vtAt(t.f[i], s.f0m, vtLo)) : 1)),
        B: d.B.map((b, i) => b * BWX[i] * s.timbre.bwx[i] * s.bwS)
      };
    };
    // consonne liée (dans le mot w=1, ou entre deux mots d'une phrase w=2) :
    // la voix reste portée (legato)
    const inWord = !!(seg && seg.w);

    if (!seg) {
      avT = 0; anT = 0;
      tauAvDn = s.relTau;
    } else if (V[ph]) {
      const d = vow(ph);
      Ft = d.F; Bt = d.B; avT = VGAIN[ph]; nasT = s.nasBase;
      // (pas d'ouverture de F1 avec la nuance : essayée en 0.27, elle fait
      // onduler le niveau d'une note à l'autre dans les mélismes — creux
      // entre notes −0,03 → +0,23 dB au banc d'essai, legato moins bon)
      // nasalisation anticipée : la voyelle qui précède m / n se nasalise
      // progressivement sur ses ~110 dernières ms (« Dó-mi-nus », « sanc-tus »)
      const nxn = this.segs[s.segIdx + 1];
      const cn = nxn && CONS[nxn.ph];
      if (cn && cn.k === "nasal" && nxn.a - seg.b < 0.005) {
        const lead = nxn.a - tv;
        if (lead < NAS_LEAD) { nasT = Math.max(nasT, NAS_ANT * (1 - lead / NAS_LEAD)); s.nzF = cn.Z; }
      }
      s.lastVowel = ph;
      // ré-articulation : impulsion douce au début de la note
      const n = seg.note;
      if (n && n.rep && tv - n.t >= 0 && tv - n.t < 0.035) avT *= 1 - 0.3 * n.rep;
      if (n && n.rep) tauAvUp = 0.018;
      // fin de phrase (respiration, repos, fin de pièce) : chacun quitte la
      // note à son moment et s'éteint à sa façon — pas d'arrêt d'ensemble
      const nxs = this.segs[s.segIdx + 1];
      if (!nxs || nxs.ph === "breath" || nxs.a - seg.b > 0.05) {
        if (s.relSeg !== seg) { s.relSeg = seg; s.relEarly = s.rand() * 0.1; }
        if (tv > seg.b - s.relEarly) { avT = 0; tauAvDn = s.relTau; }
      }
    } else if (ph === "breath") {
      // chacun respire à sa façon : un peu plus tôt ou plus tard, plus ou
      // moins audiblement, parfois pas du tout (il a gardé son souffle)
      if (s.brSeg !== seg) {
        s.brSeg = seg; s.brSkip = s.rand() < 0.3;
        s.brAmp = 0.35 + s.rand() * 0.5; s.brShift = s.gauss() * 0.05;
      }
      const x = (tv - seg.a - s.brShift) / Math.max(0.01, seg.b - seg.a);
      anT = s.brSkip ? 0 : 0.9 * seg.amp * s.brAmp * Math.sin(Math.PI * Math.min(1, Math.max(0, x)));
      noiseKey = "breath";
      const d = vow(s.lastVowel === "i" ? "e" : "a");
      Ft = d.F; Bt = d.B;
    } else {
      const c = CONS[ph];
      // consonne finale : elle prolonge la voyelle qui précède ; attaque :
      // elle prépare la suivante
      const nv = vow(seg.cd ? s.lastVowel : this.vowelNear(seg, s));
      const F = nv.F.slice(), B = nv.B.slice();
      // consonne liée (legato) : la voyelle se prolonge à travers la consonne
      // — transition plus douce et lieu d'articulation moins marqué, au lieu
      // d'un saut voyelle → consonne → voyelle à chaque syllabe
      tauF = (inWord ? 0.028 : 0.018) * (c && PLACE_T[c.pl] || 1);
      const lp = inWord ? 0.65 : 1;
      const into = tv - seg.a, len = seg.b - seg.a, x = into / Math.max(1e-3, len);
      // enveloppe d'un bruit tenu : montée et descente progressives
      const ramp = Math.min(1, 0.25 + x / 0.3, 0.25 + (1 - x) / 0.25);
      const locus = (pl) => {
        let L = LOCUS[pl];
        if (pl === "vel") L = F[1] > 1500 ? [F[1] + 250, F[2] - 100] : [1300, 2350];
        F[1] = F[1] + 0.7 * lp * (L[0] - F[1]);
        F[2] = F[2] + 0.5 * lp * (L[1] - F[2]);
      };
      // fricative / affriquée voisée : la turbulence est modulée par le débit
      // glottique à chaque cycle (comme le souffle pulsé), pas un bruit à côté
      s.nzPulse = !!(c && c.vo && (c.k === "fric" || c.k === "affr"));
      switch (c ? c.k : "") {
        case "stop": {
          locus(c.pl); F[0] = 220;
          const burstLen = Math.min(0.018, len * 0.3);
          // nob : première de deux occlusives (« sanc-tus ») — tenue sans explosion
          if (seg.nob || into < len - burstLen) {
            avT = c.vo ? (inWord ? 0.3 : 0.15) : (inWord ? 0.25 : 0);   // barre de voisement (b, d, g) ; voix portée sous la consonne en legato
            tauAvDn = inWord ? 0.015 : 0.006;
          } else {
            noiseKey = c.pl === "vel" ? (nv.F[1] > 1500 ? "velF" : "velB") : c.pl;
            const bx = (into - (len - burstLen)) / burstLen;
            // relâchement de l'occlusion puis bruit qui s'éteint — DOUX : un
            // transitoire sec (pointe en 1 ms), synchrone chez tous les
            // chanteurs, s'entendait comme un claquement à chaque t, d, p, k
            // (aucun dans les enregistrements de Solesmes). Plus discret encore
            // dans la phrase liée.
            anT = (c.vo ? 0.5 : 0.85) * (inWord ? 0.45 : 0.7) * Math.exp(-2.5 * bx) * s.burstK;
            tauAn = 0.003;
            avT = c.vo ? 0.4 : 0;
            // latin à l'italienne : p, t, k NON aspirés — à peine un souffle
            // en attaque de phrase, rien dans la phrase (sinon « h » parasite
            // entre les syllabes)
            if (!c.vo && !inWord) aspT = 0.2;
          }
          break;
        }
        case "affr": {
          locus(c.pl); F[0] = 240;
          // hold : tenue d'une consonne double avant l'affriquée (« ec-ce » = t·tʃ)
          const hd = Math.min(seg.hold, len * 0.8);
          const xa = (into - hd) / Math.max(1e-3, len - hd);
          if (into < hd || xa < 0.4) { avT = c.vo ? (inWord ? 0.28 : 0.14) : (inWord ? 0.15 : 0); tauAvDn = inWord ? 0.014 : 0.006; }
          else {
            const fx = (xa - 0.4) / 0.6;
            noiseKey = c.nz; anT = (c.vo ? 0.55 : 1) * (inWord ? 0.7 : 0.85) * Math.min(1, 0.3 + (1 - fx) / 0.3);
            tauAn = 0.004;
            avT = c.vo ? 0.35 : 0;
          }
          break;
        }
        case "fric": {
          if (c.pl === "lab") locus("lab"); else locus("alv");
          if (c.pl === "pal") { F[1] = 1900; F[2] = 2500; }
          // soft : s entre deux voyelles, « slightly softened » (Liber Usualis)
          F[0] = 300; noiseKey = c.nz; anT = (c.vo ? 0.5 : 1) * ramp * (seg.soft ? 0.7 : 1);
          avT = c.vo ? (inWord ? 0.6 : 0.42) : (inWord ? 0.12 : 0);
          tauAvDn = inWord ? 0.016 : 0.01; tauAn = 0.008;
          break;
        }
        case "nasal": {
          F[0] = 260; F[1] = c.F2 * fs; F[2] = (women ? 2850 : 2450) * fs;
          B[0] = 100; B[1] = 200; B[2] = 300;
          avT = inWord ? 0.7 : 0.46; nasT = 1; s.nzF = c.Z;
          if (inWord) tauAvDn = 0.02;
          break;
        }
        case "liq": {   // l clair italien
          F[0] = 360; F[1] = (women ? 1500 : 1250) * fs; F[2] = (women ? 3000 : 2750) * fs;
          B[0] = 110; B[1] = 160; B[2] = 260;
          avT = inWord ? 0.75 : 0.52;
          if (inWord) tauAvDn = 0.02;
          break;
        }
        case "tap": {   // r battu : brève occlusion de la pointe (≈ 20–30 ms,
          // la voix chute de 10–15 dB sans s'éteindre ; 0.28 : avant, le r
          // lié ne creusait que de 4 dB et tirait vers le l)
          F[0] = 380; F[1] = 1450 * fs; F[2] = 2300 * fs;
          avT = inWord ? 0.3 : 0.2; tauAvDn = 0.003; tauAvUp = 0.005; tauF = 0.01;
          break;
        }
        case "trill": { // r roulé : 2 à 3 battements
          F[0] = 420; F[1] = 1450 * fs; F[2] = 2300 * fs;
          avT = 0.6 + s.trillDepth * Math.cos(TAU2 * s.trillHz * into);
          tauAvDn = 0.003; tauAvUp = 0.003;
          break;
        }
        case "glide": {
          const g = vow(c.v);
          F[0] = g.F[0] * 0.9; F[1] = c.v === "i" ? g.F[1] * 1.05 : g.F[1] * 0.9; F[2] = g.F[2];
          avT = 0.85; tauF = 0.022;
          break;
        }
        default: avT = 0.5;
      }
      // profil appris : creux des consonnes voisées liées plus ou moins
      // profond (legato mesuré entre syllabes et entre mots)
      if (inWord && avT >= 0.25 && avT < 0.85) avT = Math.min(0.92, 1 - (1 - avT) * this.legatoDepth);
      Ft = F; Bt = B;
    }

    // ---- lissage (coarticulation) ----
    // trajectoires en S (ressort critique, comme la hauteur) d'une voyelle à
    // l'autre (« di-e », mélismes sur deux voyelles, diphtongues) : départ
    // doux, milieu rapide, arrivée sans dépassement ; ω choisi pour atteindre
    // la mi-course à peu près au même moment que le lissage exponentiel.
    // Vers / depuis une consonne : lissage exponentiel (la voix retrouve vite
    // sa voyelle — le ressort, lent à repartir, creusait les liaisons entre
    // mots au banc d'essai)
    const kF = kOf(tauF);
    // ressort seulement si la voyelle a pris la suite d'une autre voyelle
    // (le chantre y était déjà au pas précédent) ; après une consonne ou un
    // silence, retour exponentiel jusqu'à la fin de cette voyelle
    if (seg && V[ph]) { if (s.fSeg !== seg) { s.fSeg = seg; s.fSpring = s.fWasV; } }
    s.fWasV = !!(seg && V[ph]);
    if (seg && V[ph] && s.fSpring) {
      const w = 2.15 / tauF, w2dt = w * w * DT, d2 = 2 * w * DT;
      for (let i = 0; i < 5; i++) {
        s.vF[i] += w2dt * (Ft[i] - s.F[i]) - d2 * s.vF[i];
        s.F[i] += s.vF[i] * DT;
        s.B[i] += (Bt[i] - s.B[i]) * kF;
      }
    } else {
      for (let i = 0; i < 5; i++) {
        s.F[i] += (Ft[i] - s.F[i]) * kF; s.vF[i] = 0;
        s.B[i] += (Bt[i] - s.B[i]) * kF;
      }
    }
    // vraie attaque seulement après un silence (repos, respiration) :
    // une consonne sourde au milieu de la phrase ne relance pas la voix
    const fromSilence = s.restT > 0.1 && avT > 0.3;
    if (!seg || ph === "breath") s.restT += DT; else s.restT = 0;
    if (fromSilence) s.sinceOn = 0;
    s.sinceOn += DT;
    const tauUp = fromSilence ? 0.035 : tauAvUp;
    s.av += (avT - s.av) * kOf(avT > s.av ? tauUp : tauAvDn);
    s.an += (anT - s.an) * kOf(tauAn);
    s.nas += (nasT - s.nas) * kOf(0.015);
    s.asp += (aspT - s.asp) * kOf(aspT > s.asp ? 0.002 : 0.011);
    if (noiseKey !== s.noiseKey) { s.noiseKey = noiseKey; this.noiseCoefs(s); }

    // ---- hauteur ----
    const ty = s.type;
    if (note) {
      const pm = pnote.midi;
      if (pm !== s.lastMidi) {
        s.held = 0;
        // chaque chanteur arrive un peu à côté puis se corrige à l'oreille
        // (choristes réels : ≈ 11 cents d'erreur propre à chaque note, qui
        // persiste au milieu de la note ; repris à ≈ 6–7 cents)
        if (s.lastMidi !== null) s.noteErr = s.gauss() * 0.085;
        s.lastMidi = pm;
      }
      s.noteErr *= 1 - kOf(1.2);
      // + légère respiration commune du chœur (±4 cents)
      const target = pm + s.detune / 100 + s.drift + s.noteErr + this.common;
      if (fromSilence) { s.f0m = target + this.onsetSt * s.onJ; s.pv = 0; s.gkNow = 1; }   // attaque par-dessous (style)
      // ressort amorti : départ doux, glissé en S, léger dépassement
      const err = target - s.f0m;
      const pw = s.pwNow || s.pw;
      s.pv += (pw * pw * err - 2 * s.pz * pw * s.pv) * DT;
      s.f0m += s.pv * DT;
      // tessiture : au-dessus du centre du pupitre la voix se tend
      // (plus timbrée), au-dessous elle se voile et perd de la force
      const d = note.midi - ty.c;
      const eff = Math.min(1, Math.max(0, (note.vel - 0.55) / 0.5 + (note.acc ? 0.12 : 0) + ty.br + s.brOff + 0.03 * d));
      s.effort += (eff - s.effort) * kOf(0.12);
      // timbre selon la hauteur (VocalSet), suivi en douceur
      s.dRel += (d - s.dRel) * kOf(0.1);
      s.pOq = ptAt(s.pt.oq, s.dRel); s.pFc = Math.exp(ptAt(s.pt.fc, s.dRel)); s.pBr = Math.exp(ptAt(s.pt.br, s.dRel));
      const tess = d < -4 ? Math.max(0.55, 1 + 0.06 * (d + 4)) : d > 9 ? Math.max(0.7, 1 - 0.04 * (d - 9)) : 1;
      // nuances : contraste mesuré chez Solesmes ≈ 8 dB entre notes douces
      // et fortes, et la voix s'enfle quand la mélodie monte (≈ 0,3 dB/demi-ton)
      const lev = 0.73 * Math.pow(Math.max(0.3, note.vel) / 0.8, this.dynExp) * ty.lev * tess *
        Math.pow(10, 0.06 * Math.max(-8, Math.min(10, d)) / 20);
      // nuance conduite sur la phrase, pas marche à marche : un vrai chœur
      // lie le niveau d'une note à l'autre (les chutes de 8–12 dB en 300 ms
      // au milieu des mélismes n'existent pas dans les enregistrements)
      s.level += (lev - s.level) * kOf(0.15);
      s.lowVoice = d < -4 ? Math.min(1, (-4 - d) / 6) : 0;
    }
    s.held += DT;
    // extinction : la hauteur fléchit très légèrement quand la voix se tait
    if (!seg && s.av > 0.02) s.f0m -= 0.0025;
    // dérive lente de justesse
    s.driftTimer -= DT;
    if (s.driftTimer <= 0) { s.driftT = s.gauss() * 0.055; s.driftTimer = 0.3 + s.rand() * 0.5; }
    s.drift += (s.driftT - s.drift) * kOf(0.35);
    // vibrato monastique : faible, seulement sur les notes tenues
    s.vibPhase += TAU2 * s.vibRate * DT;
    const vibAmt = Math.min(1, Math.max(0, (s.held - 0.3) / 0.4)) * s.vibDepth;
    // micro-instabilité permanente (« flutter », ≈ ±4 cents) : une voix
    // n'est jamais une fréquence fixe
    const fl = s.flut;
    fl[0] += TAU2 * 12.7 * DT; fl[1] += TAU2 * 7.1 * DT; fl[2] += TAU2 * 4.7 * DT;
    // (plus marquée chez les femmes : leur son, dominé par la fondamentale,
    // « bat » sinon entre les voix jusqu'à s'annuler)
    const flutter = s.timbre.flut * (Math.sin(fl[0]) + Math.sin(fl[1]) + Math.sin(fl[2]));
    const fm = s.f0m + vibAmt * Math.sin(s.vibPhase) + flutter;
    s.f0 = 440 * Math.pow(2, (fm - 69) / 12);
    // les formants bougent un peu, eux aussi (mâchoire, langue jamais figées)
    s.fwTimer -= DT;
    if (s.fwTimer <= 0) { s.fwT = [s.gauss() * 0.018, s.gauss() * 0.014]; s.fwTimer = 0.15 + s.rand() * 0.25; }
    s.fw[0] += (s.fwT[0] - s.fw[0]) * kOf(0.12);
    s.fw[1] += (s.fwT[1] - s.fw[1]) * kOf(0.12);

    // ---- coefficients ----
    // F1 jamais sous la fondamentale (accord du formant, voix aiguës). Chez
    // les femmes, un F1 collé à la fondamentale en fait presque un son pur :
    // huit voix presque à l'unisson « battent » alors jusqu'à s'annuler
    // (creux de 10 à 15 dB) → F1 un peu au-dessus, et plus large
    const F1 = Math.max(s.F[0] * (1 + s.fw[0]), s.f0 * s.timbre.f1Min);
    resCoef(s.rc, 0, F1, s.B[0]);
    // glotte ouverte : F1 un peu plus haut et plus large (plus marqué quand
    // la glotte s'ouvre longtemps — voix ronde, quotient ouvert élevé)
    const sk = Math.min(1.4, Math.max(0.6, (s.oq || s.oq0) / 0.55));
    const bo = 1 + s.timbre.sti[1] * sk;
    resCoef(s.rcO, 0, F1 * (1 + s.timbre.sti[0] * sk), s.B[0] * bo);
    // le pic de F1 baisse quand il s'élargit : compensation partielle, pour
    // ne pas creuser les graves (voix plus claire, souffle qui ressort)
    s.rcO[0] *= Math.pow(bo, 0.6);
    resCoef(s.rc, 3, s.F[1] * (1 + s.fw[1]), s.B[1]);
    for (let i = 2; i < 5; i++) resCoef(s.rc, i * 3, s.F[i], s.B[i]);
    // paire nasale : pôle 270 Hz et zéro mobile, neutralisés hors nasale
    const nzF = 270 + s.nas * (s.nzF - 270);
    resCoef(s.npc, 0, 270, 100);
    resCoef(s.nzc, 0, nzF, 100 + s.nas * 80);
    // voie parallèle F2–F3 : gain réel c tel que |H + c| = 10^(g/20)·|H| à
    // la fréquence du passe-bande (H : cascade + pôles supérieurs ; plus
    // petite racine en valeur absolue)
    if (s.pf) {
      const gd = s.pf.g[V[ph] ? ph : s.lastVowel] || 0;
      let tgt = 0;
      if (gd > 0) {
        const w = TAU2 * s.pf.F * s.hiScale / SR;
        const c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
        let hr = 1, hi = 0;
        const mul = (a, o) => {
          const dr = 1 - a[o + 1] * c1 - a[o + 2] * c2, di = a[o + 1] * s1 + a[o + 2] * s2;
          const m = a[o] / (dr * dr + di * di);
          const nr = (hr * dr + hi * di) * m; hi = (hi * dr - hr * di) * m; hr = nr;
        };
        for (let f = 0; f < 6; f++) mul(s.rc, f * 3);
        mul(s.hpc, 0); mul(s.hpc, 3);
        const K = Math.pow(10, gd / 20), m2 = hr * hr + hi * hi;
        tgt = -hr + (hr < 0 ? -1 : 1) * Math.sqrt(hr * hr + (K * K - 1) * m2);
      }
      s.pfT = tgt;
      s.pfG += (s.pfT - s.pfG) * kOf(0.02);
    }
    s.oq = Math.min(0.9, Math.max(0.3, s.oq0 - 0.15 * s.effort + s.pOq));
    // phase de retour : fermeture plus franche avec l'effort (voix timbrée),
    // plus douce sinon (voix ronde)
    s.ta = Math.max(0.006, 0.032 - 0.018 * s.effort + s.timbre.taAdd);
    // inclinaison spectrale : voix claire et présente (le chœur de Solesmes
    // a nettement plus d'énergie entre 1,5 et 5 kHz qu'une voix étouffée)
    // Rd : quotient ouvert du chantre, effort (voix plus pressée et plus
    // timbrée), timbre selon la hauteur (PITCH_TIMBRE, appris sur VocalSet :
    // quotient ouvert ajouté, inclinaison) et réglage du chœur (style.rd)
    const rd = RD_BASE[this.choir] * Math.pow(s.oq0 / RD_OQ[this.choir], 2.5) * this.rdK
      * Math.exp(-0.6 * (s.effort - 0.5) + 4 * s.pOq) / s.pFc;
    const rk = Math.log(Math.min(RD_MAX, Math.max(RD_MIN, rd)) / RD_MIN) / RD_LOG;
    s.rdI = Math.min(RD_K - 2, Math.floor(rk)); s.rdF = Math.min(1, rk - s.rdI);
    s.te = LF_TE[s.rdI] + (LF_TE[s.rdI + 1] - LF_TE[s.rdI]) * s.rdF;
    // l'inclinaison ne filtre plus que le bruit (souffle, aspiration) : sa
    // couleur reste celle des versions précédentes
    const fc = (s.timbre.fc[0] + s.timbre.fc[1] * s.effort) * s.pFc;
    s.kt = 1 - Math.exp(-TAU2 * fc / SR);
    // égalisation (toutes les 8 pas de contrôle ≈ 5 ms), sur les voyelles
    // seulement : les consonnes gardent leur creux naturel
    // Mesure mémorisée PAR VOYELLE : au changement de voyelle, la correction
    // est d'emblée celle de la nouvelle voyelle (une mesure unique, lissée
    // sur 50 ms, appliquait d'abord la correction de la voyelle précédente
    // puis rattrapait → « pompage » du niveau à chaque syllabe).
    // couleur de la voyelle : les gains suivent la voyelle chantée (la
    // dernière pendant les consonnes), transition douce
    const veq = this.vowelEq;
    if (veq || s.veqOn) {
      const tg = (veq && veq[V[ph] ? ph : s.lastVowel]) || VEQ_ZERO;
      const kv = kOf(0.04);
      let on = false;
      for (let b = 0; b < 4; b++) {
        s.veqG[b] += (tg[b] - s.veqG[b]) * kv;
        if (Math.abs(s.veqG[b]) > 0.02) on = true;
        if (Math.abs(s.veqG[b] - s.veqDone[b]) > 0.03) { peakCoef(s.veqC, b * 5, VEQ_BANDS[b][0], VEQ_BANDS[b][1], s.veqG[b]); s.veqDone[b] = s.veqG[b]; }
      }
      s.veqOn = on;
    }
    s.measure = V[ph] ? ph : null;
    if (s.measure) {
      const pw = s.powV[ph];
      const first = s.eqT === undefined;
      s.eqT = Math.min(4, Math.max(0.25, Math.pow(POW_REF[this.choir] / (pw || POW_REF[this.choir]), EQ_P) * VGAIN[ph]));
      if (first) s.eq = s.eqT;          // 1re voyelle : pas de rattrapage audible
    }
    s.eq = (s.eq || 1) + ((s.eqT || 1) - (s.eq || 1)) * kOf(0.06);
    // attaque sur le souffle, puis voix pleine (≈ 100 ms)
    s.breathNow = s.pBr * s.breathy * (1 + 2.5 * Math.exp(-s.sinceOn / 0.07) + 1.5 * (s.lowVoice || 0));
    s.tremPhase += TAU2 * s.tremRate * DT;
    s.trem = 1 + 0.035 * Math.sin(s.tremPhase);
  }

  noiseCoefs(s) {
    const n = NOISE[s.noiseKey] || NOISE.s;
    const k = s.nzK * (s.noiseKey === "s" ? s.sibK : 1);
    bpCoef(s.bc, 0, n.b1[0] * k, n.b1[1] * k);
    bpCoef(s.bc, 3, n.b2[0] * k, n.b2[1] * k);
    const g = n.g * (s.noiseKey === "breath" ? 1 : s.nzG);
    s.nb = [n.b1[2] * g, n.b2[2] * g, n.hp * g];
  }

  synth(s, L, R, off, len) {
    const rc = s.rc, rs = s.rs, bc = s.bc, bs = s.bs;
    const avA = s.avPrev, avB = s.av, anA = s.anPrev, anB = s.an;
    const lvA = s.levPrev, lvB = s.level * s.trem * s.eq, breathy = s.breathNow;
    const inc0 = s.f0 / SR;
    const kt = s.kt, asp = s.asp, te = s.te;
    const lfA = s.rdI * LF_N, lfB = lfA + LF_N, lfF = s.rdF, lfK = this.lfGain;
    const aspA = s.timbre.asp * s.aspK * s.pBr * (1 + 0.6 * (s.lowVoice || 0));
    const rcO = s.rcO;
    // antirésonateur (zéro nasal) : coefficients inverses du résonateur
    const zA = 1 / s.nzc[0], zB = -s.nzc[1] / s.nzc[0], zC = -s.nzc[2] / s.nzc[0];
    const pA = s.npc[0], pB = s.npc[1], pC = s.npc[2];
    const nmix = s.nas;
    const pulse = s.nzPulse && s.av > 0.1;
    const airK = s.timbre.air * (0.6 + 0.8 * s.breathy / 0.1), airX = this.airG - 1;
    const hfK = this.hfK, consG = this.consG * 0.9, lowK = this.lowK, LS = LS_C[this.choir];
    const mic = s.mic, tD = mic.d, tL = mic.gL, tR = mic.gR, rD = mic.rd, rL = mic.rL, rR = mic.rR;
    const EL = this.eL, ER = this.eR;
    let acc = 0;
    const pfG = s.pf ? s.pfG : 0;
    for (let i = 0; i < len; i++) {
      const fr = i / len;
      const av = avA + (avB - avA) * fr, an = anA + (anB - anA) * fr, lv = lvA + (lvB - lvA) * fr;
      // ---- source glottique ----
      s.phase += inc0 * s.jit;
      if (s.phase >= 1) {
        s.phase -= 1;
        // jitter / shimmer : une vraie voix ne tire pas chaque cycle au
        // hasard — l'irrégularité a une mémoire (elle erre d'un cycle à
        // l'autre) et période et amplitude bougent un peu ensemble
        const gj = s.gauss();
        s.jitS = 0.65 * s.jitS + 0.76 * gj * s.jitA;
        s.shimS = 0.5 * s.shimS + 0.87 * (0.35 * gj + 0.94 * s.gauss()) * s.shimA;
        s.jit = 1 + s.jitS;
        s.shim = 1 + s.shimS;
      }
      // dérivée du débit LF (table), et débit (0 à 1) : le souffle passe
      // quand la glotte est ouverte, et s'y module en douceur
      const pp = s.phase * LF_N, pi = pp | 0, pf = pp - pi, pj = (pi + 1) & (LF_N - 1);
      const gA = LF_G[lfA + pi] + (LF_G[lfA + pj] - LF_G[lfA + pi]) * pf;
      const gB = LF_G[lfB + pi] + (LF_G[lfB + pj] - LF_G[lfB + pi]) * pf;
      const uA = LF_U[lfA + pi] + (LF_U[lfA + pj] - LF_U[lfA + pi]) * pf;
      const uB = LF_U[lfB + pi] + (LF_U[lfB + pj] - LF_U[lfB + pi]) * pf;
      const flow = s.phase < te ? uA + (uB - uA) * lfF : 0;
      let g = (gA + (gB - gA) * lfF) * lfK;
      const nz = s.noise();
      // souffle pulsé : bruit aigu (turbulence à la glotte) modulé par le
      // débit à chaque cycle — il fusionne avec la voix (harmoniques aiguës
      // moins « parfaites ») au lieu de siffler à côté
      const hn = nz - s.aspPrev; s.aspPrev = nz;
      const nzv = nz * (breathy * av * (0.3 + 0.7 * flow) + asp * 0.4)
        + hn * aspA * av * (0.12 + flow);
      s.tilt += kt * (nzv - s.tilt);             // couleur du bruit
      let y = (g * av * s.shim + s.tilt) * lv;
      // ---- nasalité : zéro puis pôle ----
      if (nmix > 0.01) {
        const z = zA * y + zB * s.nzs[0] + zC * s.nzs[1];
        s.nzs[1] = s.nzs[0]; s.nzs[0] = y;
        const p = pA * z + pB * s.nps[0] + pC * s.nps[1];
        s.nps[1] = s.nps[0]; s.nps[0] = p;
        y = y + (p - y) * nmix;
      }
      const yIn = y;
      // ---- 6 formants en cascade ----
      // F1 suit le débit glottique (interaction source-conduit) : continu,
      // nul à la fermeture, maximal aux 2/3 de l'ouverture — un basculement
      // brusque des coefficients à chaque cycle ajoutait du bruit aigu
      {
        const w = flow;
        const a0 = rc[0] + (rcO[0] - rc[0]) * w, a1 = rc[1] + (rcO[1] - rc[1]) * w, a2 = rc[2] + (rcO[2] - rc[2]) * w;
        const out = a0 * y + a1 * rs[0] + a2 * rs[1];
        rs[1] = rs[0]; rs[0] = out; y = out;
      }
      for (let f = 1; f < 6; f++) {
        const o3 = f * 3, o2 = f * 2;
        const out = rc[o3] * y + rc[o3 + 1] * rs[o2] + rc[o3 + 2] * rs[o2 + 1];
        rs[o2 + 1] = rs[o2]; rs[o2] = out; y = out;
      }
      {   // pôles supérieurs (fixes)
        const hc = s.hpc, hs = s.hps;
        let o = hc[0] * y + hc[1] * hs[0] + hc[2] * hs[1]; hs[1] = hs[0]; hs[0] = o; y = o;
        o = hc[3] * y + hc[4] * hs[2] + hc[5] * hs[3]; hs[3] = hs[2]; hs[2] = o; y = o;
      }
      if (pfG !== 0) {   // voie parallèle F2–F3
        const pc = s.pfc, ps = s.pfs;
        const b = pc[0] * (yIn - ps[1]) - pc[1] * ps[2] - pc[2] * ps[3];
        ps[1] = ps[0]; ps[0] = yIn; ps[3] = ps[2]; ps[2] = b;
        y += pfG * b;
      }
      // ---- couleur apprise de la voyelle (4 cloches) ----
      if (s.veqOn) {
        const C = s.veqC, Z = s.veqS;
        for (let b = 0; b < 4; b++) {
          const c = b * 5, z = b * 4;
          const o = C[c] * y + C[c + 1] * Z[z] + C[c + 2] * Z[z + 1] - C[c + 3] * Z[z + 2] - C[c + 4] * Z[z + 3];
          Z[z + 1] = Z[z]; Z[z] = y; Z[z + 3] = Z[z + 2]; Z[z + 2] = o; y = o;
        }
      }
      // ---- bruit d'articulation (parallèle) ----
      let fric = 0;
      if (an > 1e-4) {
        const w = s.noise() * an * (pulse ? 0.45 + 1.1 * flow : 1);
        const b1 = bc[0] * w - bc[0] * bs[1] - bc[1] * bs[2] - bc[2] * bs[3];
        bs[1] = bs[0]; bs[0] = w; bs[3] = bs[2]; bs[2] = b1;
        const b2 = bc[3] * w - bc[3] * bs[5] - bc[4] * bs[6] - bc[5] * bs[7];
        bs[5] = bs[4]; bs[4] = w; bs[7] = bs[6]; bs[6] = b2;
        const hp = w - s.hpPrev; s.hpPrev = w;
        fric = (b1 * s.nb[0] + b2 * s.nb[1] + hp * 0.5 * s.nb[2]) * lv;
      }
      acc += y * y;
      // souffle aigu rayonné (air au-dessus de ~5 kHz), proportionnel à la voix
      const na = s.noise(); let air = (na - s.airPrev) * airK * av * lv; s.airPrev = na;
      if (airX !== 0) {   // souffle relevé au-dessus de 6 kHz seulement (style.air)
        const h = s.airS, hp = HS_C[0] * air + HS_C[1] * h[0] + HS_C[2] * h[1] - HS_C[3] * h[2] - HS_C[4] * h[3];
        h[1] = h[0]; h[0] = air; h[3] = h[2]; h[2] = hp;
        air += airX * hp;
      }
      let yv = y;
      if (hfK !== 0) {
        const h = s.hsS, hp = HS_C[0] * y + HS_C[1] * h[0] + HS_C[2] * h[1] - HS_C[3] * h[2] - HS_C[4] * h[3];
        h[1] = h[0]; h[0] = y; h[3] = h[2]; h[2] = hp;
        yv = y + hfK * hp;
      }
      if (lowK !== 0) {   // grave de la prise (style.low)
        const h = s.lsS, lp = LS[0] * y + LS[1] * h[0] + LS[2] * h[1] - LS[3] * h[2] - LS[4] * h[3];
        h[1] = h[0]; h[0] = y; h[3] = h[2]; h[2] = lp;
        yv += lowK * lp;
      }
      const v0 = yv * 0.55 + fric * consG + air * (1 + hfK);
      // prise : son direct + sol vers les sorties ; réflexions de l'église
      // à part (adoucies ensemble : pierre, air)
      const dl = s.dl, p0 = s.dlPos;
      dl[p0] = v0;
      let xl = 0, xr = 0, el = 0, er = 0;
      for (let k = 0; k < tD.length; k++) {
        const x = dl[(p0 - tD[k]) & DL_MASK];
        xl += x * tL[k]; xr += x * tR[k];
      }
      for (let k = 0; k < rD.length; k++) {
        const x = dl[(p0 - rD[k]) & DL_MASK];
        el += x * rL[k]; er += x * rR[k];
      }
      s.dlPos = (p0 + 1) & DL_MASK;
      L[off + i] += xl; R[off + i] += xr;
      EL[off + i] += el; ER[off + i] += er;
    }
    s.avPrev = avB; s.anPrev = anB; s.levPrev = lvB;
    // puissance de la voyelle par unité de voisement et de niveau :
    // mesure de l'égalisation (voir control)
    if (s.measure && avB > 0.3) {
      const p = acc / len / (lvB * lvB * avB * avB);
      const q = s.powV[s.measure];
      s.powV[s.measure] = q === undefined ? p : q + (p - q) * KPOW;
    }
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    const L = out[0], R = out[1] || out[0];
    const n = L.length;
    L.fill(0); if (R !== L) R.fill(0);
    const t0 = currentTime;
    this.prune(t0);
    // silence : on continue tant que les lignes à retard (réflexions) se vident
    if (!this.segs.length && this.singers.every((s) => s.av < 1e-4 && s.an < 1e-4)) {
      if (this.quiet > DL_LEN) return true;
      this.quiet += n;
    } else this.quiet = 0;
    if (this.eL.length < n) { this.eL = new Float32Array(n); this.eR = new Float32Array(n); }
    this.eL.fill(0); this.eR.fill(0);
    for (let off = 0; off < n; off += CTRL) {
      const len = Math.min(CTRL, n - off);
      const t = t0 + off / SR;
      this.choirPitch(t);
      for (const s of this.singers) {
        this.control(s, t - s.lag - s.off);
        this.synth(s, L, R, off, len);
      }
    }
    // gain de sortie + coupe-continu (la phase de retour glottique a une
    // composante continue que les résonateurs laissent passer)
    const g = this.outGain, dc = this.dc, lp = this.reflLp, kl = this.reflK;
    for (let i = 0; i < n; i++) {
      lp[0] += kl * (this.eL[i] - lp[0]); lp[1] += kl * (this.eR[i] - lp[1]);
      L[i] += lp[0]; if (R !== L) R[i] += lp[1]; else L[i] += lp[1];
      const l = L[i] * g;
      dc[1] = l - dc[0] + 0.9985 * dc[1]; dc[0] = l; L[i] = dc[1];
      if (R !== L) {
        const r = R[i] * g;
        dc[3] = r - dc[2] + 0.9985 * dc[3]; dc[2] = r; R[i] = dc[3];
      }
    }
    return true;
  }
}

function insertSorted(arr, item, key) {
  const k = key(item);
  let lo = 0, hi = arr.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (key(arr[mid]) <= k) lo = mid + 1; else hi = mid; }
  arr.splice(lo, 0, item);
}

registerProcessor("vox-choir", ChoirProcessor);
