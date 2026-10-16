# Glossary

Domain vocabulary for the Price-Integrity Sentinel. Test names and interfaces
should use these terms.

## Core entities

- **Source** — a price value a protocol actually consumes. For lending markets this
  is the market's own oracle (Aave `getAssetPrice`, Compound base feed, Euler
  `getQuote`, Morpho `price()`, a vault share price). Tracked in
  `registry.sources`.
- **Consumer** — a protocol/market that reads a source (`registry.consumers`).
  A read of a manipulated source by a consumer is the manipulation signature.
- **Reference** — an *independent* price used to judge the source. Either a
  Chainlink aggregator, a composed Chainlink set, or a Uniswap V3 TWAP. Never the
  same contract as the source (self-referential comparison is degenerate).
- **Market** — a lending pool / comet / eVault / Morpho market we track.
- **Vault** — an ERC-4626 vault tracked for share-price / donation attacks.
- **Morpho market** — a Morpho Blue market, keyed by a bytes32 `marketId` (Morpho
  is a singleton, so there is no per-market address to match on).

## Alert classes (alert ids)

| id | meaning |
|---|---|
| `PRICE-INTEGRITY-1` | trace-linked manipulation: consumer read a source mutated earlier in the same tx |
| `PRICE-INTEGRITY-2` | read-only reentrancy: static read nested inside an unsettled mutation frame |
| `PRICE-INTEGRITY-3` | oracle deviation beyond threshold on an active market |
| `PRICE-INTEGRITY-3-FORCE` | deviation ≥ 2000 bps on an active market (Critical) |
| `PRICE-INTEGRITY-3-STALE` | oracle reading older than the asset's max age |
| `PRICE-INTEGRITY-3-WATCH` | deviation/staleness found by the idle-market block sweep |
| `PRICE-INTEGRITY-4` | ERC-4626 share price moved beyond threshold with activity |
| `PRICE-INTEGRITY-4-INFLATION` | vault has assets but zero share supply (inflation setup) |
| `PRICE-INTEGRITY-4-WATCH` | vault share-price move while idle |
| `PRICE-INTEGRITY-5` | invalid oracle price: a market oracle returned a non-positive answer (Critical) |

## Mechanics

- **Active** — the market/vault address is involved in the transaction (`txEvent.addresses`).
  Active findings are High/Critical; idle (`handleBlock` sweep) findings are Medium.
- **Force escalation** — a Critical alert on an active market when the move is
  extreme. The `force` input to `evaluateDeviation`.
- **Mutate → read link** — a `TraceEdge` pair where a non-consumer call touched a
  source, then a consumer read it. Produced by `linkReads`. A candidate mutation
  must be *state-changing*: `staticcall`s and known read-only price getters
  (`getAssetPrice(address)`, `latestRoundData()`, `observe(uint32[])`, … — see
  `src/lib/readSelectors.ts`) are never recorded as mutations, so an adapter or
  aggregator simply *reading* the same oracle cannot manufacture a link (this
  also holds when the trace provider omits `callType`, since the selector still
  distinguishes the two).
- **Benign mutator allowlist** — verified public routers/aggregators
  (`src/lib/benign.ts`, e.g. ParaSwap, 1inch, 0x, Uniswap routers, CoW
  settlement) whose *state-changing* calls to a source are ordinary market
  activity. Suppresses `-1` only; `-2` is evaluated before this filter.
- **Nested read** — a static read whose `traceAddress` extends the mutation's
  `traceAddress` (unsettled state). `isNestedInMutation`.
- **Baseline** — the last settled price observed for a vault, held in
  `BaselineStore`. Advances only when the new value is within tolerance.
- **Cold start** — first observation of a vault: seed the baseline, emit nothing.
- **Tier** — asset risk class (`stable` / `lst` / `volatile`) driving the default
  deviation threshold (stable 100, lst 100, volatile 300 bps).
- **Cooldown** — per-`(alertId, market/vault, asset)` rate limit on idle-sweep
  findings: at most one alert per 300 blocks per key, so a sustained condition
  becomes a periodic reminder rather than an alert every block.
- **Deviation bps** — signed basis points of source vs reference (1 bp = 0.01%).

## Provenance vocabulary (fixtures)

- **Benign fixture** — real recorded mainnet state; the gate requires **zero**
  findings.
- **Positive fixture** — derived by perturbing only the relevant source (or adding
  traces); must fire. Marked `SYNTHETIC` in its name and `note`.
- **Precision gate** — `test/precision/precision.spec.ts`, a blocking test.
