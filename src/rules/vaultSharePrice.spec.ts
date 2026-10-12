import { FindingSeverity, FindingType, EntityType } from "forta-agent";
import { evaluateVaultSharePrice, VaultSharePriceInput } from "./vaultSharePrice";
import { MarketConfig } from "../registry/types";

const VAULT = "0x9d39a5de30e57443bff2a8307a4256c8797a3497";
const ASSET = "0x4c9edd5852cd905f086c759e8383e09bff1e68b3";

const MARKET: MarketConfig = {
  name: "Ethena sUSDe",
  protocol: "euler-v2", // reuse protocol enum; vaults tracked as markets
  marketKind: "euler-v2",
  address: VAULT,
  oracleAddress: VAULT,
  assets: ["USDC"],
};

function input(over: Partial<VaultSharePriceInput> = {}): VaultSharePriceInput {
  return {
    market: MARKET,
    assetAddress: ASSET,
    assetDecimals: 18,
    shareDecimals: 18,
    totalAssets: 2_000n * 10n ** 18n,
    totalSupply: 1_000n * 10n ** 18n,
    baseline: { value: 1n * 10n ** 18n, decimals: 18 }, // 1.0 before
    current: { value: 2n * 10n ** 18n, decimals: 18 }, // 2.0 after donation
    thresholdBps: 100,
    active: true,
    blockNumber: 500,
    transactionHash: "0x123",
    ...over,
  };
}

describe("rules/vaultSharePrice — PRICE-INTEGRITY-4", () => {
  it("fires High when a vault's share price jumps beyond threshold with activity", () => {
    const f = evaluateVaultSharePrice(input());
    expect(f).not.toBeNull();
    expect(f!.alertId).toBe("PRICE-INTEGRITY-4");
    expect(f!.severity).toBe(FindingSeverity.High);
    expect(f!.type).toBe(FindingType.Suspicious);
    expect(f!.metadata.vault).toBe(VAULT);
    expect(f!.metadata.deltaBps).toBe("10000");
  });

  it("fires WATCH (Medium) when the vault is idle", () => {
    const f = evaluateVaultSharePrice(input({ active: false }));
    expect(f!.alertId).toBe("PRICE-INTEGRITY-4-WATCH");
    expect(f!.severity).toBe(FindingSeverity.Medium);
  });

  it("escalates to Critical when the share price is empty/inflated (zero-supply state)", () => {
    const f = evaluateVaultSharePrice(input({ totalSupply: 0n }));
    expect(f!.alertId).toBe("PRICE-INTEGRITY-4-INFLATION");
    expect(f!.severity).toBe(FindingSeverity.Critical);
  });

  it("returns null when the change is within threshold", () => {
    // 1.0005 vs 1.0 => 5 bps < 100
    expect(
      evaluateVaultSharePrice(
        input({ current: { value: 1_000_500_000_000_000_000n, decimals: 18 } })
      )
    ).toBeNull();
  });

  it("returns null for an unchanged share price", () => {
    expect(
      evaluateVaultSharePrice(input({ current: { value: 1n * 10n ** 18n, decimals: 18 } }))
    ).toBeNull();
  });

  it("labels the vault as token and market", () => {
    const f = evaluateVaultSharePrice(input())!;
    expect(f.labels.find((l) => l.label === "token")!.entityType).toBe(EntityType.Address);
    expect(f.labels.find((l) => l.label === "market")!.entity).toBe(VAULT);
  });

  it("is deterministic", () => {
    expect(JSON.stringify(evaluateVaultSharePrice(input()))).toBe(
      JSON.stringify(evaluateVaultSharePrice(input()))
    );
  });
});
