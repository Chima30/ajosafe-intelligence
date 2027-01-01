import { ethers } from "ethers";
import * as dotenv from "dotenv";
import * as path from "path";

dotenv.config({ path: path.join(__dirname, "..", ".env") });

const MODE = (process.env.NETWORK_MODE || process.argv[2] || "testnet").toLowerCase();
const IS_TESTNET = MODE === "testnet";

const RPC_URL = IS_TESTNET
  ? process.env.XLAYER_TESTNET_RPC_URL || "https://testrpc.xlayer.tech/terigon"
  : process.env.XLAYER_RPC_URL || "https://rpc.xlayer.tech";
const MAINNET_USDT0 = "0x779Ded0c9e1022225f8E0630b35a9b54bE713736";

/**
 * Read-only preflight check: inspects live X Layer Testnet (1952) or Mainnet (196) balances
 * of the 4 wallets in packages/contracts/.env WITHOUT ever printing private keys.
 */
async function main() {
  const provider = new ethers.JsonRpcProvider(RPC_URL);
  const net = await provider.getNetwork();
  const usdt = !IS_TESTNET
    ? new ethers.Contract(MAINNET_USDT0, ["function balanceOf(address) view returns (uint256)"], provider)
    : null;

  const slots = [
    { label: "deployer", key: process.env.DEPLOYER_PRIVATE_KEY, minOkb: "0.0005", minUsdt: "0" },
    { label: "proof wallet 1", key: process.env.PROOF_MEMBER1_PRIVATE_KEY, minOkb: "0.0002", minUsdt: IS_TESTNET ? "0" : "0.02" },
    { label: "proof wallet 2", key: process.env.PROOF_MEMBER2_PRIVATE_KEY, minOkb: "0.0002", minUsdt: IS_TESTNET ? "0" : "0.03" },
    { label: "proof wallet 3", key: process.env.PROOF_MEMBER3_PRIVATE_KEY, minOkb: "0.0002", minUsdt: IS_TESTNET ? "0" : "0.02" },
  ];

  let readyDeploy = false;
  let readyProof = true;

  console.log(
    `Live X Layer ${IS_TESTNET ? "TESTNET (Chain 1952)" : "MAINNET (Chain 196)"} Preflight — chainId=${net.chainId} (${RPC_URL})\n`
  );
  for (const s of slots) {
    if (!s.key || !s.key.startsWith("0x") || s.key.length !== 66) {
      console.log(`  [MISSING] ${s.label}: not configured in packages/contracts/.env`);
      if (s.label !== "deployer") readyProof = false;
      continue;
    }
    const addr = new ethers.Wallet(s.key).address;
    const okb = await provider.getBalance(addr);
    const uBal = usdt ? await usdt.balanceOf(addr) : 0n;
    const okbStr = ethers.formatEther(okb);
    const okbOk = okb >= ethers.parseEther(s.minOkb);
    const usdtOk = IS_TESTNET ? true : uBal >= ethers.parseUnits(s.minUsdt, 6);

    if (s.label === "deployer") readyDeploy = okbOk;
    else if (!okbOk || !usdtOk) readyProof = false;

    const status = okbOk && usdtOk ? "READY" : "NEEDS FUNDS";
    const extra = IS_TESTNET
      ? "(MockUSDT0 tUSD₮0 minted at deploy)"
      : `| USD₮0: ${ethers.formatUnits(uBal, 6)}`;
    console.log(`  [${status.padEnd(11)}] ${s.label.padEnd(14)} ${addr} | OKB: ${okbStr} ${extra}`);
  }

  console.log(
    `\nDeploy Ready: ${readyDeploy ? "YES" : "NO"} | Proof Sequence Ready: ${readyProof ? "YES" : "NO"}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
