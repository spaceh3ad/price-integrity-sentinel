const { ethers } = require("ethers");
const provider = new ethers.providers.JsonRpcProvider("https://eth.drpc.org");

const ORACLE_IFACE = new ethers.utils.Interface([
  "function price() view returns (uint256)",
]);

// Mainnet markets from blue-api (loan USDC unless noted)
const MARKETS = [
  { name: "PAXG/USDC", oracle: "0xDd1778F71a4a1C6A0eFebd8AE9f8848634CE1101", coll: "0x45804880De22913dAFE09f4980848ECE6EcbAf78", collDec: 18, loan: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", loanDec: 6 },
  { name: "cbBTC/USDC", oracle: "0xA6D6950c9F177F1De7f7757FB33539e3Ec60182a", coll: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", collDec: 8, loan: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", loanDec: 6 },
  { name: "wstETH/USDT", oracle: "0x95DB30fAb9A3754e42423000DF27732CB2396992", coll: "0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0", collDec: 18, loan: "0xdAC17F958D2ee523a2206206994597C13D831ec7", loanDec: 6 },
  { name: "WBTC/USDC", oracle: "0xDddd770BADd886dF3864029e4B377B5F6a2B6b83", coll: "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599", collDec: 8, loan: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", loanDec: 6 },
];

async function main() {
  const out = [];
  for (const m of MARKETS) {
    try {
      const c = new ethers.Contract(ethers.utils.getAddress(m.oracle), ORACLE_IFACE, provider);
      const price = await c.price();
      // human: (price / 10^loanDec) = loan per collateral-unit
      const human = Number(price.toString()) / 10 ** m.loanDec;
      out.push({ ...m, price: price.toString(), humanLoanPerColl: human });
    } catch (e) {
      out.push({ ...m, err: e.message.slice(0, 80) });
    }
  }
  console.log(JSON.stringify(out, null, 1));
}
main().catch((e) => { console.error(e.message); process.exit(1); });
