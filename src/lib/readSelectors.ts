/**
 * 4-byte selectors of known read-only price getters.
 *
 * A call to a tracked price source whose selector is one of these cannot be a
 * "mutation": they are `view` getters on every source we track (Aave/Spark
 * oracles, Chainlink aggregators, Morpho oracles, Uniswap V3 pools, Maker-style
 * OSMs). This matters because trace providers (including the Forta SDK) may
 * omit `callType`, in which case a plain `staticcall` from an aggregator and a
 * genuine state change are indistinguishable by call type alone. The selector
 * still tells them apart: nobody moves a price by calling `getAssetPrice`.
 *
 * Selectors are derived from the signatures at load time (keccak, no I/O), so
 * a signature typo cannot silently ship a wrong constant.
 *
 * Extending: add the signature of any *view* getter implemented by a tracked
 * source. Never add a state-changing signature — that would mask true positives.
 */
import { ethers } from "forta-agent";

const READ_SIGNATURES: readonly string[] = [
  // Aave / Spark oracle
  "getAssetPrice(address)",
  "getAssetsPrices(address[])",
  "getAssetSource(address)",
  "getAssetsSources(address[])",
  // Chainlink aggregator
  "latestRoundData()",
  "latestAnswer()",
  "latestRound()",
  "getRoundData(uint80)",
  "decimals()",
  // Morpho oracle / Euler-style quote oracles
  "price()",
  "getQuote(uint256,address,address)",
  // Uniswap V3 pool TWAP observation
  "observe(uint32[])",
  // Maker-style OSM
  "peek()",
  "read()",
];

const READ_SELECTORS = new Set<string>(READ_SIGNATURES.map((sig) => ethers.utils.id(sig).slice(0, 10)));

/** True when `selector` (4-byte hex) is a known read-only price getter. */
export function isReadOnlyPriceSelector(selector: string): boolean {
  return READ_SELECTORS.has(selector.toLowerCase());
}
