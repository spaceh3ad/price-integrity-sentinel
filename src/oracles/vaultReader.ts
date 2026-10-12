import { ethers } from "forta-agent";
import { CallProvider } from "./reader";
import { VaultConfig } from "../registry/types";

export interface VaultState {
  totalAssets: bigint;
  totalSupply: bigint;
}

const VAULT_IFACE = new ethers.utils.Interface([
  "function totalAssets() view returns (uint256)",
  "function totalSupply() view returns (uint256)",
]);

/**
 * Read an ERC-4626 vault's raw state at `block`. Fail-closed: returns null on any
 * revert so the handler never throws on a misconfigured vault.
 */
export async function readVaultState(
  provider: CallProvider,
  vault: VaultConfig,
  block: number
): Promise<VaultState | null> {
  try {
    const to = ethers.utils.getAddress(vault.address);
    const assetsRaw = await provider.call(
      { to, data: VAULT_IFACE.encodeFunctionData("totalAssets", []) },
      block
    );
    const [totalAssets] = VAULT_IFACE.decodeFunctionResult("totalAssets", assetsRaw);

    const supplyRaw = await provider.call(
      { to, data: VAULT_IFACE.encodeFunctionData("totalSupply", []) },
      block
    );
    const [totalSupply] = VAULT_IFACE.decodeFunctionResult("totalSupply", supplyRaw);

    return { totalAssets: BigInt(totalAssets.toString()), totalSupply: BigInt(totalSupply.toString()) };
  } catch {
    return null;
  }
}
