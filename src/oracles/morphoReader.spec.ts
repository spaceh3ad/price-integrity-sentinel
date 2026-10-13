import { ethers } from "forta-agent";
import { MockEthersProvider } from "forta-agent-tools/lib/test";
import { readMorphoSource, readMorphoReference } from "./morphoReader";
import { MorphoConfig } from "../registry/types";

const ORACLE = "0xDddd770BADd886dF3864029e4B377B5F6a2B6b83";
const WBTC_BTC = "0xfdFD9C85aD200c506Cf9e21F1FD8dd01932FBB23";
const BTC_USD = "0xF4030086522a5bEEa4988F8cA5B36dbC97BeE88c";
const USDC_USD = "0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6";
const BLOCK = 26_000_000;

const config: MorphoConfig = {
  name: "Morpho WBTC/USDC",
  marketId: "0x3a85e619751152991742810df6ec69ce473daef99e28a64ab2340d7b7ccfee49",
  morpho: "0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb",
  oracle: ORACLE,
  collateral: "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599",
  collateralDecimals: 8,
  collateralFeed: WBTC_BTC,
  collateralQuoteFeed: BTC_USD,
  loan: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
  loanDecimals: 6,
  loanFeed: USDC_USD,
  thresholdBps: 150,
};

const IFACE = new ethers.utils.Interface([
  "function price() view returns (uint256)",
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
  "function decimals() view returns (uint8)",
]);

describe("oracles/morphoReader", () => {
  let provider: MockEthersProvider;
  beforeEach(() => (provider = new MockEthersProvider()));

  describe("readMorphoSource", () => {
    it("decodes the oracle price into loan-per-collateral (loan decimals)", async () => {
      provider.addCallTo(ORACLE, BLOCK, IFACE, "price", {
        inputs: [],
        outputs: [837_138_030_644_745_505_830_943_475_604_888_261_795n],
      });
      const src = await readMorphoSource(provider as any, config, BLOCK);
      expect(src).not.toBeNull();
      expect(src!.decimals).toBe(6);
      expect(src!.value).toBe(83_713_803_064n); // ~83713.80 USDC/WBTC
    });

    it("returns null when price() reverts", async () => {
      expect(await readMorphoSource(provider as any, config, BLOCK)).toBeNull();
    });
  });

  describe("readMorphoReference", () => {
    it("composes collateral and loan feeds into collateral-in-loan", async () => {
      provider.addCallTo(WBTC_BTC, BLOCK, IFACE, "latestRoundData", { inputs: [], outputs: [1n, 99_854_759n, 0n, 0n, 1n] });
      provider.addCallTo(WBTC_BTC, BLOCK, IFACE, "decimals", { inputs: [], outputs: [8] });
      provider.addCallTo(BTC_USD, BLOCK, IFACE, "latestRoundData", { inputs: [], outputs: [1n, 8_382_243_300_000n, 0n, 0n, 1n] });
      provider.addCallTo(BTC_USD, BLOCK, IFACE, "decimals", { inputs: [], outputs: [8] });
      provider.addCallTo(USDC_USD, BLOCK, IFACE, "latestRoundData", { inputs: [], outputs: [1n, 99_984_334n, 0n, 0n, 1n] });
      provider.addCallTo(USDC_USD, BLOCK, IFACE, "decimals", { inputs: [], outputs: [8] });

      const ref = await readMorphoReference(provider as any, config, BLOCK);
      expect(ref).not.toBeNull();
      expect(ref!.decimals).toBe(6);
      // ~83713.80 USDC/WBTC, within a few bps of the oracle
      expect(ref!.value).toBeGreaterThan(83_700_000_000n);
      expect(ref!.value).toBeLessThan(83_730_000_000n);
    });

    it("returns null when a feed reverts", async () => {
      expect(await readMorphoReference(provider as any, config, BLOCK)).toBeNull();
    });
  });
});
