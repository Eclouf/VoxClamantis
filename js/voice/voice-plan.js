// voice-plan.js — placement temporel des phonèmes sur la timeline chantée
// (docs/10, Plan 1 §2 « placement temporel » et §4 B1/B3) :
//  - consonnes d'attaque prises AVANT le temps, la voyelle tombe sur la note ;
//  - mélisme : la voyelle est tenue sur toutes les notes, legato total ;
//    une note répétée à la même hauteur est ré-articulée par une légère
//    impulsion (répercussion), sans coupure ;
//  - consonnes finales articulées à la fin de la dernière note de la
//    syllabe, juste avant les consonnes d'attaque de la syllabe suivante ;
//  - aux barres : extinction de la voix, puis vraie inspiration audible
//    dont la durée suit celle du repos ;
//  - à l'intérieur d'un mot, les syllabes sont liées : consonnes plus
//    brèves, marquées w=1 (le synthétiseur ne coupe pas la voix, garde le
//    souffle porté et ne refait pas d'attaque).
// Toutes les durées sont en secondes, relatives au début de la note.

import { g2pWord } from "./latin-g2p.js";

// durée nominale des consonnes (chant lent, articulation nette)
export const PH_DUR = {
  p: 0.075, b: 0.065, t: 0.075, d: 0.065, k: 0.08, g: 0.07,
  tS: 0.10, dZ: 0.09, ts: 0.095, dz: 0.09,
  f: 0.085, v: 0.07, s: 0.10, S: 0.105,
  m: 0.075, n: 0.07, J: 0.085,
  l: 0.065, r: 0.032, R: 0.085,
  j: 0.045, w: 0.045
};
const MAX_ONSET = 0.24;     // jamais plus de 240 ms avant le temps
const CONTIG = 0.06;        // deux notes à moins de 60 ms sont liées
const BREATH_MIN_GAP = 0.35;
const IN_WORD = 0.55;       // consonnes internes au mot : plus brèves (legato)
const IN_PHRASE = 0.55;     // entre deux mots d'une même phrase : liées aussi (Solesmes)
const SYLLABIC = 0.45;      // passage syllabique (ev.syllabic, expression.js) : plus lié encore
const SOFT_S = 0.8;         // s (ou x = ks) entre deux voyelles : « slightly softened » (Liber Usualis)
const STOPS = new Set(["p", "b", "t", "d", "k", "g"]);
// durée minimale, même liée : le r battu garde son occlusion (≈ 20–30 ms)
const MIN_DUR = { r: 0.024, s: 0.07, p: 0.065, t: 0.065, k: 0.07 };

/** durée chantée d'une consonne : nominale × liaison, avec son minimum */
function sungDur(p, f, soft) {
  const k = soft && p === "s" ? SOFT_S : 1;
  return Math.max((PH_DUR[p] || 0.06) * f * k, (MIN_DUR[p] || 0) * k);
}
const AFFR_ALV = new Set(["tS", "dZ", "ts", "dz"]);

/**
 * s entre deux voyelles d'un même mot (seul, ou x = ks) : adouci selon le
 * Liber Usualis (« S … slightly softened when coming between two vowels » ;
 * « X is pronounced ks, slightly softened when coming between two vowels »).
 */
function softBetween(prevPh, ph) {
  if (!prevPh || !ph || !prevPh.nuc || !ph.nuc) return false;
  const c = [...prevPh.coda, ...ph.onset].join(" ");
  return c === "s" || c === "k s";
}

/** Phonèmes de chaque syllabe : Map(syllableIndex → {onset, nuc, coda}). */
export function syllablePhones(events) {
  const words = new Map();   // wordIndex → [{ sylIdx, text }]
  let anon = -1;
  for (const ev of events) {
    if (ev.kind !== "note" || ev.syllableIndex === null || ev.syllableIndex === undefined) continue;
    const w = ev.wordIndex ?? anon--;
    if (!words.has(w)) words.set(w, []);
    const list = words.get(w);
    if (!list.some((s) => s.sylIdx === ev.syllableIndex)) list.push({ sylIdx: ev.syllableIndex, text: ev.syllable || "" });
  }
  const out = new Map();
  for (const list of words.values()) {
    const ph = g2pWord(list.map((s) => s.text));
    list.forEach((s, k) => out.set(s.sylIdx, ph[k]));
  }
  return out;
}

const sum = (a) => a.reduce((x, y) => x + y, 0);

/**
 * Plan vocal : WeakMap(événement note → { segs[{a,b,ph}], rep, breath? }).
 * segs : a/b relatifs à ev.start ; ph = voyelle, consonne ou "breath".
 */
export function buildVoicePlan(events) {
  const phones = syllablePhones(events);
  const notes = events.filter((e) => e.kind === "note" && e.sounding && e.midi !== null);
  const plan = new WeakMap();
  const info = notes.map((ev, k) => {
    const prev = notes[k - 1], next = notes[k + 1];
    const prevEnd = prev ? prev.start + prev.duration : -Infinity;
    const gapBefore = prev ? ev.start - prevEnd : Infinity;
    const gapAfter = next ? next.start - (ev.start + ev.duration) : Infinity;
    const sylStart = !prev || ev.syllableStart || prev.syllableIndex !== ev.syllableIndex;
    const sylEnd = !next || next.syllableIndex !== ev.syllableIndex;
    const ph = phones.get(ev.syllableIndex) || { onset: [], nuc: null, coda: [] };
    // syllabe liée à la précédente du même mot (pas de repos entre elles)
    const inWord = !!prev && sylStart && gapBefore < CONTIG && prev.wordIndex !== undefined &&
      prev.wordIndex === ev.wordIndex;
    const wordGoesOn = !!next && sylEnd && gapAfter < CONTIG && next.wordIndex !== undefined &&
      next.wordIndex === ev.wordIndex;
    // liaison dans la phrase (pas de repos entre les deux notes) : chez
    // Solesmes la voix ne s'interrompt qu'aux barres — mesuré sur Dom
    // Gajard, creux de niveau entre deux mots ≈ 4,6 dB seulement
    const linkPrev = !!prev && sylStart && gapBefore < CONTIG;
    const linkNext = !!next && sylEnd && gapAfter < CONTIG;
    // passage syllabique : la voix reste portée d'une syllabe à l'autre
    // comme à l'intérieur d'un mot, consonnes plus brèves
    const sylIn = linkPrev && !!ev.syllabic && !!prev.syllabic;
    const sylOut = linkNext && !!ev.syllabic && !!next.syllabic;
    const wIn = inWord || sylIn ? 1 : linkPrev ? 2 : 0;
    const wOut = wordGoesOn || sylOut ? 1 : linkNext ? 2 : 0;
    const softIn = inWord && softBetween(phones.get(prev.syllableIndex), ph);
    const softOut = wordGoesOn && softBetween(ph, phones.get(next.syllableIndex));
    return { ev, prev, next, gapBefore, gapAfter, sylStart, sylEnd, ph, inWord, wordGoesOn, wIn, wOut, sylIn, sylOut, softIn, softOut };
  });

  // 1) attaques : longueur prise sur la fin de la note précédente (liée)
  //    ou sur le silence qui précède
  for (const it of info) {
    it.onsetLen = 0;
    it.onsetSegs = [];
    if (!it.sylStart || !it.ph.onset.length) continue;
    const fIn = it.sylIn ? SYLLABIC : it.wIn === 1 ? IN_WORD : it.wIn === 2 ? IN_PHRASE : 1;
    const durs = it.ph.onset.map((p) => sungDur(p, fIn, it.softIn));
    const total = sum(durs);
    let avail;
    if (!it.prev) avail = MAX_ONSET;
    else if (it.gapBefore < CONTIG) avail = Math.min(MAX_ONSET, (it.wIn ? 0.35 : 0.45) * it.prev.duration);
    else avail = Math.min(MAX_ONSET, Math.max(0.04, it.gapBefore - 0.03));
    const k = Math.min(1, avail / total);
    let t = 0;
    for (let i = durs.length - 1; i >= 0; i--) {
      const d = durs[i] * k;
      it.onsetSegs.unshift({ a: t - d, b: t, ph: it.ph.onset[i], ...(it.wIn ? { w: it.wIn } : {}),
        ...(it.softIn && it.ph.onset[i] === "s" ? { soft: 1 } : {}) });
      t -= d;
    }
    it.onsetLen = -t;
  }

  // 2) voyelle(s), codas, répercussions, respirations
  let lastVowel = "a";
  info.forEach((it, k) => {
    const { ev } = it;
    const dur = ev.duration;
    const nextIt = info[k + 1];
    const nextLinked = nextIt && it.gapAfter < CONTIG;
    const release = !nextLinked;
    // fin de la voyelle : avant l'attaque de la syllabe suivante (si liée)
    let vEnd = nextLinked ? dur - (nextIt.onsetLen || 0) : dur;
    const segs = [...it.onsetSegs];
    if (it.ph.nuc && it.ph.nuc.length) lastVowel = it.ph.nuc[0];
    const vowel = it.ph.nuc && it.ph.nuc.length ? it.ph.nuc[0] : lastVowel;

    // consonnes finales : en fin de syllabe ; devant un silence, elles
    // débordent un peu dans le repos (« est, » : le s sort après la note)
    let codaSegs = [];
    if (it.sylEnd && it.ph.coda.length) {
      const fOut = it.sylOut ? SYLLABIC : it.wOut === 1 ? IN_WORD : it.wOut === 2 ? IN_PHRASE : 1;
      const durs = it.ph.coda.map((p) => sungDur(p, fOut, it.softOut));
      const total = sum(durs);
      let end = vEnd, avail;
      if (release) {
        const spill = Math.min(0.07, Number.isFinite(it.gapAfter) ? it.gapAfter * 0.4 : 0.07);
        end = dur + spill;
        avail = Math.min(0.2, 0.35 * dur + spill);
      } else {
        avail = Math.min(0.18, 0.4 * vEnd);
      }
      const kk = Math.min(1, avail / total);
      let t = end;
      for (let i = durs.length - 1; i >= 0; i--) {
        const d = durs[i] * kk;
        // cd : consonne finale — elle prolonge la voyelle qui précède
        codaSegs.unshift({ a: t - d, b: t, ph: it.ph.coda[i], cd: 1, ...(it.wOut ? { w: it.wOut } : {}),
          ...(it.softOut && it.ph.coda[i] === "s" ? { soft: 1 } : {}) });
        t -= d;
      }
      vEnd = Math.min(vEnd, t);
    }
    // diphtongue (au, ui) : le glide final glisse en fin de syllabe
    let glideSeg = null;
    if (it.sylEnd && it.ph.nuc && it.ph.nuc.length > 1) {
      const g = Math.min(0.09, 0.35 * vEnd);
      glideSeg = { a: vEnd - g, b: vEnd, ph: it.ph.nuc[it.ph.nuc.length - 1] };
      vEnd -= g;
    }
    segs.push({ a: 0, b: Math.max(0.02, vEnd), ph: vowel });
    if (glideSeg) segs.push(glideSeg);
    segs.push(...codaSegs);

    // respiration dans le repos qui précède (barres)
    if (it.prev && it.gapBefore >= BREATH_MIN_GAP) {
      const end = -it.onsetLen - 0.04;
      const len = Math.min(0.65, 0.55 * it.gapBefore);
      segs.unshift({ a: end - len, b: end, ph: "breath", amp: Math.min(1, Math.max(0.45, it.gapBefore / 1.4)) });
    }

    // ré-articulation sans consonne : note répétée (répercussion, pleine)
    // ou hiatus entre deux voyelles (« di-e », plus légère)
    const linked = it.prev && it.gapBefore < CONTIG;
    let rep = 0;
    if (linked && !it.onsetSegs.length) {
      // même note sur une nouvelle syllabe d'un passage syllabique : à peine
      // ré-articulée, la voix reste liée
      if (it.prev.midi === ev.midi) rep = it.sylIn ? 0.35 : 1;
      else if (it.sylStart) rep = 0.25;   // hiatus (« di-e », « est ») : léger, la voix continue
    }
    plan.set(ev, { segs, rep, release, sylStart: it.sylStart });
  });
  joinConsonants(info, plan);
  return plan;
}

/**
 * Consonne finale suivie, sans repos, de l'attaque de la syllabe suivante :
 *  - même consonne (« pec-cá-ta », « Al-le », « mis-sa ») : UNE seule
 *    consonne longue, une seule explosion (« Double Consonants must be
 *    clearly sounded » — tenue nette, pas deux articulations) ;
 *  - t / d puis affriquée (« ec-ce » = t·tʃ) : une tenue prolongée puis
 *    l'affriquée (hold) ;
 *  - deux occlusives (« sanc-tus », « ap-tus ») : la première n'explose pas.
 */
function joinConsonants(info, plan) {
  for (let k = 0; k + 1 < info.length; k++) {
    const it = info[k], nx = info[k + 1];
    if (!(it.gapAfter < CONTIG)) continue;
    const A = plan.get(it.ev), B = plan.get(nx.ev);
    const coda = A.segs[A.segs.length - 1];
    const onset = B.segs.find((s) => s.ph !== "breath");
    if (!coda || !coda.cd || !onset || onset.cd || onset.a >= 0) continue;
    const shift = it.ev.start - nx.ev.start;          // temps de A → temps de B
    if (Math.abs(coda.b + shift - onset.a) > 0.005) continue;
    if (coda.ph === onset.ph) {
      onset.a = coda.a + shift; onset.gem = 1;
      A.segs.pop();
    } else if ((coda.ph === "t" || coda.ph === "d") && AFFR_ALV.has(onset.ph)) {
      onset.hold = coda.b - coda.a; onset.a = coda.a + shift;
      A.segs.pop();
    } else if (STOPS.has(coda.ph) && STOPS.has(onset.ph)) {
      coda.nob = 1;
    }
  }
}
