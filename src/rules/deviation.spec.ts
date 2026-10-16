import { FindingSeverity, FindingType, EntityType } from "forta-agent";
import { evaluateDeviation, DeviationInput } from "./deviation";
import { AssetConfig, MarketConfig } from "../registry/types";

const USDC: AssetConfig = {
  symbol: "USDC",
  address: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  decimals: 8,
  tier: "stable",
};
const WETH: AssetConfig = {
  symbol: "WETH",
  address: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2",
  decimals: 18,
  tier: "volatile",
};
const MARKET: MarketConfig = {
  name: "Aave V3 Pool",
  protocol: "aave-v3",
  marketKind: "aave-like",
  address: "0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2",
  oracleAddress: "0x54586be62e3c3580375ae3723c145253060ca0c2",
  assets: ["USDC"],
};

const NOW = 1_700_000_000;
const fresh = BigInt(NOW - 10);

function input(over: Partial<DeviationInput> = {}): DeviationInput {
  return {
    market: MARKET,
    asset: USDC,
    source: { value: 1_00000000n, decimals: 8 },
    sourceUpdatedAt: fresh,
    reference: { value: 1_00000000n, decimals: 8 },
    nowSeconds: NOW,
    ...over,
  };
}

describe("rules/deviation — PRICE-INTEGRITY-3", () => {
  it("returns null when price is within threshold", () => {
    // 20 bps < 100 bps stable threshold
    expect(
      evaluateDeviation(input({ source: { value: 1_00200000n, decimals: 8 } }))
    ).toBeNull();
  });

  it("returns null when reference is unavailable and reading is fresh", () => {
    expect(evaluateDeviation(input({ reference: null, source: { value: 2_00000000n, decimals: 8 } }))).toBeNull();
  });

  it("fires a deviation finding when above the stable threshold", () => {
    const f = evaluateDeviation(input({ source: { value: 1_02000000n, decimals: 8 } })); // +200 bps
    expect(f).not.toBeNull();
    expect(f!.alertId).toBe("PRICE-INTEGRITY-3");
    expect(f!.type).toBe(FindingType.Suspicious);
    expect(f!.severity).toBe(FindingSeverity.High);
    expect(f!.metadata.market).toBe(MARKET.name);
    expect(f!.metadata.asset).toBe("USDC");
    expect(f!.metadata.deviationBps).toBe("200");
    expect(f!.metadata.reason).toBe("deviation");
  });

  it("fires on negative deviation too", () => {
    const f = evaluateDeviation(input({ source: { value: 98000000n, decimals: 8 } })); // -200 bps
    expect(f).not.toBeNull();
    expect(f!.metadata.deviationBps).toBe("-200");
  });

  it("respects the volatile threshold (100 bps is within 300 bps)", () => {
    const f = evaluateDeviation(
      input({ asset: WETH, source: { value: 1_01000000n, decimals: 8 } })
    );
    expect(f).toBeNull();
  });

  it("respects a per-asset threshold override", () => {
    const custom: AssetConfig = { ...USDC, maxDeviationBps: 5 };
    const f = evaluateDeviation(input({ asset: custom, source: { value: 1_00100000n, decimals: 8 } })); // 10 bps > 5
    expect(f).not.toBeNull();
    expect(f!.metadata.thresholdBps).toBe("5");
  });

  it("emits a STALE finding when the oracle reading is too old", () => {
    const f = evaluateDeviation(input({ sourceUpdatedAt: BigInt(NOW - 7_200) }));
    expect(f).not.toBeNull();
    expect(f!.alertId).toBe("PRICE-INTEGRITY-3-STALE");
    expect(f!.severity).toBe(FindingSeverity.High);
    expect(f!.metadata.reason).toBe("stale");
    expect(f!.metadata.stalenessSeconds).toBe("7200");
  });

  it("staleness takes precedence over deviation", () => {
    const f = evaluateDeviation(
      input({ sourceUpdatedAt: BigInt(NOW - 7_200), source: { value: 1_01000000n, decimals: 8 } })
    );
    expect(f!.alertId).toBe("PRICE-INTEGRITY-3-STALE");
  });

  it("attaches a token label to the finding", () => {
    const f = evaluateDeviation(input({ source: { value: 1_02000000n, decimals: 8 } }));
    const tokenLabel = f!.labels.find((l) => l.label === "token");
    expect(tokenLabel).toBeDefined();
    expect(tokenLabel!.entityType).toBe(EntityType.Address);
    expect(tokenLabel!.entity).toBe(USDC.address);
  });

  it("escalates to Critical with alertId -FORCE when force is set and deviation is large", () => {
    const f = evaluateDeviation(
      input({ force: true, source: { value: 1_50000000n, decimals: 8 } }) // +5000 bps
    );
    expect(f!.alertId).toBe("PRICE-INTEGRITY-3-FORCE");
    expect(f!.severity).toBe(FindingSeverity.Critical);
  });

  it("does not force-escalate a small deviation", () => {
    const f = evaluateDeviation(input({ force: true, source: { value: 1_02000000n, decimals: 8 } }));
    expect(f!.alertId).toBe("PRICE-INTEGRITY-3");
    expect(f!.severity).toBe(FindingSeverity.High);
  });

  it("returns null when deviation equals zero and reading is fresh", () => {
    expect(evaluateDeviation(input())).toBeNull();
  });

  it("is deterministic for identical inputs", () => {
    const a = evaluateDeviation(input({ source: { value: 1_02000000n, decimals: 8 } }));
    const b = evaluateDeviation(input({ source: { value: 1_02000000n, decimals: 8 } }));
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("downgrades to a Medium WATCH finding in watch mode", () => {
    const f = evaluateDeviation(
      input({ watch: true, source: { value: 1_02000000n, decimals: 8 } })
    );
    expect(f!.alertId).toBe("PRICE-INTEGRITY-3-WATCH");
    expect(f!.severity).toBe(FindingSeverity.Medium);
  });

  it("watch mode ignores the force escalation", () => {
    const f = evaluateDeviation(
      input({ watch: true, force: true, source: { value: 1_50000000n, decimals: 8 } })
    );
    expect(f!.alertId).toBe("PRICE-INTEGRITY-3-WATCH");
    expect(f!.severity).toBe(FindingSeverity.Medium);
  });
});
