import { isBenignMutator, benignMutatorType } from "./benign";

describe("lib/benign", () => {
  it("flags every listed router/aggregator, case-insensitively", () => {
    const listed = [
      "0xdef171fe48cf0115b1d80b88dc8eab59176fee57", // ParaSwap Augustus
      "0xd7852e139a7097e119623de0751ae53a61efb442", // ParaSwap debt-swap adapter (observed FP mutator)
      "0x1111111254eeb25477b68fb85ed929f73a960582", // 1inch v5
      "0x111111125421ca6dc452d289314280a0f8842a65", // 1inch v6
      "0xdef1c0ded9bec7f1a1670819833240f027b25eff", // 0x Exchange Proxy
      "0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45", // SwapRouter02
      "0xef1c6e67703c7bd7107eed8303fbe6ec2554bf6b", // Universal Router
      "0x9008d19f58aabd9ed0d60971565aa8510560ab41", // CoW GPv2Settlement
    ];
    for (const a of listed) {
      expect(isBenignMutator(a)).toBe(true);
      expect(isBenignMutator(a.toUpperCase().replace("0X", "0x"))).toBe(true);
      expect(benignMutatorType(a)).toBeTruthy();
    }
  });

  it("does not flag unknown addresses", () => {
    expect(isBenignMutator("0x000000000000000000000000000000000000dead")).toBe(false);
    expect(isBenignMutator("0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2")).toBe(false);
    expect(benignMutatorType("0x000000000000000000000000000000000000dead")).toBeUndefined();
  });

  it("returns stable classifiers for metadata", () => {
    expect(benignMutatorType("0x1111111254EEb25477b68fb85ED929F73a960582")).toBe("1inch-aggregation-router-v5");
    expect(benignMutatorType("0x68b3465833FB72A70ecDF485E0e4C7bD8665fc45")).toBe("uniswap-swap-router-02");
    expect(benignMutatorType("0xef1c6e67703c7BD7107eed8303fbe6Ec2554Bf6b")).toBe("uniswap-universal-router");
  });
});
