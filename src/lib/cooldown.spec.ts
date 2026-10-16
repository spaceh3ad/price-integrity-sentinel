import { Finding, FindingType, FindingSeverity } from "forta-agent";
import { Cooldown, cooldownKey } from "./cooldown";

function finding(alertId: string, metadata: Record<string, string>): Finding {
  return Finding.fromObject({
    name: alertId,
    description: alertId,
    alertId,
    protocol: "test",
    type: FindingType.Suspicious,
    severity: FindingSeverity.Medium,
    metadata,
  });
}

describe("lib/cooldown", () => {
  it("keys a finding by alertId, subject and asset", () => {
    const a = finding("PRICE-INTEGRITY-3-WATCH", {
      marketAddress: "0xmarket",
      assetAddress: "0xusdc",
    });
    const b = finding("PRICE-INTEGRITY-3-WATCH", {
      marketAddress: "0xmarket",
      assetAddress: "0xusdc",
    });
    const other = finding("PRICE-INTEGRITY-3-WATCH", {
      marketAddress: "0xmarket",
      assetAddress: "0xusdt",
    });
    expect(cooldownKey(a)).toBe(cooldownKey(b));
    expect(cooldownKey(a)).not.toBe(cooldownKey(other));
  });

  it("falls back to vault/oracle/name so vault findings are keyed too", () => {
    const vault = finding("PRICE-INTEGRITY-4-WATCH", { vault: "0xvault", asset: "0xusdc" });
    expect(cooldownKey(vault)).toBe("PRICE-INTEGRITY-4-WATCH|0xvault|0xusdc");
  });

  it("allows the first alert then suppresses within the window", () => {
    const c = new Cooldown(300);
    expect(c.allow("k", 100)).toBe(true);
    expect(c.allow("k", 101)).toBe(false);
    expect(c.allow("k", 399)).toBe(false);
    expect(c.allow("k", 400)).toBe(true); // exactly the window boundary re-arms
  });

  it("does not suppress a distinct key when one key is cooling down", () => {
    const c = new Cooldown(300);
    expect(c.allow("a", 100)).toBe(true);
    expect(c.allow("b", 101)).toBe(true);
    expect(c.allow("a", 102)).toBe(false);
  });

  it("filter emits the first batch and drops the repeat within the window", () => {
    const c = new Cooldown(300);
    const f = finding("PRICE-INTEGRITY-3-WATCH", { marketAddress: "0xmarket", assetAddress: "0xusdc" });
    expect(c.filter([f], 100)).toHaveLength(1);
    expect(c.filter([f], 101)).toHaveLength(0);
    expect(c.filter([f], 400)).toHaveLength(1);
  });

  it("re-emits a key that reappears after the window elapses", () => {
    const c = new Cooldown(50);
    expect(c.filter([finding("X", { vault: "0xv", asset: "0xa" })], 10)).toHaveLength(1);
    expect(c.filter([finding("X", { vault: "0xv", asset: "0xa" })], 59)).toHaveLength(0);
    expect(c.filter([finding("X", { vault: "0xv", asset: "0xa" })], 60)).toHaveLength(1);
  });
});
