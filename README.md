# Price-Integrity Sentinel

A Forta detection bot that monitors **oracle / price integrity** across major
Ethereum lending markets. It compares the price a market's oracle *actually
reported* against an independent reference, and fires when they diverge beyond a
per-asset threshold — or when the oracle goes stale.

This targets the largest systemic loss vector in DeFi (oracle/price manipulation)
which, at the time of writing, had **no dedicated detection bot** on the Forta
network (only stale-price bots existed).

## Alerts

| alertId | Severity | Trigger |
|---|---|---|
| `PRICE-INTEGRITY-3` | High | Tracked market is used in the tx and its oracle deviates > threshold from reference |
| `PRICE-INTEGRITY-3-FORCE` | Critical | Same, but deviation ≥ 2000 bps (a strong manipulation signal on an active market) |
| `PRICE-INTEGRITY-3-STALE` | High | Oracle reading older than the asset's `maxAgeSeconds` on an active market |
| `PRICE-INTEGRITY-3-WATCH` | Medium | `handleBlock` sweep: deviation/staleness on an idle market |

Every finding carries `metadata` (`market`, `protocol`, `oracle`, `asset`,
`price`, `reference`, `deviationBps`, `thresholdBps`, `reason`) and labels
(`token`, `oracle`, and `market`/`victim`).

## Coverage (v1, Ethereum mainnet)

| Market | Adapter | Oracle | Reference |
|---|---|---|---|
| Aave V3 Pool | `aave-like` (`getAssetPrice`) | `0x54586bE6…C0C2` | Chainlink |
| Spark Pool | `aave-like` (`getAssetPrice`) | `0x8105f69D…cFD9` | Chainlink |
| Compound V3 USDC | `compound-v3` (base feed round) | `0x8fFfFfd4…18f6` | Chainlink |
| Euler v2 USDC/WETH eVault | `euler-v2` (`getQuote` → UoA) | `0x83B3b768…7136` | Chainlink |

Assets tracked: USDC, USDT, DAI (stable, 50 bps), WETH, WBTC (volatile, 300 bps).

## Thresholds

Static per-asset, by tier (`src/registry/types.ts`), overridable per asset:

- stable: **50 bps** (default)
- lst: **100 bps**
- volatile: **300 bps**

Plus a per-asset `maxAgeSeconds` staleness ceiling (stable 24h, volatile 2h by default).

## How it works

The detection logic is a **pure function** separated from all I/O, so it is
fully unit-tested without a chain:

```
agent.ts        thin orchestration + JSON registry wiring
  └─ oracles/   reader.ts (market source) + reference.ts (Chainlink)   [network seam]
  └─ rules/     deviation.ts  (PURE: readings -> Finding | null)
  └─ lib/       math.ts (bps/deviation, BigInt) + time.ts (injected Clock)
  └─ registry/  markets.json + typed loader
```

`readSource` / `readReference` are fail-closed: any revert yields `null`, never a
throw, so the handler can never crash on an untracked or misconfigured market.

## Testing

```
npm test
```

- **Unit tests** (`src/**/*.spec.ts`): math, time, registry, pure rule, oracle
  readers (via `MockEthersProvider`), and agent orchestration.
- **Precision gate** (`test/precision/`): blocking. Replays recorded mainnet
  fixtures. Requires **0 findings** on the benign corpus and that every positive
  fires. The corpus is real mainnet call data (`scratch/record.js`); positives are
  derived by perturbing only the market's own oracle output (`scratch/derive-positive.js`).

## Known v1 limitations (by design, tier-2)

- **Compound V3 USDC** uses the same Chainlink feed as our reference, so
  source-vs-reference deviation is degenerate there. Meaningful manipulation
  detection needs an independent reference (Uniswap V3 TWAP) — the planned
  "Chainlink anchor + TWAP fallback" path.
- **Morpho Blue** is registered but contributes no findings until per-market ids
  are enumerated (empty asset set).
- Aave/Spark/Euler oracles do not expose a freshness timestamp, so staleness
  detection applies to Compound-style Chainlink markets in v1.

## Next (tier 2+)

1. Uniswap V3 `observe()` TWAP reference for self-referential (Chainlink) markets.
2. Trace-linked manipulation (mutate → read in the same tx) + read-only reentrancy.
3. ERC-4626 vault share-price / donation-attack rule.
4. Morpho Blue per-market enumeration.

## Run locally

```
npm install
npm start          # scan mainnet
npm run tx <hash> --chainId 1
```
