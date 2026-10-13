import { morphoSourcePrice, composeUsd, collateralInLoanUsd } from "./morphoMath";

// Real mainnet values (WBTC/USDC Morpho market, oracle 0xDddd...)
const MORPHO_PRICE = 837138030644745505830943475604888261795n;
const WBTC_BTC = { value: 99854759n, decimals: 8 }; // WBTC/BTC ~0.99854759
const BTC_USD = { value: 8382243300000n, decimals: 8 }; // BTC/USD ~83822.43
const USDC_USD = { value: 99984334n, decimals: 8 }; // USDC/USD

describe("lib/morphoMath", () => {
  describe("morphoSourcePrice", () => {
    it("decodes a Morpho oracle price into loan-per-collateral with loan decimals", () => {
      const p = morphoSourcePrice(MORPHO_PRICE, 8, 6);
      expect(p.decimals).toBe(6);
      // ~83713.80 USDC per WBTC
      expect(p.value).toBe(83_713_803_064n);
    });

    it("handles 18-decimal collateral / 6-decimal loan", () => {
      // price scaled by 10^(36+6-18)=10^24; 1 ETH = 2500 USDC => price = 2500e24
      const price = 2_500n * 10n ** 24n;
      const p = morphoSourcePrice(price, 18, 6);
      expect(p.value).toBe(2_500_000_000n); // 2500.000000 in 6dec
    });
  });

  describe("composeUsd", () => {
    it("composes a direct USD feed", () => {
      expect(composeUsd(BTC_USD, null)).toStrictEqual({ value: 8382243300000n, decimals: 8 });
    });

    it("composes a ratio feed with a quote feed into USD", () => {
      // WBTC/BTC * BTC/USD => WBTC/USD ~83700.69
      const usd = composeUsd(WBTC_BTC, BTC_USD);
      expect(usd.decimals).toBe(8);
      expect(usd.value).toBeGreaterThan(8_370_000_000_000n); // 83700
      expect(usd.value).toBeLessThan(8_371_000_000_000n); // 83710
    });
  });

  describe("collateralInLoanUsd", () => {
    it("computes collateral-per-loan in loan decimals", () => {
      const collUsd = composeUsd(WBTC_BTC, BTC_USD); // WBTC/USD
      const ref = collateralInLoanUsd(collUsd, USDC_USD, 6);
      expect(ref.decimals).toBe(6);
      // ~83713.8 USDC per WBTC => matches the oracle's ~83713.80 within a few bps
      expect(ref.value).toBeGreaterThan(83_700_000_000n);
      expect(ref.value).toBeLessThan(83_730_000_000n);
    });
  });
});
