import { ethers } from "forta-agent";
import { CallProvider, SourceReading } from "./reader";
import { MorphoConfig } from "../registry/types";
import { PriceReading } from "../lib/math";
import { morphoSourcePrice, composeUsd, collateralInLoanUsd } from "../lib/morphoMath";

const MORPHO_ORACLE_IFACE = new ethers.utils.Interface(["function price() view returns (uint256)"]);
const CHAINLINK_IFACE = new ethers.utils.Interface([
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
  "function decimals() view returns (uint8)",
]);

/** Read a Chainlink feed round; null on revert or non-positive answer. */
async function readFeed(
  provider: CallProvider,
  feed: string,
  block: number
): Promise<PriceReading | null> {
  try {
    const to = ethers.utils.getAddress(feed);
    const roundRaw = await provider.call(
      { to, data: CHAINLINK_IFACE.encodeFunctionData("latestRoundData", []) },
      block
    );
    const round = CHAINLINK_IFACE.decodeFunctionResult("latestRoundData", roundRaw);
    const answer = BigInt(round.answer.toString());
    if (answer <= 0n) return null;
    const decRaw = await provider.call(
      { to, data: CHAINLINK_IFACE.encodeFunctionData("decimals", []) },
      block
    );
    const [decimals] = CHAINLINK_IFACE.decodeFunctionResult("decimals", decRaw);
    return { value: answer, decimals: Number(decimals) };
  } catch {
    return null;
  }
}

/**
 * Read a Morpho market's own oracle price (collateral-per-loan) via `price()`.
 * Fail-closed.
 */
export async function readMorphoSource(
  provider: CallProvider,
  config: MorphoConfig,
  block: number
): Promise<SourceReading | null> {
  try {
    const to = ethers.utils.getAddress(config.oracle);
    const raw = await provider.call(
      { to, data: MORPHO_ORACLE_IFACE.encodeFunctionData("price", []) },
      block
    );
    const [value] = MORPHO_ORACLE_IFACE.decodeFunctionResult("price", raw);
    const decoded = morphoSourcePrice(
      BigInt(value.toString()),
      config.collateralDecimals,
      config.loanDecimals
    );
    return { value: decoded.value, decimals: decoded.decimals, updatedAt: null };
  } catch {
    return null;
  }
}

/**
 * Compute an independent reference for a Morpho market in the same units as its
 * oracle (collateral-per-loan): compose the collateral's USD price from its
 * Chainlink feed(s) and divide by the loan's USD price.
 */
export async function readMorphoReference(
  provider: CallProvider,
  config: MorphoConfig,
  block: number
): Promise<SourceReading | null> {
  const base = await readFeed(provider, config.collateralFeed, block);
  if (base === null) return null;
  const quote = config.collateralQuoteFeed
    ? await readFeed(provider, config.collateralQuoteFeed, block)
    : null;
  if (config.collateralQuoteFeed && quote === null) return null;

  const collateralUsd = composeUsd(base, quote);
  const loanUsd = await readFeed(provider, config.loanFeed, block);
  if (loanUsd === null) return null;

  const ref = collateralInLoanUsd(collateralUsd, loanUsd, config.loanDecimals);
  return { value: ref.value, decimals: ref.decimals, updatedAt: null };
}
