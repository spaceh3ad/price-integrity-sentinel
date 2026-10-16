import { Finding, FindingSeverity, FindingType, EntityType, Label } from "forta-agent";
import { PriceReading, deviationBps } from "../lib/math";
import { benignMutatorType } from "../lib/benign";
import { MarketConfig } from "../registry/types";
import { ReadLink, TraceEdge } from "../trace/traceGraph";

export interface ManipulationInput {
  market: MarketConfig;
  /** A linked mutate -> read where a consumer read a mutated source. */
  link: ReadLink;
  /** The mutation edge (non-read call that touched the source). */
  mutateEdge: TraceEdge;
  /** Price read from the source at this block. */
  source: PriceReading;
  /** Independent reference. */
  reference: PriceReading;
  /** Deviation in bps (may be precomputed) between source and reference. */
  deviationBps: number;
  thresholdBps: number;
  blockNumber: number;
  transactionHash: string;
}

/**
 * Pure trace-linked manipulation rule. Fires when, within one transaction, a
 * consumer read a source whose state was mutated earlier AND the source's price
 * deviates from the independent reference beyond threshold.
 *
 * Precedence in the agent: this fires alongside PRICE-INTEGRITY-3 for the same
 * tx, but as Critical and with the attacker labelled.
 */
export function evaluateManipulation(input: ManipulationInput): Finding | null {
  const { market, link, mutateEdge, source, reference, deviationBps: devBps, thresholdBps } = input;

  if (Math.abs(devBps) <= thresholdBps) return null;

  const mutatorType = benignMutatorType(mutateEdge.from);

  // Forta's UI renders a label's `metadata` verbatim; without it every label on
  // this alert shows an empty `{}`. Reuse the finding's key context so a label
  // viewed standalone (or in the alert stream) still carries the evidence.
  const labelMeta = {
    alertId: "PRICE-INTEGRITY-1",
    market: market.name,
    marketAddress: market.address,
    source: link.source,
    consumer: link.consumer,
    mutator: mutateEdge.from,
    mutateSelector: mutateEdge.selector,
    deviationBps: String(devBps),
    thresholdBps: String(thresholdBps),
    reason: "manipulation",
    blockNumber: String(input.blockNumber),
    transactionHash: input.transactionHash,
    ...(mutatorType ? { mutatorType } : {}),
  };

  return Finding.fromObject({
    name: "Oracle manipulation: mutated source read by a protocol",
    description:
      `Consumer ${link.consumer} read source ${link.source} (mutated earlier in the tx) ` +
      `deviating ${devBps} bps from reference; mutator ${mutateEdge.from}` +
      (mutatorType ? ` (${mutatorType})` : ""),
    alertId: "PRICE-INTEGRITY-1",
    protocol: market.protocol,
    type: FindingType.Suspicious,
    severity: FindingSeverity.Critical,
    metadata: {
      market: market.name,
      protocol: market.protocol,
      marketAddress: market.address,
      source: link.source,
      consumer: link.consumer,
      attacker: mutateEdge.from,
      mutator: mutateEdge.from,
      ...(mutatorType ? { mutatorType } : {}),
      mutateSelector: mutateEdge.selector,
      price: source.value.toString(),
      reference: reference.value.toString(),
      deviationBps: String(devBps),
      thresholdBps: String(thresholdBps),
      reason: "manipulation",
      blockNumber: String(input.blockNumber),
    },
    labels: [
      Label.fromObject({
        entityType: EntityType.Address,
        entity: mutateEdge.from,
        label: "attacker",
        confidence: 0.8,
        metadata: labelMeta,
      }),
      Label.fromObject({
        entityType: EntityType.Address,
        entity: link.consumer,
        label: "victim",
        confidence: 0.7,
        metadata: labelMeta,
      }),
      Label.fromObject({
        entityType: EntityType.Address,
        entity: link.source,
        label: "price-source",
        confidence: 0.9,
        metadata: labelMeta,
      }),
      Label.fromObject({
        entityType: EntityType.Transaction,
        entity: input.transactionHash,
        label: "oracle-manipulation",
        confidence: 0.75,
        metadata: labelMeta,
      }),
    ],
  });
}

/** Re-export so callers can compute deviation consistently. */
export { deviationBps };
