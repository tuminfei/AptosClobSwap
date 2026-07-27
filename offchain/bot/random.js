const RANDOM_SCALE = 4_294_967_296n;

export function createSeededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let result = value;
    result = Math.imul(result ^ result >>> 15, result | 1);
    result ^= result + Math.imul(result ^ result >>> 7, result | 61);
    return ((result ^ result >>> 14) >>> 0) / Number(RANDOM_SCALE);
  };
}

export function normalRandom(random) {
  const first = Math.max(random(), Number.EPSILON);
  const second = random();
  return Math.sqrt(-2 * Math.log(first)) * Math.cos(2 * Math.PI * second);
}

export function randomInteger(random, minimum, maximum) {
  if (!Number.isSafeInteger(minimum) || !Number.isSafeInteger(maximum) || minimum > maximum) {
    throw new Error("Random integer bounds are invalid");
  }
  if (minimum === maximum) return minimum;
  return minimum + Math.min(
    maximum - minimum,
    Math.floor(random() * (maximum - minimum + 1)),
  );
}

export function randomBigInt(random, minimum, maximum) {
  if (minimum < 0n || minimum > maximum) throw new Error("Random bigint bounds are invalid");
  if (minimum === maximum) return minimum;
  const sample = BigInt(Math.floor(random() * Number(RANDOM_SCALE)));
  return minimum + sample * (maximum - minimum + 1n) / RANDOM_SCALE;
}
