import { BaselineStats, isAnomalous, zScore } from "./anomaly";

/**
 * These use hand-computed literals rather than recomputing the statistic the
 * way the implementation does, so a change in the formula is caught here.
 */
describe("baselines/anomaly", () => {
  const stats: BaselineStats = { count: 5, mean: 10, stddev: 2 };

  describe("zScore", () => {
    it("returns the signed standard deviations from the mean", () => {
      expect(zScore(stats, 14)).toBe(2);
      expect(zScore(stats, 6)).toBe(-2);
      expect(zScore(stats, 10)).toBe(0);
    });

    it("returns 0 when the window has no spread", () => {
      expect(zScore({ count: 3, mean: 42, stddev: 0 }, 100)).toBe(0);
    });
  });

  describe("isAnomalous", () => {
    it("flags a value at or beyond the z-threshold", () => {
      expect(isAnomalous(stats, 14, { minSamples: 5, zThreshold: 2 })).toBe(true);
      expect(isAnomalous(stats, 6, { minSamples: 5, zThreshold: 2 })).toBe(true);
    });

    it("does not flag a value inside the z-threshold", () => {
      expect(isAnomalous(stats, 10, { minSamples: 5, zThreshold: 2 })).toBe(false);
      expect(isAnomalous(stats, 13, { minSamples: 5, zThreshold: 2 })).toBe(false);
    });

    it("stays quiet until the window has enough samples", () => {
      expect(isAnomalous(stats, 14, { minSamples: 6, zThreshold: 2 })).toBe(false);
    });

    it("stays quiet when the window has no spread", () => {
      expect(isAnomalous({ count: 9, mean: 10, stddev: 0 }, 14, { minSamples: 5, zThreshold: 2 })).toBe(false);
    });
  });
});
