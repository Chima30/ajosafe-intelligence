import { ethers } from "ethers";
import * as dotenv from "dotenv";
import * as path from "path";

dotenv.config({ path: path.join(__dirname, "..", ".env") });

const XLAYER_RPC = process.env.XLAYER_RPC_URL || "https://rpc.xlayer.tech";
const USDT0 = "0x779Ded0c9e1022225f8E0630b35a9b54bE713736";

/**
 * Read-only preflight check: inspects live X Layer OKB and USD₮0 balances of the wallets
 * configured in packages/contracts/.env WITHOUT ever printing private keys.
 */
async function main() {
  const provider = new ethers.JsonRpcProvider(XLAYER_RPC);
  const usdt = new ethers.Contract(USDT0, ["function balanceOf(address) view returns (uint256)"], provider);

  const slots = [
    { label: "Deployer", key: process.env.DEPLOYER_PRIVATE_KEY, minOkb: "0.0005", minUsdt: "0" },
    { label: "Proof Member 1", key: process.env.PROOF_MEMBER1_PRIVATE_KEY, minOkb: "0.0002", minUsdt: "0.02" },
    { label: "Proof Member 2", key: process.env.PROOF_MEMBER2_PRIVATE_KEY, minOkb: "0.0002", minUsdt: "0.03" },
    { label: "Proof Member 3", key: process.env.PROOF_MEMBER3_PRIVATE_KEY, minOkb: "0.0002", minUsdt: "0.02" },
  ];

  let readyDeploy = false;
  let readyProof = true;

  console.log(`Live X Layer Wallet Preflight (${XLAYER_RPC})\n`);
  for (const s of slots) {
    if (!s.key || !s.key.startsWith("0x") || s.key.length !== 66) {
      console.log(`  [MISSING] ${s.label}: not configured in packages/contracts/.env`);
      if (s.label !== "Deployer") readyProof = false;
      continue;
    }
    const addr = new ethers.Wallet(s.key).address;
    const [okb, uBal] = await Promise.all([provider.getBalance(addr), usdt.balanceOf(addr)]);
    const okbStr = ethers.formatEther(okb);
    const usdtStr = ethers.formatUnits(uBal, 6);
    const okbOk = okb >= ethers.parseEther(s.minOkb);
    const usdtOk = uBal >= ethers.parseUnits(s.minUsdt, 6);

    if (s.label === "Deployer") readyDeploy = okbOk;
    else if (!okbOk || !usdtOk) readyProof = false;

    const status = okbOk && usdtOk ? "READY" : "NEEDS FUNDS";
    console.log(
      `  [${status.padEnd(11)}] ${s.label.padEnd(15)} ${addr} | OKB: ${okbStr} | USD₮0: ${usdtStr}`
    );
  }

  console.log(`\nDeploy Ready: ${readyDeploy ? "YES" : "NO"} | Proof Sequence Ready: ${readyProof ? "YES" : "NO"}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
