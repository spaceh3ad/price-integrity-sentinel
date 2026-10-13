/**
 * Builds ERC-4626 vault precision fixtures (benign + positives) from real
 * recorded vault states. Each benign fixture replays a recorded state with a
 * baseline equal to it => no finding. Positives perturb totalAssets only
 * (donation) or set totalSupply to zero (inflation setup).
 *
 * All values below were captured live from mainnet via totalAssets()/
 * totalSupply(); the `note` fields record that provenance. This script is the
 * single source of truth for vault fixtures so `scratch/derive-all.js` never
 * orphans them.
 *
 * Usage: node scratch/derive-vault-fixtures.js
 *        (or invoke main() from scratch/derive-all.js)
 */
const fs = require("fs");
const path = require("path");

const BENIGN = path.join(__dirname, "..", "test", "precision", "corpus", "benign");
const POSITIVE = path.join(__dirname, "..", "test", "precision", "corpus", "positive");

function write(dir, name, fx) {
  fs.writeFileSync(path.join(dir, name + ".json"), JSON.stringify(fx, null, 2));
  console.log("wrote", path.relative(process.cwd(), path.join(dir, name + ".json")));
}

/** Assets-per-share (asset decimals) exactly as src/lib/vaultMath.sharePrice computes it. */
function sharePrice(totalAssets, totalSupply, assetDecimals, shareDecimals) {
  const numerator = BigInt(totalAssets) * 10n ** BigInt(shareDecimals); // scale(ta, ad, sd+ad)
  return (numerator / BigInt(totalSupply)).toString();
}

function baseFixture(name, vault, asset, assetDecimals, shareDecimals, block, timestamp, totalAssets, totalSupply, expect, baselineValue) {
  return {
    name,
    chainId: 1,
    block,
    timestamp,
    market: vault,
    involved: [vault],
    calls: [
      { to: vault, block, signature: `function totalAssets() view returns (uint256)`, inputs: [], outputs: [totalAssets] },
      { to: vault, block, signature: `function totalSupply() view returns (uint256)`, inputs: [], outputs: [totalSupply] },
    ],
    expect,
    baseline: baselineValue === undefined ? undefined : { vault, value: baselineValue, decimals: assetDecimals },
  };
}

// --- Ethena sUSDe (asset sUSDe, 18/18) --------------------------------------
const ETHENA = "0x9D39A5DE30e57443BfF2A8307A4256c8797A3497";
const ETHENA_ASSET = "0x4c9EDD5852cd905f086C759E8383e09bff1E68B3";

// Real mainnet state @ 26177614 (original seeded block).
const ETHENA_A = { block: 26177614, ts: 1791822551, assets: "1213612501982221295905721118", supply: "968792339725780570600185333" };

// Real mainnet state @ 26180000 (distinct block, same vault).
const ETHENA_B = { block: 26180000, ts: 1791851507, assets: "1211936752516929031512508387", supply: "967416478611890806121943581" };

function buildEthena() {
  // Benign @ original block.
  const aBase = sharePrice(ETHENA_A.assets, ETHENA_A.supply, 18, 18);
  const a = baseFixture(
    "Ethena sUSDe (vault) @ " + ETHENA_A.block,
    ETHENA, ETHENA_ASSET, 18, 18, ETHENA_A.block, ETHENA_A.ts, ETHENA_A.assets, ETHENA_A.supply, [], aBase
  );
  a.note = "Real mainnet ERC-4626 state; baseline seeded to the recorded share price => no finding.";
  write(BENIGN, "ethena-susde-vault", a);

  // Benign @ distinct block.
  const bBase = sharePrice(ETHENA_B.assets, ETHENA_B.supply, 18, 18);
  const b = baseFixture(
    "Ethena sUSDe (vault) @ " + ETHENA_B.block,
    ETHENA, ETHENA_ASSET, 18, 18, ETHENA_B.block, ETHENA_B.ts, ETHENA_B.assets, ETHENA_B.supply, [], bBase
  );
  b.note = "Real mainnet ERC-4626 state (distinct block); baseline seeded to the recorded share price => no finding.";
  write(BENIGN, "ethena-susde-vault-b" + ETHENA_B.block, b);

  // Positive (donation): same shares, assets +50% => share price jumps.
  const donated = baseFixture(
    "Ethena sUSDe (vault) @ " + ETHENA_A.block + " [SYNTHETIC donation +50% assets]",
    ETHENA, ETHENA_ASSET, 18, 18, ETHENA_A.block, ETHENA_A.ts,
    (BigInt(ETHENA_A.assets) * 150n / 100n).toString(), ETHENA_A.supply, ["PRICE-INTEGRITY-4"], aBase
  );
  donated.note = "Derived from the real vault state by increasing totalAssets 50% with shares unchanged (donation attack).";
  write(POSITIVE, "ethena-susde-vault-donation", donated);

  // Positive (inflation setup): zero supply with assets.
  const inflation = baseFixture(
    "Ethena sUSDe (vault) @ " + ETHENA_A.block + " [SYNTHETIC zero supply]",
    ETHENA, ETHENA_ASSET, 18, 18, ETHENA_A.block, ETHENA_A.ts, ETHENA_A.assets, "0", ["PRICE-INTEGRITY-4-INFLATION"]
  );
  inflation.note = "Derived from the real vault state by setting totalSupply to 0 while assets exist (inflation-attack setup).";
  write(POSITIVE, "ethena-susde-vault-inflation", inflation);
}

// --- Morpho Steakhouse USDC (asset USDC, 6/18) ------------------------------
const STEAKHOUSE = "0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB";
const USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
// Real mainnet state @ 26180000.
const STEAKHOUSE_A = { block: 26180000, ts: 1791851507, assets: "65039732063921", supply: "56864912751629232544129242" };

function buildSteakhouse() {
  const base = sharePrice(STEAKHOUSE_A.assets, STEAKHOUSE_A.supply, 6, 18);
  const fx = baseFixture(
    "Morpho Steakhouse USDC (vault) @ " + STEAKHOUSE_A.block,
    STEAKHOUSE, USDC, 6, 18, STEAKHOUSE_A.block, STEAKHOUSE_A.ts, STEAKHOUSE_A.assets, STEAKHOUSE_A.supply, [], base
  );
  fx.note = "Real mainnet ERC-4626 state; baseline seeded to the recorded share price => no finding.";
  write(BENIGN, "morpho-steakhouse-usdc-vault", fx);
}

function main() {
  buildEthena();
  buildSteakhouse();
}

module.exports = { main };

if (require.main === module) main();
