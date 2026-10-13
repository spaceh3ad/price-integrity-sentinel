const { ethers } = require("ethers");
const p = new ethers.providers.JsonRpcProvider("https://eth.drpc.org");
const FEED = ["function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)","function decimals() view returns (uint8)","function description() view returns (string)"];

// candidate Chainlink feeds (mainnet) for Morpho collateral/loan assets
const CANDIDATES = {
  "BTC/USD": "0xF4030086522a5bEEa4988F8cA5B36dbC97BeE88c",
  "WBTC/USD": "0xfdFD9C85aD200c506Cf9e21F1FD8dd01932FBB23",
  "USDC/USD": "0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6",
  "USDT/USD": "0x3E7d1eAB13ad0104d2750B8863b489D65364e32D",
  "cbBTC/USD": "0x2665701293fCbEB223D11A08D826563EDcCE423A",
  "wstETH/USD": "0xAa27cE9ae8CCB0877bD3D7d3b7d0F6E1B4b0d0f0",
  "ETH/USD": "0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419",
  "wstETH/ETH": "0x86392dC19c0b719886221c78AB11eb8Cf5c52812",
};
async function main(){
  const out={};
  for(const [name,addr] of Object.entries(CANDIDATES)){
    try{ const f=new ethers.Contract(addr,FEED,p); const [desc,dec,rd]=await Promise.all([f.description(),f.decimals(),f.latestRoundData()]); out[name]={addr,desc,dec:dec.toString(),answer:rd[1].toString()}; }
    catch(e){ out[name]={addr,err:e.message.slice(0,50)}; }
  }
  console.log(JSON.stringify(out,null,1));
}
main().catch(e=>{console.error(e.message);process.exit(1)});
