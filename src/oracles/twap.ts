import BigNumber from "bignumber.js";
import { PriceReading } from "../lib/math";
import { SourceReading } from "./reader";

// Uniswap V3 prices move in discrete ticks of 1.0001.
const TICK_BASE_LN = Math.log(1.0001);

/**
 * Average tick over a window from two cumulative tick readings.
 * tickCumulative is seconds-weighted; delta / window = geometric mean tick.
 */
export function geometricTick(
  tickCumulativeEnd: bigint,
  tickCumulativeStart: bigint,
  windowSeconds: number
): number {
  if (windowSeconds <= 0) return 0;
  return Number(tickCumulativeEnd - tickCumulativeStart) / windowSeconds;
}

/**
 * Instantaneous human-readable price of token1 per token0 for a Uniswap V3 pool
 * with the given token decimals: price = 1.0001^tick * 10^dec0 / 10^dec1.
 * Uses exp(tick*ln(1.0001)) since the tick is fractional for a TWAP.
 */
export function priceToken1PerToken0(tick: number, token0Decimals: number, token1Decimals: number): BigNumber {
  const price = new BigNumber(Math.exp(tick * TICK_BASE_LN));
  const decimalShift = new BigNumber(10).pow(token0Decimals - token1Decimals);
  return price.multipliedBy(decimalShift);
}

export interface TwapUsdInput {
  tick: number;
  token0Decimals: number;
  token1Decimals: number;
  /**
   * USD price of the quote token (the pool side that is NOT the base), as a
   * reading with its own decimals. Null when unavailable => no reference.
   */
  quoteUsd: PriceReading | null;
  /** USD decimals the reference should be expressed in. */
  usdDecimals?: number;
  /** Which pool token the price is for. Defaults to "token0". */
  base?: "token0" | "token1";
}

/**
 * Compute a USD price for the base token from a base/quote Uniswap V3 TWAP and
 * the USD price of the quote token. Returns null when the quote price is
 * unusable.
 */
export function twapUsdReference(input: TwapUsdInput): SourceReading | null {
  const { tick, token0Decimals, token1Decimals, quoteUsd } = input;
  const base = input.base ?? "token0";
  const usdDecimals = input.usdDecimals ?? 8;
  if (!quoteUsd || quoteUsd.value <= 0n) return null;

  const token1PerToken0 = priceToken1PerToken0(tick, token0Decimals, token1Decimals);
  if (token1PerToken0.isLessThanOrEqualTo(0)) return null;
  const quoteUsdHuman = new BigNumber(quoteUsd.value.toString()).dividedBy(
    new BigNumber(10).pow(quoteUsd.decimals)
  );
  // token1PerToken0 is quote-per-base only when the base is token0; otherwise it
  // is base-per-quote and must be inverted.
  const usdPerBase =
    base === "token0"
      ? token1PerToken0.multipliedBy(quoteUsdHuman)
      : new BigNumber(1).dividedBy(token1PerToken0).multipliedBy(quoteUsdHuman);
  const scaled = usdPerBase.multipliedBy(new BigNumber(10).pow(usdDecimals)).integerValue(
    BigNumber.ROUND_HALF_UP
  );

  if (scaled.isLessThanOrEqualTo(0)) return null;
  return { value: BigInt(scaled.toFixed(0)), decimals: usdDecimals, updatedAt: null };
}
