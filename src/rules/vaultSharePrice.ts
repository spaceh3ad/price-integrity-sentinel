import { Finding, FindingSeverity, FindingType, EntityType, Label } from "forta-agent";
import { PriceReading } from "../lib/math";
import { sharePriceBps } from "../lib/vaultMath";
import { MarketConfig } from "../registry/types";

export interface VaultSharePriceInput {
  market: MarketConfig;
  assetAddress: string;
  assetDecimals: number;
  shareDecimals: number;
  totalAssets: bigint;
  totalSupply: bigint;
  /** Share price observed in a prior, settled state. */
  baseline: PriceReading;
  /** Share price right now (same tx/block). */
  current: PriceReading;
  thresholdBps: number;
  /** True when the vault had a deposit/withdraw/mint in the same tx. */
  active: boolean;
  blockNumber: number;
  transactionHash: string;
}

/**
 * Pure ERC-4626 vault share-price rule (donation / inflation attack surface).
 *
 * - Critical `-INFLATION`: the vault is in a zero-supply / empty state while
 *   assets exist — the classic setup for a first-depositor inflation attack.
 * - High `PRICE-INTEGRITY-4`: share price moved beyond threshold with activity.
 * - Medium `-WATCH`: share price moved beyond threshold while idle.
 */
export function evaluateVaultSharePrice(input: VaultSharePriceInput): Finding | null {
  const { market, assetAddress, assetDecimals, shareDecimals, totalAssets, totalSupply } = input;

  if (totalSupply === 0n) {
    return inflationFinding(input);
  }

  const deltaBps = sharePriceBps(input.current, input.baseline);
  if (deltaBps === null) return null;
  if (Math.abs(deltaBps) <= input.thresholdBps) return null;

  const alertId = input.active ? "PRICE-INTEGRITY-4" : "PRICE-INTEGRITY-4-WATCH";
  const severity = input.active ? FindingSeverity.High : FindingSeverity.Medium;

  return Finding.fromObject({
    name: "Vault share price manipulation",
    description:
      `Vault ${market.name} share price moved ${deltaBps} bps ` +
      `(${baselineHuman(input.baseline)} -> ${baselineHuman(input.current)} assets/share)`,
    alertId,
    protocol: market.protocol,
    type: FindingType.Suspicious,
    severity,
    metadata: {
      vault: market.address,
      protocol: market.protocol,
      asset: assetAddress,
      totalAssets: totalAssets.toString(),
      totalSupply: totalSupply.toString(),
      sharePrice: input.current.value.toString(),
      shareDecimals: String(shareDecimals),
      baseline: input.baseline.value.toString(),
      deltaBps: String(deltaBps),
      thresholdBps: String(input.thresholdBps),
      reason: "vault-share-price",
      blockNumber: String(input.blockNumber),
    },
    labels: [
      Label.fromObject({
        entityType: EntityType.Address,
        entity: market.address,
        label: "market",
        confidence: 0.9,
      }),
      Label.fromObject({
        entityType: EntityType.Address,
        entity: assetAddress,
        label: "token",
        confidence: 1,
      }),
      Label.fromObject({
        entityType: EntityType.Transaction,
        entity: input.transactionHash,
        label: "vault-share-price-manipulation",
        confidence: 0.6,
      }),
    ],
  });
}

function inflationFinding(input: VaultSharePriceInput): Finding {
  const { market, assetAddress, assetDecimals, totalAssets } = input;
  return Finding.fromObject({
    name: "Empty vault with assets (inflation-attack setup)",
    description:
      `Vault ${market.name} has ${totalAssets.toString()} assets but zero share supply`,
    alertId: "PRICE-INTEGRITY-4-INFLATION",
    protocol: market.protocol,
    type: FindingType.Suspicious,
    severity: FindingSeverity.Critical,
    metadata: {
      vault: market.address,
      protocol: market.protocol,
      asset: assetAddress,
      assetDecimals: String(assetDecimals),
      totalAssets: totalAssets.toString(),
      totalSupply: "0",
      reason: "empty-vault-inflation",
      blockNumber: String(input.blockNumber),
    },
    labels: [
      Label.fromObject({
        entityType: EntityType.Address,
        entity: market.address,
        label: "market",
        confidence: 0.9,
      }),
      Label.fromObject({
        entityType: EntityType.Address,
        entity: assetAddress,
        label: "token",
        confidence: 1,
      }),
    ],
  });
}

function baselineHuman(r: PriceReading): string {
  return `${r.value.toString()}/${10 ** Math.min(r.decimals, 6)}`;
}
