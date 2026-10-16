/**
 * Diagnostic: identify the actors in a tx and reproduce the trace-link FP with
 * the bot's real logic, including the deviation that let PRICE-INTEGRITY-1 fire.
 *
 * Usage: node scratch/diagnose-tx.js <txHash>
 */
const { ethers } = require("forta-agent");
const RPC = process.env.SOAK_RPC || require("../forta.config.json").jsonRpcUrl;
const provider = new ethers.providers.JsonRpcProvider(RPC);

const { normalizeTraces, linkReads } = require("../dist/trace/traceGraph.js");
const { buildRegistry, thresholdBpsFor } = require("../dist/registry/types.js");
const { isBenignMutator, benignMutatorType } = require("../dist/lib/benign.js");
const { readSource } = require("../dist/oracles/reader.js");
const { deviationBps } = require("../dist/lib/math.js");
const reg = buildRegistry(require("../src/registry/markets.json"));

function shortName(code) {
  if (!code || code === "0x") return "EOA/no-code";
  return `contract code=${code.length} chars`;
}

async function main() {
  const txHash = process.argv[2];
  if (!txHash) throw new Error("usage: node scratch/diagnose-tx.js <txHash>");

  const tx = await provider.getTransaction(txHash);
  const txBlock = await provider.getBlock(tx.blockNumber);
  console.log(`tx.from = ${tx.from}`);
  console.log(`tx.to   = ${tx.to} (${shortName(await provider.getCode(tx.to))})`);
  console.log(`block   = ${tx.blockNumber}  ${new Date(txBlock.timestamp * 1000).toISOString()}`);

  const traces = await provider.send("trace_transaction", [txHash]).catch((e) => {
    console.error("trace_transaction failed:", e.message);
    return [];
  });
  console.log(`traces: ${traces.length}`);

  const edges = normalizeTraces(traces);
  const links = linkReads(edges, { sources: reg.sources, consumers: reg.consumers });
  console.log(`links: ${links.length}`);

  for (const l of links) {
    const me = edges[l.mutateIndex];
    const re = edges[l.readIndex];
    const benign = isBenignMutator(me.from);
    console.log(
      [
        `source=${l.source}`,
        `consumer=${l.consumer}`,
        `mutate idx=${l.mutateIndex}: from=${me.from} to=${me.to} sel=${me.selector} type=${me.callType} depth=${me.depth}` +
          (benign ? ` BENIGN(${benignMutatorType(me.from)})` : ""),
        `read  idx=${l.readIndex}: from=${re.from} to=${re.to} sel=${re.selector} type=${re.callType} depth=${re.depth}`,
        `  -> mutate is staticcall (cannot mutate state): ${me.isStaticRead}`,
        `  -> read nested inside mutate frame: ${re.traceAddress.length > me.traceAddress.length && me.traceAddress.every((v, i) => re.traceAddress[i] === v)}`,
        `  -> benign-allowlist would suppress (-1): ${benign}`,
      ].join("\n  ")
    );
  }

  // Reproduce the deviation the bot would have computed for this link.
  for (const l of links) {
    const market = reg.marketsByAddress.get(l.consumer);
    if (!market || market.length === 0) continue;
    const m = market[0];
    const symbol = m.assets[0];
    const asset = reg.assets[symbol];
    if (!asset) continue;
    const src = await readSource(provider, m, asset, tx.blockNumber);
    if (!src || src.issue) {
      console.log(`dev: ${m.name}/${symbol} source unavailable`);
      continue;
    }
    const twap = reg.twaps[symbol];
    let ref = null;
    if (twap) {
      const { readTwapReference } = require("../dist/oracles/twapReader.js");
      ref = await readTwapReference(provider, twap, tx.blockNumber);
    }
    if (!ref) {
      const { readReference } = require("../dist/oracles/reference.js");
      ref = await readReference(provider, asset, tx.blockNumber);
    }
    if (!ref) {
      console.log(`dev: ${m.name}/${symbol} reference unavailable`);
      continue;
    }
    const dev = deviationBps(
      { value: src.value, decimals: src.decimals },
      { value: ref.value, decimals: ref.decimals }
    );
    console.log(
      `dev: ${m.name}/${symbol} src=${src.value} ref=${ref.value} dev=${dev} bps thr=${thresholdBpsFor(asset)} bps` +
        `  (fires -1: ${dev !== null && Math.abs(dev) > thresholdBpsFor(asset)})`
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
