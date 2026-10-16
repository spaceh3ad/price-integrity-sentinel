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
| `PRICE-INTEGRITY-1` | Critical | **Trace-linked manipulation**: a consumer read a source that was mutated earlier in the same tx, and its price deviated from reference |
| `PRICE-INTEGRITY-2` | Critical | **Read-only reentrancy**: a consumer made a static read of a source *while* a mutation of it was still on the stack (unsettled state), and its price deviated |
| `PRICE-INTEGRITY-4` | High | **ERC-4626 vault share-price manipulation**: assets-per-share moved beyond threshold with vault activity |
| `PRICE-INTEGRITY-4-INFLATION` | Critical | Vault has assets but zero share supply (first-depositor inflation-attack setup) |
| `PRICE-INTEGRITY-4-WATCH` | Medium | Vault share-price move while idle |
| `PRICE-INTEGRITY-5` | Critical | **Invalid oracle price**: a tracked market's oracle returned a non-positive answer (a broken price, not a deviation) |

Both `PRICE-INTEGRITY-4` variants also fire from an **adaptive z-score layer**
(`reason: vault-share-price-anomaly`): once the vault's rolling window has ≥ 8
samples, a move ≥ 6σ from the window mean is flagged even if it sits inside the
static bps gate. The static rule is authoritative and the adaptive layer stays
silent when it already fires, so one observation yields one alert at most.

Every finding carries `metadata` (`market`, `protocol`, `oracle`, `asset`,
`price`, `reference`, `deviationBps`, `thresholdBps`, `reason`) and labels
(`token`, `oracle`, and `market`/`victim`).

## Coverage (v1, Ethereum mainnet)

| Market | Adapter | Oracle | Reference |
|---|---|---|---|
| Aave V3 Pool | `aave-like` (`getAssetPrice`) | `0x54586bE6…C0C2` | per-asset TWAP else Chainlink |
| Spark Pool | `aave-like` (`getAssetPrice`) | `0x8105f69D…cFD9` | per-asset TWAP else Chainlink |
| Compound V3 USDC | `compound-v3` (base feed round) | `0x8fFfFfd4…18f6` | Uniswap V3 TWAP (USDC/WETH × ETH/USD) |
| Compound V3 USDT | `compound-v3` (base feed round) | `0x3E7d1eAB…e32D` | Uniswap V3 TWAP (USDT/WETH × ETH/USD, inverted) |
| Euler v2 USDC/WETH eVault | `euler-v2` (`getQuote` → UoA) | `0x83B3b768…7136` | per-asset TWAP else Chainlink |
| Morpho WBTC/USDC | `morpho-blue` (`price()`) | `0xDddd770B…6b83` | Chainlink composed (WBTC/BTC × BTC/USD ÷ USDC/USD) |

Tracked ERC-4626 vaults (share-price / donation attacks):

| Vault | Asset | Threshold |
|---|---|---|
| Ethena sUSDe | USDe (18d) | 100 bps |
| Morpho Steakhouse USDC | USDC (6d) | 50 bps |
| Euler v2 USDC eVault | USDC (6d) | 50 bps |

Assets tracked: USDC, USDT, DAI (stable, 100 bps), WETH, WBTC (volatile, 300 bps).

Independent TWAP references (per asset, `twaps` in `markets.json`): USDC, USDT, DAI.

## Thresholds

Static per-asset, by tier (`src/registry/types.ts`), overridable per asset:

- stable: **100 bps** (default)
- lst: **100 bps**
- volatile: **300 bps**

The stable default is 100 bps rather than 50 because a market's Chainlink price
and an independent Uniswap TWAP do not track tick-for-tick: the measured ambient
basis on Aave USDC peaks around **68 bps** across a normal 24h window, so a 50 bps
bound alerted on ordinary market noise (~666 idle alerts/day). Real oracle
failures measure in the **hundreds** of bps — the March-2023 Spark frozen-oracle
event read +937 bps — so 100 bps keeps genuine faults well clear of the noise floor.

Plus a per-asset `maxAgeSeconds` staleness ceiling (stable 24h, volatile 2h by default).

### Idle-sweep cooldown

`handleBlock` evaluates every tracked market on every block, so a *sustained*
condition would otherwise re-emit the same alert thousands of times a day.
Findings are rate-limited by `(alertId, market/vault, asset)` to **one per hour**
(300 blocks) in-process, turning a continuous breach into a periodic reminder.
The active `handleTransaction` path is not rate-limited — one alert per
transaction is already the minimum granularity.

## How it works

The detection logic is a **pure function** separated from all I/O, so it is
fully unit-tested without a chain:

```
agent.ts        thin orchestration + JSON registry wiring
  └─ oracles/   reader.ts + reference.ts + twapReader.ts + vaultReader.ts   [network seam]
  └─ trace/     traceGraph.ts (PURE: traces -> mutate->read links)
  └─ rules/     deviation.ts + manipulation.ts + readOnlyReentrancy.ts + vaultSharePrice.ts  (PURE)
  └─ lib/       math.ts (bps/deviation) + vaultMath.ts (share price) + morphoMath.ts + time.ts (injected Clock)
  └─ baselines/ baselineStore.ts (last-settled price + rolling window) + anomaly.ts (z-score)
  └─ registry/  markets.json + typed loader
```

Vault baselines are seeded on first observation (no finding on cold start) and
advanced only when the share price is within tolerance, so a sustained
manipulation is never "learned" as the new normal. A rolling window (64 samples)
feeds an adaptive z-score layer that catches in-threshold creep once warmed.

`readSource` / `readReference` / `readTwapReference` are fail-closed: any revert
yields `null`, never a throw, so the handler can never crash on an untracked or
misconfigured market. The trace pass is a no-op when `txEvent.traces` is empty,
so the bot runs correctly on RPCs without trace support.

## Testing

```
npm test
```

- **Unit tests** (`src/**/*.spec.ts`): math, time, registry, pure rule, oracle
  readers (via `MockEthersProvider`), and agent orchestration.
- **Precision gate** (`test/precision/`): blocking. Replays recorded mainnet
  fixtures. Requires **0 findings** on the benign corpus and that every positive
  fires. The corpus is real mainnet call data (`scratch/record.js`); positives are
  derived by perturbing only the market's own oracle output.

Regenerate all positives from one place:

```
node scratch/derive-all.js   # oracle, TWAP, manipulation, reentrancy, vault positives
```

`derive-all.js` is idempotent and never deletes files (the earlier split across two
scripts once orphaned the vault positives). Record a new market fixture with
`node scratch/record.js <block> <marketAddress> <outName>`; the Morpho fixture has
its own recorder (`scratch/record-morpho.js`).

## Known v1 limitations (by design, tier-2)

- Aave/Spark/Euler oracles do not expose a freshness timestamp, so staleness
  detection applies to Compound-style Chainlink markets and Morpho.
- Independent Uniswap V3 TWAP references are configured **per asset** (`twaps` in
  `markets.json`) for the stables USDC/USDT/DAI, so *every* market pricing those
  assets — including ones whose own oracle **is** the Chainlink reference feed —
  gets a non-degenerate comparison. A pool whose tracked asset is `token1`
  (USDT/WETH) is handled by the invertible `base` field. Extending to more assets
  is a matter of adding a `twaps` entry.
- Morpho markets are keyed by bytes32 id (singleton); activation is by oracle /
  collateral / loan involvement. One market (WBTC/USDC) is seeded; adding more is
  a matter of appending `morphos[]` entries.

## Reference strategy

For markets whose own oracle is *not* the Chainlink feed we use, the reference is
the Chainlink aggregator directly. For self-referential markets (e.g. Compound V3
USDC, whose oracle **is** the Chainlink USDC feed), the reference is an
independent **Uniswap V3 TWAP** — `TWAP(WETH/USDC) × Chainlink ETH/USD` — so a
manipulation of the market's Chainlink pricing is still caught. TWAPs are keyed
**per asset** (`twaps`), so one entry covers every market pricing that asset; a
pool that lists the tracked asset as `token1` (USDT/WETH) is inverted via
`base: "token1"`. Both paths are covered by the precision gate. Structurally
invalid answers (a non-positive price) short-circuit the comparison entirely and
raise `PRICE-INTEGRITY-5` instead.

## Trace data

`PRICE-INTEGRITY-1` (trace-linked manipulation) requires an RPC that supplies
trace data. Set `useTraceData: true` in `forta.config.json` and point
`traceRpcUrl` at a trace-capable provider (e.g. Alchemy). Without trace data the
bot still runs — the manipulation pass simply no-ops and the deviation/staleness
detectors are unaffected.

Three layers keep ordinary transactions from tripping `-1`:

1. a `staticcall` is never recorded as a "mutation" — it cannot change state;
2. neither is any call whose selector is a known read-only price getter
   (`getAssetPrice(address)`, `latestRoundData()`, `observe(uint32[])`, …,
   `src/lib/readSelectors.ts`) — this holds even when the trace provider omits
   `callType`, which the Forta SDK frequently does;
3. a short, explorer-verified allowlist of public routers/aggregators
   (`src/lib/benign.ts`) suppresses state-changing touches from known-benign
   infrastructure. `-2` (read-only reentrancy) is evaluated before this filter
   and is never suppressed by it.

An observed false positive — tx `0x075b6cca…d39a0`, where a ParaSwap debt-swap
adapter's ordinary `getAssetPrice` *read* of the Aave oracle was paired with the
pool's own read — is covered by layers 1 and 2 and pinned by regression tests in
`agent.spec.ts` and `traceGraph.spec.ts`. Labels on `-1`/`-2` alerts carry full
metadata (market, source, consumer, mutator, selector, deviation, threshold) so
the Forta UI renders evidence instead of `{}`.

## Next (tier 2+)

1. ~~Uniswap V3 TWAP fallback for self-referential markets~~ ✅
2. ~~Trace-linked manipulation (PRICE-INTEGRITY-1)~~ ✅
3. ~~Read-only reentrancy (PRICE-INTEGRITY-2)~~ ✅
4. ~~ERC-4626 vault share-price / donation rule (PRICE-INTEGRITY-4)~~ ✅
5. ~~Morpho Blue per-market enumeration (WBTC/USDC, composed Chainlink reference)~~ ✅
6. ~~Adaptive/windowed baselines (z-score layer over a 64-sample rolling window)~~ ✅
7. Accumulate a larger real benign corpus — now unified via `scratch/derive-all.js`.
8. ~~Extend the TWAP reference to other self-referential markets~~ ✅ (per-asset `twaps` for USDC/USDT/DAI) — remaining: add more Morpho markets and more assets.

## Run locally

```
npm install
npm start          # scan mainnet (live)
npm run tx <hash> --chainId 1
npm run soak 30    # soak-test 30 live blocks; prints alert rate + breakdown
```

`npm run soak [numBlocks] [startBlock]` drives the real handlers over live
mainnet blocks (mirroring the CLI's event construction, including logs and
`trace_block` traces) and reports findings/block, per-alert-id and per-severity
breakdowns. Use it to gauge the production alert rate before publishing.

Observed (2026-10, drpc public RPC): 40 blocks / 1,300 relevant txs → **0
findings, 0 errors** — i.e. no spam on quiet-market blocks. This confirms the
false-positive rate is low; firing on real exploits is covered by the positive
precision fixtures (`npm test`), not by a quiet-market soak.

Note: the soak harness is RPC-bound (~27s/block) because it calls the agent's
full block sweep unbatched against a public RPC. Production scan nodes use a fast
dedicated RPC; if throughput matters, add multicall batching to the block sweep.
