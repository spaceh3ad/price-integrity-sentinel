import { ethers } from "forta-agent";
import { AssetConfig, MarketConfig } from "../registry/types";

/** A structurally invalid oracle answer (as opposed to merely stale). */
export type OracleSanityIssue = "non-positive-answer";

/** A price value read from a market's own oracle, with optional freshness. */
export interface SourceReading {
  value: bigint;
  decimals: number;
  /** Unix seconds; null when the oracle type does not expose freshness. */
  updatedAt: bigint | null;
  /**
   * Set when the oracle returned a value that is invalid on its face (e.g. a
   * non-positive price), rather than the read merely reverting. Consumers should
   * surface this instead of treating the value as a normal price.
   */
  issue?: OracleSanityIssue;
}

/** Minimal provider surface we depend on (compatible with ethers Provider). */
export interface CallProvider {
  call(tx: { to: string; data: string }, blockTag: number | string): Promise<string>;
}

const AAVE_ORACLE_IFACE = new ethers.utils.Interface([
  "function getAssetPrice(address asset) view returns (uint256)",
]);
const COMPOUND_COMET_IFACE = new ethers.utils.Interface([
  "function baseToken() view returns (address)",
]);
const CHAINLINK_IFACE = new ethers.utils.Interface([
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
  "function decimals() view returns (uint8)",
]);
const EULER_ORACLE_IFACE = new ethers.utils.Interface([
  "function getQuote(uint256 inAmount, address base, address quote) view returns (uint256)",
]);

/** Euler's constant unit-of-account address (represents "USD" in 18 decimals). */
export const EULER_UNIT_OF_ACCOUNT = "0x0000000000000000000000000000000000000348";

/** Market oracles report in 8-decimal USD terms on mainnet. */
const USD_DECIMALS = 8;
const EULER_DECIMALS = 18;

/**
 * Read the price that `market`'s oracle reports for `asset` at `block`, via the
 * provider. Returns null when the adapter is unavailable for the market kind or
 * the call reverts (fail-closed: never throw into the handler).
 */
export async function readSource(
  provider: CallProvider,
  market: MarketConfig,
  asset: AssetConfig,
  block: number
): Promise<SourceReading | null> {
  try {
    switch (market.marketKind) {
      case "aave-like":
        return await readAaveLike(provider, market, asset, block);
      case "compound-v3":
        return await readCompound(provider, market, asset, block);
      case "euler-v2":
        return await readEuler(provider, market, asset, block);
      case "morpho-blue":
      default:
        return null;
    }
  } catch {
    return null;
  }
}

async function readAaveLike(
  provider: CallProvider,
  market: MarketConfig,
  asset: AssetConfig,
  block: number
): Promise<SourceReading | null> {
  const data = AAVE_ORACLE_IFACE.encodeFunctionData("getAssetPrice", [asset.address]);
  const raw = await provider.call({ to: ethers.utils.getAddress(market.oracleAddress), data }, block);
  const [value] = AAVE_ORACLE_IFACE.decodeFunctionResult("getAssetPrice", raw);
  const reading: SourceReading = { value: BigInt(value.toString()), decimals: USD_DECIMALS, updatedAt: null };
  if (reading.value <= 0n) reading.issue = "non-positive-answer";
  return reading;
}

async function readCompound(
  provider: CallProvider,
  market: MarketConfig,
  asset: AssetConfig,
  block: number
): Promise<SourceReading | null> {
  // Compound V3 prices only its base token; other assets are handled by the keeper feed.
  const baseRaw = await provider.call(
    { to: ethers.utils.getAddress(market.address), data: COMPOUND_COMET_IFACE.encodeFunctionData("baseToken", []) },
    block
  );
  const [baseToken] = COMPOUND_COMET_IFACE.decodeFunctionResult("baseToken", baseRaw);
  if (String(baseToken).toLowerCase() !== asset.address.toLowerCase()) return null;

  const roundRaw = await provider.call(
    { to: ethers.utils.getAddress(market.oracleAddress), data: CHAINLINK_IFACE.encodeFunctionData("latestRoundData", []) },
    block
  );
  const round = CHAINLINK_IFACE.decodeFunctionResult("latestRoundData", roundRaw);
  const answer = BigInt(round.answer.toString());

  const decRaw = await provider.call(
    { to: ethers.utils.getAddress(market.oracleAddress), data: CHAINLINK_IFACE.encodeFunctionData("decimals", []) },
    block
  );
  const [decimals] = CHAINLINK_IFACE.decodeFunctionResult("decimals", decRaw);

  const reading: SourceReading = {
    value: answer,
    decimals: Number(decimals),
    updatedAt: BigInt(round.updatedAt.toString()),
  };
  if (answer <= 0n) reading.issue = "non-positive-answer";
  return reading;
}

async function readEuler(
  provider: CallProvider,
  market: MarketConfig,
  asset: AssetConfig,
  block: number
): Promise<SourceReading | null> {
  const inAmount = 10n ** BigInt(asset.decimals);
  const data = EULER_ORACLE_IFACE.encodeFunctionData("getQuote", [
    inAmount,
    asset.address,
    EULER_UNIT_OF_ACCOUNT,
  ]);
  const raw = await provider.call({ to: ethers.utils.getAddress(market.oracleAddress), data }, block);
  const [quote] = EULER_ORACLE_IFACE.decodeFunctionResult("getQuote", raw);
  const reading: SourceReading = { value: BigInt(quote.toString()), decimals: EULER_DECIMALS, updatedAt: null };
  if (reading.value <= 0n) reading.issue = "non-positive-answer";
  return reading;
}
