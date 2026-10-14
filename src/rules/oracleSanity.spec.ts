import { FindingSeverity } from "forta-agent";
import { evaluateOracleSanity, OracleSanityInput } from "./oracleSanity";
import { MarketConfig } from "../registry/types";

const MARKET: MarketConfig = {
  name: "Compound V3 USDC",
  protocol: "compound-v3",
  marketKind: "compound-v3",
  address: "0xc3d688B66703497DAA19211EEdff47f25384cdc3",
  oracleAddress: "0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6",
  assets: ["USDC"],
};

const BASE: OracleSanityInput = {
  market: MARKET,
  assetSymbol: "USDC",
  assetAddress: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
  assetDecimals: 6,
  issue: "non-positive-answer",
  value: 0n,
  valueDecimals: 8,
  blockNumber: 123,
};

describe("rules/oracleSanity — PRICE-INTEGRITY-5", () => {
  it("fires Critical with the invalid value in metadata", () => {
    const f = evaluateOracleSanity(BASE);
    expect(f.alertId).toBe("PRICE-INTEGRITY-5");
    expect(f.severity).toBe(FindingSeverity.Critical);
    expect(f.metadata.reason).toBe("non-positive-answer");
    expect(f.metadata.oracleValue).toBe("0");
    expect(f.metadata.assetSymbol).toBe("USDC");
  });

  it("labels the oracle, market and token", () => {
    const labels = evaluateOracleSanity(BASE).labels.map((l) => l.label);
    expect(labels).toContain("oracle");
    expect(labels).toContain("market");
    expect(labels).toContain("token");
  });

  it("adds a transaction label only when a hash is supplied", () => {
    const without = evaluateOracleSanity(BASE).labels.some((l) => l.label === "oracle-sanity");
    const withHash = evaluateOracleSanity({ ...BASE, transactionHash: "0xdead" }).labels.some(
      (l) => l.label === "oracle-sanity"
    );
    expect(without).toBe(false);
    expect(withHash).toBe(true);
  });
});
