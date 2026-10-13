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

function deriveCompoundTwapDeviation(factor) {
  // For Compound V3 USDC the market oracle IS the Chainlink USDC feed, so we
  // cannot perturb "only the market feed" in a replay (same contract, same key).
  // Instead we make the independent TWAP diverge from the oracle by shifting the
  // pool's observed tick cumulatives — i.e. market reality disagrees with the feed.
  const src = JSON.parse(fs.readFileSync(path.join(BENIGN, "compound-v3-usdc.json"), "utf8"));
  const out = JSON.parse(JSON.stringify(src));
  out.name = `${src.name} [SYNTHETIC pool diverges from oracle ${factor}x]`;

  const tickShift = Math.round(Math.log(factor) / Math.log(1.0001));
  let perturbed = 0;
  for (const c of out.calls) {
    if (c.signature.includes("observe")) {
      const [outer, inner] = c.outputs; // [tickCumulatives[], liquidity[]]
      const tc0 = BigInt(outer[0]);
      const tc1 = BigInt(outer[1]);
      const shifted = tc0 + (tc1 - tc0) + BigInt(tickShift) * BigInt(1800);
      c.outputs = [[tc0.toString(), shifted.toString()], inner];
      perturbed++;
    }
  }
  if (perturbed !== 1) throw new Error("expected to perturb exactly one observe call, got " + perturbed);
  out.expect = ["PRICE-INTEGRITY-3-FORCE"];
  out.note =
    "Derived from the real Compound V3 fixture. The market's Chainlink feed is left " +
    "at its real value; the Uniswap V3 TWAP is shifted so the pool disagrees with the " +
    "oracle by the given factor. Validates the TWAP-fallback detector for a market " +
    "whose own oracle is the reference feed itself.";
  fs.writeFileSync(path.join(POSITIVE, "compound-v3-usdc-twap.json"), JSON.stringify(out, null, 2));
  console.log("wrote positive/compound-v3-usdc-twap.json", "expect:", out.expect.join(","), "tickShift:", tickShift);
}

function deriveAaveManipulation() {
  const src = JSON.parse(fs.readFileSync(path.join(BENIGN, "aave-v3-usdc.json"), "utf8"));
  const out = JSON.parse(JSON.stringify(src));
  out.name = `${src.name} [SYNTHETIC trace-linked manipulation]`;
  // Perturb Aave's oracle for USDC only.
  for (const c of out.calls) {
    if (c.signature.includes("getAssetPrice") && c.inputs[0].toLowerCase() === "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48") {
      c.outputs[0] = scaleInt(c.outputs[0], 1.5);
      break;
    }
  }
  out.traces = [
    {
      to: "0x54586bE62E3c3580375aE3723C145253060Ca0C2",
      from: "0x000000000000000000000000000000000000dEaD",
      signature: "transfer(address,uint256)",
      inputs: ["0x0000000000000000000000000000000000000000", "1"],
      traceAddress: [0],
    },
    {
      to: "0x54586bE62E3c3580375aE3723C145253060Ca0C2",
      from: "0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2",
      signature: "getAssetPrice(address)",
      inputs: ["0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"],
      traceAddress: [1],
    },
  ];
  out.expect = ["PRICE-INTEGRITY-1"];
  out.note =
    "Derived from the real Aave fixture by scaling the Aave oracle for USDC and " +
    "adding traces: an external actor 'mutates' the oracle, then the Aave market " +
    "reads it. Validates the trace-linked manipulation detector end-to-end.";
  fs.writeFileSync(path.join(POSITIVE, "aave-v3-usdc-manipulation.json"), JSON.stringify(out, null, 2));
  console.log("wrote positive/aave-v3-usdc-manipulation.json expect:", out.expect.join(","));
}

function deriveAaveReadOnlyReentrancy() {
  const src = JSON.parse(fs.readFileSync(path.join(BENIGN, "aave-v3-usdc.json"), "utf8"));
  const out = JSON.parse(JSON.stringify(src));
  out.name = `${src.name} [SYNTHETIC read-only reentrancy]`;
  for (const c of out.calls) {
    if (c.signature.includes("getAssetPrice") && c.inputs[0].toLowerCase() === "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48") {
      c.outputs[0] = scaleInt(c.outputs[0], 1.5);
      break;
    }
  }
  out.rawTraces = [
    {
      type: "call",
      traceAddress: [0],
      action: { callType: "call", from: "0x000000000000000000000000000000000000dEaD", to: "0x54586bE62E3c3580375aE3723C145253060Ca0C2", input: "0xa9059cbb", value: "0x0" },
      result: { gasUsed: "0x1", output: "0x" },
    },
    {
      type: "call",
      traceAddress: [0, 1],
      action: { callType: "staticcall", from: "0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2", to: "0x54586bE62E3c3580375aE3723C145253060Ca0C2", input: "0xb3596f07", value: "0x0" },
      result: { gasUsed: "0x1", output: "0x" },
    },
  ];
  out.expect = ["PRICE-INTEGRITY-2"];
  out.note =
    "Derived from the real Aave fixture. A non-consumer mutates the oracle, then a " +
    "consumer makes a static read nested inside that frame (unsettled state) while " +
    "the oracle deviates => read-only reentrancy.";
  fs.writeFileSync(path.join(POSITIVE, "aave-v3-usdc-readonly-reentrancy.json"), JSON.stringify(out, null, 2));
  console.log("wrote positive/aave-v3-usdc-readonly-reentrancy.json expect:", out.expect.join(","));
}

function deriveMorphoDeviation() {
  const src = JSON.parse(fs.readFileSync(path.join(BENIGN, "morpho-wbtc-usdc.json"), "utf8"));
  const out = JSON.parse(JSON.stringify(src));
  out.name = `${src.name} [SYNTHETIC 1.5x oracle price]`;
  for (const c of out.calls) {
    if (c.signature.includes("price()")) {
      c.outputs[0] = scaleInt(c.outputs[0], 1.5);
      break;
    }
  }
  out.expect = ["PRICE-INTEGRITY-3-FORCE"];
  out.note =
    "Derived from the real Morpho fixture by scaling ONLY the oracle price(). " +
    "The composed Chainlink reference feeds (WBTC/BTC, BTC/USD, USDC/USD) are " +
    "unmodified, validating the composed-reference detector.";
  fs.writeFileSync(path.join(POSITIVE, "morpho-wbtc-usdc.json"), JSON.stringify(out, null, 2));
  console.log("wrote positive/morpho-wbtc-usdc.json expect:", out.expect.join(","));
}

/**
 * Regenerate every oracle-deviation positive fixture. Exposed as `main()` so
 * scratch/derive-all.js can invoke it, while `node scratch/derive-positive.js`
 * still works standalone.
 */
function main() {
  derive("aave-v3-usdc", "aave-like", 1.5, ["PRICE-INTEGRITY-3-FORCE"]);
  // Compound V3 USDC's own oracle IS the Chainlink USDC reference feed. The TWAP
  // fallback (Uniswap V3 + ETH/USD) now provides an independent reference for it.
  deriveCompoundTwapDeviation(1.5);
  derive("euler-v2-usdc", "euler-v2", 1.5, ["PRICE-INTEGRITY-3-FORCE"]);
  derive("euler-v2-weth", "euler-v2", 1.1, ["PRICE-INTEGRITY-3"]); // 1000 bps: over 300, under FORCE (2000)
  deriveAaveManipulation();
  deriveAaveReadOnlyReentrancy();

  deriveStale("compound-v3-usdc", 200000, ["PRICE-INTEGRITY-3-STALE"], "compound-v3-usdc-stale");

  if (fs.existsSync(path.join(BENIGN, "morpho-wbtc-usdc.json"))) {
    deriveMorphoDeviation();
  } else {
    console.log("skip morpho positive (run scratch/record-morpho.js first)");
  }
}

module.exports = { main };

if (require.main === module) main();
