import { PriceReading, scale } from "./math";

/**
 * Decode a Morpho Blue oracle `price()` value into a human price expressed in the
 * loan asset's decimals (loan per one collateral unit).
 *
 * Morpho oracle price = collateralPriceInLoan * 10^(36 + loanDec - collateralDec),
 * so we divide out that exponent and rescale to loanDec.
 */
export function morphoSourcePrice(
  rawPrice: bigint,
  collateralDecimals: number,
  loanDecimals: number
): PriceReading {
  const scaleExp = 36 + loanDecimals - collateralDecimals;
  const value = (rawPrice * 10n ** BigInt(loanDecimals)) / 10n ** BigInt(scaleExp);
  return { value, decimals: loanDecimals };
}

/**
 * Compose a USD price for an asset from a base feed and an optional quote feed.
 * - quoteFeed null  => the base feed is already denominated in USD.
 * - quoteFeed given => base is a ratio (e.g. WBTC/BTC) and is multiplied by the
 *   quote feed (BTC/USD) to reach USD.
 * Result is expressed with the base feed's decimals.
 */
export function composeUsd(base: PriceReading, quote: PriceReading | null): PriceReading {
  if (quote === null) return { value: base.value, decimals: base.decimals };
  const decimals = Math.max(base.decimals, quote.decimals);
  const b = scale(base.value, base.decimals, decimals);
  const q = scale(quote.value, quote.decimals, decimals);
  const value = (b * q) / 10n ** BigInt(decimals);
  return { value, decimals };
}

/**
 * Convert a collateral USD price and a loan USD price into collateral-per-loan
 * terms (the same unit Morpho oracles report), expressed in loanDecimals.
 */
export function collateralInLoanUsd(
  collateralUsd: PriceReading,
  loanUsd: PriceReading,
  loanDecimals: number
): PriceReading {
  const decimals = Math.max(collateralUsd.decimals, loanUsd.decimals);
  const c = scale(collateralUsd.value, collateralUsd.decimals, decimals);
  const l = scale(loanUsd.value, loanUsd.decimals, decimals);
  const value = (c * 10n ** BigInt(loanDecimals)) / l;
  return { value, decimals: loanDecimals };
}
