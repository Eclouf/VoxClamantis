// latin-g2p.js — prononciation du latin ecclésiastique (« à la romaine »),
// graphèmes → phonèmes, pour le moteur vocal (voir docs/10, Plan 1 §2).
//
// Entrée : les syllabes d'un mot telles que la partition les découpe
// (« Chri », « stus »). Sortie : pour chaque syllabe { onset, nuc, coda }
// (consonnes d'attaque, voyelle(s), consonnes finales).
//
// Phonèmes (codes courts, ASCII) :
//   voyelles  a e i o u          glides  j w
//   occlusives p b t d k g       affriquées tS dZ ts dz
//   fricatives f v s S (= ʃ)     nasales m n J (= ɲ)
//   liquides  l r (battu) R (roulé)
//
// Règles (Liber Usualis, prononciation romaine) :
//   c + e/i/æ/œ/y → tS ; cc + e/i → t·tS ; sc + e/i → S ; xc + e/i → k·S
//   g + e/i/æ/œ/y → dZ ; gn → J ; ch → k ; ph → f ; th → t ; rh → r
//   h muet (mihi, nihil → k) ; j → j ; qu → kw ; ngu + voyelle → ngw
//   ti + voyelle → tsi (sauf après s, t, x) ; z → dz ; x → ks ; y → i
//   æ, œ → e ; au → a + w (diphtongue) ; voyelles pures, jamais réduites
//   r simple battu, rr roulé ; s toujours sourd.

export const VOWELS = new Set(["a", "e", "i", "o", "u"]);
const FRONT = new Set(["e", "i", "y", "æ", "œ"]);

/** Nettoie le texte d'une syllabe : balises, traductions, ponctuation, accents. */
export function cleanSyllable(text) {
  let s = String(text || "")
    .replace(/<[^>]*>/g, "")          // balises GABC (<i>, <sp>…)
    .replace(/\[[^\]]*\]/g, "")       // traductions [..]
    .replace(/[{}]/g, "")
    .normalize("NFC")
    .toLowerCase();
  // accents : la qualité de la voyelle ne change pas en latin
  s = s.replace(/[áàâ]/g, "a").replace(/[éèêë]/g, "e").replace(/[íìîï]/g, "i")
    .replace(/[óòô]/g, "o").replace(/[úùûü]/g, "u").replace(/[ýÿ]/g, "y")
    .replace(/ǽ/g, "æ").replace(/́/g, "")
    .replace(/œ/g, "œ");
  return s.replace(/[^a-zæœ]/g, "");
}

const EXCEPT_H = /^(mihi|nihil|michi|nihilum)$/;

/**
 * Phonèmes d'un mot découpé en syllabes.
 * @param {string[]} sylls  syllabes brutes (texte de la partition)
 * @returns {{onset:string[], nuc:string[]|null, coda:string[]}[]}
 */
export function g2pWord(sylls) {
  const clean = sylls.map(cleanSyllable);
  const word = clean.join("");
  // syllabe de chaque graphème
  const sylOf = [];
  clean.forEach((s, k) => { for (let i = 0; i < s.length; i++) sylOf.push(k); });
  const ph = [];   // { p, syl }
  const emit = (p, i) => ph.push({ p, syl: sylOf[Math.min(i, sylOf.length - 1)] ?? 0 });
  const isV = (c) => c !== undefined && /[aeiouyæœ]/.test(c);

  for (let i = 0; i < word.length; i++) {
    const c = word[i], n1 = word[i + 1], n2 = word[i + 2], p1 = word[i - 1];
    switch (c) {
      case "a":
        if (n1 === "e" && sylOf[i + 1] === sylOf[i]) { emit("e", i); i++; break; }   // ae
        if (n1 === "u" && sylOf[i + 1] === sylOf[i]) { emit("a", i); emit("w", i + 1); i++; break; } // au
        emit("a", i); break;
      case "o":
        if (n1 === "e" && sylOf[i + 1] === sylOf[i]) { emit("e", i); i++; break; }   // oe
        emit("o", i); break;
      case "æ": case "œ": case "e": emit("e", i); break;
      case "y": emit("i", i); break;
      case "i":
        // i initial ou intervocalique devant voyelle dans la même syllabe : glide
        if (isV(n1) && sylOf[i + 1] === sylOf[i] && !(p1 && isV(p1) && sylOf[i - 1] === sylOf[i])) {
          emit("j", i);
        } else emit("i", i);
        break;
      case "u":
        // u après q / ngu : déjà traité ; « cui », « huic » : u + i glide
        if (n1 === "i" && sylOf[i + 1] === sylOf[i] && !isV(n2)) { emit("u", i); emit("j", i + 1); i++; break; }
        emit("u", i); break;
      case "j": emit("j", i); break;
      case "h":
        if (EXCEPT_H.test(word) && isV(p1) && isV(n1)) emit("k", i);
        break;  // muet
      case "c":
        if (n1 === "h") { emit("k", i); i++; break; }
        if (n1 === "c" && FRONT.has(n2)) { emit("t", i); break; }            // cc+e/i : t·tS
        if (FRONT.has(n1)) {
          if (p1 === "s") break;                                            // sc+e/i : déjà S
          if (p1 === "x") { emit("S", i); break; }                          // xc+e/i : k·S
          emit("tS", i); break;
        }
        emit("k", i); break;
      case "s":
        if (n1 === "c" && FRONT.has(n2)) { emit("S", i); break; }
        emit("s", i); break;
      case "g":
        if (n1 === "n") { emit("J", i); i++; break; }                       // gn
        if (FRONT.has(n1)) { emit("dZ", i); break; }
        if (n1 === "u" && p1 === "n" && isV(n2)) { emit("g", i); emit("w", i + 1); i++; break; }
        emit("g", i); break;
      case "q":
        emit("k", i);
        if (n1 === "u") { emit("w", i + 1); i++; }
        break;
      case "p":
        if (n1 === "h") { emit("f", i); i++; break; }
        emit("p", i); break;
      case "t":
        if (n1 === "h") { emit("t", i); i++; break; }
        if (n1 === "i" && isV(n2) && !/[stx]/.test(p1 || "") && i > 0) { emit("ts", i); break; }
        emit("t", i); break;
      case "r":
        if (n1 === "h") { emit("r", i); i++; break; }
        if (n1 === "r") { emit("R", i); i++; break; }                       // rr roulé
        emit("r", i); break;
      case "x": emit("k", i); if (!(n1 === "c" && FRONT.has(n2))) emit("s", i); break;
      case "z": emit("dz", i); break;
      case "k": emit("k", i); break;
      case "b": case "d": case "f": case "l": case "m": case "n": case "v":
        emit(c, i); break;
      default: break;
    }
  }

  // répartition par syllabe : attaque / noyau / coda
  const out = clean.map(() => ({ onset: [], nuc: null, coda: [] }));
  for (let k = 0; k < out.length; k++) {
    const list = ph.filter((x) => x.syl === k).map((x) => x.p);
    const first = list.findIndex((p) => VOWELS.has(p));
    if (first < 0) { out[k].onset = list; continue; }
    let last = first;
    // diphtongue : voyelle + glide final dans la même syllabe (au, ui)
    while (last + 1 < list.length && (VOWELS.has(list[last + 1]) || ((list[last + 1] === "w" || list[last + 1] === "j") && !VOWELS.has(list[last + 2] || "")))) last++;
    out[k].onset = list.slice(0, first);
    out[k].nuc = list.slice(first, last + 1);
    out[k].coda = list.slice(last + 1);
  }
  return out;
}
