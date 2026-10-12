import { ethers } from "forta-agent";
import { MockEthersProvider } from "forta-agent-tools/lib/test";
import { readVaultState } from "./vaultReader";
import { VaultConfig } from "../registry/types";

const VAULT = "0x9d39a5de30e57443bff2a8307a4256c8797a3497";
const ASSET = "0x4c9EDD5852cd905f086C759E8383e09bff1E68B3";
const BLOCK = 26_000_000;

const vault: VaultConfig = {
  name: "Ethena sUSDe",
  address: VAULT,
  asset: ASSET,
  assetDecimals: 18,
  shareDecimals: 18,
  thresholdBps: 100,
};

const IFACE = new ethers.utils.Interface([
  "function totalAssets() view returns (uint256)",
  "function totalSupply() view returns (uint256)",
]);

describe("oracles/vaultReader", () => {
  let provider: MockEthersProvider;
  beforeEach(() => (provider = new MockEthersProvider()));

  it("reads totalAssets and totalSupply", async () => {
    provider.addCallTo(VAULT, BLOCK, IFACE, "totalAssets", { inputs: [], outputs: [2_000n * 10n ** 18n] });
    provider.addCallTo(VAULT, BLOCK, IFACE, "totalSupply", { inputs: [], outputs: [1_000n * 10n ** 18n] });
    const state = await readVaultState(provider as any, vault, BLOCK);
    expect(state).not.toBeNull();
    expect(state!.totalAssets).toBe(2_000n * 10n ** 18n);
    expect(state!.totalSupply).toBe(1_000n * 10n ** 18n);
  });

  it("returns null when a call reverts", async () => {
    expect(await readVaultState(provider as any, vault, BLOCK)).toBeNull();
  });
});
