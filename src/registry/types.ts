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

/** Optional Uniswap V3 TWAP config for an independent reference price. */
export interface TwapConfig {
  pool: string;
  token0: string;
  token0Decimals: number;
  token1: string;
  token1Decimals: number;
  windowSeconds: number;
  /** Chainlink USD feed for token1, used to quote the pair in USD. */
  quoteFeed: string;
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
  /** Present when the market's oracle is self-referential and needs a TWAP. */
  twap?: TwapConfig;
  note?: string;
}

/** The serialized registry file shape. */
export interface RegistryFile {
  chainId: number;
  assets: Record<string, AssetConfig>;
  markets: MarketConfig[];
  vaults?: VaultConfig[];
  morphos?: MorphoConfig[];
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
    if (market.twap) sources.add(market.twap.pool.toLowerCase());
  }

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
  };
}

/** Tier defaults for deviation thresholds, in basis points. */
export const TIER_DEFAULT_BPS: Record<AssetTier, number> = {
  stable: 50,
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
