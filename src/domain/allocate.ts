import { assertPiasters, Piasters } from './money';

/**
 * Split `total` into integer parts proportional to `weights` using the
 * largest-remainder method, so the parts always sum to exactly `total`.
 * Negative weights are treated as 0. If every weight is 0 the result is all zeros
 * (callers decide what to do with an unallocatable amount).
 */
export function allocateProportional(total: Piasters, weights: number[]): Piasters[] {
  assertPiasters(total, 'total');
  const w = weights.map((x) => (x > 0 ? x : 0));
  const sum = w.reduce((a, b) => a + b, 0);
  if (sum === 0 || total === 0) return w.map(() => 0);
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const raw = w.map((x) => (abs * x) / sum);
  const parts = raw.map(Math.floor);
  let left = abs - parts.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, rem: r - Math.floor(r), w: w[i] }))
    .filter((o) => o.w > 0)
    .sort((a, b) => b.rem - a.rem || b.w - a.w || a.i - b.i);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) parts[order[k].i] += 1;
  return parts.map((p) => p * sign);
}

/** Split `total` into `n` near-equal parts; the remainder goes to the last part. */
export function splitEqual(total: Piasters, n: number): Piasters[] {
  assertPiasters(total, 'total');
  if (n <= 0) return [];
  const base = Math.trunc(total / n);
  const parts = Array.from({ length: n }, () => base);
  parts[n - 1] += total - base * n;
  return parts;
}
