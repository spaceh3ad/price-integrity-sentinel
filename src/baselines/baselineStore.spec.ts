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
});
