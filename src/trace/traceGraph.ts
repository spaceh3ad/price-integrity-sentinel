/**
 * Pure trace analysis. Normalizes raw Forta traces into a call-edge list and
 * links "mutation -> read" pairs that indicate a consumer acted on a source that
 * was modified earlier in the same transaction (the oracle-manipulation /
 * read-only-reentrancy signature).
 *
 * Semantics (deliberately conservative and robust to trace shape):
 *  - A source call FROM a consumer is a READ.
 *  - A source call FROM anyone else is a candidate MUTATION.
 *  - A read links to the most recent preceding mutation of the same source.
 *
 * This works even when the RPC trace provider omits `callType`, which the Forta
 * SDK frequently does.
 *
 * No I/O; only a minimal structural shape.
 */

export interface TraceLike {
  type: string;
  traceAddress: number[];
  action: {
    callType?: string;
    to?: string;
    from?: string;
    input?: string;
    value?: string;
    [k: string]: unknown;
  };
  result?: {
    output?: string;
    [k: string]: unknown;
  };
}

export interface TraceEdge {
  index: number;
  depth: number;
  traceAddress: number[];
  callType: string;
  from: string;
  to: string;
  selector: string;
  /** True when the provider reported an explicit read-only call type. */
  isStaticRead: boolean;
}

export interface ReadLink {
  source: string;
  consumer: string;
  mutateIndex: number;
  readIndex: number;
  traceAddress: number[];
}

export interface LinkFilter {
  /** Addresses whose state can be manipulated (pools/vaults/oracles). */
  sources: Set<string>;
  /** Addresses that consume a source (protocols/markets). */
  consumers: Set<string>;
}

/** Normalize raw traces into lowercased call edges. Drops create/suicide. */
export function normalizeTraces(traces: TraceLike[]): TraceEdge[] {
  const edges: TraceEdge[] = [];
  for (const t of traces) {
    const type = String(t.type ?? "call").toLowerCase();
    if (type !== "call") continue;
    const action = t.action ?? {};
    const callType = String(action.callType ?? "call").toLowerCase();
    const input = String(action.input ?? "0x");
    edges.push({
      index: edges.length,
      depth: (t.traceAddress ?? []).length,
      traceAddress: t.traceAddress ?? [],
      callType,
      from: String(action.from ?? "").toLowerCase(),
      to: String(action.to ?? "").toLowerCase(),
      selector: input.slice(0, 10),
      isStaticRead: callType === "staticcall" || callType === "static_call",
    });
  }
  return edges;
}

/**
 * Link each read (source call by a consumer) to the most recent preceding
 * mutation (source call by a non-consumer). Returns one link per qualifying read.
 */
export function linkReads(edges: TraceEdge[], filter: LinkFilter): ReadLink[] {
  const links: ReadLink[] = [];
  const lastMutateBySource = new Map<string, number>();

  for (const edge of edges) {
    if (!filter.sources.has(edge.to)) continue;

    const fromConsumer = filter.consumers.has(edge.from);
    if (!fromConsumer) {
      // Any non-consumer touching a tracked source is a candidate mutation.
      lastMutateBySource.set(edge.to, edge.index);
      continue;
    }

    const mutateIndex = lastMutateBySource.get(edge.to);
    if (mutateIndex === undefined) continue;

    links.push({
      source: edge.to,
      consumer: edge.from,
      mutateIndex,
      readIndex: edge.index,
      traceAddress: edge.traceAddress,
    });
  }

  return links;
}
