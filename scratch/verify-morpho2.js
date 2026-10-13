const { ethers } = require("ethers");
const p = new ethers.providers.JsonRpcProvider("https://eth.drpc.org");

const PRICE_IFACE = new ethers.utils.Interface(["function price() view returns (uint256)"]);
const FACTORY = "0x1F98431c8aD98523631AE4a59f267346ea31F984";
const FACTORY_ABI = [
  "function getPool(address,address,uint24) view returns (address)",
];
const POOL_ABI = [
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
  "function liquidity() view returns (uint128)",
  "function observe(uint32[]) view returns (int56[],uint160[])",
];

// candidate collateral/loan pairs (mainnet)
const PAIRS = [
  { name: "cbBTC/USDC", coll: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", loan: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", collDec: 8, loanDec: 6, oracle: "0xA6D6950c9F177F1De7f7757FB33539e3Ec60182a" },
  { name: "WBTC/USDC", coll: "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599", loan: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", collDec: 8, loanDec: 6, oracle: "0xDddd770BADd886dF3864029e4B377B5F6a2B6b83" },
  { name: "wstETH/USDT", coll: "0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0", loan: "0xdAC17F958D2ee523a2206206994597C13D831ec7", collDec: 18, loanDec: 6, oracle: "0x95DB30fAb9A3754e42423000DF27732CB2396992" },
];
const FEES = [100, 500, 3000, 10000];

async function main() {
  const factory = new ethers.Contract(FACTORY, FACTORY_ABI, p);
  const out = [];
  for (const pair of PAIRS) {
    const scaleExp = 36 + pair.loanDec - pair.collDec;
    const price = await new ethers.Contract(pair.oracle, PRICE_IFACE, p).price();
    const collInLoan = Number(price.toString()) / 10 ** (scaleExp - pair.loanDec);
    const pools = [];
    for (const fee of FEES) {
      try {
        const addr = await factory.getPool(pair.coll, pair.loan, fee);
        if (addr && addr !== ethers.constants.AddressZero) {
          const pool = new ethers.Contract(addr, POOL_ABI, p);
          const [t0, t1, f, liq] = await Promise.all([pool.token0(), pool.token1(), pool.fee(), pool.liquidity()]);
          pools.push({ fee, addr, t0, t1, liquidity: liq.toString() });
        }
      } catch {}
    }
    out.push({ name: pair.name, scaleExp, collInLoanUSD: collInLoan, oracle: pair.oracle, pools });
  }
  console.log(JSON.stringify(out, null, 1));
}
main().catch((e) => { console.error(e.message); process.exit(1); });
