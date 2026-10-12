import { Clock, fixedClock, systemClock } from "./time";

describe("lib/time", () => {
  it("systemClock returns whole seconds", () => {
    const before = Math.floor(Date.now() / 1000);
    const now = systemClock.nowSeconds();
    const after = Math.floor(Date.now() / 1000);
    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(after);
  });

  it("fixedClock always returns the configured instant", () => {
    const c: Clock = fixedClock(1_700_000_000);
    expect(c.nowSeconds()).toBe(1_700_000_000);
    expect(c.nowSeconds()).toBe(1_700_000_000);
  });
});
