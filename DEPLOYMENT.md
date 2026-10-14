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

## 3. Prepare the deploy key (keyfile)

**Important:** `npm run keyfile` does **not** create a keyfile — it only prints the
path/address of one that already exists in `~/.forta`. If the keystore is empty it
fails with `The "path" argument must be of type string. Received undefined`.

Create the keyfile with the bundled helper (a Forta/keythereum JSON keystore in
`~/.forta`; it round-trip-verifies itself):

```bash
# Import an existing funded key (preferred if you already hold FORT):
FORTA_PK=0x<your-64-hex-private-key> npm run make-keyfile -- --import

# or generate a brand-new wallet (fund it afterwards):
npm run make-keyfile -- --new
```

The password is prompted (hidden) by default, or set `FORTA_KEYFILE_PASSWORD`.
Pass the private key via the `FORTA_PK` env var so it never lands in shell history
or argv. The script prints the derived address; **fund that address with FORT +
MATIC on Polygon**.

Then point the CLI at it. The Forta CLI reads config from **two** files and
**merges** them (global first, then the project file overrides):

- **Global (secrets): `~/.forta/forta.config.json`** — put the keyfile path +
  password here. It lives outside the repo, so it can never be committed.
- **Project: `./forta.config.json`** — non-secret settings (RPCs, chainId). Already
  committed and includes the Polygon RPC override.

Create the global secrets file:

```bash
cat > ~/.forta/forta.config.json <<'JSON'
{
  "keyfile": "/Users/you/.forta/UTC--...--<address>",
  "keyfilePassword": "your-password"
}
JSON
```

Verify it resolves before publishing:

```bash
npm run keyfile     # prints "path:" and "address:" if the config is correct
```

> Note: the CLI's default Polygon RPC (`polygon-rpc.com`) is disabled
> ("tenant disabled"). The committed project config overrides it via
> `agentRegistryJsonRpcUrl` (set to `https://polygon.drpc.org`). If you pass
> `--config`, that file **replaces** the project config (they don't nest), so
> include the RPC override there too — or simply don't pass `--config` and rely
> on the global+project merge. If the Polygon RPC returns `403 ... Archive
> requests require a personal token`, it is rate-limiting the receipt lookup;
> switch `agentRegistryJsonRpcUrl` to another endpoint (drpc, 1rpc, publicnode)
> or a paid provider. The transaction itself still succeeds even when the
> receipt read fails.

## 4. Publish to the bot registry

```bash
npm run publish
```

This builds the Docker image, pushes it, and registers the agent in the Forta
agent registry (`0x61447385B019187daa48e91c55c02AF1F1f3F863`). Note the printed
**bot ID**. `info` will still error until the bot is registered — that is expected
pre-publish.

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

### Deploy status (this bot)

- **Registered:** yes. Owner `0xab022728…8f09aA`, manifest `Qmf7Lbyg…WLfiq6`,
  chainIds `[1]`. Registration tx `0x12a3dc52…8a63b4` (Polygon).
- **Bot ID:** `0xc175176de981e66121605097c5ce093403aff6bdfc4c9a9c4f01d81ccf90a723`
- **Staked:** 0 FORT — **not yet active**. Next step is `npm run stake`.
- `npm run publish` is idempotent: if the bot already exists it calls
  `updateAgent` (owner-only), so re-running only updates the manifest.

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
