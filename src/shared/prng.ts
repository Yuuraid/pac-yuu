/**
 * Pure 32-bit integer Mulberry32 PRNG.
 * Produces bit-identical sequences across all JS runtimes.
 */
export function normalizeSeed(seed: number): number {
  return (seed >>> 0) || 0x9e3779b9;
}

export function nextRngState(state: number): { state: number; value: number } {
  const s = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  const value = (t ^ (t >>> 14)) >>> 0;
  return { state: s >>> 0, value };
}

export function nextInt(state: number, maxExclusive: number): { state: number; int: number } {
  const { state: nextState, value } = nextRngState(state);
  return {
    state: nextState,
    int: maxExclusive <= 1 ? 0 : value % maxExclusive,
  };
}
