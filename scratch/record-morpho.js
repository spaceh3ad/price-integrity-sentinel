/**
 * Records a real Morpho Blue market fixture from mainnet (WBTC/USDC).
 * Captures price(), and the composed reference feeds. Output replays through the
 * precision harness (involved = the oracle).
 *
 * Usage: node scratch/record-morpho.js
 */
const { ethers } = require("ethers");
const fs = require("fs");
const path = require("path");

const RPC = "https://eth.drpc.org";
const provider = new ethers.providers.JsonRpcProvider(RPC);
const REG = require("../src/registry/markets.json");

const SIG = {
  price: "function price() view returns (uint256)",
  latestRoundData: "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
  decimals: "function decimals() view returns (uint8)",
};

async function recordCall(to, block, fn) {
  try {
    const c = new ethers.Contract(ethers.utils.getAddress(to), [SIG[fn]], provider);
    const v = await c[fn]({ blockTag: block });
    const outputs = (Array.isArray(v) ? Array.from(v) : [v]).map((x) => x.toString());
    return { to: ethers.utils.getAddress(to), block, signature: SIG[fn], inputs: [], outputs };
  } catch (e) {
    return null;
  }
}

async function main() {
  const m = REG.morphos[0];
  const block = await provider.getBlockNumber();
  const blk = await provider.getBlock(block);

  const calls = [
    await recordCall(m.oracle, block, "price"),
    await recordCall(m.collateralFeed, block, "latestRoundData"),
    await recordCall(m.collateralFeed, block, "decimals"),
    await recordCall(m.collateralQuoteFeed, block, "latestRoundData"),
    await recordCall(m.collateralQuoteFeed, block, "decimals"),
    await recordCall(m.loanFeed, block, "latestRoundData"),
    await recordCall(m.loanFeed, block, "decimals"),
  ].filter(Boolean);

  const fixture = {
    name: `${m.name} @ ${block}`,
    chainId: 1,
    block,
    timestamp: blk.timestamp,
    market: ethers.utils.getAddress(m.oracle),
    involved: [ethers.utils.getAddress(m.oracle)],
    calls,
    expect: [],
    note: "Real mainnet Morpho Blue oracle price() and composed Chainlink reference feeds.",
  };

  const dir = path.join(__dirname, "..", "test", "precision", "corpus", "benign");
  const file = path.join(dir, "morpho-wbtc-usdc.json");
  fs.writeFileSync(file, JSON.stringify(fixture, null, 2));
  console.log("wrote", file, "calls:", calls.length);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
