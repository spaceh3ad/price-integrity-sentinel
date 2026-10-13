/**
 * Soak test: run the REAL agent handlers over a range of live mainnet blocks and
 * report the alert rate, per-alert-id breakdown, and any errors. This mirrors the
 * Forta CLI's own block/transaction event construction (same builders, same
 * logs + trace fetching) so the production code path is exercised faithfully.
 *
 * It does NOT use the Forta CLI runner (whose per-block output is hard to
 * aggregate); it calls the exported handlers directly with events built the
 * same way the CLI builds them.
 *
 * Usage:
 *   node scratch/soak.js [numBlocks] [startBlock]
 *     numBlocks  how many consecutive blocks to scan (default 30)
 *     startBlock start height (default head - numBlocks)
 *   env SOAK_RPC to override the RPC (default the forta.config.json RPC)
 */
const path = require("path");
const { ethers } = require("forta-agent");
const cliUtils = require("forta-agent/dist/cli/utils");
const agent = require("../dist/agent.js").default;
const registry = require("../src/registry/markets.json");

const RPC = process.env.SOAK_RPC || require("../forta.config.json").jsonRpcUrl;
const provider = new ethers.providers.JsonRpcProvider(RPC);

const NUM = parseInt(process.argv[2] || "30", 10);
const START_ARG = process.argv[3] ? parseInt(process.argv[3], 10) : null;
const CHAIN_ID = 1;

// The addresses we track. A block is still fully scanned; this set only lets us
// report "relevant" txs and short-circuit obviously irrelevant ones cheaply.
const INTERESTING = new Set();
for (const m of registry.markets) {
  INTERESTING.add(m.address.toLowerCase());
  INTERESTING.add(m.oracleAddress.toLowerCase());
  if (m.twap) INTERESTING.add(m.twap.pool.toLowerCase());
}
for (const v of registry.vaults || []) INTERESTING.add(v.address.toLowerCase());
for (const mo of registry.morphos || []) {
  INTERESTING.add(mo.oracle.toLowerCase());
  INTERESTING.add(mo.collateral.toLowerCase());
  INTERESTING.add(mo.loan.toLowerCase());
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchLogs(blockNumber) {
  try {
    return await provider.getLogs({ fromBlock: blockNumber, toBlock: blockNumber });
  } catch {
    return [];
  }
}

async function fetchTraces(blockNumber) {
  try {
    const traces = await provider.send("trace_block", ["0x" + blockNumber.toString(16)]);
    return Array.isArray(traces) ? traces : [];
  } catch {
    return [];
  }
}

async function scanBlock(blockNumber) {
  const findings = [];
  const block = await provider.getBlockWithTransactions(blockNumber);
  if (!block) return { findings, relevant: 0 };

  const blockEvent = cliUtils.createBlockEvent(block, CHAIN_ID);
  findings.push(...(await agent.handleBlock(blockEvent)));

  const [logs, traces] = await Promise.all([fetchLogs(blockNumber), fetchTraces(blockNumber)]);
  const logByTx = {};
  for (const l of logs) {
    if (!l.transactionHash) continue;
    (logByTx[l.transactionHash.toLowerCase()] ||= []).push(l);
  }
  const traceByTx = {};
  for (const t of traces) {
    if (!t.transactionHash) continue;
    (traceByTx[t.transactionHash.toLowerCase()] ||= []).push(t);
  }

  let relevant = 0;
  for (const tx of block.transactions) {
    const to = (tx.to || "").toLowerCase();
    const from = (tx.from || "").toLowerCase();
    const touches = INTERESTING.has(to) || INTERESTING.has(from);
    if (touches) relevant++;
    // Run the transaction handler ONLY on txs touching something we track.
    // Irrelevant txs cost an RPC round-trip and can never produce a finding,
    // so skipping them keeps the soak feasible on a public RPC.
    if (!touches) continue;
    try {
      const txEvent = cliUtils.createTransactionEvent(
        tx,
        block,
        CHAIN_ID,
        traceByTx[tx.hash.toLowerCase()] || [],
        logByTx[tx.hash.toLowerCase()] || []
      );
      findings.push(...(await agent.handleTransaction(txEvent)));
    } catch (e) {
      findings.push({ __error: e.message });
    }
  }
  return { findings, relevant };
}

async function main() {
  const head = await provider.getBlockNumber();
  const start = START_ARG ?? head - NUM + 1;
  const end = start + NUM - 1;

  const byId = {};
  const bySeverity = {};
  const samples = [];
  let errors = 0;
  let totalFindings = 0;
  let totalRelevant = 0;
  let tracesAvailable = false;

  console.log(`Soaking blocks ${start}..${end} via ${RPC}`);
  for (let n = start; n <= end; n++) {
    try {
      const { findings, relevant } = await scanBlock(n);
      totalRelevant += relevant;
      for (const f of findings) {
        if (f.__error) { errors++; continue; }
        totalFindings++;
        byId[f.alertId] = (byId[f.alertId] || 0) + 1;
        bySeverity[f.severity] = (bySeverity[f.severity] || 0) + 1;
        if (f.alertId === "PRICE-INTEGRITY-1" || f.alertId === "PRICE-INTEGRITY-2") tracesAvailable = true;
        if (samples.length < 25) samples.push({ block: n, id: f.alertId, reason: f.metadata?.reason, name: f.name });
      }
      if (n % 10 === 0) console.log(`  ...block ${n} (${totalFindings} findings)`);
    } catch (e) {
      errors++;
      console.error(`block ${n} ERROR: ${e.message}`);
    }
    await sleep(0);
  }

  console.log("\n===== SOAK SUMMARY =====");
  console.log(`blocks scanned:      ${NUM}`);
  console.log(`relevant txs:        ${totalRelevant}`);
  console.log(`total findings:      ${totalFindings}`);
  console.log(`errors:              ${errors}`);
  console.log(`findings per block:  ${(totalFindings / NUM).toFixed(3)}`);
  console.log(`trace alerts seen:   ${tracesAvailable}`);
  console.log(`by alertId:`, JSON.stringify(byId, null, 2));
  console.log(`by severity:`, JSON.stringify(bySeverity, null, 2));
  if (samples.length) {
    console.log(`samples:`);
    for (const s of samples) console.log(`  block ${s.block} ${s.id} reason=${s.reason} (${s.name})`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
