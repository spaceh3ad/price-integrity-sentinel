/**
 * Builds ERC-4626 vault precision fixtures (benign + positives) from a single
 * real recorded vault state. The benign fixture replays the recorded state with
 * a baseline equal to it => no finding. Positives perturb totalAssets only
 * (donation) or set totalSupply to zero (inflation setup).
 *
 * Usage: node scratch/derive-vault-fixtures.js
 */
const fs = require("fs");
const path = require("path");

const BENIGN = path.join(__dirname, "..", "test", "precision", "corpus", "benign");
const POSITIVE = path.join(__dirname, "..", "test", "precision", "corpus", "positive");

const VAULT_IFACE = [
  "function totalAssets() view returns (uint256)",
  "function totalSupply() view returns (uint256)",
];

function write(dir, name, fx) {
  fs.writeFileSync(path.join(dir, name + ".json"), JSON.stringify(fx, null, 2));
  console.log("wrote", path.relative(process.cwd(), path.join(dir, name + ".json")));
}

function baseFixture(name, vault, asset, assetDecimals, shareDecimals, block, timestamp, totalAssets, totalSupply, expect) {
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
  };
}

const VAULT = "0x9D39A5DE30e57443BfF2A8307A4256c8797A3497";
const ASSET = "0x4c9EDD5852cd905f086C759E8383e09bff1E68B3";
// Real mainnet state (Ethena sUSDe), captured live.
const TOTAL_ASSETS = "1213612501982221295905721118";
const TOTAL_SUPPLY = "968792339725780570600185333";
const BLOCK = 26177614;
const TS = 1791822551;

// Benign: baseline seeded to match the recorded share price => no finding.
const benign = baseFixture("Ethena sUSDe (vault) @ " + BLOCK, VAULT, ASSET, 18, 18, BLOCK, TS, TOTAL_ASSETS, TOTAL_SUPPLY, []);
benign.baseline = { vault: VAULT, value: (BigInt(TOTAL_ASSETS) * 10n ** 18n / BigInt(TOTAL_SUPPLY)).toString(), decimals: 18 };
benign.note = "Real mainnet ERC-4626 state; baseline seeded to the recorded share price => no finding.";
write(BENIGN, "ethena-susde-vault", benign);

// Positive (donation): same shares, assets +50% => share price jumps.
const donated = baseFixture(
  "Ethena sUSDe (vault) @ " + BLOCK + " [SYNTHETIC donation +50% assets]",
  VAULT, ASSET, 18, 18, BLOCK, TS,
  (BigInt(TOTAL_ASSETS) * 150n / 100n).toString(),
  TOTAL_SUPPLY,
  ["PRICE-INTEGRITY-4"]
);
donated.baseline = { vault: VAULT, value: (BigInt(TOTAL_ASSETS) * 10n ** 18n / BigInt(TOTAL_SUPPLY)).toString(), decimals: 18 };
donated.note = "Derived from the real vault state by increasing totalAssets 50% with shares unchanged (donation attack).";
write(POSITIVE, "ethena-susde-vault-donation", donated);

// Positive (inflation setup): zero supply with assets.
const inflation = baseFixture(
  "Ethena sUSDe (vault) @ " + BLOCK + " [SYNTHETIC zero supply]",
  VAULT, ASSET, 18, 18, BLOCK, TS, TOTAL_ASSETS, "0", ["PRICE-INTEGRITY-4-INFLATION"]
);
inflation.note = "Derived from the real vault state by setting totalSupply to 0 while assets exist (inflation-attack setup).";
write(POSITIVE, "ethena-susde-vault-inflation", inflation);
