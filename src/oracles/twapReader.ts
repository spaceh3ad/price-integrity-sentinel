import { ethers } from "forta-agent";
import { MarketConfig } from "../registry/types";
import { SourceReading } from "./reader";
import { CallProvider } from "./reader";
import { geometricTick, twapUsdReference } from "./twap";

const OBSERVE_IFACE = new ethers.utils.Interface([
  "function observe(uint32[] secondsAgos) view returns (int56[] tickCumulatives, uint160[] secondsPerLiquidityCumulativeX128s)",
]);
const CHAINLINK_IFACE = new ethers.utils.Interface([
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
  "function decimals() view returns (uint8)",
]);

/**
 * Derive an independent USD reference for a market's base asset from a Uniswap
 * V3 TWAP, quoted through a Chainlink USD feed for the pair's other token.
 *
 * Used when a market's own oracle is the same Chainlink feed we would otherwise
 * use as reference (self-referential => degenerate comparison).
 *
 * Returns null when the market has no twap config or any read reverts.
 */
export async function readTwapReference(
  provider: CallProvider,
  market: MarketConfig,
  block: number
): Promise<SourceReading | null> {
  const twap = market.twap;
  if (!twap) return null;
  try {
    const observeRaw = await provider.call(
      {
        to: ethers.utils.getAddress(twap.pool),
        data: OBSERVE_IFACE.encodeFunctionData("observe", [[twap.windowSeconds, 0]]),
      },
      block
    );
    const [tickCumulatives] = OBSERVE_IFACE.decodeFunctionResult("observe", observeRaw);
    const tick = geometricTick(
      BigInt(tickCumulatives[1].toString()),
      BigInt(tickCumulatives[0].toString()),
      twap.windowSeconds
    );

    const quoteTo = ethers.utils.getAddress(twap.quoteFeed);
    const roundRaw = await provider.call(
      { to: quoteTo, data: CHAINLINK_IFACE.encodeFunctionData("latestRoundData", []) },
      block
    );
    const round = CHAINLINK_IFACE.decodeFunctionResult("latestRoundData", roundRaw);
    const quoteValue = BigInt(round.answer.toString());
    if (quoteValue <= 0n) return null;

    const decRaw = await provider.call(
      { to: quoteTo, data: CHAINLINK_IFACE.encodeFunctionData("decimals", []) },
      block
    );
    const [quoteDecimals] = CHAINLINK_IFACE.decodeFunctionResult("decimals", decRaw);

    return twapUsdReference({
      tick,
      token0Decimals: twap.token0Decimals,
      token1Decimals: twap.token1Decimals,
      quoteUsd: { value: quoteValue, decimals: Number(quoteDecimals) },
    });
  } catch {
    return null;
  }
}
