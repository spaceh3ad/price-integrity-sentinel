import BigNumber from "bignumber.js";
import { geometricTick, priceToken1PerToken0, twapUsdReference } from "./twap";

describe("oracles/twap math", () => {
  describe("geometricTick", () => {
    it("averages the tick over the window", () => {
      // cumulative grew by 3_600_000 over 1800s => tick 2000
      expect(geometricTick(1_000n + 3_600_000n, 1_000n, 1800)).toBeCloseTo(2000, 6);
    });

    it("handles negative growth", () => {
      expect(geometricTick(0n, 3_600_000n, 1800)).toBeCloseTo(-2000, 6);
    });

    it("returns 0 for zero window", () => {
      expect(geometricTick(100n, 0n, 0)).toBe(0);
    });
  });

  describe("priceToken1PerToken0", () => {
    it("gives WETH per USDC for the USDC/WETH pool (dec0=6, dec1=18)", () => {
      // Real mainnet: tick ~197965 => ~3.96e-4 WETH per USDC
      const p = priceToken1PerToken0(197965, 6, 18);
      expect(p.toNumber()).toBeGreaterThan(3.8e-4);
      expect(p.toNumber()).toBeLessThan(4.1e-4);
    });

    it("is ~1 for same-decimals tokens at tick 0", () => {
      expect(priceToken1PerToken0(0, 18, 18).toNumber()).toBeCloseTo(1, 9);
    });
  });

  describe("twapUsdReference", () => {
    it("converts WETH-per-USDC into a USD price for USDC (8 decimals)", () => {
      // tick such that 1 USDC = 0.000396 WETH; ETH = 2530 USD => ~1.0018 USD per USDC
      const tick = Math.log(3.96e-4 / 1e-12) / Math.log(1.0001);
      const ref = twapUsdReference({
        tick,
        token0Decimals: 6,
        token1Decimals: 18,
        quoteUsd: { value: 253_000_000_000n, decimals: 8 }, // ETH/USD 8-dec = 2530.0
      });
      // ~1.0018 USD => ~100_180_000 in 8 decimals
      expect(ref!.value).toBeGreaterThan(99_000_000n);
      expect(ref!.value).toBeLessThan(102_000_000n);
      expect(ref!.decimals).toBe(8);
    });

    it("inverts the pair when the base asset is token1 (USDT/WETH)", () => {
      // 1 WETH = 2500 USDT => 1 USDT = 4e-4 WETH; ETH = 2500 USD => ~1.00 USD per USDT
      const tick = Math.log(2500 * 1e-12) / Math.log(1.0001);
      const ref = twapUsdReference({
        tick,
        token0Decimals: 18,
        token1Decimals: 6,
        quoteUsd: { value: 250_000_000_000n, decimals: 8 },
        base: "token1",
      });
      expect(ref!.value).toBeGreaterThan(99_000_000n);
      expect(ref!.value).toBeLessThan(101_000_000n);
      expect(ref!.decimals).toBe(8);
    });

    it("returns null when the quote USD price is unusable", () => {
      expect(
        twapUsdReference({
          tick: 1000,
          token0Decimals: 6,
          token1Decimals: 18,
          quoteUsd: null,
        })
      ).toBeNull();
    });
  });
});
