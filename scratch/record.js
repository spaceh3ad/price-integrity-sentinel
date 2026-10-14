/**
 * Records precision fixtures from mainnet: for a given block, captures the exact
 * oracle/reference call results for every tracked market+asset, plus the tx
 * context. Output feeds test/precision (deterministic, no RPC at test time).
 *
 * Usage: node scratch/record.js <block> <marketAddress> <outName>
 */
const { ethers } = require("ethers");
const fs = require("fs");
const path = require("path");

const RPC = "https://eth.drpc.org";
const provider = new ethers.providers.JsonRpcProvider(RPC);

const REG = require("../src/registry/markets.json");
const UOA = "0x0000000000000000000000000000000000000348";

const SIG = {
  getAssetPrice: "function getAssetPrice(address asset) view returns (uint256)",
  baseToken: "function baseToken() view returns (address)",
  latestRoundData: "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
  decimals: "function decimals() view returns (uint8)",
  getQuote: "function getQuote(uint256 inAmount, address base, address quote) view returns (uint256)",
  observe: "function observe(uint32[] secondsAgos) view returns (int56[] tickCumulatives, uint160[] secondsPerLiquidityCumulativeX128s)",
};

const IFACE = new ethers.utils.Interface(Object.values(SIG));

async function recordCall(to, block, fn, args) {
  try {
    const c = new ethers.Contract(ethers.utils.getAddress(to), [SIG[fn]], provider);
    const v = await c[fn](...args, { blockTag: block });
    const outputs = (Array.isArray(v) ? Array.from(v) : [v]).map(serializeArg);
    return { to: ethers.utils.getAddress(to), block, signature: SIG[fn], inputs: args.map(serializeArg), outputs };
  } catch (e) {
    return null;
  }
}

/** Serialize a value, preserving (possibly nested) arrays so fixtures replay exactly. */
function serializeArg(v) {
  if (Array.isArray(v)) return v.map(serializeArg);
  return v.toString();
}

async function main() {
  const [blockStr, marketAddr, outName] = process.argv.slice(2);
  const block = parseInt(blockStr, 10);
  const blk = await provider.getBlock(block);
  const market = REG.markets.find((m) => m.address.toLowerCase() === marketAddr.toLowerCase());
  if (!market) throw new Error("market not found in registry: " + marketAddr);

  const calls = [];
  for (const symbol of market.assets) {
    const asset = REG.assets[symbol];
    // market oracle read
    if (market.marketKind === "aave-like") {
      calls.push(await recordCall(market.oracleAddress, block, "getAssetPrice", [asset.address]));
    } else if (market.marketKind === "compound-v3") {
      calls.push(await recordCall(market.address, block, "baseToken", []));
      calls.push(await recordCall(market.oracleAddress, block, "latestRoundData", []));
      calls.push(await recordCall(market.oracleAddress, block, "decimals", []));
    } else if (market.marketKind === "euler-v2") {
      calls.push(await recordCall(market.oracleAddress, block, "getQuote", [10n ** BigInt(asset.decimals), asset.address, UOA]));
    }
    // reference read
    if (asset.referenceFeed) {
      calls.push(await recordCall(asset.referenceFeed, block, "latestRoundData", []));
      calls.push(await recordCall(asset.referenceFeed, block, "decimals", []));
    }
    // independent TWAP reference (per-asset)
    const twap = REG.twaps?.[symbol];
    if (twap) {
      calls.push(await recordCall(twap.pool, block, "observe", [[twap.windowSeconds, 0]]));
      calls.push(await recordCall(twap.quoteFeed, block, "latestRoundData", []));
      calls.push(await recordCall(twap.quoteFeed, block, "decimals", []));
    }
  }

  const fixture = {
    name: `${market.name} @ ${block}`,
    chainId: 1,
    block,
    timestamp: blk.timestamp,
    market: ethers.utils.getAddress(market.address),
    involved: [ethers.utils.getAddress(market.address)],
    calls: calls.filter(Boolean),
    expect: [],
  };

  const dir = path.join(__dirname, "..", "test", "precision", "corpus", "benign");
  const file = path.join(dir, outName + ".json");
  fs.writeFileSync(file, JSON.stringify(fixture, null, 2));
  console.log("wrote", file, "calls:", fixture.calls.length);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
