/**
 * Known-benign contract callers (routers / aggregators / settlement contracts).
 *
 * Defense-in-depth layer for PRICE-INTEGRITY-1. The primary fix lives in
 * `trace/traceGraph.ts`: a `staticcall` — or any call whose selector is a known
 * read-only price getter — can never mutate state, so it is not recorded as a
 * "mutation" in the first place. That layer is structural and needs no list.
 *
 * This list covers the residue: genuinely state-changing calls to a tracked
 * source made by public infra whose touching of pools/oracles is ordinary
 * market activity (rebalancing, debt swaps, DEX aggregation), plus any traces
 * where the provider omitted `callType` entirely. When the mutation's `from`
 * is one of these, PRICE-INTEGRITY-1 is suppressed. PRICE-INTEGRITY-2
 * (read-only reentrancy) is NOT affected: it has different semantics and is
 * evaluated before this filter.
 *
 * Every address below was verified against its explorer (blockscout verified
 * source / contract name) before shipping — never add an unverified address.
 * Pure module: no I/O, no chain. Extending coverage is a one-line addition.
 */

/** [address (lowercase), short classifier for alert metadata] */
const ENTRIES: ReadonlyArray<readonly [string, string]> = [
  // ParaSwap
  ["0xdef171fe48cf0115b1d80b88dc8eab59176fee57", "paraswap-augustus"],
  ["0xd7852e139a7097e119623de0751ae53a61efb442", "paraswap-debt-swap-adapter-v3-gho"],
  // 1inch
  ["0x1111111254eeb25477b68fb85ed929f73a960582", "1inch-aggregation-router-v5"],
  ["0x111111125421ca6dc452d289314280a0f8842a65", "1inch-aggregation-router-v6"],
  // 0x Exchange Proxy (verified source: ZeroEx.sol, 0x-monorepo)
  ["0xdef1c0ded9bec7f1a1670819833240f027b25eff", "0x-exchange-proxy"],
  // Uniswap
  ["0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45", "uniswap-swap-router-02"],
  ["0xef1c6e67703c7bd7107eed8303fbe6ec2554bf6b", "uniswap-universal-router"],
  // CoW Swap
  ["0x9008d19f58aabd9ed0d60971565aa8510560ab41", "cowswap-settlement"],
];

const BY_ADDRESS = new Map<string, string>(ENTRIES.map(([a, t]) => [a, t]));

/** True when `address` (lowercased) is a known benign router/aggregator. */
export function isBenignMutator(address: string): boolean {
  return BY_ADDRESS.has(address.toLowerCase());
}

/** Human classifier for `address`, or undefined when unknown. */
export function benignMutatorType(address: string): string | undefined {
  return BY_ADDRESS.get(address.toLowerCase());
}
