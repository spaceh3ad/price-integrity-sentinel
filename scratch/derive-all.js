/**
 * Deterministic regeneration of the ENTIRE positive precision corpus from a
 * clean state. This is the single entry point that must be used whenever
 * positives are rebuilt: it invokes BOTH derivation logics that historically
 * lived in separate scripts (derive-positive.js for oracle deviations and
 * derive-vault-fixtures.js for ERC-4626 vault cases) so the vault positives are
 * never orphaned again.
 *
 * Safety: this script only WRITES the files it knows how to derive. It never
 * deletes anything, so any extra fixture checked in is left untouched. It also
 * asserts that every expected positive exists after running and prints a
 * summary so drift is obvious.
 *
 * Usage: node scratch/derive-all.js
 */
const fs = require("fs");
const path = require("path");

const positive = require("./derive-positive");
const vaults = require("./derive-vault-fixtures");

const POSITIVE_DIR = path.join(__dirname, "..", "test", "precision", "corpus", "positive");

/**
 * Every positive fixture this generator is responsible for. If you add a new
 * derivation, add its output here too; the final check fails loudly otherwise.
 */
const EXPECTED = [
  "aave-v3-usdc-manipulation",
  "aave-v3-usdc-readonly-reentrancy",
  "aave-v3-usdc",
  "compound-v3-usdc-stale",
  "compound-v3-usdc-twap",
  "ethena-susde-vault-donation",
  "ethena-susde-vault-inflation",
  "euler-v2-usdc",
  "euler-v2-weth",
  "morpho-wbtc-usdc",
];

function main() {
  console.log("== derive-all: oracle-deviation positives ==");
  positive.main();
  console.log("== derive-all: vault positives ==");
  vaults.main();

  const missing = EXPECTED.filter((n) => !fs.existsSync(path.join(POSITIVE_DIR, n + ".json")));
  if (missing.length > 0) {
    throw new Error("derive-all incomplete: missing positive fixtures: " + missing.join(", "));
  }

  const present = fs
    .readdirSync(POSITIVE_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.replace(/\.json$/, ""))
    .sort();
  const unexpected = present.filter((n) => !EXPECTED.includes(n));
  console.log("derive-all: %d positives present (%d expected)", present.length, EXPECTED.length);
  if (unexpected.length > 0) {
    // Not an error: extra checked-in fixtures are intentionally preserved.
    console.log("derive-all: note: extra positives left as-is (not regenerated):", unexpected.join(", "));
  }
}

module.exports = { main };

if (require.main === module) main();
