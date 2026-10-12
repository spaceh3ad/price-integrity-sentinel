import { ethers } from "forta-agent";
import { AssetConfig } from "../registry/types";
import { CallProvider, SourceReading } from "./reader";

const CHAINLINK_IFACE = new ethers.utils.Interface([
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
  "function decimals() view returns (uint8)",
]);

/**
 * Read the independent reference price (Chainlink aggregator) for `asset` at
 * `block`. Returns null when no feed is configured or the call reverts.
 */
export async function readReference(
  provider: CallProvider,
  asset: AssetConfig,
  block: number
): Promise<SourceReading | null> {
  if (!asset.referenceFeed) return null;
  try {
    const to = ethers.utils.getAddress(asset.referenceFeed);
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

    return {
      value: answer,
      decimals: Number(decimals),
      updatedAt: BigInt(round.updatedAt.toString()),
    };
  } catch {
    return null;
  }
}
