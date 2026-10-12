import {
  Finding,
  FindingSeverity,
  FindingType,
  EntityType,
  Label,
} from "forta-agent";
import { deviationBps, PriceReading, stalenessSeconds } from "../lib/math";
import { AssetConfig, MarketConfig, thresholdBpsFor, maxAgeFor } from "../registry/types";

/** Deviation magnitude above which a forced read escalates to Critical, in bps. */
export const FORCE_BPS = 2_000;

export interface DeviationInput {
  market: MarketConfig;
  asset: AssetConfig;
  /** Price the market's oracle actually reported. */
  source: PriceReading;
  /** Block timestamp (seconds) attached to that oracle reading. */
  sourceUpdatedAt: bigint;
  /** Independent reference price, or null when unavailable. */
  reference: PriceReading | null;
  nowSeconds: number;
  /** True only when the market is demonstrably used in the same transaction. */
  force?: boolean;
  /** Watch mode is the idle block sweep: lower severity, no force escalation. */
  watch?: boolean;
}

/**
 * Pure oracle-integrity rule. Given already-fetched readings, decide whether the
 * market's consumed price deviates from an independent reference or went stale.
 *
 * Precedence: staleness > deviation. Returns null when within tolerance.
 */
export function evaluateDeviation(input: DeviationInput): Finding | null {
  const { market, asset, source, sourceUpdatedAt, reference, nowSeconds, force, watch } = input;

  const age = stalenessSeconds(sourceUpdatedAt, nowSeconds);
  const maxAge = maxAgeFor(asset);

  if (age > maxAge) return staleFinding(market, asset, source, age, maxAge, Boolean(watch));

  if (reference === null) return null;
  const devBps = deviationBps(source, reference);
  if (devBps === null) return null;

  const threshold = thresholdBpsFor(asset);
  if (Math.abs(devBps) <= threshold) return null;

  const forced = !watch && Boolean(force) && Math.abs(devBps) >= FORCE_BPS;
  return deviationFinding(market, asset, source, reference, devBps, threshold, forced, Boolean(watch));
}

function baseMetadata(
  market: MarketConfig,
  asset: AssetConfig,
  source: PriceReading
): Record<string, string> {
  return {
    market: market.name,
    protocol: market.protocol,
    marketAddress: market.address,
    oracle: market.oracleAddress,
    asset: asset.symbol,
    assetAddress: asset.address,
    price: source.value.toString(),
    priceDecimals: String(source.decimals),
    tier: asset.tier,
  };
}

function deviationFinding(
  market: MarketConfig,
  asset: AssetConfig,
  source: PriceReading,
  reference: PriceReading,
  devBps: number,
  threshold: number,
  forced: boolean,
  watch: boolean
): Finding {
  const severity = watch
    ? FindingSeverity.Medium
    : forced
    ? FindingSeverity.Critical
    : FindingSeverity.High;
  const alertId = watch
    ? "PRICE-INTEGRITY-3-WATCH"
    : forced
    ? "PRICE-INTEGRITY-3-FORCE"
    : "PRICE-INTEGRITY-3";
  const name = watch
    ? "Oracle price deviation (idle market)"
    : forced
    ? "Oracle price manipulation on active market"
    : "Oracle price deviation";

  return Finding.fromObject({
    name,
    description:
      `Market ${market.name} consumed a ${asset.symbol} price deviating ${devBps} bps ` +
      `from reference (threshold ${threshold} bps)`,
    alertId,
    protocol: market.protocol,
    type: FindingType.Suspicious,
    severity,
    metadata: {
      ...baseMetadata(market, asset, source),
      reference: reference.value.toString(),
      referenceDecimals: String(reference.decimals),
      deviationBps: String(devBps),
      thresholdBps: String(threshold),
      reason: "deviation",
    },
    labels: [
      Label.fromObject({
        entityType: EntityType.Address,
        entity: asset.address,
        label: "token",
        confidence: 1,
      }),
      Label.fromObject({
        entityType: EntityType.Address,
        entity: market.oracleAddress,
        label: "oracle",
        confidence: 0.9,
      }),
      Label.fromObject({
        entityType: EntityType.Address,
        entity: market.address,
        label: forced ? "victim" : "market",
        confidence: forced ? 0.7 : 0.9,
      }),
    ],
  });
}

function staleFinding(
  market: MarketConfig,
  asset: AssetConfig,
  source: PriceReading,
  age: number,
  maxAge: number,
  watch: boolean
): Finding {
  return Finding.fromObject({
    name: "Stale oracle price",
    description:
      `Market ${market.name} consumed a ${asset.symbol} oracle reading ${age}s old ` +
      `(max ${maxAge}s)`,
    alertId: watch ? "PRICE-INTEGRITY-3-WATCH" : "PRICE-INTEGRITY-3-STALE",
    protocol: market.protocol,
    type: FindingType.Degraded,
    severity: watch ? FindingSeverity.Medium : FindingSeverity.High,
    metadata: {
      ...baseMetadata(market, asset, source),
      stalenessSeconds: String(age),
      maxAgeSeconds: String(maxAge),
      reason: "stale",
    },
    labels: [
      Label.fromObject({
        entityType: EntityType.Address,
        entity: market.oracleAddress,
        label: "oracle",
        confidence: 0.9,
      }),
      Label.fromObject({
        entityType: EntityType.Address,
        entity: market.address,
        label: "market",
        confidence: 0.9,
      }),
    ],
  });
}
