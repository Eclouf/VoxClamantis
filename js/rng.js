// rng.js — générateur pseudo-aléatoire à graine (mulberry32).
// Toute « imperfection humaine » de la timeline (jitter, repos, vélocités)
// passe par ce générateur : une même graine donne exactement la même
// interprétation (tests, export, comparaison A/B), une autre graine donne
// une autre exécution, tout aussi plausible.

export const DEFAULT_SEED = 1;

/** Retourne une fonction () => nombre dans [0, 1), déterministe pour `seed`. */
export function createRng(seed = DEFAULT_SEED) {
  let a = (Number(seed) >>> 0) || 0x9e3779b9;
  return function rand() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Facteur 1 ± amp, uniforme, tiré de `rand`. */
export function wobble(rand, amp) {
  return 1 + (rand() * 2 - 1) * amp;
}
