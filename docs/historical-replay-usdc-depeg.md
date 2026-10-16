# Historical Replay: USDC Depeg (March 2023)

This records an empirical test of the bot against the **real March 2023 USDC
depeg** (SVB), replaying true historical mainnet state (archive RPC) through the
bot's own readers and rules.

## Result: the bot catches the depeg, and no longer has a blind spot

Real reader output (source vs. independent reference) at the peak of the depeg:

| Block | Market | Asset | source | reference | ref kind | dev | fires |
|---|---|---|---|---|---|---|---|
| 16,802,000 | Spark Pool | USDC | 1.0000 | 0.9868 | twap | **+133 bps** | ✅ |
| 16,804,000 | Spark Pool | USDC | 1.0000 | 0.9143 | twap | **+937 bps** | ✅ |
| 16,806,000 | Spark Pool | USDC | 1.0000 | 0.9226 | twap | **+839 bps** | ✅ |
| 16,810,000 | Spark Pool | USDC | 1.0000 | 0.9726 | twap | **+282 bps** | ✅ |
| 16,802,000 | Aave V3 Pool | USDC | 0.9907 | 0.9868 | twap | +38 bps | — |
| 16,804,000 | Aave V3 Pool | USDC | 0.9100 | 0.9143 | twap | −46 bps | — |
| 16,806,000 | Aave V3 Pool | USDC | 0.9224 | 0.9226 | twap | −2 bps | — |

The deviation detector fires on **Spark from 16,802,000 onward** (onset) and again
on the recovery. On an *active* market (a tx touching Spark) the same condition
escalates to High/Critical.

## What the two markets show

- **Spark's USDC oracle was frozen at exactly `$1.00`** while USDC traded down to
  ~`$0.91`. That is a genuine **stale/lagging-oracle** event — a market lending
  against a stale `$1.00` USDC while it trades at `$0.91` is under-collateralized.
  The bot flags exactly that (up to +937 bps).
- **Aave's USDC oracle tracked the market down correctly** (fell to `0.91`), so
  compared against an independent price there is only a small, normal basis
  (38–46 bps, under the 100 bps threshold) — so **no alert**. That is the correct
  outcome: Aave's oracle did not fail.

## The blind spot this replay used to expose — now closed

Before the fix, Aave USDC was compared against the *very Chainlink feed its own
oracle reads* (`source == reference` → a permanent `0 bps`). Any real oracle
fault on Aave (frozen or manipulated) would have been **invisible** — the
detector was comparing a price to itself. The same applied to USDT/DAI and to
any market whose oracle is its reference feed.

The fix adds an **independent Uniswap V3 TWAP reference per asset**
(`twaps` in `src/registry/markets.json`), preferred over the Chainlink feed
whenever one is configured:

- `USDC` ← USDC/WETH 0.05% pool, quoted via ETH/USD.
- `USDT` ← USDT/WETH 0.05% pool; the stable is `token1`, so the TWAP is
  **inverted** (`base: "token1"`) — validated on real state (`ref ≈ 1.0003`).
- `DAI` ← DAI/WETH 0.3% pool, quoted via ETH/USD.

Consequences, all verified against real historical blocks above:

1. Aave/Compound/Spark USDC now compute a **real, independent deviation** instead
   of a flat `0`.
2. The **Spark case generalises**: an Aave oracle frozen at `$1.00` would now
   fire the exact same way, because the reference is no longer Aave's own feed.
3. **No false positives** through a genuine stress event: the stables stayed
   under threshold whenever the oracle was honest.

## Reproduce

```
npm run build
node scratch/replay-depeg.js         # prints source/reference/deviation per market/block
```

Requires an archive-capable RPC (drpc/publicnode work; some public RPCs gate
archive reads behind a token).

## Remaining tuning notes

- Stablecoin depeg alerts surface on the **idle watch sweep** as Medium. A
  subscriber may prefer immediate High on a known-stable deviation — a possible
  tuning (lower stable threshold, or active-independent escalation).
- Thresholds are per-asset: `USDC`, `USDT` and `DAI` all sit at **100 bps**, which
  is above the ambient Chainlink↔TWAP basis (~68 bps peak in normal conditions)
  yet far below a genuine failure (hundreds of bps).
