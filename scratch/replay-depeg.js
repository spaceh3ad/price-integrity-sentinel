/**
 * Historical depeg replay: run the bot's real detection logic (the exact
 * source/reference readers + evaluateDeviation / TWAP fallback) at historical
 * mainnet blocks, to see what the bot WOULD have emitted.
 *
 * Usage: node scratch/replay-depeg.js
 */
const { ethers } = require("forta-agent");
const { buildRegistry } = require("../dist/registry/types.js");
const { readSource } = require("../dist/oracles/reader.js");
const { readReference } = require("../dist/oracles/reference.js");
const { readTwapReference } = require("../dist/oracles/twapReader.js");
const { readVaultState } = require("../dist/oracles/vaultReader.js");
const { sharePrice } = require("../dist/lib/vaultMath.js");
const { readMorphoSource, readMorphoReference } = require("../dist/oracles/morphoReader.js");
const { deviationBps } = require("../dist/lib/math.js");
const { thresholdBpsFor } = require("../dist/registry/types.js");

const provider = new ethers.providers.JsonRpcProvider("https://eth.drpc.org");
const reg = buildRegistry(require("../src/registry/markets.json"));

// SVB / USDC depeg window (2023-03-10 .. 2023-03-13).
const BLOCKS = [16790000, 16796000, 16800000, 16802000, 16804000, 16806000, 16810000];

async function marketFindings(block) {
  const rows = [];
  for (const market of reg.markets) {
    for (const symbol of market.assets) {
      const asset = reg.assets[symbol];
      if (!asset) continue;
      const src = await readSource(provider, market, asset, block);
      if (!src) continue;
      const twapCfg = reg.twaps[symbol];
      const twap = twapCfg ? await readTwapReference(provider, twapCfg, block) : null;
      const ref = twap ?? (await readReference(provider, asset, block));
      if (!ref) { rows.push({ market: market.name, asset: symbol, note: "no reference" }); continue; }
      const dev = deviationBps(src, ref);
      const thr = thresholdBpsFor(asset);
      rows.push({
        market: market.name,
        asset: symbol,
        source: src.value.toString(),
        reference: ref.value.toString(),
        refKind: twap ? "twap" : "chainlink",
        devBps: dev,
        threshold: thr,
        fires: dev !== null && Math.abs(dev) > thr,
      });
    }
  }
  return rows;
}

async function vaultRows(block) {
  const rows = [];
  for (const v of reg.vaults) {
    const s = await readVaultState(provider, v, block);
    if (!s) continue;
    const sp = sharePrice(s.totalAssets, s.totalSupply, v.assetDecimals, v.shareDecimals);
    rows.push({ vault: v.name, sharePrice: sp ? sp.value.toString() : "n/a" });
  }
  return rows;
}

async function main() {
  for (const block of BLOCKS) {
    console.log(`\n===== block ${block} =====`);
    const rows = await marketFindings(block);
    for (const r of rows) {
      if (r.note) { console.log(`  ${r.market} ${r.asset}: ${r.note}`); continue; }
      const flag = r.fires ? "  <-- FIRES" : "";
      console.log(
        `  ${r.market.padEnd(24)} ${r.asset.padEnd(5)} src=${r.source.padStart(14)} ref=${r.reference.padStart(14)} (${r.refKind.padEnd(9)}) dev=${String(r.devBps).padStart(7)}bps thr=${r.threshold}${flag}`
      );
    }
    const vr = await vaultRows(block);
    for (const v of vr) console.log(`  [vault] ${v.vault.padEnd(24)} sharePrice=${v.sharePrice}`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
