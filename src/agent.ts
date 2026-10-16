import {
  BlockEvent,
  EntityType,
  Finding,
  FindingSeverity,
  FindingType,
  HandleBlock,
  HandleTransaction,
  Label,
  TransactionEvent,
  ethers,
  getEthersProvider,
} from "forta-agent";
import { Clock, systemClock } from "./lib/time";
import { PriceReading, deviationBps } from "./lib/math";
import { buildRegistry, MarketConfig, Registry, thresholdBpsFor } from "./registry/types";
import { CallProvider, readSource, SourceReading } from "./oracles/reader";
import { readReference } from "./oracles/reference";
import { readTwapReference } from "./oracles/twapReader";
import { evaluateDeviation } from "./rules/deviation";
import { evaluateManipulation } from "./rules/manipulation";
import { evaluateReadOnlyReentrancy } from "./rules/readOnlyReentrancy";
import { evaluateVaultSharePrice } from "./rules/vaultSharePrice";
import { evaluateOracleSanity } from "./rules/oracleSanity";
import { normalizeTraces, linkReads } from "./trace/traceGraph";
import { readVaultState } from "./oracles/vaultReader";
import { readMorphoSource, readMorphoReference } from "./oracles/morphoReader";
import { sharePrice } from "./lib/vaultMath";
import { BaselineStore } from "./baselines/baselineStore";
import { isAnomalous, BaselineStats } from "./baselines/anomaly";
import { Cooldown } from "./lib/cooldown";
import { isBenignMutator } from "./lib/benign";
import { VaultConfig, MorphoConfig } from "./registry/types";
import registryFile from "./registry/markets.json";

/** Shared provider type; ethers Provider satisfies CallProvider. */
type Provider = CallProvider & ethers.providers.Provider;

/** Process-wide baseline store (bots are long-running). Injectable for tests. */
const sharedBaselines = new BaselineStore();

/**
 * Minimum spacing between repeated idle-sweep alerts for the same
 * (alertId, market/vault, asset). At 12s blocks 300 ≈ 1h: a sustained breach
 * becomes an hourly reminder instead of an alert every block.
 */
const IDLE_COOLDOWN_BLOCKS = 300;

/** Minimum window samples before adaptive z-score detection engages. */
const ADAPTIVE_MIN_SAMPLES = 8;
/** Standard deviations from the window mean at which a share price is "anomalous". */
const ADAPTIVE_Z_THRESHOLD = 6;

/**
 * Transaction handler: for every tracked market involved in the tx, compare the
 * price its oracle reported on this block against an independent reference.
 * Staleness takes precedence; force-escalates to Critical only when the market
 * is demonstrably used in the same transaction and the move is extreme.
 *
 * Additionally, run the trace-linked manipulation pass (PRICE-INTEGRITY-1),
 * which fires when a consumer read a source mutated earlier in the same tx and
 * the source price deviated from reference. This pass is independent of whether
 * a market is registered in the tx and degrades to no-op when traces are absent.
 */
export function provideHandleTransaction(
  registry: Registry,
  clock: Clock,
  provider: Provider,
  baselines: BaselineStore = sharedBaselines
): HandleTransaction {
  return async function handleTransaction(txEvent: TransactionEvent): Promise<Finding[]> {
    const findings: Finding[] = [];
    const block = txEvent.blockNumber;
    const now = clock.nowSeconds();

    findings.push(...(await detectManipulation(registry, txEvent, block, provider)));

    // Vault share-price check: active when the vault address is involved in the tx.
    const involvedVaults: VaultConfig[] = [];
    for (const address of Object.keys(txEvent.addresses)) {
      const vault = registry.vaultsByAddress.get(address.toLowerCase());
      if (vault) involvedVaults.push(vault);
    }
    for (const vault of involvedVaults) {
      findings.push(...(await evaluateVault(registry, vault, block, provider, baselines, true, txEvent.hash)));
    }

    // Morpho markets: active when the oracle, collateral, or loan is involved.
    for (const morpho of involvedMorphos(registry, txEvent)) {
      findings.push(...(await evaluateMorpho(morpho, block, now, provider, false)));
    }

    // Markets whose address is involved in this transaction.
    const involved: MarketConfig[] = [];
    for (const address of Object.keys(txEvent.addresses)) {
      const markets = registry.marketsByAddress.get(address.toLowerCase());
      if (markets) involved.push(...markets);
    }
    if (involved.length === 0) return findings;

    const seen = new Set<string>();
    const traceFlaggedMarkets = new Set(
      findings
        .filter((f) => f.alertId === "PRICE-INTEGRITY-1" || f.alertId === "PRICE-INTEGRITY-2")
        .map((f) => f.metadata.market)
    );
    for (const market of involved) {
      // If the trace pass already flagged this market, skip the weaker deviation alert.
      if (traceFlaggedMarkets.has(market.name)) continue;
      for (const symbol of market.assets) {
        const asset = registry.assets[symbol];
        if (!asset) continue;

        const dedupeKey = `${market.address.toLowerCase()}:${asset.address.toLowerCase()}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        findings.push(
          ...(await evaluateMarket(registry, market, asset, block, now, provider, false))
        );
      }
    }
    return findings;
  };
}

/**
 * Trace-linked manipulation pass. For each "consumer read a mutated source" link
 * whose source price deviates from reference beyond threshold, emit a Critical
 * PRICE-INTEGRITY-1 finding. No-op when traces are empty.
 */
async function detectManipulation(
  registry: Registry,
  txEvent: TransactionEvent,
  block: number,
  provider: Provider
): Promise<Finding[]> {
  const traces = (txEvent.traces ?? []) as any[];
  if (traces.length === 0) return [];

  const edges = normalizeTraces(traces);
  const links = linkReads(edges, { sources: registry.sources, consumers: registry.consumers });
  if (links.length === 0) return [];

  const findings: Finding[] = [];
  for (const link of links) {
    const market = findMarketForConsumer(registry, link.consumer);
    if (!market) continue;

    // Use the first tracked asset of the market as the priced base.
    const symbol = market.assets[0];
    if (!symbol) continue;
    const asset = registry.assets[symbol];
    if (!asset) continue;

    const source = await readSource(provider, market, asset, block);
    if (source === null || source.issue) continue;
    const reference = await referenceFor(registry, asset, block, provider);
    if (reference === null) continue;

    const devBps = deviationBps(
      { value: source.value, decimals: source.decimals },
      { value: reference.value, decimals: reference.decimals }
    );
    if (devBps === null) continue;

    const mutateEdge = edges[link.mutateIndex];
    const readEdge = edges[link.readIndex];
    const sourceReading = { value: source.value, decimals: source.decimals };
    const referenceReading = { value: reference.value, decimals: reference.decimals };

    // Read-only reentrancy: the read is a static call nested inside the mutation
    // frame (unsettled state). Fires PRICE-INTEGRITY-2 and takes precedence.
    const rore = evaluateReadOnlyReentrancy({
      market,
      link,
      mutateEdge,
      readEdge,
      deviationBps: devBps,
      thresholdBps: thresholdBpsFor(asset),
      blockNumber: block,
      transactionHash: txEvent.hash,
    });
    if (rore) {
      findings.push(rore);
      continue;
    }

    // Suppress trace-linked manipulation (-1) when the mutator is a known benign
    // router/aggregator/multicall (common in normal rebalancing). Do not suppress
    // read-only reentrancy (-2), which has different semantics.
    const mutator = mutateEdge.from.toLowerCase();
    if (isBenignMutator(mutator)) {
      continue;
    }

    const finding = evaluateManipulation({
      market,
      link,
      mutateEdge,
      source: sourceReading,
      reference: referenceReading,
      deviationBps: devBps,
      thresholdBps: thresholdBpsFor(asset),
      blockNumber: block,
      transactionHash: txEvent.hash,
    });
    if (finding) findings.push(finding);
  }
  return findings;
}

function findMarketForConsumer(registry: Registry, consumer: string): MarketConfig | undefined {
  const markets = registry.marketsByAddress.get(consumer.toLowerCase());
  return markets && markets.length > 0 ? markets[0] : undefined;
}

/**
 * Block handler: the idle-market watch sweep. Emits Medium WATCH findings for
 * deviation/staleness so we surface depegs even when the market is quiet.
 *
 * Every tracked market is evaluated on every block, so a persistent condition
 * would otherwise re-emit the same alert hundreds of times an hour. Findings are
 * therefore passed through a per-(alert, subject, asset) cooldown.
 */
export function provideHandleBlock(
  registry: Registry,
  clock: Clock,
  provider: Provider,
  baselines: BaselineStore = sharedBaselines
): HandleBlock {
  // In-process: a restart starts a fresh cooldown window.
  const cooldown = new Cooldown(IDLE_COOLDOWN_BLOCKS);

  return async function handleBlock(blockEvent: BlockEvent): Promise<Finding[]> {
    const findings: Finding[] = [];
    const block = blockEvent.blockNumber;
    const now = clock.nowSeconds();

    for (const vault of registry.vaults) {
      findings.push(...(await evaluateVault(registry, vault, block, provider, baselines, false, "")));
    }

    for (const morpho of registry.morphos) {
      findings.push(...(await evaluateMorpho(morpho, block, now, provider, true)));
    }

    for (const market of registry.markets) {
      for (const symbol of market.assets) {
        const asset = registry.assets[symbol];
        if (!asset) continue;
        findings.push(...(await evaluateMarket(registry, market, asset, block, now, provider, true)));
      }
    }
    return cooldown.filter(findings, block);
  };
}

/**
 * Evaluate one vault: compute its share price, compare to the stored baseline,
 * and update the baseline. On the first (cold) observation there is no baseline,
 * so we seed it and emit nothing — avoiding a false positive on startup.
 */
async function evaluateVault(
  registry: Registry,
  vault: VaultConfig,
  block: number,
  provider: Provider,
  baselines: BaselineStore,
  active: boolean,
  transactionHash: string
): Promise<Finding[]> {
  const state = await readVaultState(provider, vault, block);
  if (state === null) return [];

  const key = `vault:${vault.address.toLowerCase()}`;
  const current = sharePrice(state.totalAssets, state.totalSupply, vault.assetDecimals, vault.shareDecimals);

  // Empty-vault inflation setup is flagged regardless of baseline.
  if (state.totalSupply === 0n) {
    const f = evaluateVaultSharePrice({
      market: vaultAsMarket(vault),
      assetAddress: vault.asset,
      assetDecimals: vault.assetDecimals,
      shareDecimals: vault.shareDecimals,
      totalAssets: state.totalAssets,
      totalSupply: state.totalSupply,
      baseline: current ?? { value: 0n, decimals: vault.assetDecimals },
      current: current ?? { value: 0n, decimals: vault.assetDecimals },
      thresholdBps: vault.thresholdBps,
      active,
      blockNumber: block,
      transactionHash,
    });
    return f ? [f] : [];
  }

  if (current === null) return [];

  // Adaptive layer: record every settled observation as a human asset/share
  // number so a windowed z-score can catch moves the static bps gate misses
  // (e.g. a fast, in-threshold creep). This runs before the cold-start return
  // so the window warms even while the static baseline is absent.
  const currentHuman = Number(current.value) / 10 ** current.decimals;
  const windowStats = baselines.stats(key);
  const warmed = windowStats.count >= ADAPTIVE_MIN_SAMPLES;
  const anomalous =
    warmed &&
    isAnomalous(windowStats, currentHuman, {
      minSamples: ADAPTIVE_MIN_SAMPLES,
      zThreshold: ADAPTIVE_Z_THRESHOLD,
    });
  baselines.record(key, currentHuman);

  const baseline = baselines.get(key);
  if (baseline === undefined) {
    baselines.set(key, current);
    return [];
  }

  const finding = evaluateVaultSharePrice({
    market: vaultAsMarket(vault),
    assetAddress: vault.asset,
    assetDecimals: vault.assetDecimals,
    shareDecimals: vault.shareDecimals,
    totalAssets: state.totalAssets,
    totalSupply: state.totalSupply,
    baseline,
    current,
    thresholdBps: vault.thresholdBps,
    active,
    blockNumber: block,
    transactionHash,
  });

  // Adaptive finding: fires only once the window is warmed and the current
  // observation is a statistical outlier, and only when the static rule did not
  // already fire — otherwise the same vault would emit two PRICE-INTEGRITY-4
  // alerts for one observation. The static rule is the authoritative path.
  const adaptive =
    anomalous && finding === null
      ? adaptiveVaultFinding(vault, state, current, currentHuman, windowStats, active, block, transactionHash)
      : null;

  // Advance the baseline only when the price is within tolerance, so a sustained
  // manipulation is not "learned" as the new normal after one block.
  if (finding === null) baselines.set(key, current);
  return [finding, adaptive].filter((f): f is Finding => f !== null);
}

/**
 * Adaptive PRICE-INTEGRITY-4 finding for a statistically anomalous share price.
 * High for active transactions (matches the static rule's escalation), Medium
 * for the idle watch sweep.
 */
function adaptiveVaultFinding(
  vault: VaultConfig,
  state: { totalAssets: bigint; totalSupply: bigint },
  current: PriceReading,
  currentHuman: number,
  stats: BaselineStats,
  active: boolean,
  block: number,
  transactionHash: string
): Finding {
  const alertId = active ? "PRICE-INTEGRITY-4" : "PRICE-INTEGRITY-4-WATCH";
  const severity = active ? FindingSeverity.High : FindingSeverity.Medium;
  const z = stats.stddev === 0 ? 0 : (currentHuman - stats.mean) / stats.stddev;
  return Finding.fromObject({
    name: "Vault share price anomaly",
    description:
      `Vault ${vault.name} share price ${currentHuman} is ${z.toFixed(2)} stddev ` +
      `from its window mean ${stats.mean}`,
    alertId,
    protocol: "euler-v2",
    type: FindingType.Suspicious,
    severity,
    metadata: {
      vault: vault.address,
      protocol: "euler-v2",
      asset: vault.asset,
      totalAssets: state.totalAssets.toString(),
      totalSupply: state.totalSupply.toString(),
      sharePrice: current.value.toString(),
      shareDecimals: String(vault.shareDecimals),
      windowCount: String(stats.count),
      windowMean: String(stats.mean),
      windowStddev: String(stats.stddev),
      zScore: z.toFixed(4),
      reason: "vault-share-price-anomaly",
      blockNumber: String(block),
    },
    labels: [
      Label.fromObject({
        entityType: EntityType.Address,
        entity: vault.address,
        label: "market",
        confidence: 0.9,
      }),
      Label.fromObject({
        entityType: EntityType.Address,
        entity: vault.asset,
        label: "token",
        confidence: 1,
      }),
      Label.fromObject({
        entityType: EntityType.Transaction,
        entity: transactionHash,
        label: "vault-share-price-anomaly",
        confidence: 0.5,
      }),
    ],
  });
}

function vaultAsMarket(vault: VaultConfig): MarketConfig {
  return {
    name: vault.name,
    protocol: "euler-v2",
    marketKind: "euler-v2",
    address: vault.address,
    oracleAddress: vault.address,
    assets: [],
  };
}

/** Morpho markets whose oracle, collateral, or loan is involved in the tx. */
function involvedMorphos(registry: Registry, txEvent: TransactionEvent): MorphoConfig[] {
  const involved: MorphoConfig[] = [];
  const seen = new Set<string>();
  for (const address of Object.keys(txEvent.addresses)) {
    const a = address.toLowerCase();
    for (const m of registry.morphos) {
      if (seen.has(m.marketId)) continue;
      if (m.oracle.toLowerCase() === a || m.collateral.toLowerCase() === a || m.loan.toLowerCase() === a) {
        involved.push(m);
        seen.add(m.marketId);
      }
    }
  }
  return involved;
}

/**
 * Evaluate a Morpho market: compare the oracle's collateral-per-loan price to an
 * independent composed-Chainlink reference using the shared deviation rule.
 */
async function evaluateMorpho(
  morpho: MorphoConfig,
  block: number,
  now: number,
  provider: Provider,
  watch: boolean
): Promise<Finding[]> {
  const source = await readMorphoSource(provider, morpho, block);
  if (source === null) return [];
  const reference = await readMorphoReference(provider, morpho, block);
  const referenceReading: PriceReading | null = reference
    ? { value: reference.value, decimals: reference.decimals }
    : null;

  const finding = evaluateDeviation({
    market: morphoAsMarket(morpho),
    asset: {
      symbol: morpho.name,
      address: morpho.collateral,
      decimals: morpho.loanDecimals,
      tier: "volatile",
      maxDeviationBps: morpho.thresholdBps,
    },
    source: { value: source.value, decimals: source.decimals },
    sourceUpdatedAt: BigInt(now),
    reference: referenceReading,
    nowSeconds: now,
    force: !watch,
    watch,
  });
  return finding ? [finding] : [];
}

function morphoAsMarket(morpho: MorphoConfig): MarketConfig {
  return {
    name: morpho.name,
    protocol: "morpho-blue",
    marketKind: "morpho-blue",
    address: morpho.oracle,
    oracleAddress: morpho.oracle,
    assets: [],
  };
}

async function evaluateMarket(
  registry: Registry,
  market: MarketConfig,
  asset: Registry["assets"][string],
  block: number,
  now: number,
  provider: Provider,
  watch: boolean
): Promise<Finding[]> {
  const source = await readSource(provider, market, asset, block);
  if (source === null) return [];

  // A structurally invalid answer (non-positive) is not a deviation: report it
  // directly and skip the comparison, which would otherwise be meaningless.
  if (source.issue) {
    return [
      evaluateOracleSanity({
        market,
        assetSymbol: asset.symbol,
        assetAddress: asset.address,
        assetDecimals: asset.decimals,
        issue: source.issue,
        value: source.value,
        valueDecimals: source.decimals,
        blockNumber: block,
      }),
    ];
  }

  // Prefer an independent TWAP reference when the market's own oracle is the
  // same Chainlink feed we would otherwise compare against (self-referential).
  const reference = await referenceFor(registry, asset, block, provider);
  const referenceReading: PriceReading | null = reference
    ? { value: reference.value, decimals: reference.decimals }
    : null;

  const finding = evaluateDeviation({
    market,
    asset,
    source: { value: source.value, decimals: source.decimals },
    sourceUpdatedAt: source.updatedAt ?? BigInt(now),
    reference: referenceReading,
    nowSeconds: now,
    force: !watch,
    watch,
  });

  return finding ? [finding] : [];
}

/**
 * Independent reference price for `asset` at `block`. Prefers a per-asset
 * Uniswap V3 TWAP, which is required when the market's own oracle *is* the
 * asset's Chainlink feed (otherwise the comparison is self-referential and
 * degenerate). Falls back to the asset's Chainlink reference feed.
 */
async function referenceFor(
  registry: Registry,
  asset: Registry["assets"][string],
  block: number,
  provider: Provider
): Promise<SourceReading | null> {
  const twap = registry.twaps[asset.symbol];
  if (twap) {
    const twapRef = await readTwapReference(provider, twap, block);
    if (twapRef) return twapRef;
  }
  return readReference(provider, asset, block);
}

/** Default export wiring the real provider and JSON registry. */
const registry = buildRegistry(registryFile as any);
let txHandler: HandleTransaction | null = null;
let blockHandler: HandleBlock | null = null;

function lazyProvider(): Provider {
  return getEthersProvider() as unknown as Provider;
}

export default {
  provideHandleTransaction,
  provideHandleBlock,
  handleTransaction: async (txEvent: TransactionEvent): Promise<Finding[]> => {
    txHandler = txHandler ?? provideHandleTransaction(registry, systemClock, lazyProvider());
    return txHandler(txEvent);
  },
  handleBlock: async (blockEvent: BlockEvent): Promise<Finding[]> => {
    blockHandler = blockHandler ?? provideHandleBlock(registry, systemClock, lazyProvider());
    return blockHandler(blockEvent);
  },
};
