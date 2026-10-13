import { BaselineStore } from "./baselineStore";
import { PriceReading } from "../lib/math";

const reading = (v: bigint, d = 18): PriceReading => ({ value: v, decimals: d });

describe("baselines/baselineStore", () => {
  it("returns undefined until a baseline is recorded", () => {
    const s = new BaselineStore();
    expect(s.get("vault")).toBeUndefined();
  });

  it("records and returns the latest baseline", () => {
    const s = new BaselineStore();
    s.set("vault", reading(1n * 10n ** 18n));
    expect(s.get("vault")).toStrictEqual(reading(1n * 10n ** 18n));
  });

  it("overwrites with the most recent value", () => {
    const s = new BaselineStore();
    s.set("vault", reading(1n * 10n ** 18n));
    s.set("vault", reading(2n * 10n ** 18n));
    expect(s.get("vault")!.value).toBe(2n * 10n ** 18n);
  });

  it("keeps separate baselines per key", () => {
    const s = new BaselineStore();
    s.set("a", reading(1n * 10n ** 18n));
    s.set("b", reading(3n * 10n ** 18n));
    expect(s.get("a")!.value).toBe(1n * 10n ** 18n);
    expect(s.get("b")!.value).toBe(3n * 10n ** 18n);
  });

  it("reports whether a key is warmed", () => {
    const s = new BaselineStore();
    expect(s.has("vault")).toBe(false);
    s.set("vault", reading(1n * 10n ** 18n));
    expect(s.has("vault")).toBe(true);
  });

  it("can be seeded for deterministic tests", () => {
    const s = new BaselineStore({ vault: reading(1n * 10n ** 18n) });
    expect(s.get("vault")!.value).toBe(1n * 10n ** 18n);
  });

  describe("windowed stats (record/stats)", () => {
    it("reports an empty window as zeroed stats", () => {
      const s = new BaselineStore();
      expect(s.stats("vault")).toStrictEqual({ count: 0, mean: 0, stddev: 0 });
    });

    it("reports zero stddev for a single sample", () => {
      const s = new BaselineStore();
      s.record("vault", 7.5);
      expect(s.stats("vault")).toStrictEqual({ count: 1, mean: 7.5, stddev: 0 });
    });

    it("computes the sample mean and stddev over the window", () => {
      const s = new BaselineStore();
      // mean of [1, 3] is 2; sample stddev is sqrt(((1-2)^2+(3-2)^2)/(2-1)) = sqrt(2).
      s.record("vault", 1);
      s.record("vault", 3);
      const stats = s.stats("vault");
      expect(stats.count).toBe(2);
      expect(stats.mean).toBe(2);
      expect(stats.stddev).toBeCloseTo(Math.SQRT2, 12);
    });

    it("keeps a bounded window, evicting the oldest samples", () => {
      const s = new BaselineStore();
      for (let i = 1; i <= 65; i++) s.record("vault", i);
      const stats = s.stats("vault");
      expect(stats.count).toBe(64);
      // last 64 samples are 2..65, whose mean is (2 + 65) / 2.
      expect(stats.mean).toBe(33.5);
    });

    it("keeps separate windows per key", () => {
      const s = new BaselineStore();
      s.record("a", 1);
      s.record("b", 100);
      expect(s.stats("a").mean).toBe(1);
      expect(s.stats("b").mean).toBe(100);
    });

    it("does not disturb the last-value baseline", () => {
      const s = new BaselineStore();
      s.set("vault", reading(5n * 10n ** 18n));
      s.record("vault", 5);
      expect(s.get("vault")).toStrictEqual(reading(5n * 10n ** 18n));
    });

    it("clears the window along with the baseline", () => {
      const s = new BaselineStore();
      s.record("vault", 1);
      s.clear("vault");
      expect(s.stats("vault").count).toBe(0);
    });
  });
});
