// rhythm.js — analyse rythmique Solesmes (Mocquereau, Nombre Musical).
// Transforme les notations TexSurge en structure rythmique :
// ictus, temps composés (groupes de 2/3), hiérarchie incise/membre/phrase/pièce.
// Ne modifie pas les durées : il annote, la timeline décide (Phase 2/3).

import { pitchOf, syllableMap, kindOf } from "./notation.js";

const BAR_LEVEL = { QuarterBar: 1, HalfBar: 2, FullBar: 3, DoubleBar: 4 };
const SHAPE = { Default: 0, Virga: 1, Inclinatum: 2, Quilisma: 3, Stropha: 4, Oriscus: 5 };
const STEMMED = 8; // NoteShapeModifiers.Stemmed : oriscus à hampe (O) = pressus

function hasAny(n, key) {
  return (n[key] || []).length > 0;
}

function isStemmedOriscus(n) {
  return n.shape === SHAPE.Oriscus && ((n.shapeModifiers || 0) & STEMMED);
}

/**
 * Passe 1 — collecte : une entrée par note chantée + barres hiérarchisées.
 * Retourne { notes, bars } ; bars = Map<clé de la dernière note avant la
 * barre, niveau> et barLevel = Map<notationIndex de la barre, niveau>.
 */
function collect(score, sungPitches, opts = {}) {
  const notes = [];
  const bars = new Map();      // dernière note avant barre → niveau
  const barLevel = new Map();  // notationIndex de la barre → niveau
  let lastNoteKey = null;
  const syllables = syllableMap(score);

  score.notations.forEach((nt, i) => {
    const kind = kindOf(nt);
    const level = BAR_LEVEL[kind];
    if (level !== undefined) {
      barLevel.set(i, level);
      if (lastNoteKey !== null) bars.set(lastNoteKey, level);
      return;
    }
    if (!nt.notes) return;
    const sounding = nt.notes.filter((n) => n.pitch && !n.isAccidental);
    if (!sounding.length) return;
    // clivis ou pes doublement pointé : « ed.. » / « ef.. » s'écrivent comme
    // « e.d. » / « e.f. » — le parseur range les deux points sur la seconde
    // note ; un point par note
    if ((kind === "Clivis" || kind === "Podatus") && sounding.length === 2) {
      const [a, b] = sounding;
      if ((b.morae || []).length >= 2 && !(a.morae || []).length) {
        a.morae = [b.morae[0]];
        b.morae = b.morae.slice(1);
      }
    }

    const syl = syllables.get(i) || null;
    sounding.forEach((n, j) => {
      const key = `${i}:${j}`;
      const pitch = pitchOf(n, sungPitches);
      // pes quassus : 1re note (forme d'oriscus) « longue et appuyée »,
      // l'appui allant parfois jusqu'à doubler la note (Mocquereau, NM I
      // §73-75, §513). Ce n'est PAS un oriscus léger : il porte l'ictus.
      // Le salicus GABC (gioj) se lit ainsi : Punctum + PesQuassus, avec
      // l'appui sur la note du milieu, comme le veut la tradition.
      const isQuassus = kind === "PesQuassus" && j === 0 && n.shape === SHAPE.Oriscus;
      notes.push({
        key, seq: notes.length,
        notationIndex: i, noteIndex: j, kind,
        pitch,
        shape: n.shape !== undefined ? n.shape : SHAPE.Default,
        shapeModifiers: n.shapeModifiers || 0,
        hasMora: hasAny(n, "morae"),
        moraCount: (n.morae || []).length,
        hasEpisema: hasAny(n, "episemata"),
        ictusExplicit: !!n.ictus,
        liquescent: n.liquescent || 0,
        fused: !!n.fused,
        quadratum: !!n.quadratum,
        quilismaQuadratum: !!n.quilismaQuadratum,
        sourceGabc: n.sourceGabc || "",
        syllable: syl ? syl.text : "",
        syllableInfo: syl,
        groupSize: sounding.length,
        posInGroup: j,
        lastInGroup: j === sounding.length - 1,
        firstOfSyllable: !!nt.firstOfSyllable,
        prevPitch: null,
        nextPitch: null,
        isPressusNote: false,
        isOriscusLike: false,
        isStropha: n.shape === SHAPE.Stropha,
        isQuilisma: n.shape === SHAPE.Quilisma,
        isOriscusExplicit: n.shape === SHAPE.Oriscus && !isQuassus,
        isQuassus,
        ictic: false,
        beat: null,
        groupKind: null,
        unitLevelAfter: 0,
        unitLevelBefore: 0,
      });
      lastNoteKey = key;
    });
  });

  // pitch voisins + détections dérivées
  for (let k = 0; k < notes.length; k++) {
    const n = notes[k];
    n.prevPitch = k > 0 ? notes[k - 1].pitch : null;
    n.nextPitch = k < notes.length - 1 ? notes[k + 1].pitch : null;

    // pressus : oriscus à hampe à l'unisson de la note précédente
    // (GABC `XoX'` avec O stemmed — ex. (ggOf))
    n.isPressusNote = isStemmedOriscus(n)
      && n.prevPitch !== null && n.pitch === n.prevPitch;

    // oriscus implicite (M7) : DÉSACTIVÉ par défaut — ni Mocquereau ni
    // Gajard n'autorisent à « deviner » un oriscus non écrit. Option
    // `implicitOriscus` conservée pour expérimentation seulement.
    // Heuristique prudente : DERNIÈRE note d'un punctum isolé, pic local
    // (≥ voisine précédente, ≥ suivante). Restreint aux Punctum : dans
    // les neumes composés (pes, torculus…) un pic local est un simple
    // sommet mélodique, pas un oriscus. Sert à écarter l'ictus et à
    // alléger la note, jamais à allonger sa durée.
    if (opts.implicitOriscus && !n.isOriscusExplicit && !n.isPressusNote && n.pitch !== null
        && n.groupSize >= 2 && n.lastInGroup && n.kind === "Punctum") {
      const higherThanPrev = n.prevPitch === null || n.pitch > n.prevPitch;
      const notBelowNext = n.nextPitch === null || n.pitch >= n.nextPitch;
      if (higherThanPrev && notBelowNext) n.isOriscusLike = true;
    }
  }
  return { notes, bars, barLevel };
}

/**
 * Passe 2 — ictus (Mocquereau T.I ch. III-IV : épiscème vertical et notes
 * longues d'abord ; sinon 1ʳᵉ note du groupe ; exceptions glissées).
 */
function placeIctus(notes) {
  // regroupement par notation (un neume = une syllabe)
  const groups = [];
  for (const n of notes) {
    const last = groups[groups.length - 1];
    if (!last || last.notationIndex !== n.notationIndex) {
      groups.push({ notationIndex: n.notationIndex, kind: n.kind, notes: [n] });
    } else last.notes.push(n);
  }

  // ictus → FORCE de la règle qui l'a posé, pour arbitrer les conflits :
  //   3 = signe ou valeur obligatoire (épisème vertical, point, pressus,
  //       pes quassus) ; 2 = règle de neume (1re apostropha, virga
  //       culminante, salicus, note avant quilisma/oriscus, glissement sur
  //       une 2e note marquée) ; 1.5 = glissement après une note ictique ;
  //   1 = 1re note du groupe par défaut.
  const ictic = new Map();
  const mark = (n, strength = 1) => ictic.set(n.key, Math.max(ictic.get(n.key) || 0, strength));
  const unmark = (n) => ictic.delete(n.key);

  for (const g of groups) {
    const ns = g.notes;

    // 1) sources fortes d'ictus : explicite (§261), mora/pressus/oriscus-
    //    allongé (§262), 1ʳᵉ apostropha stropha, virga culminante (§265)
    const maxPitch = Math.max(...ns.map((n) => n.pitch ?? -Infinity));
    for (const n of ns) {
      const pv = notes[n.seq - 1];
      // 1re apostropha d'une strophe (les apostrophas suivantes, même
      // écrites dans des notations séparées, ne sont que répercussions)
      const firstStropha = n.isStropha
        && !(pv && pv.isStropha && pv.pitch === n.pitch && n.unitLevelBefore === pv.unitLevelBefore);
      if (n.ictusExplicit || n.hasMora || n.isPressusNote || n.isQuassus) mark(n, 3);
      else if (firstStropha) mark(n, 2);
      else if (n.shape === SHAPE.Virga && n.pitch !== null
               && n.pitch === maxPitch && ns.length > 1) mark(n, 2);
    }
    // 2) salicus (classe TexSurge dédiée, si elle apparaît) : ictus sur la
    //    2ᵉ note. Le scandicus n'est PAS concerné : il suit la règle
    //    générale (1re note). Le pes quassus est traité en 1) (1re note).
    if (g.kind === "Salicus" && ns[1]) mark(ns[1], 2);

    // 3) 1ʳᵉ note de chaque groupe = ictus par défaut (Mocquereau §263),
    //    « à moins qu'elle ne soit précédée ou suivie d'une note
    //    épisématique — l'épisème remporte toujours ».
    const first = ns[0];
    const prev = notes[first.seq - 1];
    // exception a : la note finale du groupe PRÉCÉDENT porte un ictus
    // ou un épisème → pas d'ictus ici (deux ictus successifs impossibles).
    // Seules les barres de phrase/pièce (niveau ≥ 3) réinitialisent le
    // rythme : quart et demi-barres sont des mesures enjambables
    const blockedByPrev = prev && (ictic.has(prev.key) || prev.hasEpisema)
      && first.unitLevelBefore < 3;
    // exceptions b/c : la 2ᵉ note est marquée (épisème, ictus, mora,
    // pressus, oriscus) → elle bloque l'ictus de la 1ʳᵉ ; si elle peut
    // porter l'appui (tout sauf oriscus, jamais ictique) il glisse dessus
    const second = ns[1];
    const secondEligible = second && second.pitch !== null && !second.isQuilisma
      && !second.isOriscusExplicit && !second.isOriscusLike;
    const secondMarked = second && (second.hasEpisema || second.ictusExplicit
      || second.hasMora || second.isPressusNote || second.isOriscusExplicit
      || ictic.has(second.key));
    if (secondMarked && secondEligible) mark(second, 2);
    // « …unless this is immediately preceded OR FOLLOWED by an ictic note »
    // (Gajard p. 43, n. 3) : une note isolée suivie d'une note à ictus
    // obligatoire (épisème vertical, point, pressus, pes quassus) dans la
    // même phrase ne prend pas l'ictus par défaut — deux ictus de suite
    // sont impossibles.
    const nextNote = ns.length === 1 ? notes[first.seq + 1] : null;
    const blockedByNext = !!(nextNote && first.unitLevelAfter < 3
      && (nextNote.ictusExplicit || nextNote.hasMora || nextNote.isPressusNote || nextNote.isQuassus));
    // Chant SYLLABIQUE (une note par syllabe) : pas d'ictus mécanique sur
    // chaque syllabe. « In syllabic chants, except for recognized
    // formulae, the ictus should be given preferably to final syllables of
    // words and to the accented syllable in dactyls » (Gajard p. 43, n. 3) :
    // ces notes sont laissées au découpage en temps composés (splitRun),
    // qui applique cette préférence.
    const syllabic = ns.length === 1 && first.syllableInfo && first.syllableInfo.first;
    const firstEligible = !first.isOriscusExplicit && !first.isOriscusLike
      && !first.isQuilisma && first.pitch !== null && !blockedByNext && !syllabic;
    if (blockedByPrev) {
      // exception a : la 1ʳᵉ note n'a pas d'ictus ; celui-ci glisse sur
      // la 2ᵉ note si elle est disponible, sinon la note rejoint le
      // temps composé précédent sans appui propre
      if (!secondMarked && secondEligible && ns.length > 1) mark(second, 1.5);
    } else if (firstEligible && !secondMarked) {
      mark(first, 1);
    }
    if (secondMarked && ictic.has(first.key)) unmark(first);
    //    d) la note qui précède un quilisma OU un oriscus porte
    //       l'ictus (§262c : « notes allongées par l'oriscus » = notes
    //       longues → ictiques ; le quilisma lui-même n'en porte jamais,
    //       l'oriscus non plus). Exception : si cette note est la 1ʳᵉ
    //       du groupe et que l'exception (a) vient de la priver d'ictus,
    //       on ne la rétablit pas — deux ictus successifs restent impossibles
    for (let k = 0; k < ns.length - 1; k++) {
      const nxt = ns[k + 1];
      if ((nxt.isQuilisma || nxt.isOriscusExplicit || nxt.isOriscusLike)
          && !ns[k].isQuilisma
          && !(k === 0 && blockedByPrev)) mark(ns[k], 2);
    }
    //    d') même règle quand le quilisma/oriscus OUVRE le neume (ex.
    //       `(f)(gwh)`) : la note précédente est dans la notation d'avant,
    //       sur la même syllabe ou sans barre entre les deux
    if ((first.isQuilisma || first.isOriscusExplicit) && prev && !prev.isQuilisma
        && prev.pitch !== null && !prev.unitLevelAfter) mark(prev, 2);
    //    e) quilisma et oriscus : jamais ictiques (le pressus fait
    //       exception — son ictus vit sur la 1ʳᵉ note de la paire)
    for (const n of ns) {
      if (n.isQuilisma) unmark(n);
      if ((n.isOriscusExplicit || n.isOriscusLike) && !n.isPressusNote) unmark(n);
    }
  }

  // 5) pressus : la paire fusionnée (note + oriscus à hampe à l'unisson)
  //    ne porte qu'UN ictus, sur sa première note (Mocquereau : « la
  //    fusion des deux notes en un seul son de deux temps »). Si la
  //    note précédente peut porter l'appui, on le lui transfère.
  for (const n of notes) {
    if (!n.isPressusNote) continue;
    const pv = notes[n.seq - 1];
    if (pv && pv.pitch === n.pitch
        && !pv.isOriscusExplicit && !pv.isOriscusLike && !pv.isQuilisma) {
      ictic.set(pv.key, 3);
      ictic.delete(n.key);
    }
  }

  // 6) deux ictus de suite sont impossibles (Mocquereau, Gajard p. 43) :
  //    si une note d'un seul temps est ictique et que la suivante l'est
  //    aussi, la marque la plus faible cède ; à force égale, la seconde
  //    cède — sauf si les deux sont des règles fortes (≥ 2) de même force :
  //    choix de l'édition, on garde les deux.
  for (let k = 0; k < notes.length - 1; k++) {
    const a = notes[k], b = notes[k + 1];
    if (!ictic.has(a.key) || !ictic.has(b.key)) continue;
    if (temps(a) > 1 || a.unitLevelAfter >= 3) continue;
    const sa = ictic.get(a.key), sb = ictic.get(b.key);
    if (sa === sb && sa >= 2) continue;
    if (sa < sb) unmark(a); else unmark(b);
  }

  for (const n of notes) {
    n.ictic = ictic.has(n.key);
    n.ictusStrength = ictic.get(n.key) || 0;
  }
  return notes;
}

/** Valeur en temps premiers d'une note dans le temps composé (point = +1 par point). */
function temps(n) {
  return 1 + Math.min(2, n.moraCount || 0);
}

/** Une note peut-elle ouvrir un temps composé (porter un ictus) ? */
function canCarryIctus(n) {
  return n.pitch !== null && !n.isQuilisma && !n.isOriscusExplicit && !n.isOriscusLike;
}

/**
 * Préférence pour placer un ictus déduit sur la note `n` (Gajard p. 43,
 * note 3 ; Mocquereau NM II ch. VIII-X) : en chant syllabique, de
 * préférence sur les syllabes finales des mots et sur l'accent des
 * dactyles ; en chant orné, sur la 1re note d'un neume. Un départ juste
 * après une barre est aussi favorisé.
 */
function ictusPreference(n) {
  let p = 0;
  const s = n.syllableInfo;
  if (s && s.first && n.posInGroup === 0) {
    if (s.wordLength > 1 && s.posInWord === s.wordLength - 1) p += 2;        // syllabe finale
    if (s.accented && s.wordLength >= 3 && s.posInWord === s.wordLength - 3) p += 2; // accent du dactyle
  }
  if (n.posInGroup === 0) p += 1;
  if (n.afterBar) p += 0.5;
  return p;
}

/**
 * Découpe une suite de notes trop longue (> 3 temps) en temps composés
 * binaires et ternaires — « 1-2 / 1-2-3 », jamais plus de 3 temps
 * (Gajard A2 ; Mocquereau NM I : binaire ou ternaire uniquement).
 * Programmation dynamique : maximise la préférence des nouveaux ictus,
 * avec une légère préférence pour le binaire. Retourne { score, starts }
 * (indices des notes qui ouvrent un nouveau temps), ou null.
 */
function splitRun(ns, anacrusis = false) {
  const w = ns.map(temps);
  const memo = new Map();
  const solve = (k) => {
    if (k === ns.length) return { score: 0, starts: [] };
    if (memo.has(k)) return memo.get(k);
    let best = null, acc = 0;
    for (let e = k; e < ns.length; e++) {
      acc += w[e];
      if (acc > 3 && e > k) break;
      const next = e + 1;
      if (next < ns.length && !canCarryIctus(ns[next])) continue;
      // un temps composé = 2 ou 3 temps, jamais 1 — sauf la levée
      // initiale (anacrouse), qui peut n'avoir qu'une note
      if (acc < 2 && !(anacrusis && k === 0)) continue;
      const rest = solve(next);
      if (!rest) continue;
      const score = rest.score
        + (next < ns.length ? ictusPreference(ns[next]) : 0)
        + (acc === 3 ? -0.3 : 0);
      if (!best || score > best.score) {
        best = { score, starts: next < ns.length ? [next, ...rest.starts] : rest.starts };
      }
    }
    memo.set(k, best);
    return best;
  };
  return solve(0);   // { score, starts } | null
}

/**
 * Passe 3 — temps composés : chaque note ictique ouvre un temps composé ;
 * les notes non-ictiques qui suivent jusqu'à l'ictus suivant en font
 * partie. La taille se compte en TEMPS PREMIERS (une note pointée vaut 2),
 * pas en notes : une suite de plus de 3 temps sans ictus noté est
 * subdivisée (ictus déduits, `ictusInferred`).
 * pos 0 = ictique, 1..n = suite.
 */
function compoundBeats(notes) {
  // 1) suites brutes : ictus → ictus suivant (ou anacrouse initiale)
  // Une barre de phrase ou de pièce (niveau ≥ 3) ferme toujours le
  // rythme : la note qui la suit ouvre une nouvelle suite, quitte à être
  // une levée. Seules « , » et « ; » peuvent être enjambées.
  const runs = [];
  let prev = null;
  for (const n of notes) {
    const phraseBreak = prev && prev.unitLevelAfter >= 3;
    if (n.ictic || !runs.length || phraseBreak) runs.push([n]);
    else runs[runs.length - 1].push(n);
    prev = n;
  }
  // 2) subdivision des suites > 3 temps
  const beats = [];
  for (const run of runs) {
    const total = run.reduce((a, n) => a + temps(n), 0);
    const anacrusis = !run[0].ictic;
    let starts = total > 3 ? (splitRun(run) || { starts: [] }).starts : [];
    if (anacrusis && run.length > 1) {
      // début de phrase sans ictus noté : levée (1re note sans appui) ou
      // ictus d'emblée sur la 1re note ? On garde le meilleur découpage
      // (ex. « Hó-di-e » : ictus sous l'accent du dactyle, Gajard p. 50).
      const asUpbeat = splitRun(run, true);
      const asDownbeat = canCarryIctus(run[0]) ? splitRun(run) : null;
      const down = asDownbeat ? asDownbeat.score + ictusPreference(run[0]) : -Infinity;
      const up = asUpbeat ? asUpbeat.score : -Infinity;
      if (down > up) {
        run[0].ictic = true;
        run[0].ictusInferred = true;
        starts = asDownbeat.starts;
      } else if (asUpbeat) {
        starts = asUpbeat.starts;
      }
    }
    if (!starts.length) { beats.push(run); continue; }
    let from = 0;
    for (const st of starts) {
      beats.push(run.slice(from, st));
      const n = run[st];
      n.ictic = true;
      n.ictusInferred = true;
      from = st;
    }
    beats.push(run.slice(from));
  }
  // 3) annotation
  beats.forEach((bns, id) => {
    const t = bns.reduce((a, n) => a + temps(n), 0);
    const kind = t <= 1 ? "single" : t === 2 ? "binary" : t === 3 ? "ternary" : "oversized";
    bns.forEach((n, pos) => {
      n.beat = { id, pos, size: bns.length, temps: t };
      n.groupKind = kind;
    });
  });
  // 4) enjambement : la barre qui suit la note tombe-t-elle au milieu
  //    d'un temps composé ? (le rythme chevauche la barre : pas de
  //    disjonction, donc ni mora vocis ni vraie pause — Mocquereau §14)
  for (let k = 0; k < notes.length; k++) {
    const n = notes[k], nx = notes[k + 1];
    n.enjambedAfter = !!(n.unitLevelAfter && n.unitLevelAfter < 3 && nx && nx.beat.id === n.beat.id);
  }
  return notes;
}

/**
 * Passe 4 — hiérarchie : unitLevelAfter = niveau de la barre qui suit le
 * groupe (1 incise « , », 2 membre « ; », 3 phrase « : », 4 pièce « :: »).
 * unitLevelBefore = niveau de la dernière barre rencontrée en amont.
 */
function unitLevels(notes, bars) {
  let pending = 0, prev = null;
  for (const n of notes) {
    n.unitLevelBefore = pending;
    n.afterBar = !!(prev && bars.get(prev.key));   // 1re note après une barre
    prev = n;
    n.unitLevelAfter = bars.get(n.key) || 0;
    if (n.unitLevelAfter) pending = n.unitLevelAfter;
  }
  return notes;
}

/**
 * Point d'entrée : analyse complète.
 * Retourne { byNote: Map<"notationIndex:noteIndex", annotation>,
 *           barLevel: Map<notationIndex, niveau> }
 */
export function analyzeRhythm(score, opts = {}) {
  const sungPitches = score.getPlaybackPitches ? score.getPlaybackPitches() : new Map();
  const { notes, bars, barLevel } = collect(score, sungPitches, opts);
  unitLevels(notes, bars);   // avant ictus : unitLevelBefore sert de test « après barre »
  placeIctus(notes);
  compoundBeats(notes);

  const byNote = new Map();
  for (const n of notes) {
    byNote.set(`${n.notationIndex}:${n.noteIndex}`, {
      ictic: n.ictic,
      beatId: n.beat.id,
      beatPos: n.beat.pos,
      beatSize: n.beat.size,
      beatTemps: n.beat.temps,
      ictusInferred: !!n.ictusInferred,
      enjambedAfter: n.enjambedAfter,
      isQuassus: n.isQuassus,
      groupKind: n.groupKind,
      neumeKind: n.kind,
      isPressus: n.isPressusNote,
      isOriscus: n.isOriscusExplicit || n.isOriscusLike,
      isQuilisma: n.isQuilisma,
      isStropha: n.isStropha,
      unitLevelAfter: n.unitLevelAfter,
      unitLevelBefore: n.unitLevelBefore,
      lastInGroup: n.lastInGroup,
      firstInGroup: n.posInGroup === 0,
      posInGroup: n.posInGroup,
      groupSize: n.groupSize,
      pitch: n.pitch,
      syllable: n.syllable,
      syllableInfo: n.syllableInfo,
      sourceGabc: n.sourceGabc,
    });
  }
  return { byNote, barLevel };
}
