import { ethers, FindingSeverity } from "forta-agent";
import { TestTransactionEvent, TestBlockEvent, MockEthersProvider } from "forta-agent-tools/lib/test";
import { provideHandleTransaction, provideHandleBlock } from "./agent";
import { buildRegistry, RegistryFile } from "./registry/types";
import { fixedClock } from "./lib/time";
import { BaselineStore } from "./baselines/baselineStore";

const AAVE_MARKET = "0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2";
const AAVE_ORACLE = "0x54586bE62E3c3580375aE3723C145253060Ca0C2";
const COMPOUND_MARKET = "0xc3d688B66703497DAA19211EEdff47f25384cdc3";
const COMPOUND_FEED = "0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6";
const USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const USDC_FEED = "0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6";

const NOW = 1_791_822_000;

const registryFile: RegistryFile = {
  chainId: 1,
  assets: {
    USDC: { symbol: "USDC", address: USDC, decimals: 6, tier: "stable", referenceFeed: USDC_FEED },
    WETH: { symbol: "WETH", address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", decimals: 18, tier: "volatile" },
  },
  markets: [
    {
      name: "Aave V3 Pool",
      protocol: "aave-v3",
      marketKind: "aave-like",
      address: AAVE_MARKET,
      oracleAddress: AAVE_ORACLE,
      assets: ["USDC"],
    },
    {
      name: "Compound V3 USDC",
      protocol: "compound-v3",
      marketKind: "compound-v3",
      address: COMPOUND_MARKET,
      oracleAddress: COMPOUND_FEED,
      assets: ["USDC"],
    },
  ],
};

const IFACE = new ethers.utils.Interface([
  "function getAssetPrice(address asset) view returns (uint256)",
  "function baseToken() view returns (address)",
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
  "function decimals() view returns (uint8)",
  "function observe(uint32[] secondsAgos) view returns (int56[] tickCumulatives, uint160[] secondsPerLiquidityCumulativeX128s)",
]);

describe("agent", () => {
  const registry = buildRegistry(registryFile);
  const clock = fixedClock(NOW);

  it("returns [] when no tracked market is involved", async () => {
    const provider = new MockEthersProvider();
    const tx = new TestTransactionEvent().setBlock(100).addInvolvedAddresses("0xdeadbeef");
    const findings = await provideHandleTransaction(registry, clock, provider as any)(tx as any);
    expect(findings).toStrictEqual([]);
  });

  it("returns [] when a tracked market is involved but price is within threshold", async () => {
    const provider = new MockEthersProvider();
    const BLOCK = 100;
    provider.addCallTo(AAVE_ORACLE, BLOCK, IFACE, "getAssetPrice", { inputs: [USDC], outputs: [100_000_000n] });
    provider.addCallTo(USDC_FEED, BLOCK, IFACE, "latestRoundData", {
      inputs: [],
      outputs: [1n, 100_000_000n, 0n, BigInt(NOW - 5), 1n],
    });
    provider.addCallTo(USDC_FEED, BLOCK, IFACE, "decimals", { inputs: [], outputs: [8] });

    const tx = new TestTransactionEvent().setBlock(BLOCK).addInvolvedAddresses(AAVE_MARKET);
    const findings = await provideHandleTransaction(registry, clock, provider as any)(tx as any);
    expect(findings).toStrictEqual([]);
  });

  it("fires PRICE-INTEGRITY-3 when a tracked market's oracle deviates on the tx block", async () => {
    const provider = new MockEthersProvider();
    const BLOCK = 100;
    // Aave reports 1.0120 USDC (120 bps high) vs Chainlink 1.0000
    provider.addCallTo(AAVE_ORACLE, BLOCK, IFACE, "getAssetPrice", { inputs: [USDC], outputs: [101_200_000n] });
    provider.addCallTo(USDC_FEED, BLOCK, IFACE, "latestRoundData", {
      inputs: [],
      outputs: [1n, 100_000_000n, 0n, BigInt(NOW - 5), 1n],
    });
    provider.addCallTo(USDC_FEED, BLOCK, IFACE, "decimals", { inputs: [], outputs: [8] });

    const tx = new TestTransactionEvent().setBlock(BLOCK).addInvolvedAddresses(AAVE_MARKET);
    // timestamp alias comes from the block; TestTransactionEvent exposes setTimestamp
    tx.setTimestamp(NOW);
    const findings = await provideHandleTransaction(registry, clock, provider as any)(tx as any);
    expect(findings.length).toBe(1);
    expect(findings[0].alertId).toBe("PRICE-INTEGRITY-3");
    expect(findings[0].metadata.deviationBps).toBe("120");
  });

  it("fires PRICE-INTEGRITY-5 Critical when an involved market's oracle returns a non-positive price", async () => {
    const provider = new MockEthersProvider();
    const BLOCK = 120;
    // Aave's oracle returns 0: a structurally invalid price, not a deviation.
    provider.addCallTo(AAVE_ORACLE, BLOCK, IFACE, "getAssetPrice", { inputs: [USDC], outputs: [0n] });
    const tx = new TestTransactionEvent().setBlock(BLOCK).setTimestamp(NOW).addInvolvedAddresses(AAVE_MARKET);
    const findings = await provideHandleTransaction(registry, clock, provider as any)(tx as any);
    const sanity = findings.filter((f) => f.alertId === "PRICE-INTEGRITY-5");
    expect(sanity.length).toBe(1);
    expect(sanity[0].severity).toBe(FindingSeverity.Critical);
    expect(sanity[0].metadata.reason).toBe("non-positive-answer");
  });

  it("does not double-count the same market+asset twice", async () => {
    const provider = new MockEthersProvider();
    const BLOCK = 100;
    provider.addCallTo(AAVE_ORACLE, BLOCK, IFACE, "getAssetPrice", { inputs: [USDC], outputs: [101_200_000n] });
    provider.addCallTo(USDC_FEED, BLOCK, IFACE, "latestRoundData", {
      inputs: [],
      outputs: [1n, 100_000_000n, 0n, BigInt(NOW - 5), 1n],
    });
    provider.addCallTo(USDC_FEED, BLOCK, IFACE, "decimals", { inputs: [], outputs: [8] });
    // Note: Compound slippage. We instead register the same Aave market twice via addresses.
    const tx = new TestTransactionEvent().setBlock(BLOCK).addInvolvedAddresses(AAVE_MARKET, AAVE_MARKET);
    tx.setTimestamp(NOW);
    const findings = await provideHandleTransaction(registry, clock, provider as any)(tx as any);
    expect(findings.length).toBe(1);
  });

  it("never throws when oracle calls are unconfigured (fail-closed)", async () => {
    const provider = new MockEthersProvider();
    const tx = new TestTransactionEvent().setBlock(100).addInvolvedAddresses(AAVE_MARKET);
    const findings = await provideHandleTransaction(registry, clock, provider as any)(tx as any);
    expect(findings).toStrictEqual([]);
  });

  describe("trace-linked manipulation (PRICE-INTEGRITY-1)", () => {
    it("fires Critical when a consumer reads a source mutated earlier with deviation", async () => {
      const provider = new MockEthersProvider();
      const BLOCK = 300;
      // source read (via the market's oracle) deviates; reference fresh & normal
      provider.addCallTo(AAVE_ORACLE, BLOCK, IFACE, "getAssetPrice", { inputs: [USDC], outputs: [101_200_000n] });
      provider.addCallTo(USDC_FEED, BLOCK, IFACE, "latestRoundData", {
        inputs: [],
        outputs: [1n, 100_000_000n, 0n, BigInt(NOW - 5), 1n],
      });
      provider.addCallTo(USDC_FEED, BLOCK, IFACE, "decimals", { inputs: [], outputs: [8] });

      // mutation on the oracle by a non-consumer, then a read by the Aave market
      const tx = new TestTransactionEvent()
        .setBlock(BLOCK)
        .setTimestamp(NOW)
        .addInvolvedAddresses(AAVE_MARKET)
        .addTraces(
          { to: AAVE_ORACLE, from: "0x000000000000000000000000000000000000dead", function: "function transfer(address,uint256)", arguments: ["0x0000000000000000000000000000000000000000", "1"], traceAddress: [0] },
          { to: AAVE_ORACLE, from: AAVE_MARKET, function: "function getAssetPrice(address)", arguments: [USDC], traceAddress: [1] }
        );
      const findings = await provideHandleTransaction(registry, clock, provider as any)(tx as any);
      const manip = findings.filter((f) => f.alertId === "PRICE-INTEGRITY-1");
      expect(manip.length).toBe(1);
      expect(manip[0].severity).toBe(FindingSeverity.Critical);
    });

    it("never throws when traces are absent/empty", async () => {
      const provider = new MockEthersProvider();
      const tx = new TestTransactionEvent().setBlock(100).addInvolvedAddresses(AAVE_MARKET);
      const findings = await provideHandleTransaction(registry, clock, provider as any)(tx as any);
      expect(findings).toStrictEqual([]);
    });

    it("fires PRICE-INTEGRITY-2 when a static read is nested inside the mutation frame", async () => {
      const provider = new MockEthersProvider();
      const BLOCK = 400;
      provider.addCallTo(AAVE_ORACLE, BLOCK, IFACE, "getAssetPrice", { inputs: [USDC], outputs: [101_200_000n] });
      provider.addCallTo(USDC_FEED, BLOCK, IFACE, "latestRoundData", {
        inputs: [],
        outputs: [1n, 100_000_000n, 0n, BigInt(NOW - 5), 1n],
      });
      provider.addCallTo(USDC_FEED, BLOCK, IFACE, "decimals", { inputs: [], outputs: [8] });

      // mutation at [0]; static read nested at [0,1] => read-only reentrancy.
      // We assign raw traces directly because the SDK test helper cannot set callType.
      const tx = new TestTransactionEvent()
        .setBlock(BLOCK)
        .setTimestamp(NOW)
        .addInvolvedAddresses(AAVE_MARKET);
      (tx as any).traces = [
        {
          type: "call",
          traceAddress: [0],
          action: { callType: "call", from: "0x000000000000000000000000000000000000dead", to: AAVE_ORACLE, input: "0xa9059cbb", value: "0x0" },
          result: { gasUsed: "0x1", output: "0x" },
        },
        {
          type: "call",
          traceAddress: [0, 1],
          action: { callType: "staticcall", from: AAVE_MARKET, to: AAVE_ORACLE, input: "0xb3596f07", value: "0x0" },
          result: { gasUsed: "0x1", output: "0x" },
        },
      ];
      const findings = await provideHandleTransaction(registry, clock, provider as any)(tx as any);
      const rore = findings.filter((f) => f.alertId === "PRICE-INTEGRITY-2");
      expect(rore.length).toBe(1);
      expect(rore[0].severity).toBe(FindingSeverity.Critical);
    });

    // Regression: tx 0x075b6cca4afcc177cd82da4bac7163629e9b716e18fff1ba927abe47096d39a0
    // (block 26205903) fired PRICE-INTEGRITY-1 because a ParaSwap adapter's
    // *read* of the Aave oracle was recorded as a mutation. Two reads are not a
    // mutation, whatever the adapter's intent was.
    function deviatingOracleProvider(): MockEthersProvider {
      const provider = new MockEthersProvider();
      const BLOCK = 310;
      provider.addCallTo(AAVE_ORACLE, BLOCK, IFACE, "getAssetPrice", { inputs: [USDC], outputs: [101_200_000n] });
      provider.addCallTo(USDC_FEED, BLOCK, IFACE, "latestRoundData", {
        inputs: [],
        outputs: [1n, 100_000_000n, 0n, BigInt(NOW - 5), 1n],
      });
      provider.addCallTo(USDC_FEED, BLOCK, IFACE, "decimals", { inputs: [], outputs: [8] });
      return provider;
    }

    it("does not fire -1 when a non-consumer only staticcalls the source (observed FP)", async () => {
      const provider = deviatingOracleProvider();
      const tx = new TestTransactionEvent().setBlock(310).setTimestamp(NOW).addInvolvedAddresses(AAVE_MARKET);
      (tx as any).traces = [
        {
          type: "call",
          traceAddress: [0],
          action: { callType: "staticcall", from: "0xd7852e139a7097e119623de0751ae53a61efb442", to: AAVE_ORACLE, input: "0xb3596f07", value: "0x0" },
          result: { gasUsed: "0x1", output: "0x" },
        },
        {
          type: "call",
          traceAddress: [1],
          action: { callType: "call", from: AAVE_MARKET, to: AAVE_ORACLE, input: "0xb3596f07", value: "0x0" },
          result: { gasUsed: "0x1", output: "0x" },
        },
      ];
      const findings = await provideHandleTransaction(registry, clock, provider as any)(tx as any);
      expect(findings.filter((f) => f.alertId === "PRICE-INTEGRITY-1")).toStrictEqual([]);
      // The deviation itself (120 bps > 100 stable threshold) still surfaces.
      expect(findings.filter((f) => f.alertId === "PRICE-INTEGRITY-3").length).toBe(1);
    });

    it("does not fire -1 when callType is omitted and the 'mutation' is a read-only price getter", async () => {
      const provider = deviatingOracleProvider();
      const tx = new TestTransactionEvent().setBlock(310).setTimestamp(NOW).addInvolvedAddresses(AAVE_MARKET);
      // No callType field at all (the Forta SDK frequently drops it): both edges
      // default to a plain "call", so only the selector can tell reads apart.
      (tx as any).traces = [
        {
          type: "call",
          traceAddress: [0],
          action: { from: "0xd7852e139a7097e119623de0751ae53a61efb442", to: AAVE_ORACLE, input: "0xb3596f07000000000000000000000000a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", value: "0x0" },
          result: { gasUsed: "0x1", output: "0x" },
        },
        {
          type: "call",
          traceAddress: [1],
          action: { from: AAVE_MARKET, to: AAVE_ORACLE, input: "0xb3596f07000000000000000000000000a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", value: "0x0" },
          result: { gasUsed: "0x1", output: "0x" },
        },
      ];
      const findings = await provideHandleTransaction(registry, clock, provider as any)(tx as any);
      expect(findings.filter((f) => f.alertId === "PRICE-INTEGRITY-1")).toStrictEqual([]);
      expect(findings.filter((f) => f.alertId === "PRICE-INTEGRITY-3").length).toBe(1);
    });

    it("suppresses -1 when the state-changing mutator is a known benign router", async () => {
      const provider = deviatingOracleProvider();
      const tx = new TestTransactionEvent().setBlock(310).setTimestamp(NOW).addInvolvedAddresses(AAVE_MARKET);
      (tx as any).traces = [
        {
          type: "call",
          traceAddress: [0],
          // 1inch AggregationRouterV5, genuine state-changing selector
          action: { callType: "call", from: "0x1111111254eeb25477b68fb85ed929f73a960582", to: AAVE_ORACLE, input: "0xa9059cbb", value: "0x0" },
          result: { gasUsed: "0x1", output: "0x" },
        },
        {
          type: "call",
          traceAddress: [1],
          action: { callType: "call", from: AAVE_MARKET, to: AAVE_ORACLE, input: "0xb3596f07", value: "0x0" },
          result: { gasUsed: "0x1", output: "0x" },
        },
      ];
      const findings = await provideHandleTransaction(registry, clock, provider as any)(tx as any);
      expect(findings.filter((f) => f.alertId === "PRICE-INTEGRITY-1")).toStrictEqual([]);
      expect(findings.filter((f) => f.alertId === "PRICE-INTEGRITY-3").length).toBe(1);
    });

    it("does not suppress PRICE-INTEGRITY-2 when the mutator is benign", async () => {
      const provider = deviatingOracleProvider();
      const tx = new TestTransactionEvent().setBlock(310).setTimestamp(NOW).addInvolvedAddresses(AAVE_MARKET);
      (tx as any).traces = [
        {
          type: "call",
          traceAddress: [0],
          action: { callType: "call", from: "0x1111111254eeb25477b68fb85ed929f73a960582", to: AAVE_ORACLE, input: "0xa9059cbb", value: "0x0" },
          result: { gasUsed: "0x1", output: "0x" },
        },
        {
          type: "call",
          traceAddress: [0, 1],
          action: { callType: "staticcall", from: AAVE_MARKET, to: AAVE_ORACLE, input: "0xb3596f07", value: "0x0" },
          result: { gasUsed: "0x1", output: "0x" },
        },
      ];
      const findings = await provideHandleTransaction(registry, clock, provider as any)(tx as any);
      const rore = findings.filter((f) => f.alertId === "PRICE-INTEGRITY-2");
      expect(rore.length).toBe(1);
      expect(findings.filter((f) => f.alertId === "PRICE-INTEGRITY-1")).toStrictEqual([]);
    });
  });

  describe("vault share price (PRICE-INTEGRITY-4)", () => {
    const VAULT = "0x9D39A5DE30e57443BfF2A8307A4256c8797A3497";
    const vaultRegistry = buildRegistry({
      ...registryFile,
      vaults: [
        {
          name: "Ethena sUSDe",
          address: VAULT,
          asset: "0x4c9EDD5852cd905f086C759E8383e09bff1E68B3",
          assetDecimals: 18,
          shareDecimals: 18,
          thresholdBps: 100,
        },
      ],
    });
    const VAULT_IFACE = new ethers.utils.Interface([
      "function totalAssets() view returns (uint256)",
      "function totalSupply() view returns (uint256)",
    ]);

    it("seeds the baseline on first observation with no finding (cold start)", async () => {
      const provider = new MockEthersProvider();
      const BLOCK = 500;
      provider.addCallTo(VAULT, BLOCK, VAULT_IFACE, "totalAssets", { inputs: [], outputs: [1_000n * 10n ** 18n] });
      provider.addCallTo(VAULT, BLOCK, VAULT_IFACE, "totalSupply", { inputs: [], outputs: [1_000n * 10n ** 18n] });
      const baselines = new BaselineStore();
      const tx = new TestTransactionEvent().setBlock(BLOCK).setTimestamp(NOW).addInvolvedAddresses(VAULT);
      const findings = await provideHandleTransaction(vaultRegistry, clock, provider as any, baselines)(tx as any);
      expect(findings).toStrictEqual([]);
      expect(baselines.has(`vault:${VAULT.toLowerCase()}`)).toBe(true);
    });

    it("fires High when the share price jumps beyond threshold after a warm baseline", async () => {
      const provider = new MockEthersProvider();
      const BLOCK = 501;
      // asset doubled, shares unchanged => 2x share price
      provider.addCallTo(VAULT, BLOCK, VAULT_IFACE, "totalAssets", { inputs: [], outputs: [2_000n * 10n ** 18n] });
      provider.addCallTo(VAULT, BLOCK, VAULT_IFACE, "totalSupply", { inputs: [], outputs: [1_000n * 10n ** 18n] });
      const baselines = new BaselineStore({ [`vault:${VAULT.toLowerCase()}`]: { value: 1n * 10n ** 18n, decimals: 18 } });
      const tx = new TestTransactionEvent().setBlock(BLOCK).setTimestamp(NOW).addInvolvedAddresses(VAULT);
      const findings = await provideHandleTransaction(vaultRegistry, clock, provider as any, baselines)(tx as any);
      const v = findings.filter((f) => f.alertId === "PRICE-INTEGRITY-4");
      expect(v.length).toBe(1);
      expect(v[0].severity).toBe(FindingSeverity.High);
    });

    it("fires Critical inflation alert when supply is zero with assets present", async () => {
      const provider = new MockEthersProvider();
      const BLOCK = 502;
      provider.addCallTo(VAULT, BLOCK, VAULT_IFACE, "totalAssets", { inputs: [], outputs: [1_000n * 10n ** 18n] });
      provider.addCallTo(VAULT, BLOCK, VAULT_IFACE, "totalSupply", { inputs: [], outputs: [0n] });
      const baselines = new BaselineStore();
      const tx = new TestTransactionEvent().setBlock(BLOCK).setTimestamp(NOW).addInvolvedAddresses(VAULT);
      const findings = await provideHandleTransaction(vaultRegistry, clock, provider as any, baselines)(tx as any);
      expect(findings.some((f) => f.alertId === "PRICE-INTEGRITY-4-INFLATION")).toBe(true);
    });

    it("falls back to static behavior while the adaptive window is not warmed", async () => {
      const provider = new MockEthersProvider();
      const BLOCK = 503;
      // Benign: price unchanged from the seeded baseline (0 bps deviation).
      provider.addCallTo(VAULT, BLOCK, VAULT_IFACE, "totalAssets", { inputs: [], outputs: [1_000n * 10n ** 18n] });
      provider.addCallTo(VAULT, BLOCK, VAULT_IFACE, "totalSupply", { inputs: [], outputs: [1_000n * 10n ** 18n] });
      const key = `vault:${VAULT.toLowerCase()}`;
      const baselines = new BaselineStore({ [key]: { value: 1n * 10n ** 18n, decimals: 18 } });
      // Fewer samples than the adaptive minimum: the z-score layer stays dormant.
      baselines.record(key, 1.0);
      baselines.record(key, 1.001);
      baselines.record(key, 0.999);
      const tx = new TestTransactionEvent().setBlock(BLOCK).setTimestamp(NOW).addInvolvedAddresses(VAULT);
      const findings = await provideHandleTransaction(vaultRegistry, clock, provider as any, baselines)(tx as any);
      expect(findings).toStrictEqual([]);
    });

    it("fires High from the adaptive layer for a spike inside the static threshold once warmed", async () => {
      const provider = new MockEthersProvider();
      const BLOCK = 504;
      // +50 bps (1.005 vs 1.0) is inside the 100 bps static gate, but a huge
      // z-score against the tight window below.
      provider.addCallTo(VAULT, BLOCK, VAULT_IFACE, "totalAssets", { inputs: [], outputs: [1_005n * 10n ** 15n] });
      provider.addCallTo(VAULT, BLOCK, VAULT_IFACE, "totalSupply", { inputs: [], outputs: [1_000n * 10n ** 15n] });
      const key = `vault:${VAULT.toLowerCase()}`;
      const baselines = new BaselineStore({ [key]: { value: 1n * 10n ** 18n, decimals: 18 } });
      // Warm the window with 10 tight samples (mean 1.0, sample stddev ~8.2e-4).
      for (const v of [1.0, 1.001, 0.999, 1.0, 1.001, 0.999, 1.0, 1.001, 0.999, 1.0]) {
        baselines.record(key, v);
      }
      const tx = new TestTransactionEvent().setBlock(BLOCK).setTimestamp(NOW).addInvolvedAddresses(VAULT);
      const findings = await provideHandleTransaction(vaultRegistry, clock, provider as any, baselines)(tx as any);
      const v = findings.filter((f) => f.alertId === "PRICE-INTEGRITY-4");
      expect(v.length).toBe(1);
      expect(v[0].severity).toBe(FindingSeverity.High);
      expect(v[0].metadata.reason).toBe("vault-share-price-anomaly");
    });

    it("emits exactly one finding when both the static and adaptive layers would fire", async () => {
      const provider = new MockEthersProvider();
      const BLOCK = 505;
      // 2x share price: beyond the 100 bps static gate AND a large z-score.
      provider.addCallTo(VAULT, BLOCK, VAULT_IFACE, "totalAssets", { inputs: [], outputs: [2_000n * 10n ** 18n] });
      provider.addCallTo(VAULT, BLOCK, VAULT_IFACE, "totalSupply", { inputs: [], outputs: [1_000n * 10n ** 18n] });
      const key = `vault:${VAULT.toLowerCase()}`;
      const baselines = new BaselineStore({ [key]: { value: 1n * 10n ** 18n, decimals: 18 } });
      for (const v of [1.0, 1.001, 0.999, 1.0, 1.001, 0.999, 1.0, 1.001, 0.999, 1.0]) {
        baselines.record(key, v);
      }
      const tx = new TestTransactionEvent().setBlock(BLOCK).setTimestamp(NOW).addInvolvedAddresses(VAULT);
      const findings = await provideHandleTransaction(vaultRegistry, clock, provider as any, baselines)(tx as any);
      const v = findings.filter((f) => f.alertId === "PRICE-INTEGRITY-4");
      expect(v.length).toBe(1);
      // The static rule is authoritative when both agree.
      expect(v[0].metadata.reason).toBe("vault-share-price");
    });
  });

  describe("Morpho Blue (PRICE-INTEGRITY-3 via oracle)", () => {
    const MORPHO_ORACLE = "0xDddd770BADd886dF3864029e4B377B5F6a2B6b83";
    const WBTC_BTC = "0xfdFD9C85aD200c506Cf9e21F1FD8dd01932FBB23";
    const BTC_USD = "0xF4030086522a5bEEa4988F8cA5B36dbC97BeE88c";
    const MIFACE = new ethers.utils.Interface([
      "function price() view returns (uint256)",
      "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
      "function decimals() view returns (uint8)",
    ]);
    const morphoRegistry = buildRegistry({
      ...registryFile,
      morphos: [
        {
          name: "Morpho WBTC/USDC",
          marketId: "0xabc",
          morpho: "0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb",
          oracle: MORPHO_ORACLE,
          collateral: "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599",
          collateralDecimals: 8,
          collateralFeed: WBTC_BTC,
          collateralQuoteFeed: BTC_USD,
          loan: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
          loanDecimals: 6,
          loanFeed: USDC_FEED,
          thresholdBps: 150,
        },
      ],
    });

    it("returns [] when the oracle price matches the composed reference", async () => {
      const provider = new MockEthersProvider();
      const BLOCK = 700;
      provider.addCallTo(MORPHO_ORACLE, BLOCK, MIFACE, "price", { inputs: [], outputs: [837_138_030_644_745_505_830_943_475_604_888_261_795n] });
      provider.addCallTo(WBTC_BTC, BLOCK, MIFACE, "latestRoundData", { inputs: [], outputs: [1n, 99_854_759n, 0n, 0n, 1n] });
      provider.addCallTo(WBTC_BTC, BLOCK, MIFACE, "decimals", { inputs: [], outputs: [8] });
      provider.addCallTo(BTC_USD, BLOCK, MIFACE, "latestRoundData", { inputs: [], outputs: [1n, 8_382_243_300_000n, 0n, 0n, 1n] });
      provider.addCallTo(BTC_USD, BLOCK, MIFACE, "decimals", { inputs: [], outputs: [8] });
      provider.addCallTo(USDC_FEED, BLOCK, MIFACE, "latestRoundData", { inputs: [], outputs: [1n, 99_984_334n, 0n, 0n, 1n] });
      provider.addCallTo(USDC_FEED, BLOCK, MIFACE, "decimals", { inputs: [], outputs: [8] });

      const tx = new TestTransactionEvent().setBlock(BLOCK).setTimestamp(NOW).addInvolvedAddresses(MORPHO_ORACLE);
      const findings = await provideHandleTransaction(morphoRegistry, clock, provider as any)(tx as any);
      expect(findings).toStrictEqual([]);
    });

    it("fires when the Morpho oracle deviates from the composed reference", async () => {
      const provider = new MockEthersProvider();
      const BLOCK = 701;
      // oracle price 5% low
      const low = (837_138_030_644_745_505_830_943_475_604_888_261_795n * 950n) / 1000n;
      provider.addCallTo(MORPHO_ORACLE, BLOCK, MIFACE, "price", { inputs: [], outputs: [low] });
      provider.addCallTo(WBTC_BTC, BLOCK, MIFACE, "latestRoundData", { inputs: [], outputs: [1n, 99_854_759n, 0n, 0n, 1n] });
      provider.addCallTo(WBTC_BTC, BLOCK, MIFACE, "decimals", { inputs: [], outputs: [8] });
      provider.addCallTo(BTC_USD, BLOCK, MIFACE, "latestRoundData", { inputs: [], outputs: [1n, 8_382_243_300_000n, 0n, 0n, 1n] });
      provider.addCallTo(BTC_USD, BLOCK, MIFACE, "decimals", { inputs: [], outputs: [8] });
      provider.addCallTo(USDC_FEED, BLOCK, MIFACE, "latestRoundData", { inputs: [], outputs: [1n, 99_984_334n, 0n, 0n, 1n] });
      provider.addCallTo(USDC_FEED, BLOCK, MIFACE, "decimals", { inputs: [], outputs: [8] });

      const tx = new TestTransactionEvent().setBlock(BLOCK).setTimestamp(NOW).addInvolvedAddresses(MORPHO_ORACLE);
      const findings = await provideHandleTransaction(morphoRegistry, clock, provider as any)(tx as any);
      const dev = findings.filter((f) => f.alertId.startsWith("PRICE-INTEGRITY-3"));
      expect(dev.length).toBe(1);
    });
  });

  describe("handleBlock (watch sweep)", () => {
    it("emits a WATCH finding for an idle market with deviation", async () => {
      const provider = new MockEthersProvider();
      const BLOCK = 200;
      provider.addCallTo(AAVE_ORACLE, BLOCK, IFACE, "getAssetPrice", { inputs: [USDC], outputs: [101_200_000n] });
      provider.addCallTo(USDC_FEED, BLOCK, IFACE, "latestRoundData", {
        inputs: [],
        outputs: [1n, 100_000_000n, 0n, BigInt(NOW - 5), 1n],
      });
      provider.addCallTo(USDC_FEED, BLOCK, IFACE, "decimals", { inputs: [], outputs: [8] });

      const block = new TestBlockEvent().setNumber(BLOCK).setTimestamp(NOW);
      const findings = await provideHandleBlock(registry, clock, provider as any)(block as any);
      const watch = findings.filter((f) => f.alertId === "PRICE-INTEGRITY-3-WATCH");
      expect(watch.length).toBe(1);
      expect(watch[0].severity).toBe(FindingSeverity.Medium);
    });

    it("returns [] on the watch sweep when all markets are healthy", async () => {
      const provider = new MockEthersProvider();
      const BLOCK = 200;
      provider.addCallTo(AAVE_ORACLE, BLOCK, IFACE, "getAssetPrice", { inputs: [USDC], outputs: [100_000_000n] });
      provider.addCallTo(USDC_FEED, BLOCK, IFACE, "latestRoundData", {
        inputs: [],
        outputs: [1n, 100_000_000n, 0n, BigInt(NOW - 5), 1n],
      });
      provider.addCallTo(USDC_FEED, BLOCK, IFACE, "decimals", { inputs: [], outputs: [8] });

      const block = new TestBlockEvent().setNumber(BLOCK).setTimestamp(NOW);
      const findings = await provideHandleBlock(registry, clock, provider as any)(block as any);
      expect(findings).toStrictEqual([]);
    });

    it("suppresses a repeat WATCH finding within the cooldown window", async () => {
      const provider = new MockEthersProvider();
      const handler = provideHandleBlock(registry, clock, provider as any);
      // The same breach present on consecutive blocks would otherwise alert
      // every block; only the first observation should be emitted.
      for (const B of [200, 201]) {
        provider.addCallTo(AAVE_ORACLE, B, IFACE, "getAssetPrice", { inputs: [USDC], outputs: [101_200_000n] });
        provider.addCallTo(USDC_FEED, B, IFACE, "latestRoundData", {
          inputs: [],
          outputs: [1n, 100_000_000n, 0n, BigInt(NOW - 5), 1n],
        });
        provider.addCallTo(USDC_FEED, B, IFACE, "decimals", { inputs: [], outputs: [8] });
      }

      const first = await handler(new TestBlockEvent().setNumber(200).setTimestamp(NOW) as any);
      const second = await handler(new TestBlockEvent().setNumber(201).setTimestamp(NOW) as any);

      expect(first.filter((f) => f.alertId === "PRICE-INTEGRITY-3-WATCH")).toHaveLength(1);
      expect(second.filter((f) => f.alertId === "PRICE-INTEGRITY-3-WATCH")).toHaveLength(0);
    });
  });

  describe("self-referential oracle falls back to a TWAP reference", () => {
    const POOL = "0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640";
    const ETH_FEED = "0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419";
    const WETH = "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2";
    // WETH per USDC -> integer tick for the USDC/WETH pool (dec0=6, dec1=18).
    const tickFor = (wethPerUsdc: number) =>
      Math.round(Math.log(wethPerUsdc / 1e-12) / Math.log(1.0001));

    const twapRegistry = buildRegistry({
      ...registryFile,
      twaps: {
        USDC: {
          pool: POOL,
          token0: USDC,
          token0Decimals: 6,
          token1: WETH,
          token1Decimals: 18,
          windowSeconds: 1800,
          quoteFeed: ETH_FEED,
          base: "token0",
        },
      },
    });

    const setupTwap = (provider: MockEthersProvider, BLOCK: number, wethPerUsdc: number) => {
      const tick = tickFor(wethPerUsdc);
      const tc0 = 34_000_000_000_000n;
      const tc1 = tc0 + BigInt(tick * 1800);
      provider.addCallTo(POOL, BLOCK, IFACE, "observe", {
        inputs: [[1800, 0]],
        outputs: [[tc0, tc1], [0n, 0n]],
      });
      provider.addCallTo(ETH_FEED, BLOCK, IFACE, "latestRoundData", {
        inputs: [],
        outputs: [1n, 250_000_000_000n, 0n, 0n, 1n],
      });
      provider.addCallTo(ETH_FEED, BLOCK, IFACE, "decimals", { inputs: [], outputs: [8] });
    };

    it("fires when the oracle (== the reference feed) is flat but the pool moved", async () => {
      const provider = new MockEthersProvider();
      const BLOCK = 800;
      // Aave's oracle returns the very Chainlink feed we would reference: flat $1.00.
      provider.addCallTo(AAVE_ORACLE, BLOCK, IFACE, "getAssetPrice", { inputs: [USDC], outputs: [100_000_000n] });
      // Independent USDC/WETH TWAP implies ~$0.88 at ETH = $2500.
      setupTwap(provider, BLOCK, 0.88 / 2500);

      const tx = new TestTransactionEvent().setBlock(BLOCK).setTimestamp(NOW).addInvolvedAddresses(AAVE_MARKET);
      const findings = await provideHandleTransaction(twapRegistry, clock, provider as any)(tx as any);
      const dev = findings.filter((f) => f.alertId === "PRICE-INTEGRITY-3");
      expect(dev.length).toBe(1);
      expect(Number(dev[0].metadata.deviationBps)).toBeGreaterThan(500);
    });

    it("does not fire when the TWAP agrees with the oracle", async () => {
      const provider = new MockEthersProvider();
      const BLOCK = 801;
      provider.addCallTo(AAVE_ORACLE, BLOCK, IFACE, "getAssetPrice", { inputs: [USDC], outputs: [100_000_000n] });
      setupTwap(provider, BLOCK, 1.0 / 2500);

      const tx = new TestTransactionEvent().setBlock(BLOCK).setTimestamp(NOW).addInvolvedAddresses(AAVE_MARKET);
      const findings = await provideHandleTransaction(twapRegistry, clock, provider as any)(tx as any);
      expect(findings.filter((f) => f.alertId === "PRICE-INTEGRITY-3")).toStrictEqual([]);
    });
  });
});
