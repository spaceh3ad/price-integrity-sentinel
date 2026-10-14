import { ethers } from "forta-agent";
import { MockEthersProvider } from "forta-agent-tools/lib/test";
import { readTwapReference } from "./twapReader";
import { TwapConfig } from "../registry/types";

const POOL = "0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640";
const USDT_POOL = "0x11b815efB8f581194ae79006d24E0d814B7697F6";
const ETH_FEED = "0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419";
const USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const USDT = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
const WETH = "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2";
const BLOCK = 26_177_000;

const usdcTwap: TwapConfig = {
  pool: POOL,
  token0: USDC,
  token0Decimals: 6,
  token1: WETH,
  token1Decimals: 18,
  windowSeconds: 1800,
  quoteFeed: ETH_FEED,
  base: "token0",
};

const usdtTwap: TwapConfig = {
  pool: USDT_POOL,
  token0: WETH,
  token0Decimals: 18,
  token1: USDT,
  token1Decimals: 6,
  windowSeconds: 1800,
  quoteFeed: ETH_FEED,
  base: "token1",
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

    const ref = await readTwapReference(provider as any, usdcTwap, BLOCK);
    expect(ref).not.toBeNull();
    expect(ref!.decimals).toBe(8);
    // ~1.00 USD per USDC
    expect(ref!.value).toBeGreaterThan(95_000_000n);
    expect(ref!.value).toBeLessThan(105_000_000n);
  });

  it("inverts the pair when the base asset is token1 (USDT/WETH)", async () => {
    // USDT/WETH pool: token0 = WETH, token1 = USDT. tick ~ -198070 gives
    // ~2500 USDT per WETH => ~1.00 USD per USDT once inverted and quoted via ETH.
    const tick = -198070;
    const tc0 = 34_000_000_000_000n;
    const tc1 = tc0 + BigInt(tick * 1800);
    provider.addCallTo(USDT_POOL, BLOCK, IFACE, "observe", {
      inputs: [[1800, 0]],
      outputs: [[tc0, tc1], [0n, 0n]],
    });
    provider.addCallTo(ETH_FEED, BLOCK, IFACE, "latestRoundData", {
      inputs: [],
      outputs: [1n, 250_000_000_000n, 0n, 0n, 1n],
    });
    provider.addCallTo(ETH_FEED, BLOCK, IFACE, "decimals", { inputs: [], outputs: [8] });

    const ref = await readTwapReference(provider as any, usdtTwap, BLOCK);
    expect(ref).not.toBeNull();
    expect(ref!.value).toBeGreaterThan(95_000_000n);
    expect(ref!.value).toBeLessThan(105_000_000n);
  });

  it("returns null when observe reverts", async () => {
    expect(await readTwapReference(provider as any, usdcTwap, BLOCK)).toBeNull();
  });

  it("returns null when the quote feed answer is non-positive", async () => {
    const tc0 = 34_000_000_000_000n;
    const tc1 = tc0 + BigInt(197965 * 1800);
    provider.addCallTo(POOL, BLOCK, IFACE, "observe", {
      inputs: [[1800, 0]],
      outputs: [[tc0, tc1], [0n, 0n]],
    });
    provider.addCallTo(ETH_FEED, BLOCK, IFACE, "latestRoundData", {
      inputs: [],
      outputs: [1n, 0n, 0n, 0n, 1n],
    });
    expect(await readTwapReference(provider as any, usdcTwap, BLOCK)).toBeNull();
  });
});
