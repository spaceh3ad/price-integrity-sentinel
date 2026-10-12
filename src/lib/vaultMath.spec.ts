import { sharePrice, sharePriceBps } from "./vaultMath";
import { PriceReading } from "../lib/math";

describe("lib/vaultMath", () => {
  describe("sharePrice", () => {
    it("computes assets per share scaled to asset decimals", () => {
      // totalAssets 1_000e6 (USDC), totalSupply 1_000e18 shares => 1.0 USDC/share
      const p = sharePrice(1_000_000_000n, 1_000n * 10n ** 18n, 6, 18);
      expect(p).not.toBeNull();
      expect(p!.value).toBe(1_000_000n); // 1.0 USDC in 6 decimals
      expect(p!.decimals).toBe(6);
    });

    it("reflects an inflated share price after a donation", () => {
      // same shares, assets doubled => 2.0 USDC/share
      const p = sharePrice(2_000_000_000n, 1_000n * 10n ** 18n, 6, 18);
      expect(p!.value).toBe(2_000_000n);
    });

    it("handles real mainnet values (Ethena sUSDe)", () => {
      const ta = 1213612501982221295905721118n;
      const ts = 968792339725780570600185333n;
      const p = sharePrice(ta, ts, 18, 18);
      // ~1.2527 assets per share
      expect(p!.value).toBeGreaterThan(1_20n * 10n ** 16n);
      expect(p!.value).toBeLessThan(1_30n * 10n ** 16n);
    });

    it("returns null when totalSupply is zero (empty vault / inflation setup)", () => {
      expect(sharePrice(0n, 0n, 6, 18)).toBeNull();
    });

    it("returns null when assets are zero", () => {
      expect(sharePrice(0n, 1_000n * 10n ** 18n, 6, 18)).toBeNull();
    });
  });

  describe("sharePriceBps", () => {
    const ref: PriceReading = { value: 1_000_000n, decimals: 6 };

    it("returns 0 for an unchanged share price", () => {
      expect(sharePriceBps({ value: 1_000_000n, decimals: 6 }, ref)).toBe(0);
    });

    it("returns positive bps when share price rose", () => {
      expect(sharePriceBps({ value: 1_010_000n, decimals: 6 }, ref)).toBe(100);
    });

    it("returns negative bps when share price fell", () => {
      expect(sharePriceBps({ value: 990_000n, decimals: 6 }, ref)).toBe(-100);
    });

    it("returns null for a zero reference", () => {
      expect(sharePriceBps({ value: 1_000_000n, decimals: 6 }, { value: 0n, decimals: 6 })).toBeNull();
    });
  });
});
