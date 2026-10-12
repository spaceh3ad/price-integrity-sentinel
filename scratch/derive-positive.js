/**
 * Derives positive precision fixtures from real recorded benign bytes by
 * perturbing ONLY the market's own oracle output (the manipulated source),
 * leaving the independent reference untouched. This models the exact failure
 * mode we must detect: a market's oracle diverging from reality.
 *
 * Provenance is recorded in each fixture's `note` so the corpus is honest:
 * these are real-shape calls with a synthesized manipulation, not historical hacks.
 *
 * Usage: node scratch/derive-positive.js
 */
const fs = require("fs");
const path = require("path");

const BENIGN = path.join(__dirname, "..", "test", "precision", "corpus", "benign");
const POSITIVE = path.join(__dirname, "..", "test", "precision", "corpus", "positive");

function scaleInt(str, factor) {
  return (BigInt(str) * BigInt(Math.round(factor * 1000)) / 1000n).toString();
}

function perturbMarketCall(call, kind, factor) {
  const c = JSON.parse(JSON.stringify(call));
  const fn = c.signature.split("(")[0].replace("function ", "");
  if (kind === "aave-like" && fn === "getAssetPrice") {
    c.outputs = [scaleInt(c.outputs[0], factor)];
  } else if (kind === "compound-v3" && fn === "latestRoundData") {
    c.outputs[1] = scaleInt(c.outputs[1], factor); // answer
  } else if (kind === "euler-v2" && fn === "getQuote") {
    c.outputs = [scaleInt(c.outputs[0], factor)];
  }
  return c;
}

function derive(name, kind, factor, expect) {
  const src = JSON.parse(fs.readFileSync(path.join(BENIGN, name + ".json"), "utf8"));
  const out = JSON.parse(JSON.stringify(src));
  out.name = `${src.name} [SYNTHETIC ${factor}x market oracle]`;
  out.calls = src.calls.map((c) => perturbMarketCall(c, kind, factor));
  out.expect = expect;
  out.note =
    "Derived from the real recorded fixture in corpus/benign by scaling ONLY the " +
    "market's own oracle output. The independent reference is unmodified. This " +
    "validates the manipulation detector against real-shape call data.";
  fs.writeFileSync(path.join(POSITIVE, name + ".json"), JSON.stringify(out, null, 2));
  console.log("wrote positive/" + name + ".json", "expect:", expect.join(","));
}

function deriveStale(name, secondsAgo, expect, outName) {
  const src = JSON.parse(fs.readFileSync(path.join(BENIGN, name + ".json"), "utf8"));
  const out = JSON.parse(JSON.stringify(src));
  out.name = `${src.name} [SYNTHETIC stale oracle -${secondsAgo}s]`;
  for (const c of out.calls) {
    if (c.signature.includes("latestRoundData")) {
      c.outputs[3] = String(src.timestamp - secondsAgo); // updatedAt
    }
  }
  out.expect = expect;
  out.note =
    "Derived from the real recorded fixture by backdating the oracle updatedAt " +
    "beyond the asset maxAge to validate staleness detection.";
  const file = outName ?? name;
  fs.writeFileSync(path.join(POSITIVE, file + ".json"), JSON.stringify(out, null, 2));
  console.log("wrote positive/" + file + ".json", "expect:", expect.join(","));
}

derive("aave-v3-usdc", "aave-like", 1.5, ["PRICE-INTEGRITY-3-FORCE"]);
// Compound V3 USDC's own oracle IS the Chainlink USDC reference feed (self-referential),
// so a deviation between them is always 0. Meaningful manipulation detection for that
// market needs an independent reference (Uniswap V3 TWAP) — tracked as a v1 limitation.
derive("euler-v2-usdc", "euler-v2", 1.5, ["PRICE-INTEGRITY-3-FORCE"]);
derive("euler-v2-weth", "euler-v2", 1.1, ["PRICE-INTEGRITY-3"]); // 1000 bps: over 300, under FORCE (2000)

deriveStale("compound-v3-usdc", 200000, ["PRICE-INTEGRITY-3-STALE"], "compound-v3-usdc-stale");
