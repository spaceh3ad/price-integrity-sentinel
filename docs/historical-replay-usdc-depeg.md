# Historical Replay: USDC Depeg (March 2023)

This records an empirical test of the bot against the **real March 2023 USDC
depeg** (SVB), replaying true historical mainnet state (archive RPC) through the
bot's own readers and rules.

## Result: the bot catches it

Real handler output (`handleBlock`) at peak depeg, using historical oracle values:

| Block | Alert | Severity | Detail |
|---|---|---|---|
| 16,802,000 | `PRICE-INTEGRITY-3-WATCH` | Medium | Spark Pool USDC deviation **94 bps** (threshold 50) |
| 16,804,000 | `PRICE-INTEGRITY-3-WATCH` | Medium | Spark Pool USDC deviation **989 bps** |
| 16,806,000 | `PRICE-INTEGRITY-3-WATCH` | Medium | Spark Pool USDC deviation **841 bps** |

The deviation detector fires from **16,802,000 onward** — the onset of the depeg
— and again on the recovery. On an *active* market (a tx touching Spark) the same
condition escalates to High/Critical (covered by unit tests; the historical
blocks had no Spark-pool tx to demonstrate in-place).

## Why Spark caught it and Aave did not

This is the important nuance the replay exposed:

- **Aave V3 and Spark both source USDC price from Chainlink** — but their feeds
  diverged during the depeg. Aave's oracle tracked the market down (its USDC
  price moved to ~0.91), so `source == reference` → 0 bps → no alert.
  **Spark's USDC oracle did not update** (stayed 1.00) while our Chainlink
  reference moved to 0.91 → a large, real deviation → alert.
- This is a genuine catch of a **stale/lagging oracle during a real depeg** — a
  real risk (a market lending against a stale $1.00 USDC while USDC trades at
  $0.91 is under-collateralized). The bot flags exactly that.
- **Compound V3 USDC** was validated via the Uniswap V3 TWAP fallback: the TWAP
  tracked the depeg within tens of bps of Chainlink (dev < 50 bps threshold at
  most blocks), so it did **not** false-positive — the TWAP reference behaved as
  designed.

## Honest limitations this exposes

1. **Self-referential oracles are blind by construction.** Where a market's
   oracle *is* the same Chainlink feed we use as reference (Aave USDC), a
   deviation detector cannot fire — it compares the price to itself. The fix is
   the same pattern already used for Compound: an independent **Uniswap V3 TWAP**
   reference for every self-referential market. This is the highest-value
   follow-up and would have caught Aave's case too.
2. The depeg alerts surfaced on the **idle watch sweep** (Medium). That is
   correct behavior, but a subscriber may want immediate High on known
   stablecoin deviation — a possible tuning (lower stable threshold, or an
   active-independent escalation).

## Reproduce

```
npm run build
node scratch/replay-depeg.js         # prints source/reference/deviation per market/block
```

Requires an archive-capable RPC (drpc/publicnode/blastapi work; some public RPCs
gate archive reads behind a token).
