// A small seeded random number generator (mulberry32): the same seed gives the same pass,
// which is what makes the game and its screenshot scenes repeatable.

export function createRandom(seed) {
  let a = seed | 0;
  return function random() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** An integer from 0 to n-1. */
export function int(rnd, n) {
  return Math.floor(rnd() * n);
}

/** One element of an array, at random. */
export function pick(rnd, arr) {
  return arr[int(rnd, arr.length)];
}

/** A copy of an array with its elements shuffled. */
export function shuffle(rnd, arr) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = int(rnd, i + 1);
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}
