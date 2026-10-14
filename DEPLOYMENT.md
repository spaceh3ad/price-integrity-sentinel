# Deployment & Subscription Runbook

Status: the bot is **code-complete and packaging-verified**. This runbook lists the
steps to make it **subscribable** (registered on-chain, running on scan nodes,
emitting alerts). It is written for the maintainer to execute with their own
wallet and funds.

Prerequisites:
- A wallet funded with **FORT** on Polygon (`>= 100 FORT` to stake the bot).
- A little **MATIC** on Polygon for gas.
- **Docker** (for image push) and a Docker Hub account (the default registry).
- A dedicated, reliable **JSON-RPC** endpoint for production (see Step 2).

---

## 1. Build and test

```bash
npm ci
npm test          # 178 tests, incl. the blocking precision gate
npm run build     # compiles src -> dist
```

## 2. Production RPC + trace data

`forta.config.json` currently points at the public `https://eth.drpc.org`
(works for dev). For production, replace both `jsonRpcUrl` and `traceRpcUrl`
with a paid/dedicated provider (Alchemy, QuickNode, Chainstack…). Trace data is
required for `PRICE-INTEGRITY-1` (manipulation) and `PRICE-INTEGRITY-2`
(read-only reentrancy); `useTraceData` is already `true`. Without trace support
those two detectors silently no-op (everything else still works).

## 3. Prepare the deploy key

The bot owner is the address in the keyfile. Create/import it once:

```bash
npm run keyfile
```

This writes `/.forta/priv_key_pass.json`-style config; keep the password safe and
out of version control. Then reference it from a **gitignored** local config
(the CLI reads these keys, they are secrets):

```jsonc
// forta.config.local.json  (NOT committed)
{
  "keyfile": "/absolute/path/to/keyfile.json",
  "keyfilePassword": "your-password",
  "agentRegistryJsonRpcUrl": "https://polygon-rpc.com"   // a reliable Polygon RPC
}
```

Run publish/stake with that config: `forta-agent publish --config forta.config.local.json`.

## 4. Publish to the bot registry

```bash
npm run publish
```

This builds the Docker image, pushes it, and registers the agent in the Forta
agent registry (`0x61447385B019187daa48e91c55c02AF1F1f3F863`). Note the printed
**bot ID**.

### Known gotcha: `502 Bad Gateway` on push

Newer Docker buildx attaches provenance/SBOM attestations by default, pushing an
**OCI image index** (manifest list). Forta's `disco.forta.network` registry
rejects indexes with `502 Bad Gateway` (individual layers push fine; only the top
manifest fails). The publish/push npm scripts set
`BUILDX_NO_DEFAULT_ATTESTATIONS=1` to force a single manifest. If you invoke
`forta-agent publish` directly, export it yourself:

```bash
BUILDX_NO_DEFAULT_ATTESTATIONS=1 forta-agent publish
```

## 5. Stake FORT (activates the bot)

A bot without the minimum stake (100 FORT) is registered but **inactive**.

```bash
npm run stake -- --agentId <BOT_ID>
```

Confirm the bot shows as active in the Forta App at
`https://app.forta.network/bot/<BOT_ID>`.

## 6. Verify on the network

```bash
npm run info      # bot metadata + status
npm run logs      # scan-node logs for the bot
```

Watch the alert feed in the Forta App. Soak for a few days and tune thresholds
(`src/registry/markets.json`) if the alert rate is high.

## 7. Monetization

Published bots are **automatically part of the General Plan** — no governance
action required. Revenue is shared pro-rata to bot owners from General Plan
subscriptions, paid weekly. A **Premium Feed** (separately priced, higher
revenue) requires a governance proposal and is intentionally out of scope for now.

---

## What is intentionally NOT automated

- Creating/loading the wallet and funding it (requires your keys/funds).
- Publishing and staking (on-chain writes).
- Any governance proposal for a Premium Feed.

These are the maintainer's call and require real funds.
