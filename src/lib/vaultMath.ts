import { PriceReading, scale } from "./math";

/**
 * Assets-per-share for an ERC-4626 vault, expressed in the asset's decimals.
 * Returns null when the vault is empty (totalSupply or totalAssets is zero),
 * which is itself a state worth flagging upstream (inflation-attack setup).
 */
export function sharePrice(
  totalAssets: bigint,
  totalSupply: bigint,
  assetDecimals: number,
  shareDecimals: number
): PriceReading | null {
  if (totalAssets <= 0n || totalSupply <= 0n) return null;
  // price = totalAssets / totalSupply, rescaled to assetDecimals.
  const numerator = scale(totalAssets, assetDecimals, shareDecimals + assetDecimals);
  const value = numerator / totalSupply;
  if (value <= 0n) return null;
  return { value, decimals: assetDecimals };
}

/**
 * Signed bps change of a share price relative to a reference, with the same
 * integer-truncation semantics as deviationBps. Null when the reference is zero.
 */
export function sharePriceBps(price: PriceReading, reference: PriceReading): number | null {
  if (reference.value === 0n) return null;
  const decimals = Math.max(price.decimals, reference.decimals);
  const p = scale(price.value, price.decimals, decimals);
  const r = scale(reference.value, reference.decimals, decimals);
  const bps = ((p - r) * 10_000n) / r;
  return Number(bps);
}
