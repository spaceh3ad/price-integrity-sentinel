import { PriceReading, deviationBps, scale, stalenessSeconds } from "./math";

describe("lib/math", () => {
  describe("scale", () => {
    it("scales up when target decimals are greater", () => {
      expect(scale(1n, 6, 18)).toBe(10n ** 12n);
    });

    it("scales down when target decimals are smaller", () => {
      expect(scale(10n ** 12n, 18, 6)).toBe(1n);
    });

    it("is identity when decimals equal", () => {
      expect(scale(12345n, 8, 8)).toBe(12345n);
    });
  });

  describe("deviationBps", () => {
    const r = (value: bigint, decimals = 8): PriceReading => ({ value, decimals });

    it("returns 0 when price equals reference", () => {
      expect(deviationBps(r(100_00000000n), r(100_00000000n))).toBe(0);
    });

    it("returns positive bps when price is above reference", () => {
      // 101 vs 100 => +100 bps
      expect(deviationBps(r(101_00000000n), r(100_00000000n))).toBe(100);
    });

    it("returns negative bps when price is below reference", () => {
      expect(deviationBps(r(99_00000000n), r(100_00000000n))).toBe(-100);
    });

    it("truncates toward zero on fractional bps", () => {
      // 100.5 vs 100 => +50 bps
      expect(deviationBps(r(100_50000000n), r(100_00000000n))).toBe(50);
    });

    it("handles a 1 bp move exactly", () => {
      expect(deviationBps(r(100_01000000n), r(100_00000000n))).toBe(1);
    });

    it("normalizes differing decimals before comparing", () => {
      // Aave-style 8-decimal 2500.00 vs 18-decimal 2500.00e18
      const aave = r(2500_00000000n, 8);
      const eighteen = { value: 2500n * 10n ** 18n, decimals: 18 };
      expect(deviationBps(aave, eighteen)).toBe(0);
    });

    it("detects deviation across differing decimals", () => {
      const market = { value: 1005n * 10n ** 6n, decimals: 6 }; // 1005.0
      const ref = { value: 1000n * 10n ** 8n, decimals: 8 }; // 1000.00000000
      expect(deviationBps(market, ref)).toBe(50);
    });

    it("returns null when reference is zero", () => {
      expect(deviationBps(r(100_00000000n), r(0n))).toBeNull();
    });
  });

  describe("stalenessSeconds", () => {
    it("returns age in seconds", () => {
      expect(stalenessSeconds(1_000_000_000n, 1_000_000_600)).toBe(600);
    });

    it("returns negative when updatedAt is in the future", () => {
      expect(stalenessSeconds(1_000_000_600n, 1_000_000_000)).toBe(-600);
    });
  });
});
