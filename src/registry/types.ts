/** Broad risk tier of an asset; drives the default deviation threshold. */
export type AssetTier = "stable" | "lst" | "volatile";

/** A tracked token we monitor inside one or more markets. */
export interface AssetConfig {
  symbol: string;
  address: string;
  decimals: number;
  tier: AssetTier;
  /** Overrides the tier default when present. */
  maxDeviationBps?: number;
  /** Max age of an oracle reading before it is considered stale. */
  maxAgeSeconds?: number;
  /** Chainlink reference feed for this asset on this chain. */
  referenceFeed?: string;
}

export type ProtocolId = "aave-v3" | "compound-v3" | "spark" | "morpho-blue" | "euler-v2";

/** Which oracle read adapter a market uses. */
export type MarketKind = "aave-like" | "compound-v3" | "euler-v2" | "morpho-blue";

/** Uniswap V3 TWAP config for an independent USD reference price of one asset. */
export interface TwapConfig {
  pool: string;
  token0: string;
  token0Decimals: number;
  token1: string;
  token1Decimals: number;
  windowSeconds: number;
  /**
   * Chainlink USD feed for the *quote* token: the pool side that is NOT the
   * tracked base asset. Used to express the pair in USD.
   */
  quoteFeed: string;
  /**
   * Which pool token is the tracked base asset. Defaults to "token0". Set to
   * "token1" when the asset sorts above the quote token by address (e.g. USDT
   * in USDT/WETH, where WETH is token0 and USDT is token1).
   */
  base?: "token0" | "token1";
}

/** An ERC-4626 vault tracked for share-price / donation attacks. */
export interface VaultConfig {
  name: string;
  address: string;
  /** Underlying asset. */
  asset: string;
  assetDecimals: number;
  shareDecimals: number;
  /** Share-price deviation threshold in bps. */
  thresholdBps: number;
}

/**
 * A Morpho Blue market. Morpho is a singleton, so markets are keyed by a bytes32
 * id rather than a per-market address; activation is by collateral/loan/oracle
 * involvement rather than the singleton address.
 */
export interface MorphoConfig {
  name: string;
  marketId: string;
  morpho: string;
  oracle: string;
  collateral: string;
  collateralDecimals: number;
  /** Chainlink feed for the collateral (USD, or a ratio when a quote feed is set). */
  collateralFeed: string;
  /** When set, collateralFeed is a ratio fed through this feed to reach USD. */
  collateralQuoteFeed?: string;
  loan: string;
  loanDecimals: number;
  loanFeed: string;
  thresholdBps: number;
}

/** A tracked market (lending pool / comet / morpho market / eVault). */
export interface MarketConfig {
  name: string;
  protocol: ProtocolId;
  marketKind: MarketKind;
  /** Address that appears in a transaction when the market is used. */
  address: string;
  /** Address of the price oracle the market consumed. */
  oracleAddress: string;
  /** Symbols the market prices. */
  assets: string[];
  note?: string;
}

/** The serialized registry file shape. */
export interface RegistryFile {
  chainId: number;
  assets: Record<string, AssetConfig>;
  markets: MarketConfig[];
  vaults?: VaultConfig[];
  morphos?: MorphoConfig[];
  /**
   * Independent Uniswap V3 TWAP references keyed by asset symbol. Preferred over
   * the asset's Chainlink `referenceFeed` when present, because a market whose
   * own oracle *is* that Chainlink feed would otherwise be compared to itself
   * (self-referential => degenerate, zero deviation). Keyed by symbol so one
   * config covers every market that prices the asset.
   */
  twaps?: Record<string, TwapConfig>;
}

export interface Registry {
  chainId: number;
  assets: Record<string, AssetConfig>;
  /** asset address (lowercase) -> AssetConfig, for fast tx lookups. */
  assetsByAddress: Map<string, AssetConfig>;
  markets: MarketConfig[];
  /** market address (lowercase) -> MarketConfig[]. */
  marketsByAddress: Map<string, MarketConfig[]>;
  /** oracle address (lowercase) -> true, to detect oracle involvement. */
  oracleAddresses: Set<string>;
  /** price-source addresses (oracles + TWAP pools) read by consumers. */
  sources: Set<string>;
  /** consumer addresses (markets) that read sources. */
  consumers: Set<string>;
  /** ERC-4626 vaults tracked for share-price attacks. */
  vaults: VaultConfig[];
  /** vault address (lowercase) -> VaultConfig. */
  vaultsByAddress: Map<string, VaultConfig>;
  /** Morpho Blue markets tracked via their oracles. */
  morphos: MorphoConfig[];
  /** oracle address (lowercase) -> MorphoConfig[]. */
  morphosByOracle: Map<string, MorphoConfig>;
  /** Per-asset TWAP references, keyed by asset symbol. */
  twaps: Record<string, TwapConfig>;
}

export function buildRegistry(file: RegistryFile): Registry {
  const assetsByAddress = new Map<string, AssetConfig>();
  for (const asset of Object.values(file.assets)) {
    assetsByAddress.set(asset.address.toLowerCase(), asset);
  }

  const vaults = file.vaults ?? [];
  const vaultsByAddress = new Map<string, VaultConfig>();
  for (const vault of vaults) vaultsByAddress.set(vault.address.toLowerCase(), vault);

  const morphos = file.morphos ?? [];
  const morphosByOracle = new Map<string, MorphoConfig>();
  for (const m of morphos) morphosByOracle.set(m.oracle.toLowerCase(), m);

  const twaps = file.twaps ?? {};

  const marketsByAddress = new Map<string, MarketConfig[]>();
  const oracleAddresses = new Set<string>();
  const sources = new Set<string>();
  const consumers = new Set<string>();
  for (const market of file.markets) {
    const key = market.address.toLowerCase();
    const list = marketsByAddress.get(key) ?? [];
    list.push(market);
    marketsByAddress.set(key, list);
    oracleAddresses.add(market.oracleAddress.toLowerCase());
    consumers.add(key);
    if (market.assets.length > 0) sources.add(market.oracleAddress.toLowerCase());
  }
  // TWAP pools are price sources too, so the trace pass treats a mutation of a
  // pool as a source mutation.
  for (const twap of Object.values(twaps)) sources.add(twap.pool.toLowerCase());

  return {
    chainId: file.chainId,
    assets: file.assets,
    assetsByAddress,
    markets: file.markets,
    marketsByAddress,
    oracleAddresses,
    sources,
    consumers,
    vaults,
    vaultsByAddress,
    morphos,
    morphosByOracle,
    twaps,
  };
}

/**
 * Tier defaults for deviation thresholds, in basis points.
 *
 * The stable default is deliberately 100 bps, not 50: a market's Chainlink price
 * and an independent Uniswap TWAP do not track tick-for-tick — the measured
 * ambient basis on Aave USDC peaks around 68 bps in a normal 24h window. A 50 bps
 * bound therefore sits *inside* normal noise and alerts continuously.
 */
export const TIER_DEFAULT_BPS: Record<AssetTier, number> = {
  stable: 100,
  lst: 100,
  volatile: 300,
};

/** Default oracle staleness ceiling. */
export const DEFAULT_MAX_AGE_SECONDS = 3_600;

export function thresholdBpsFor(asset: AssetConfig): number {
  return asset.maxDeviationBps ?? TIER_DEFAULT_BPS[asset.tier];
}

export function maxAgeFor(asset: AssetConfig): number {
  return asset.maxAgeSeconds ?? DEFAULT_MAX_AGE_SECONDS;
}
