import { FindingSeverity, FindingType, EntityType } from "forta-agent";
import { evaluateManipulation, ManipulationInput } from "./manipulation";
import { MarketConfig } from "../registry/types";
import { TraceEdge, ReadLink } from "../trace/traceGraph";

const POOL = "0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640";
const ATTACKER = "0x000000000000000000000000000000000000dead";
const CONSUMER = "0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2";

const MARKET: MarketConfig = {
  name: "Aave V3 Pool",
  protocol: "aave-v3",
  marketKind: "aave-like",
  address: CONSUMER,
  oracleAddress: "0x54586be62e3c3580375ae3723c145253060ca0c2",
  assets: ["WETH"],
};

const link: ReadLink = {
  source: POOL,
  consumer: CONSUMER,
  mutateIndex: 0,
  readIndex: 1,
  traceAddress: [1],
};

const mutateEdge: TraceEdge = {
  index: 0,
  depth: 1,
  traceAddress: [0],
  callType: "call",
  from: ATTACKER,
  to: POOL,
  selector: "0xa9059cbb",
  isStaticRead: false,
};

function input(over: Partial<ManipulationInput> = {}): ManipulationInput {
  return {
    market: MARKET,
    link,
    mutateEdge,
    source: { value: 1_50000000n, decimals: 8 }, // manipulated pool price
    reference: { value: 1_00000000n, decimals: 8 },
    deviationBps: 5000,
    thresholdBps: 300,
    blockNumber: 100,
    transactionHash: "0xabc",
    ...over,
  };
}

describe("rules/manipulation — PRICE-INTEGRITY-1", () => {
  it("fires Critical when a consumer reads a source that was mutated and deviated", () => {
    const f = evaluateManipulation(input());
    expect(f).not.toBeNull();
    expect(f!.alertId).toBe("PRICE-INTEGRITY-1");
    expect(f!.severity).toBe(FindingSeverity.Critical);
    expect(f!.type).toBe(FindingType.Suspicious);
    expect(f!.metadata.source).toBe(POOL);
    expect(f!.metadata.consumer).toBe(CONSUMER);
    expect(f!.metadata.deviationBps).toBe("5000");
    expect(f!.metadata.mutateSelector).toBe("0xa9059cbb");
  });

  it("does not fire when the deviation is within threshold", () => {
    expect(evaluateManipulation(input({ deviationBps: 100, thresholdBps: 300 }))).toBeNull();
  });

  it("attaches attacker/victim labels", () => {
    const f = evaluateManipulation(input())!;
    const attacker = f.labels.find((l) => l.label === "attacker");
    const victim = f.labels.find((l) => l.label === "victim");
    expect(attacker!.entity).toBe(ATTACKER);
    expect(attacker!.entityType).toBe(EntityType.Address);
    expect(victim!.entity).toBe(CONSUMER);
  });

  it("populates label metadata so the Forta UI does not render {}", () => {
    const f = evaluateManipulation(input())!;
    expect(f.labels.length).toBeGreaterThanOrEqual(4);
    for (const l of f.labels) {
      expect(l.metadata["alertId"]).toBe("PRICE-INTEGRITY-1");
      expect(l.metadata["market"]).toBe(MARKET.name);
      expect(l.metadata["marketAddress"]).toBe(CONSUMER);
      expect(l.metadata["source"]).toBe(POOL);
      expect(l.metadata["consumer"]).toBe(CONSUMER);
      expect(l.metadata["mutator"]).toBe(ATTACKER);
      expect(l.metadata["mutateSelector"]).toBe("0xa9059cbb");
      expect(l.metadata["deviationBps"]).toBe("5000");
      expect(l.metadata["thresholdBps"]).toBe("300");
      expect(l.metadata["reason"]).toBe("manipulation");
      expect(l.metadata["blockNumber"]).toBe("100");
      expect(l.metadata["transactionHash"]).toBe("0xabc");
    }
  });

  it("is deterministic", () => {
    expect(JSON.stringify(evaluateManipulation(input()))).toBe(JSON.stringify(evaluateManipulation(input())));
  });
});
