import { normalizeTraces, linkReads, TraceLike, TraceEdge } from "./traceGraph";

const POOL = "0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640";
const CONSUMER = "0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2";
const OTHER = "0x1111111111111111111111111111111111111111";
const ATTACKER = "0x000000000000000000000000000000000000dead";

function call(to: string, from: string, callType = "call", traceAddress: number[] = []): TraceLike {
  return {
    type: "call",
    traceAddress,
    action: { callType, to, from, input: "0x", value: "0x0" },
    result: { gasUsed: "0x1", output: "0x" },
  };
}

describe("trace/traceGraph", () => {
  describe("normalizeTraces", () => {
    it("returns [] for empty traces", () => {
      expect(normalizeTraces([])).toStrictEqual([]);
    });

    it("normalizes a single call edge with depth from traceAddress", () => {
      const edges = normalizeTraces([call(POOL, CONSUMER, "staticcall", [0, 1])]);
      expect(edges).toHaveLength(1);
      expect(edges[0]).toMatchObject({ from: CONSUMER, to: POOL, callType: "staticcall", depth: 2 });
    });

    it("lowercases addresses for stable matching", () => {
      const edges = normalizeTraces([call(POOL.toUpperCase(), CONSUMER.toUpperCase())]);
      expect(edges[0].from).toBe(CONSUMER);
      expect(edges[0].to).toBe(POOL);
    });

    it("ignores create and suicide trace types", () => {
      const traces: TraceLike[] = [
        { type: "create", traceAddress: [], action: { from: CONSUMER }, result: {} },
        { type: "suicide", traceAddress: [], action: { from: CONSUMER }, result: {} },
        call(POOL, CONSUMER),
      ];
      expect(normalizeTraces(traces)).toHaveLength(1);
    });

    it("preserves input selector", () => {
      const t = call(POOL, CONSUMER);
      t.action.input = "0x70a08231000000000000000000000000";
      expect(normalizeTraces([t])[0].selector).toBe("0x70a08231");
    });

    it("carries the traceAddress path for ordering", () => {
      expect(normalizeTraces([call(POOL, CONSUMER, "call", [0, 2, 1])])[0].traceAddress).toStrictEqual([0, 2, 1]);
    });

    it("flags staticcall as a read", () => {
      expect(normalizeTraces([call(POOL, CONSUMER, "staticcall")])[0].isStaticRead).toBe(true);
      expect(normalizeTraces([call(POOL, CONSUMER, "call")])[0].isStaticRead).toBe(false);
    });
  });

  describe("linkReads", () => {
    const sources = new Set([POOL]);
    const consumers = new Set([CONSUMER]);

    it("links a consumer read to a preceding non-consumer mutation of the source", () => {
      const edges = normalizeTraces([
        call(POOL, ATTACKER, "call", [0]), // mutation by an external actor
        call(POOL, CONSUMER, "staticcall", [1]), // consumer reads the source
      ]);
      const links = linkReads(edges, { sources, consumers });
      expect(links).toHaveLength(1);
      expect(links[0]).toMatchObject({ source: POOL, consumer: CONSUMER, mutateIndex: 0, readIndex: 1 });
    });

    it("does not link when there is no preceding mutation", () => {
      const onlyReads = normalizeTraces([call(POOL, CONSUMER, "staticcall", [1])]);
      expect(linkReads(onlyReads, { sources, consumers })).toStrictEqual([]);
    });

    it("does not link a read by a non-consumer", () => {
      const edges = normalizeTraces([call(POOL, ATTACKER), call(POOL, OTHER, "staticcall")]);
      expect(linkReads(edges, { sources, consumers })).toStrictEqual([]);
    });

    it("does not link a read of a non-source", () => {
      const edges = normalizeTraces([call(OTHER, ATTACKER), call(OTHER, CONSUMER, "staticcall")]);
      expect(linkReads(edges, { sources, consumers })).toStrictEqual([]);
    });

    it("links multiple reads after one mutation", () => {
      const edges = normalizeTraces([
        call(POOL, ATTACKER, "call", [0]),
        call(POOL, CONSUMER, "staticcall", [1]),
        call(POOL, CONSUMER, "staticcall", [2]),
      ]);
      expect(linkReads(edges, { sources, consumers })).toHaveLength(2);
    });

    it("treats a subsequent consumer call as a read even if not staticcall (SDK traces lack callType)", () => {
      const edges = normalizeTraces([call(POOL, ATTACKER, "call", [0]), call(POOL, CONSUMER, "call", [1])]);
      expect(linkReads(edges, { sources, consumers })).toHaveLength(1);
    });
  });
});
