import { ethers } from "forta-agent";
import { MockEthersProvider } from "forta-agent-tools/lib/test";
import { readSource } from "./reader";
import { AssetConfig, MarketConfig } from "../registry/types";

const USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const WETH = "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2";
const UOA = "0x0000000000000000000000000000000000000348";

const USDC_ASSET: AssetConfig = { symbol: "USDC", address: USDC, decimals: 6, tier: "stable" };
const WETH_ASSET: AssetConfig = { symbol: "WETH", address: WETH, decimals: 18, tier: "volatile" };

const BLOCK = 26_000_000;
const ORACLE = "0x54586bE62E3c3580375aE3723C145253060Ca0C2";
const FEED = "0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6";
const COMET = "0xc3d688B66703497DAA19211EEdff47f25384cdc3";

const IFACE = new ethers.utils.Interface([
  "function getAssetPrice(address asset) view returns (uint256)",
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
  "function decimals() view returns (uint8)",
  "function baseToken() view returns (address)",
  "function getQuote(uint256 inAmount, address base, address quote) view returns (uint256)",
]);

describe("oracles/reader", () => {
  let provider: MockEthersProvider;
  beforeEach(() => {
    provider = new MockEthersProvider();
  });

  describe("aave-like", () => {
    const market: MarketConfig = {
      name: "Aave V3 Pool",
      protocol: "aave-v3",
      marketKind: "aave-like",
      address: "0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2",
      oracleAddress: ORACLE,
      assets: ["USDC"],
    };

    it("reads getAssetPrice and marks it as 8-decimal USD", async () => {
      provider.addCallTo(ORACLE, BLOCK, IFACE, "getAssetPrice", {
        inputs: [USDC],
        outputs: [99_985_982n],
      });
      const reading = await readSource(provider as any, market, USDC_ASSET, BLOCK);
      expect(reading).not.toBeNull();
      expect(reading!.value).toBe(99_985_982n);
      expect(reading!.decimals).toBe(8);
      expect(reading!.updatedAt).toBeNull();
    });

    it("returns null when the oracle call reverts", async () => {
      const reading = await readSource(provider as any, market, USDC_ASSET, BLOCK);
      expect(reading).toBeNull();
    });
  });

  describe("compound-v3", () => {
    const market: MarketConfig = {
      name: "Compound V3 USDC",
      protocol: "compound-v3",
      marketKind: "compound-v3",
      address: COMET,
      oracleAddress: FEED,
      assets: ["USDC"],
    };

    it("reads the base feed round and its stability/decimals", async () => {
      provider.addCallTo(COMET, BLOCK, IFACE, "baseToken", { inputs: [], outputs: [USDC] });
      provider.addCallTo(FEED, BLOCK, IFACE, "latestRoundData", {
        inputs: [],
        outputs: [1n, 99_984_334n, 1_791_805_192n, 1_791_805_211n, 1n],
      });
      provider.addCallTo(FEED, BLOCK, IFACE, "decimals", { inputs: [], outputs: [8] });

      const reading = await readSource(provider as any, market, USDC_ASSET, BLOCK);
      expect(reading!.value).toBe(99_984_334n);
      expect(reading!.decimals).toBe(8);
      expect(reading!.updatedAt).toBe(1_791_805_211n);
    });

    it("returns null when the requested asset is not the market base token", async () => {
      provider.addCallTo(COMET, BLOCK, IFACE, "baseToken", { inputs: [], outputs: [USDC] });
      const reading = await readSource(provider as any, market, WETH_ASSET, BLOCK);
      expect(reading).toBeNull();
    });

    it("flags a non-positive feed answer instead of silently dropping it", async () => {
      provider.addCallTo(COMET, BLOCK, IFACE, "baseToken", { inputs: [], outputs: [USDC] });
      provider.addCallTo(FEED, BLOCK, IFACE, "latestRoundData", {
        inputs: [],
        outputs: [1n, 0n, 1_791_805_192n, 1_791_805_211n, 1n],
      });
      provider.addCallTo(FEED, BLOCK, IFACE, "decimals", { inputs: [], outputs: [8] });

      const reading = await readSource(provider as any, market, USDC_ASSET, BLOCK);
      expect(reading).not.toBeNull();
      expect(reading!.issue).toBe("non-positive-answer");
      expect(reading!.value).toBe(0n);
    });
  });

  describe("euler-v2", () => {
    const market: MarketConfig = {
      name: "Euler v2 USDC eVault",
      protocol: "euler-v2",
      marketKind: "euler-v2",
      address: "0x797DD80692c3b2dAdabCe8e30C07fDE5307D48a9",
      oracleAddress: "0x83B3b76873D36A28440cF53371dF404c42497136",
      assets: ["USDC"],
    };

    it("quotes one unit into the unit-of-account (18 decimals)", async () => {
      provider.addCallTo(market.oracleAddress, BLOCK, IFACE, "getQuote", {
        inputs: [1_000_000n, USDC, UOA],
        outputs: [999_843_340_000_000_000n],
      });
      const reading = await readSource(provider as any, market, USDC_ASSET, BLOCK);
      expect(reading!.value).toBe(999_843_340_000_000_000n);
      expect(reading!.decimals).toBe(18);
      expect(reading!.updatedAt).toBeNull();
    });
  });

  describe("morpho-blue", () => {
    it("is not implemented in v1 and returns null", async () => {
      const market: MarketConfig = {
        name: "Morpho Blue",
        protocol: "morpho-blue",
        marketKind: "morpho-blue",
        address: "0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb",
        oracleAddress: "0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb",
        assets: [],
      };
      expect(await readSource(provider as any, market, USDC_ASSET, BLOCK)).toBeNull();
    });
  });
});
