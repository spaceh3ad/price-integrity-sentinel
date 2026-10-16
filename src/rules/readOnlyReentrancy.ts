import { Finding, FindingSeverity, FindingType, EntityType, Label } from "forta-agent";
import { MarketConfig } from "../registry/types";
import { ReadLink, TraceEdge } from "../trace/traceGraph";

export interface ReadOnlyReentrancyInput {
  market: MarketConfig;
  link: ReadLink;
  mutateEdge: TraceEdge;
  readEdge: TraceEdge;
  deviationBps: number;
  thresholdBps: number;
  blockNumber: number;
  transactionHash: string;
}

/**
 * True when the read frame descends INTO the mutation frame — i.e. the read's
 * traceAddress is a strict extension of the mutation's traceAddress. That means
 * the read happens while the mutating call is still on the stack (unsettled
 * state), which is the read-only reentrancy signature.
 */
export function isNestedInMutation(mutate: TraceEdge, read: TraceEdge): boolean {
  const m = mutate.traceAddress;
  const r = read.traceAddress;
  if (r.length <= m.length) return false;
  return m.every((v, i) => r[i] === v);
}

/**
 * Pure read-only-reentrancy rule. Fires when, within one transaction, a consumer
 * makes a static (read-only) call to a source whose state was mutated earlier by
 * a frame that is still on the stack (the read is nested inside the mutation),
 * and the source price deviates from the reference beyond threshold.
 *
 * This is the Curve/Balancer get_virtual_price / pricePerShare pattern.
 */
export function evaluateReadOnlyReentrancy(input: ReadOnlyReentrancyInput): Finding | null {
  const { market, link, mutateEdge, readEdge, deviationBps: devBps, thresholdBps } = input;

  if (!readEdge.isStaticRead) return null;
  if (!isNestedInMutation(mutateEdge, readEdge)) return null;
  if (Math.abs(devBps) <= thresholdBps) return null;

  // Populate label metadata so Forta's UI shows evidence instead of `{}`.
  const labelMeta = {
    alertId: "PRICE-INTEGRITY-2",
    market: market.name,
    marketAddress: market.address,
    source: link.source,
    consumer: link.consumer,
    mutator: mutateEdge.from,
    mutateSelector: mutateEdge.selector,
    readSelector: readEdge.selector,
    deviationBps: String(devBps),
    thresholdBps: String(thresholdBps),
    reason: "read-only-reentrancy",
    blockNumber: String(input.blockNumber),
    transactionHash: input.transactionHash,
  };

  return Finding.fromObject({
    name: "Read-only reentrancy: settled state read while mutated",
    description:
      `Consumer ${link.consumer} made a static read of ${link.source} while a mutation ` +
      `from ${mutateEdge.from} was still on the stack (deviation ${devBps} bps)`,
    alertId: "PRICE-INTEGRITY-2",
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
      mutateSelector: mutateEdge.selector,
      readSelector: readEdge.selector,
      deviationBps: String(devBps),
      thresholdBps: String(thresholdBps),
      reason: "read-only-reentrancy",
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
        label: "read-only-reentrancy",
        confidence: 0.75,
        metadata: labelMeta,
      }),
    ],
  });
}
