// expression.js — couche d'interprétation (option « Interprétation Solesmes »
// pour l'orgue ; toujours appliquée au moteur vocal — opts.voice).
// D'après Gajard, *The Solesmes Method* (1960), Part II, A5 et A7 :
//
//  · Ictus ARSIQUE ou THÉTIQUE (pp. 53-55) :
//      « When the ictus is on the up-beat, it should be given more impetus
//        and lightness, and quite often, though not necessarily, it should
//        have slightly more strength. When the ictus is on the down-beat,
//        it should be heavier, more restrained, and there should be
//        slackening of the speed and often less strength. »
//    Pour décider : (1) ictus dans un temps composé montant, ou dans une
//    mélodie qui monte → arsique ; en descente → thétique ; (2) avec le
//    texte : montée + accent tonique → arsique, descente + syllabe
//    post-tonique → thétique ; en cas de conflit, la MÉLODIE prime quand
//    sa ligne est bien définie, sinon le rythme des mots. La thésis clôt
//    toute unité (Mocquereau, règle fondamentale).
//
//  · Ligne dynamique (pp. 56-58) : elle suit la mélodie « pas à pas » —
//    « the slightest melodic ascent will be accompanied by a correspondingly
//    slight crescendo » : nuance PROPORTIONNELLE à l'intervalle, en
//    demi-tons, sans normalisation par segment. Le temps composé le plus
//    aigu est le centre de l'unité : crescendo d'approche, decrescendo
//    ensuite, d'autant plus ample que l'ambitus de l'unité est grand ;
//    sommet émis avec retenue (B2). Ces nuances s'accompagnent d'un très
//    léger ralenti/élan du tempo (p. 58).
//
// Fixe ev.velocity et ev.ictusKind ("arsic"/"thetic") ; ajuste aussi
// légèrement la durée des temps composés (élan/retenue) et recale les
// départs — la timeline reste contiguë.

import { wobble } from "./rng.js";

const VEL_BASE = 0.78;          // niveau médian
const VEL_PER_SEMITONE = 0.011; // ligne dynamique : nuance ∝ hauteur (demi-tons)
const VEL_PITCH_MAX = 0.14;     // borne de la composante hauteur
const ARCH_GAIN = 0.08;         // amplitude max de l'arche (crescendo → sommet → decrescendo)
const ARCH_FULL_SPAN = 7;       // ambitus (demi-tons, une quinte) donnant l'arche entière
const PEAK_SOFTEN = 0.05;       // sommet émis avec retenue (B2), ∝ arche
const ICTUS_ARSIC = 0.08;       // élan, « slightly more strength »
const ICTUS_THETIC = 0.02;      // retenu, « often less strength »
const TEMPO_ARSIC = 0.985;      // très léger élan du temps composé arsique
const TEMPO_THETIC = 1.04;      // « slackening of the speed »
const MELODY_DEFINED = 2;       // demi-tons : au-delà, la ligne mélodique décide
const LIGHT_NOTE = -0.09;       // oriscus, quilisma
const FINAL_SOFTEN = 0.05;      // la toute dernière note arrive doucement
const HUMAN = 0.04;             // ±4 %

/** Unité mélodique = notes entre deux repos francs (barre de phrase/pièce
 *  ou respiration ≥ 1 temps — les enjambements et incises ne coupent pas
 *  l'arche). */
function segments(events) {
  const segs = [];
  let cur = [];
  for (const e of events) {
    if (e.kind === "rest") {
      const realBreath = (e.barLevel || 0) >= 3 || (e.beats || 0) >= 1;
      if (realBreath && cur.length) { segs.push(cur); cur = []; }
      continue;
    }
    if (e.sounding && e.midi !== null) cur.push(e);
  }
  if (cur.length) segs.push(cur);
  return segs;
}

/** Temps composés d'un segment : [{ ictic, notes[] }] dans l'ordre. */
function beatsOf(seg) {
  const beats = [];
  for (const e of seg) {
    const id = e.rhythm ? e.rhythm.beatId : null;
    const last = beats[beats.length - 1];
    if (!last || last.id !== id) beats.push({ id, notes: [e] });
    else last.notes.push(e);
  }
  for (const b of beats) b.ictic = b.notes.find((e) => e.rhythm && e.rhythm.ictic) || null;
  return beats;
}

/**
 * Arsique ou thétique ? (Gajard pp. 54-55)
 * Retourne "arsic" | "thetic".
 */
function classify(beats, k, peakStart) {
  const b = beats[k];
  const ic = b.ictic;
  const lastNote = b.notes[b.notes.length - 1];

  // la thésis clôt l'unité : dernier temps du segment, ou temps qui
  // s'achève sur une barre non enjambée
  if (k === beats.length - 1) return "thetic";
  if (b.notes.some((e) => e.rhythm && e.rhythm.unitLevelAfter && !e.rhythm.enjambedAfter)) return "thetic";

  // (1) mélodie : direction dans le temps composé + vers l'ictus suivant
  const next = beats.slice(k + 1).find((x) => x.ictic);
  const within = lastNote.midi - ic.midi;
  const toNext = next ? next.ictic.midi - ic.midi : 0;
  const melodic = within + 0.5 * toNext;

  // (2) texte : accent tonique → arsique ; syllabe post-tonique → thétique
  let verbal = 0;
  if (ic.syllableStart && ic.accented) verbal = 1;
  else if (ic.syllableStart && ic.wordLength > 1 && ic.posInWord === ic.wordLength - 1) verbal = -1;

  if (Math.abs(melodic) >= MELODY_DEFINED) return melodic > 0 ? "arsic" : "thetic";
  if (verbal) return verbal > 0 ? "arsic" : "thetic";
  if (melodic) return melodic > 0 ? "arsic" : "thetic";
  return ic.start < peakStart ? "arsic" : "thetic";  // avant le sommet = élan
}

// ── Règles complémentaires (audit M11) ─────────────────────────────────
// A4 accent latin : élan des syllabes antétoniques vers l'accent, accent
//    léger (allégé s'il tombe sur un ictus thétique), décroissance ensuite,
//    finale douce ; monosyllabes neutres ; pénultième de dactyle non abrégée.
const ACCENT_PRE = 0.03;        // crescendo antétonique (atteint à la syllabe précédant l'accent)
const ACCENT_GAIN = 0.05;       // l'accent : élan, pas poids
const ACCENT_POST = 0.025;      // post-toniques
const ACCENT_FINAL = 0.02;      // syllabe finale du mot, en plus
// A6 grand rythme : arche principale de la pièce plus ample, les autres
//    subordonnées ; petites arches d'incise/membre à l'intérieur.
const ARCH_MAIN = 1.25, ARCH_SUB = 0.85;
const SUBARCH_GAIN = 0.03;
// B4 tempo souple : ritardando avant les barres de phrase, élan vers le
//    sommet, détente après.
const RIT = [1.07, 1.04, 1.02]; // dernière, avant-dernière, antépénultième note
const TOWARD_PEAK = 0.99, AFTER_PEAK = 1.01;
// B5 épisème horizontal selon la position (base +0.4 temps dans la timeline)
const EPISEMA_ARSIC = -0.25;    // au lever : légère (≈ +0.15)
const EPISEMA_THETIC = 0.2;     // au posé : plus longue (≈ +0.6)
const EPISEMA_SOFT = 0.02;
// B7
const PRE_PRESSUS = 0.04, PRESSUS_SOFT = 0.03, LIQUESCENT_GAIN = 0.03;
// B8
const LONG_NOTE = 1.6;          // en temps : note « longue »
const BROADEN = 0.15;           // élargissement (temps)
// B9 : léger crescendo sur la note de mora vocis (liaison d'articulation)
const MORA_SWELL = 0.02;
// B10 chant syllabique (une note par syllabe, au moins 3 de suite) : plus
//    allant et plus lié (cf. ev.syllabic → voice-plan) ; versets (℣), Gloria
//    Patri et psaumes un peu plus allants ; cumul plafonné.
//    Avec un style : rapports mesurés sur le corpus (style.tempoCtx,
//    tools/learn/tempo_context.py — ≈ 0,97 pour l'ensemble des chœurs) ;
//    sans style : valeurs par défaut un peu plus marquées.
const SYLLABIC_RUN = 3;
const SYLLABIC_TEMPO = 0.95;
const VERSE_TEMPO = 0.96;
const FAST_FLOOR = 0.85;

/**
 * Applique la couche d'expression.
 * `rand` = générateur à graine de la timeline (déterminisme).
 * opts.voice : indicatif (le moteur vocal lira aussi ev.swell).
 * opts.style : profil appris (tools/learn/profile.py) — accentScale (ampleur
 *   de l'accent en intensité), wordDur { pre, acc, post, fin } (durée des
 *   syllabes selon l'accent), cadence { "2"|"3"|"4"|"end": { "2".."5" } }
 *   (ralenti des notes qui précèdent une barre / la finale, mesuré).
 */
export function applyExpression(events, rand = Math.random, opts = {}) {
  const roundTops = [];        // torculus : [sommet, note avant, note après]
  const tempo = new Map();      // événement -> facteur de durée (multiplicatif)
  const extra = new Map();      // événement -> temps ajoutés (additif)
  const noShorten = new Set();  // événements à ne pas abréger (aléa < 1 annulé)
  const vel = new Map();        // événement -> vélocité brute (avant bornes)
  const mul = (e, f) => tempo.set(e, (tempo.get(e) || 1) * f);
  const add = (e, b) => extra.set(e, (extra.get(e) || 0) + b);
  const dv = (e, d) => vel.set(e, (vel.get(e) ?? VEL_BASE) + d);
  const style = opts.style || null;
  const accScale = style && style.accentScale != null ? style.accentScale : 1;
  const wordDur = (style && style.wordDur) || null;
  const cadence = (style && style.cadence) || null;

  const last = [...events].reverse().find((e) => e.kind === "note");
  const segs = segments(events);
  // A6 : l'unité au sommet le plus haut (à égalité, la plus longue) porte
  // l'arche principale
  let principal = null;
  if (segs.length > 1) {
    let best = -Infinity;
    for (const seg of segs) {
      const hi = Math.max(...seg.map((e) => e.midi)) + seg.length * 1e-3;
      if (hi > best) { best = hi; principal = seg; }
    }
  }

  for (const seg of segs) {
    if (seg.length < 2) {
      if (seg[0]) vel.set(seg[0], VEL_BASE * wobble(rand, HUMAN));
      continue;
    }
    const midis = seg.map((e) => e.midi);
    const lo = Math.min(...midis), hi = Math.max(...midis);
    const mean = midis.reduce((a, m) => a + m, 0) / midis.length;
    let archScale = Math.min(1, (hi - lo) / ARCH_FULL_SPAN);
    if (principal) archScale *= seg === principal ? ARCH_MAIN : ARCH_SUB;
    const peak = seg[midis.indexOf(hi)];
    const t0 = seg[0].start, tp = peak.start, te = seg[seg.length - 1].start;

    // ictus arsiques / thétiques, par temps composé (toutes les notes du
    // temps héritent de sa couleur : ev.beatKind)
    const beats = beatsOf(seg);
    beats.forEach((b, k) => {
      if (!b.ictic) return;
      const kind = classify(beats, k, tp);
      b.ictic.ictusKind = kind;
      for (const e of b.notes) {
        e.beatKind = kind;
        mul(e, kind === "arsic" ? TEMPO_ARSIC : TEMPO_THETIC);
      }
    });

    // A6 : sous-unités (incise/membre) → petites arches subordonnées
    const subArch = new Map();
    let sub = [];
    const flush = () => {
      if (sub.length >= 3) {
        const sm = sub.map((e) => e.midi);
        const sp = sub[sm.indexOf(Math.max(...sm))];
        const s0 = sub[0].start, se = sub[sub.length - 1].start;
        for (const e of sub) {
          const a = e.start <= sp.start
            ? (sp.start > s0 ? (e.start - s0) / (sp.start - s0) : 1)
            : (se > sp.start ? 1 - (e.start - sp.start) / (se - sp.start) : 1);
          subArch.set(e, SUBARCH_GAIN * (a - 0.5));
        }
      }
      sub = [];
    };
    for (const e of seg) {
      sub.push(e);
      if (e.rhythm && e.rhythm.unitLevelAfter >= 1) flush();
    }
    flush();

    seg.forEach((e, i) => {
      // ligne dynamique proportionnelle à la hauteur (pas de normalisation)
      const pitchPart = Math.max(-VEL_PITCH_MAX, Math.min(VEL_PITCH_MAX, (e.midi - mean) * VEL_PER_SEMITONE));
      // arche : crescendo jusqu'au sommet de l'unité, decrescendo ensuite
      const arch = e.start <= tp
        ? (tp > t0 ? (e.start - t0) / (tp - t0) : 1)
        : (te > tp ? 1 - (e.start - tp) / (te - tp) : 1);
      let v = VEL_BASE + pitchPart + ARCH_GAIN * archScale * (arch - 0.5) + (subArch.get(e) || 0);
      // sommet émis avec retenue, jamais pointu (B2)
      if (e === peak) v -= PEAK_SOFTEN * archScale;
      const r = e.rhythm;
      if (r && r.ictic && e.ictusKind) {
        v += e.ictusKind === "arsic" ? ICTUS_ARSIC : ICTUS_THETIC;
        v *= wobble(rand, 0.05);   // accent « caressé », jamais martelé
      }
      if (r && (r.isOriscus || r.isQuilisma)) v += LIGHT_NOTE;
      v *= wobble(rand, HUMAN);
      vel.set(e, v);

      // B4 : élan vers le sommet, détente après
      mul(e, e.start < tp ? TOWARD_PEAK : e.start > tp ? AFTER_PEAK : 1);

      const prev = seg[i - 1] || null, next = seg[i + 1] || null;
      const jit = e.jitter || 1;

      // B5 : épisème horizontal selon la position ; épisèmes consécutifs
      // larges (valeur de base conservée)
      if (e.marks && e.marks.episema) {
        const neighbour = (prev && prev.marks && prev.marks.episema) || (next && next.marks && next.marks.episema);
        if (!neighbour && e.beatKind) add(e, (e.beatKind === "arsic" ? EPISEMA_ARSIC : EPISEMA_THETIC) * jit);
        if (neighbour) noShorten.add(e);
        dv(e, -EPISEMA_SOFT);
      }

      // B7 : note simple avant un pressus, sur une nouvelle syllabe, un
      // peu amplifiée — le pressus plus doux ; clivis jamais pressée ;
      // liquescentes légèrement amplifiées
      if (r && r.isPressus) {
        dv(e, -PRESSUS_SOFT);
        if (prev && prev.midi === e.midi && prev.rhythm && prev.rhythm.firstInGroup
            && prev.syllableStart) dv(prev, PRE_PRESSUS);
      }
      if (r && r.neumeKind === "Clivis") noShorten.add(e);
      // torculus : sommet arrondi — la voix passe par-dessus sans le
      // frapper (pas d'accent sur la note haute, conduite de hauteur
      // adoucie à la montée et à la descente, cf. e.round → moteur vocal)
      if (r && r.neumeKind === "Torculus" && r.posInGroup === 1 && prev && next) {
        e.round = true;
        roundTops.push([e, prev, next]);
      }
      if (e.marks && e.marks.liquescent) dv(e, LIQUESCENT_GAIN);

      // B8
      const long = (x) => x && x.beats >= LONG_NOTE;
      if (prev && next && long(prev) && long(next) && !long(e)) {
        noShorten.add(e); add(e, BROADEN * jit);           // note isolée entre deux longues
      }
      if (next && e.midi - next.midi >= 5 && e.midi - next.midi <= 7) {
        add(e, BROADEN * jit);                             // haut d'une quarte/quinte descendante
      }
      if (next && next.midi < e.midi && long(next)) noShorten.add(e); // avant descente sur note longue
      if (prev && prev.midi === e.midi && r && !r.ictic && e.beatKind === "arsic") {
        noShorten.add(e);                                  // notes répétées au lever : ni brèves…
        vel.set(e, Math.min(vel.get(e), vel.get(prev) ?? vel.get(e))); // …ni lourdes
      }

      // B9 : mora vocis → léger crescendo de liaison
      if (r && r.unitLevelAfter && !r.enjambedAfter && e !== last) {
        dv(e, MORA_SWELL);
        e.swell = true;
      }
    });
  }

  // A4 : accent latin, mot par mot
  const words = new Map();
  for (const e of events) {
    if (e.kind !== "note" || e.wordIndex === null || e.wordIndex === undefined) continue;
    if (!words.has(e.wordIndex)) words.set(e.wordIndex, []);
    words.get(e.wordIndex).push(e);
  }
  // notes suivies d'une barre : relèvent de la cadence, pas du profil de mot
  const beforeBar = new Set();
  for (let k = 0; k < events.length; k++) {
    if (events[k].kind !== "rest") continue;
    for (let m = k - 1; m >= 0 && events[m].kind === "note"; m--) {
      beforeBar.add(events[m]);
      if (events[m].syllableStart) break;
    }
  }
  for (const ws of words.values()) {
    const len = ws[0].wordLength || 1;
    if (len < 2) continue;                                 // monosyllabe : neutre
    const info = ws[0].rhythm && ws[0].rhythm.syllableInfo;
    let acc = info && info.accentPos !== undefined ? info.accentPos : null;
    if (acc === null) { const a = ws.find((e) => e.accented); acc = a ? a.posInWord : null; }
    if (acc === null) continue;
    for (const e of ws) {
      const p0 = e.posInWord;
      // profil appris : le mot existe par la DURÉE de ses syllabes (accent
      // un peu élargi, post-toniques plus brèves) plus que par l'intensité
      if (wordDur) {
        const cls = p0 < acc ? "pre" : p0 === acc ? "acc" : (p0 === len - 1 ? "fin" : "post");
        if (wordDur[cls] && !(beforeBar.has(e) && wordDur[cls] < 1)) mul(e, wordDur[cls]);
      }
      if (!vel.has(e)) continue;
      const p = e.posInWord;
      const w = (e.syllableStart ? 1 : 0.5) * accScale;    // mélisme : surtout l'attaque
      if (p < acc) dv(e, ACCENT_PRE * w * (p + 1) / acc);
      else if (p === acc) {
        const thetic = e.rhythm && e.rhythm.ictic && e.ictusKind === "thetic";
        dv(e, ACCENT_GAIN * w * (thetic ? 0.5 : 1));
      } else {
        dv(e, -ACCENT_POST * w - (p === len - 1 ? ACCENT_FINAL * w : 0));
      }
      // dactyle : la pénultième (post-tonique) n'est pas abrégée
      if (acc === len - 3 && p === len - 2) noShorten.add(e);
    }
  }

  // B4 : ritardando sur les dernières notes avant une barre de phrase/pièce
  // (+ profil appris : rapport mesuré, position par position, au modèle)
  const cadAt = (key, n) => (cadence && cadence[key] && cadence[key][String(n + 1)]) || 1;
  for (let k = 0; k < events.length; k++) {
    const lvl = events[k].barLevel || 0;
    if (events[k].kind !== "rest" || lvl < (cadence ? 2 : 3)) continue;
    const key = String(Math.min(4, lvl));
    let n = 0;
    for (let m = k - 1; m >= 0 && n < 5; m--) {
      const e = events[m];
      if (e.kind !== "note") break;
      if (e.rhythm && e.rhythm.enjambedAfter) break;
      const base = lvl >= 3 && n < RIT.length ? RIT[n] : 1;
      // la dernière note (n = 0) relève de la retenue de barre (finalLengthening)
      const f = base * (n >= 1 ? cadAt(key, n) : 1);
      if (f !== 1) mul(e, f);
      n++;
    }
  }
  // cadence finale de la pièce : notes qui précèdent la finale
  if (cadence && cadence.end && last) {
    const li = events.indexOf(last);
    let n = 1;
    for (let m = li - 1; m >= 0 && n < 5; m--) {
      const e = events[m];
      if (e.kind === "rest") continue;
      if (e.kind !== "note") break;
      const f = cadAt("end", n);
      if (f !== 1) mul(e, f);
      n++;
    }
  }

  // B10 : passages syllabiques et versets plus allants
  const syl = syllabicNotes(events);
  const verse = verseNotes(events, opts.officePart);
  const tcx = (style && style.tempoCtx) || {};
  const sylT = tcx.syllabic != null ? tcx.syllabic : SYLLABIC_TEMPO;
  const verseT = tcx.verse != null ? tcx.verse : VERSE_TEMPO;
  for (const e of events) {
    if (e.kind !== "note") continue;
    if (syl.has(e)) e.syllabic = true;
    if (verse.has(e)) e.verse = true;
    // opts.neutralTempo : timeline de référence pour l'apprentissage
    // (tools/learn/tempo_context.py mesure ces rapports sur le corpus)
    const f = opts.neutralTempo ? 1 : Math.max(FAST_FLOOR, (e.syllabic ? sylT : 1) * (e.verse ? verseT : 1));
    if (f !== 1) mul(e, f);
  }

  // torculus : le sommet n'est pas plus fort que les notes qui l'entourent
  for (const [e, p, n] of roundTops) {
    if (vel.has(e) && vel.has(p) && vel.has(n)) vel.set(e, Math.min(vel.get(e), Math.max(vel.get(p), vel.get(n))));
  }
  // vélocités : arrivée douce de la finale, bornes
  if (last && vel.has(last)) dv(last, -FINAL_SOFTEN);
  for (const [e, v] of vel) e.velocity = Math.min(1.05, Math.max(0.5, v));

  // durées : facteur × (annulation de l'abrègement aléatoire) + ajout ;
  // la finale reste intacte (cadence M12). Puis recalage contigu des départs.
  const secPerBeat = last && last.beats ? last.duration / last.beats : null;
  for (let k = 0; k < events.length; k++) {
    const e = events[k];
    if (k > 0) e.start = events[k - 1].start + events[k - 1].duration;
    if (e === last || e.kind !== "note") continue;
    let f = tempo.get(e) || 1;
    if (noShorten.has(e)) f = Math.max(f, 1) * ((e.jitter || 1) < 1 ? 1 / e.jitter : 1);
    const spb = e.beats ? e.duration / e.beats : secPerBeat;
    const beats = Math.max(0.25, e.beats * f + (extra.get(e) || 0));
    e.beats = beats;
    e.duration = beats * spb;
  }
}

/**
 * Notes des passages syllabiques : au moins SYLLABIC_RUN syllabes de suite
 * portant chacune une seule note, sans barre (vraie respiration) entre elles.
 */
export function syllabicNotes(events) {
  const out = new Set();
  let run = [];
  const flush = () => { if (run.length >= SYLLABIC_RUN) for (const e of run) out.add(e); run = []; };
  let cur = null, curNotes = [];
  const closeSyl = () => {
    if (cur === null) return;
    if (curNotes.length === 1) run.push(curNotes[0]); else flush();
    cur = null; curNotes = [];
  };
  for (const e of events) {
    if (e.kind === "rest") {
      if ((e.barLevel || 0) >= 1 && e.beats > 0.1) { closeSyl(); flush(); }
      continue;
    }
    if (e.kind !== "note" || e.syllableIndex == null) continue;
    if (e.syllableIndex !== cur) { closeSyl(); cur = e.syllableIndex; }
    curNotes.push(e);
  }
  closeSyl(); flush();
  return out;
}

/**
 * Notes des versets : de la marque ℣ (« v. », « V/ ») ou « Ps. » (verset de
 * psaume de l'introït) jusqu'à la double
 * barre ou au retour du répons (℟) ; Glória Patri reconnu aussi par son
 * texte ; psaume ou cantique (office-part) : toute la pièce.
 */
export function verseNotes(events, officePart) {
  const out = new Set();
  const all = /psalm|psaum|cantic|tonus|ton psalm/i.test(officePart || "");
  const plain = (t) => String(t || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const sylStarts = events.filter((e) => e.kind === "note" && e.syllableStart);
  // « Glória Patri » : mot glo-ri-a suivi de pa-tri
  const gloria = new Set();
  for (let k = 0; k + 4 < sylStarts.length; k++) {
    const t = sylStarts.slice(k, k + 5).map((e) => plain(e.syllable).replace(/^(v\.|v\/|℣|r\.|r\/|℟|ps\.)\s*/, "").replace(/[^a-z]/g, ""));
    if (t[0] === "glo" && t[1] === "ri" && t[2] === "a" && t[3] === "pa" && t[4] === "tri") gloria.add(sylStarts[k]);
  }
  let on = all;
  for (const e of events) {
    if (e.kind === "rest") { if (!all && (e.barLevel || 0) >= 4) on = false; continue; }
    if (e.kind !== "note") continue;
    if (e.syllableStart) {
      const t = plain(e.syllable).trim();
      if (/^(v\.|v\/|℣|ps\.)/.test(t) || gloria.has(e)) on = true;
      else if (!all && /^(r\.|r\/|℟)/.test(t)) on = false;
    }
    if (on) out.add(e);
  }
  return out;
}
