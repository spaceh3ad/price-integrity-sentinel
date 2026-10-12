/**
 * Pure price math. No I/O, no chain, no ambient time.
 * All values are BigInt with an explicit `decimals` so we never lose precision.
 */

export interface PriceReading {
  /** Raw integer value as reported by the source. */
  value: bigint;
  /** Number of decimals the value is denominated in. */
  decimals: number;
}

/**
 * Rescale `value` from `fromDecimals` to `toDecimals` (integer math).
 * Downscaling truncates toward zero.
 */
export function scale(value: bigint, fromDecimals: number, toDecimals: number): bigint {
  if (fromDecimals === toDecimals) return value;
  if (toDecimals > fromDecimals) return value * 10n ** BigInt(toDecimals - fromDecimals);
  return value / 10n ** BigInt(fromDecimals - toDecimals);
}

/**
 * Signed deviation of `price` from `reference`, in basis points (1 bp = 0.01%).
 * Positive => price above reference. Truncates toward zero.
 * Returns null when the reference is zero (deviation is undefined).
 */
export function deviationBps(price: PriceReading, reference: PriceReading): number | null {
  if (reference.value === 0n) return null;

  const decimals = Math.max(price.decimals, reference.decimals);
  const p = scale(price.value, price.decimals, decimals);
  const r = scale(reference.value, reference.decimals, decimals);

  // bps = (p - r) / r * 10_000, done in integer math.
  const diff = p - r;
  const bps = (diff * 10_000n) / r;
  return Number(bps);
}

/**
 * Age of a reading in seconds given the current block timestamp.
 * Negative when `updatedAt` is in the future.
 */
export function stalenessSeconds(updatedAt: bigint, nowSeconds: number): number {
  return nowSeconds - Number(updatedAt);
}
