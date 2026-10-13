/**
 * Pure statistical helpers for windowed/adaptive baseline detection. Numbers
 * in, numbers out: no I/O, no chain, no ambient time, so the detection path
 * stays deterministic and testable.
 */

/** Summary statistics over a window of observed samples. */
export interface BaselineStats {
  count: number;
  mean: number;
  stddev: number;
}

/**
 * Signed number of standard deviations `value` sits from the window mean.
 * Returns 0 when the window has no spread (stddev 0), where a z-score is
 * undefined; callers treat this as "not anomalous".
 */
export function zScore(stats: BaselineStats, value: number): number {
  if (stats.stddev === 0) return 0;
  return (value - stats.mean) / stats.stddev;
}

/**
 * True when the window is warm enough to judge (`count >= minSamples`) and
 * `value` lies at least `zThreshold` standard deviations from the mean.
 */
export function isAnomalous(
  stats: BaselineStats,
  value: number,
  opts: { minSamples: number; zThreshold: number }
): boolean {
  if (stats.count < opts.minSamples) return false;
  if (stats.stddev === 0) return false;
  return Math.abs(zScore(stats, value)) >= opts.zThreshold;
}
