import { FindingSeverity, FindingType, EntityType } from "forta-agent";
import { evaluateReadOnlyReentrancy, ReadOnlyReentrancyInput } from "./readOnlyReentrancy";
import { MarketConfig } from "../registry/types";
import { ReadLink, TraceEdge } from "../trace/traceGraph";

const POOL = "0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640";
const CONSUMER = "0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2";
const ATTACKER = "0x000000000000000000000000000000000000dead";

const MARKET: MarketConfig = {
  name: "Aave V3 Pool",
  protocol: "aave-v3",
  marketKind: "aave-like",
  address: CONSUMER,
  oracleAddress: "0x54586be62e3c3580375ae3723c145253060ca0c2",
  assets: ["WETH"],
};

// The read happens at depth 3, nested INSIDE the mutation frame at depth 1.
const nestedLink: ReadLink = {
  source: POOL,
  consumer: CONSUMER,
  mutateIndex: 0,
  readIndex: 2,
  traceAddress: [0, 1, 0],
};

const mutateEdge: TraceEdge = {
  index: 0,
  depth: 1,
  traceAddress: [0],
  callType: "call",
  from: ATTACKER,
  to: POOL,
  selector: "0x2e1a7d4d",
  isStaticRead: false,
};

const readEdge: TraceEdge = {
  index: 2,
  depth: 3,
  traceAddress: [0, 1, 0],
  callType: "staticcall",
  from: CONSUMER,
  to: POOL,
  selector: "0xbb7b8b80",
  isStaticRead: true,
};

function input(over: Partial<ReadOnlyReentrancyInput> = {}): ReadOnlyReentrancyInput {
  return {
    market: MARKET,
    link: nestedLink,
    mutateEdge,
    readEdge,
    deviationBps: 4500,
    thresholdBps: 300,
    blockNumber: 200,
    transactionHash: "0xdef",
    ...over,
  };
}

describe("rules/readOnlyReentrancy — PRICE-INTEGRITY-2", () => {
  it("fires Critical when a static read is nested inside an unsettled mutation frame", () => {
    const f = evaluateReadOnlyReentrancy(input());
    expect(f).not.toBeNull();
    expect(f!.alertId).toBe("PRICE-INTEGRITY-2");
    expect(f!.severity).toBe(FindingSeverity.Critical);
    expect(f!.type).toBe(FindingType.Suspicious);
    expect(f!.metadata.source).toBe(POOL);
    expect(f!.metadata.consumer).toBe(CONSUMER);
    expect(f!.metadata.readSelector).toBe("0xbb7b8b80");
  });

  it("returns null when the read is not nested in the mutation frame (settled)", () => {
    // read at depth 1, sibling to the mutation => not read-only reentrancy
    const settled: ReadLink = { ...nestedLink, traceAddress: [1], readIndex: 1 };
    const f = evaluateReadOnlyReentrancy(input({ link: settled, readEdge: { ...readEdge, depth: 1, traceAddress: [1] } }));
    expect(f).toBeNull();
  });

  it("returns null when the read is not a staticcall", () => {
    const f = evaluateReadOnlyReentrancy(input({ readEdge: { ...readEdge, isStaticRead: false } }));
    expect(f).toBeNull();
  });

  it("returns null when the deviation is within threshold", () => {
    expect(evaluateReadOnlyReentrancy(input({ deviationBps: 100, thresholdBps: 300 }))).toBeNull();
  });

  it("labels attacker, victim, and source", () => {
    const f = evaluateReadOnlyReentrancy(input())!;
    expect(f.labels.find((l) => l.label === "attacker")!.entity).toBe(ATTACKER);
    expect(f.labels.find((l) => l.label === "victim")!.entity).toBe(CONSUMER);
    expect(f.labels.find((l) => l.label === "price-source")!.entityType).toBe(EntityType.Address);
  });

  it("populates label metadata so the Forta UI does not render {}", () => {
    const f = evaluateReadOnlyReentrancy(input())!;
    expect(f.labels.length).toBeGreaterThanOrEqual(4);
    for (const l of f.labels) {
      expect(l.metadata["alertId"]).toBe("PRICE-INTEGRITY-2");
      expect(l.metadata["market"]).toBe(MARKET.name);
      expect(l.metadata["source"]).toBe(POOL);
      expect(l.metadata["consumer"]).toBe(CONSUMER);
      expect(l.metadata["mutator"]).toBe(ATTACKER);
      expect(l.metadata["mutateSelector"]).toBe("0x2e1a7d4d");
      expect(l.metadata["readSelector"]).toBe("0xbb7b8b80");
      expect(l.metadata["deviationBps"]).toBe("4500");
      expect(l.metadata["reason"]).toBe("read-only-reentrancy");
      expect(l.metadata["transactionHash"]).toBe("0xdef");
    }
  });

  it("is deterministic", () => {
    expect(JSON.stringify(evaluateReadOnlyReentrancy(input()))).toBe(
      JSON.stringify(evaluateReadOnlyReentrancy(input()))
    );
  });
});
