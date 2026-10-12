import { ethers } from "forta-agent";
import { MockEthersProvider } from "forta-agent-tools/lib/test";
import { readTwapReference } from "./twapReader";
import { MarketConfig } from "../registry/types";

const POOL = "0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640";
const ETH_FEED = "0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419";
const USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const BLOCK = 26_177_000;

const market: MarketConfig = {
  name: "Compound V3 USDC",
  protocol: "compound-v3",
  marketKind: "compound-v3",
  address: "0xc3d688B66703497DAA19211EEdff47f25384cdc3",
  oracleAddress: "0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6",
  assets: ["USDC"],
  twap: {
    pool: POOL,
    token0: USDC,
    token0Decimals: 6,
    token1: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
    token1Decimals: 18,
    windowSeconds: 1800,
    quoteFeed: ETH_FEED,
  },
};

const IFACE = new ethers.utils.Interface([
  "function observe(uint32[] secondsAgos) view returns (int56[] tickCumulatives, uint160[] secondsPerLiquidityCumulativeX128s)",
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
  "function decimals() view returns (uint8)",
]);

describe("oracles/twapReader", () => {
  let provider: MockEthersProvider;
  beforeEach(() => (provider = new MockEthersProvider()));

  it("computes a USD reference from observe() + the quote feed", async () => {
    // cumulative grew by exactly 197965 * 1800 over the window
    const tc0 = 34_000_000_000_000n;
    const tc1 = tc0 + BigInt(197965 * 1800);
    provider.addCallTo(POOL, BLOCK, IFACE, "observe", {
      inputs: [[1800, 0]],
      outputs: [[tc0, tc1], [0n, 0n]],
    });
    provider.addCallTo(ETH_FEED, BLOCK, IFACE, "latestRoundData", {
      inputs: [],
      outputs: [1n, 253_000_000_000n, 0n, 0n, 1n],
    });
    provider.addCallTo(ETH_FEED, BLOCK, IFACE, "decimals", { inputs: [], outputs: [8] });

    const ref = await readTwapReference(provider as any, market, BLOCK);
    expect(ref).not.toBeNull();
    expect(ref!.decimals).toBe(8);
    // ~1.00 USD per USDC
    expect(ref!.value).toBeGreaterThan(95_000_000n);
    expect(ref!.value).toBeLessThan(105_000_000n);
  });

  it("returns null when the market has no twap config", async () => {
    expect(await readTwapReference(provider as any, { ...market, twap: undefined }, BLOCK)).toBeNull();
  });

  it("returns null when observe reverts", async () => {
    expect(await readTwapReference(provider as any, market, BLOCK)).toBeNull();
  });
});
