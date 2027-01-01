import { ethers } from "hardhat";
import * as fs from "fs";
import * as path from "path";

const MAINNET_USDT0 = "0x779Ded0c9e1022225f8E0630b35a9b54bE713736";
const EXPLORER = "https://www.oklink.com/x-layer";

async function main() {
  if (process.env.CONFIRM_MAINNET_DEPLOY !== "YES_I_APPROVE_OKB_COST") {
    throw new Error(
      "ABORTED: Mainnet deployment is locked until you approve the OKB cost and set CONFIRM_MAINNET_DEPLOY=YES_I_APPROVE_OKB_COST."
    );
  }

  const network = await ethers.provider.getNetwork();
  if (network.chainId !== 196n) {
    throw new Error(`Expected X Layer mainnet chainId 196, got ${network.chainId}`);
  }

  const aiTreasurer = process.env.AI_TREASURER_ADDRESS;
  const mlHash = process.env.AI_TREASURER_MLDSA_KEY_HASH;
  const slhHash = process.env.AI_TREASURER_SLHDSA_KEY_HASH;
  const protocolTreasury = process.env.PROTOCOL_TREASURY_ADDRESS;

  if (!aiTreasurer || !mlHash || !slhHash || !protocolTreasury) {
    throw new Error(
      "Missing required env vars: AI_TREASURER_ADDRESS, AI_TREASURER_MLDSA_KEY_HASH, AI_TREASURER_SLHDSA_KEY_HASH, PROTOCOL_TREASURY_ADDRESS"
    );
  }

  const [deployer] = await ethers.getSigners();
  const deployerAddr = await deployer.getAddress();
  const balance = await ethers.provider.getBalance(deployerAddr);
  console.log(`Deployer: ${deployerAddr} (balance: ${ethers.formatEther(balance)} OKB)`);

  // Verify USD₮0 decimals onchain before deploying
  const usdt = new ethers.Contract(
    MAINNET_USDT0,
    ["function symbol() view returns (string)", "function decimals() view returns (uint8)"],
    ethers.provider
  );
  const [sym, dec] = await Promise.all([usdt.symbol(), usdt.decimals()]);
  if (Number(dec) !== 6) {
    throw new Error(`Unexpected USD₮0 decimals: ${dec}`);
  }
  console.log(`Verified USD₮0 onchain: ${sym} (${dec} decimals)`);

  const RegFactory = await ethers.getContractFactory("PQKeyRegistry");
  const registry = await RegFactory.deploy(aiTreasurer, mlHash, slhHash, 196);
  await registry.waitForDeployment();
  const registryAddr = await registry.getAddress();
  console.log(`PQKeyRegistry deployed: ${registryAddr} (${EXPLORER}/address/${registryAddr})`);

  const SbtFactory = await ethers.getContractFactory("AjoCreditSBT");
  const creditSBT = await SbtFactory.deploy(registryAddr);
  await creditSBT.waitForDeployment();
  const sbtAddr = await creditSBT.getAddress();
  console.log(`AjoCreditSBT deployed:  ${sbtAddr} (${EXPLORER}/address/${sbtAddr})`);

  const CoreFactory = await ethers.getContractFactory("AjoSafeCore");
  const core = await CoreFactory.deploy(MAINNET_USDT0, registryAddr, sbtAddr, protocolTreasury);
  await core.waitForDeployment();
  const coreAddr = await core.getAddress();
  console.log(`AjoSafeCore deployed:   ${coreAddr} (${EXPLORER}/address/${coreAddr})`);

  const bindTx = await creditSBT.bindCore(coreAddr);
  const bindReceipt = await bindTx.wait();
  console.log(`AjoCreditSBT.bindCore tx: ${bindReceipt?.hash}`);

  const outDir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(outDir, { recursive: true });
  const record = {
    chainId: 196,
    deployedAt: new Date().toISOString(),
    deployer: deployerAddr,
    usdt0: MAINNET_USDT0,
    aiTreasurer,
    protocolTreasury,
    contracts: {
      PQKeyRegistry: registryAddr,
      AjoCreditSBT: sbtAddr,
      AjoSafeCore: coreAddr,
    },
    bindCoreTx: bindReceipt?.hash,
  };
  const outPath = path.join(outDir, "xlayer-196.json");
  fs.writeFileSync(outPath, JSON.stringify(record, null, 2));
  console.log(`Saved deployment manifest to ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
