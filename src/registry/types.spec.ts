import { buildRegistry, RegistryFile, thresholdBpsFor, maxAgeFor, AssetConfig } from "./types";

const file: RegistryFile = {
  chainId: 1,
  assets: {
    USDC: { symbol: "USDC", address: "0xA0b8", decimals: 8, tier: "stable" },
    WETH: { symbol: "WETH", address: "0xC02a", decimals: 18, tier: "volatile" },
  },
  markets: [
    {
      name: "Aave V3 Pool",
      protocol: "aave-v3",
      marketKind: "aave-like",
      address: "0x8787",
      oracleAddress: "0x5458",
      assets: ["USDC", "WETH"],
    },
    {
      name: "Spark Pool",
      protocol: "spark",
      marketKind: "aave-like",
      address: "0xC13e",
      oracleAddress: "0x8105",
      assets: ["USDC"],
    },
  ],
};

describe("registry/types", () => {
  it("indexes assets by lowercase address", () => {
    const r = buildRegistry(file);
    expect(r.assetsByAddress.get("0xa0b8")?.symbol).toBe("USDC");
  });

  it("indexes markets by lowercase market address", () => {
    const r = buildRegistry(file);
    expect(r.marketsByAddress.get("0x8787")?.[0].name).toBe("Aave V3 Pool");
  });

  it("collects all oracle addresses", () => {
    const r = buildRegistry(file);
    expect(r.oracleAddresses.has("0x5458")).toBe(true);
    expect(r.oracleAddresses.has("0x8105")).toBe(true);
  });

  it("supports multiple markets sharing one address (future-proof)", () => {
    const r = buildRegistry({ ...file, markets: [file.markets[0], file.markets[0]] });
    expect(r.marketsByAddress.get("0x8787")?.length).toBe(2);
  });

  it("thresholdBpsFor uses the tier default", () => {
    expect(thresholdBpsFor(file.assets.USDC)).toBe(100);
    expect(thresholdBpsFor(file.assets.WETH)).toBe(300);
  });

  it("thresholdBpsFor honors an override", () => {
    const custom: AssetConfig = { ...file.assets.USDC, maxDeviationBps: 12 };
    expect(thresholdBpsFor(custom)).toBe(12);
  });

  it("maxAgeFor defaults and honors an override", () => {
    expect(maxAgeFor(file.assets.USDC)).toBe(3600);
    expect(maxAgeFor({ ...file.assets.USDC, maxAgeSeconds: 60 })).toBe(60);
  });

  it("indexes per-asset TWAPs and adds their pools to the source set", () => {
    const r = buildRegistry({
      ...file,
      twaps: {
        USDC: {
          pool: "0x88E6",
          token0: "0xA0b8",
          token0Decimals: 6,
          token1: "0xC02a",
          token1Decimals: 18,
          windowSeconds: 1800,
          quoteFeed: "0x5f4e",
        },
      },
    });
    expect(r.twaps.USDC.pool).toBe("0x88E6");
    expect(r.sources.has("0x88e6")).toBe(true);
  });

  it("defaults twaps to an empty map when absent", () => {
    expect(buildRegistry(file).twaps).toStrictEqual({});
  });
});
