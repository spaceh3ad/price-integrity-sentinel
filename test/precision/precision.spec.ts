import * as fs from "fs";
import * as path from "path";
import { ethers } from "forta-agent";
import { MockEthersProvider, TestTransactionEvent } from "forta-agent-tools/lib/test";
import { provideHandleTransaction } from "../../src/agent";
import { buildRegistry } from "../../src/registry/types";
import { fixedClock } from "../../src/lib/time";
import { BaselineStore } from "../../src/baselines/baselineStore";
import registryFile from "../../src/registry/markets.json";

interface FixtureCall {
  to: string;
  block: number;
  signature: string;
  inputs: string[];
  outputs: string[];
}
interface FixtureTrace {
  to: string;
  from: string;
  signature: string;
  inputs: string[];
  traceAddress: number[];
}
interface RawTrace {
  type: string;
  traceAddress: number[];
  action: { callType: string; from: string; to: string; input: string; value: string };
  result: { gasUsed: string; output: string };
}
interface Fixture {
  name: string;
  chainId: number;
  block: number;
  timestamp: number;
  market: string;
  involved: string[];
  calls: FixtureCall[];
  traces?: FixtureTrace[];
  /** Raw traces (with callType) for cases the SDK helper cannot express. */
  rawTraces?: RawTrace[];
  /** Optional vault baseline seed, keyed by vault address. */
  baseline?: { vault: string; value: string; decimals: number };
  /** Expected alertIds. Empty array means exactly zero findings. */
  expect: string[];
}

const CORPUS = path.join(__dirname, "corpus");

function load(dir: string): Fixture[] {
  const full = path.join(CORPUS, dir);
  if (!fs.existsSync(full)) return [];
  return fs
    .readdirSync(full)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(full, f), "utf8")) as Fixture);
}

function buildProvider(fixture: Fixture): MockEthersProvider {
  const provider = new MockEthersProvider();
  for (const call of fixture.calls) {
    // Build an Interface from JUST this call's signature so fragments with the
    // same selector shape (e.g. zero-arg totalAssets/totalSupply) never collide.
    let iface: ethers.utils.Interface;
    try {
      iface = new ethers.utils.Interface([call.signature]);
    } catch {
      throw new Error(`invalid signature in fixture: ${call.signature}`);
    }
    const frag = Object.values(iface.functions)[0];
    if (!frag) throw new Error(`no ABI fragment for ${call.signature}`);
    provider.addCallTo(call.to, call.block, iface, (frag as any).name, {
      inputs: call.inputs,
      outputs: call.outputs,
    });
  }
  return provider;
}

async function runFixture(fixture: Fixture): Promise<string[]> {
  const registry = buildRegistry(registryFile as any);
  const clock = fixedClock(fixture.timestamp);
  const provider = buildProvider(fixture);
  const tx = new TestTransactionEvent()
    .setBlock(fixture.block)
    .setTimestamp(fixture.timestamp)
    .addInvolvedAddresses(...fixture.involved);
  if (fixture.traces && fixture.traces.length > 0) {
    tx.addTraces(
      ...fixture.traces.map((t) => ({
        to: t.to,
        from: t.from,
        function: `function ${t.signature}`,
        arguments: t.inputs,
        traceAddress: t.traceAddress,
      }))
    );
  }
  if (fixture.rawTraces && fixture.rawTraces.length > 0) {
    (tx as any).traces = fixture.rawTraces;
  }
  const baselines = new BaselineStore();
  if (fixture.baseline) {
    baselines.set(`vault:${fixture.baseline.vault.toLowerCase()}`, {
      value: BigInt(fixture.baseline.value),
      decimals: fixture.baseline.decimals,
    });
  }
  const findings = await provideHandleTransaction(registry, clock, provider as any, baselines)(tx as any);
  return findings.map((f: { alertId: string }) => f.alertId);
}

describe("precision gate", () => {
  const benign = load("benign");
  const positive = load("positive");

  it("has at least one benign fixture per seeded market", () => {
    expect(benign.length).toBeGreaterThanOrEqual(4);
  });

  describe("benign corpus (0 false positives required)", () => {
    for (const fixture of benign) {
      it(`${fixture.name} => no findings`, async () => {
        const alerts = await runFixture(fixture);
        expect(alerts).toStrictEqual([]);
      });
    }
  });

  describe("positive corpus (must fire)", () => {
    for (const fixture of positive) {
      it(`${fixture.name} => ${fixture.expect.join(", ")}`, async () => {
        const alerts = await runFixture(fixture);
        for (const expected of fixture.expect) {
          expect(alerts).toContain(expected);
        }
      });
    }
  });
});
