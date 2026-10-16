import { isReadOnlyPriceSelector } from "./readSelectors";

describe("lib/readSelectors", () => {
  it("recognizes the Aave oracle price getter (the observed FP selector)", () => {
    expect(isReadOnlyPriceSelector("0xb3596f07")).toBe(true); // getAssetPrice(address)
  });

  it("recognizes other tracked-source getters", () => {
    expect(isReadOnlyPriceSelector("0xfeaf968c")).toBe(true); // latestRoundData()
    expect(isReadOnlyPriceSelector("0x50d25bcd")).toBe(true); // latestAnswer()
    expect(isReadOnlyPriceSelector("0xa035b1fe")).toBe(true); // price()
    expect(isReadOnlyPriceSelector("0x883bdbfd")).toBe(true); // observe(uint32[])
    expect(isReadOnlyPriceSelector("0x313ce567")).toBe(true); // decimals()
  });

  it("rejects state-changing and unknown selectors", () => {
    expect(isReadOnlyPriceSelector("0xa9059cbb")).toBe(false); // transfer(address,uint256)
    expect(isReadOnlyPriceSelector("0x022c0d9f")).toBe(false); // Uniswap V3 swap(...)
    expect(isReadOnlyPriceSelector("0x")).toBe(false);
    expect(isReadOnlyPriceSelector("0xdeadbeef")).toBe(false);
  });

  it("is case-insensitive", () => {
    expect(isReadOnlyPriceSelector("0xB3596F07")).toBe(true);
  });
});
