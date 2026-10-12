import {
  BlockEvent,
  Finding,
  HandleBlock,
  HandleTransaction,
  TransactionEvent,
  ethers,
  getEthersProvider,
} from "forta-agent";
import { Clock, systemClock } from "./lib/time";
import { PriceReading } from "./lib/math";
import { buildRegistry, MarketConfig, Registry } from "./registry/types";
import { CallProvider, readSource } from "./oracles/reader";
import { readReference } from "./oracles/reference";
import { readTwapReference } from "./oracles/twapReader";
import { evaluateDeviation } from "./rules/deviation";
import registryFile from "./registry/markets.json";

/** Shared provider type; ethers Provider satisfies CallProvider. */
type Provider = CallProvider & ethers.providers.Provider;

/**
 * Transaction handler: for every tracked market involved in the tx, compare the
 * price its oracle reported on this block against an independent reference.
 * Staleness takes precedence; force-escalates to Critical only when the market
 * is demonstrably used in the same transaction and the move is extreme.
 */
export function provideHandleTransaction(
  registry: Registry,
  clock: Clock,
  provider: Provider
): HandleTransaction {
  return async function handleTransaction(txEvent: TransactionEvent): Promise<Finding[]> {
    const findings: Finding[] = [];
    const block = txEvent.blockNumber;
    const now = clock.nowSeconds();

    // Markets whose address is involved in this transaction.
    const involved: MarketConfig[] = [];
    for (const address of Object.keys(txEvent.addresses)) {
      const markets = registry.marketsByAddress.get(address.toLowerCase());
      if (markets) involved.push(...markets);
    }
    if (involved.length === 0) return findings;

    const seen = new Set<string>();
    for (const market of involved) {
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
 * Block handler: the idle-market watch sweep. Emits Medium WATCH findings for
 * deviation/staleness so we surface depegs even when the market is quiet.
 */
export function provideHandleBlock(
  registry: Registry,
  clock: Clock,
  provider: Provider
): HandleBlock {
  return async function handleBlock(blockEvent: BlockEvent): Promise<Finding[]> {
    const findings: Finding[] = [];
    const block = blockEvent.blockNumber;
    const now = clock.nowSeconds();

    for (const market of registry.markets) {
      for (const symbol of market.assets) {
        const asset = registry.assets[symbol];
        if (!asset) continue;
        findings.push(...(await evaluateMarket(registry, market, asset, block, now, provider, true)));
      }
    }
    return findings;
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

  // Prefer an independent TWAP reference when the market's own oracle is the
  // Chainlink feed we would otherwise compare against (self-referential).
  const twapRef = await readTwapReference(provider, market, block);
  const reference = twapRef ?? (await readReference(provider, asset, block));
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
