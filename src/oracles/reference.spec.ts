import { ethers } from "forta-agent";
import { MockEthersProvider } from "forta-agent-tools/lib/test";
import { readReference } from "./reference";
import { AssetConfig } from "../registry/types";

const FEED = "0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6";
const USDC: AssetConfig = {
  symbol: "USDC",
  address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
  decimals: 8,
  tier: "stable",
  referenceFeed: FEED,
};
const BLOCK = 26_000_000;

const IFACE = new ethers.utils.Interface([
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
  "function decimals() view returns (uint8)",
]);

describe("oracles/reference", () => {
  let provider: MockEthersProvider;
  beforeEach(() => {
    provider = new MockEthersProvider();
  });

  it("reads a Chainlink round and its decimals", async () => {
    provider.addCallTo(FEED, BLOCK, IFACE, "latestRoundData", {
      inputs: [],
      outputs: [1n, 99_984_334n, 1_791_805_192n, 1_791_805_211n, 1n],
    });
    provider.addCallTo(FEED, BLOCK, IFACE, "decimals", { inputs: [], outputs: [8] });

    const ref = await readReference(provider as any, USDC, BLOCK);
    expect(ref!.value).toBe(99_984_334n);
    expect(ref!.decimals).toBe(8);
    expect(ref!.updatedAt).toBe(1_791_805_211n);
  });

  it("returns null when the asset has no reference feed", async () => {
    expect(await readReference(provider as any, { ...USDC, referenceFeed: undefined }, BLOCK)).toBeNull();
  });

  it("returns null when the feed call reverts", async () => {
    expect(await readReference(provider as any, USDC, BLOCK)).toBeNull();
  });

  it("returns null for a non-positive answer", async () => {
    provider.addCallTo(FEED, BLOCK, IFACE, "latestRoundData", {
      inputs: [],
      outputs: [1n, 0n, 0n, 1_791_805_211n, 1n],
    });
    provider.addCallTo(FEED, BLOCK, IFACE, "decimals", { inputs: [], outputs: [8] });
    expect(await readReference(provider as any, USDC, BLOCK)).toBeNull();
  });
});
