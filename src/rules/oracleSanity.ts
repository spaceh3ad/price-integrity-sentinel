import { Finding, FindingSeverity, FindingType, EntityType, Label } from "forta-agent";
import { MarketConfig } from "../registry/types";
import { OracleSanityIssue } from "../oracles/reader";

export interface OracleSanityInput {
  market: MarketConfig;
  assetSymbol: string;
  assetAddress: string;
  assetDecimals: number;
  issue: OracleSanityIssue;
  /** The raw (invalid) value the oracle returned, for the alert payload. */
  value: bigint;
  /** Decimals the oracle answered in, for the alert payload. */
  valueDecimals: number;
  blockNumber: number;
  /** Empty for the idle watch sweep (no transaction). */
  transactionHash?: string;
}

/**
 * Pure oracle-integrity rule for a structurally invalid answer. A non-positive
 * price is not a "deviation" to be compared — it is a broken oracle, and a
 * lending market that consumes it can be drained (e.g. borrow against a $0
 * collateral price, or mint shares at an undefined rate). Fires Critical in both
 * the active and watch paths: unlike a benign deviation, there is no such thing
 * as a safe invalid price.
 */
export function evaluateOracleSanity(input: OracleSanityInput): Finding {
  const { market, issue, value } = input;
  const description =
    issue === "non-positive-answer"
      ? `${market.name} oracle returned a non-positive price (${value}) for ${input.assetSymbol}`
      : `${market.name} oracle returned an invalid price for ${input.assetSymbol}`;

  const labels = [
    Label.fromObject({
      entityType: EntityType.Address,
      entity: market.oracleAddress,
      label: "oracle",
      confidence: 1,
    }),
    Label.fromObject({
      entityType: EntityType.Address,
      entity: market.address,
      label: "market",
      confidence: 0.9,
    }),
    Label.fromObject({
      entityType: EntityType.Address,
      entity: input.assetAddress,
      label: "token",
      confidence: 0.8,
    }),
  ];
  if (input.transactionHash) {
    labels.push(
      Label.fromObject({
        entityType: EntityType.Transaction,
        entity: input.transactionHash,
        label: "oracle-sanity",
        confidence: 0.8,
      })
    );
  }

  return Finding.fromObject({
    name: "Invalid oracle price",
    description,
    alertId: "PRICE-INTEGRITY-5",
    protocol: market.protocol,
    type: FindingType.Suspicious,
    severity: FindingSeverity.Critical,
    metadata: {
      market: market.name,
      protocol: market.protocol,
      marketAddress: market.address,
      oracle: market.oracleAddress,
      asset: input.assetAddress,
      assetSymbol: input.assetSymbol,
      assetDecimals: String(input.assetDecimals),
      oracleValue: value.toString(),
      oracleDecimals: String(input.valueDecimals),
      reason: issue,
      blockNumber: String(input.blockNumber),
    },
    labels,
  });
}
