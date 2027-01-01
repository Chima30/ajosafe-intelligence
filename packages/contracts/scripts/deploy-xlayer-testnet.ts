import { ethers } from "hardhat";
import * as fs from "fs";
import * as path from "path";

const TESTNET_CHAIN_ID = 1952n;
const TESTNET_EXPLORER = "https://www.oklink.com/xlayer-test";

function replaceOrAppend(content: string, key: string, value: string): string {
  const regex = new RegExp(`^${key}=.*$`, "m");
  if (regex.test(content)) {
    return content.replace(regex, `${key}=${value}`);
  }
  return `${content.trimEnd()}\n${key}=${value}\n`;
}

/**
 * Deploys MockUSDT0 (clearly labeled TEST TOKEN), PQKeyRegistry (chainId 1952), AjoCreditSBT,
 * and AjoSafeCore to X Layer Testnet (chain 1952), binds SBT to Core, mints free tUSD₮0 to
 * the 3 proof wallets, and writes deployments/xlayer-testnet-1952.json.
 * ZERO MAINNET FUNDS SPENT.
 */
async function main() {
  const network = await ethers.provider.getNetwork();
  if (network.chainId !== TESTNET_CHAIN_ID) {
    throw new Error(`Expected X Layer Testnet chainId 1952, got ${network.chainId}`);
  }

  const aiTreasurer = process.env.AI_TREASURER_ADDRESS;
  const mlHash = process.env.AI_TREASURER_MLDSA_KEY_HASH;
  const slhHash = process.env.AI_TREASURER_SLHDSA_KEY_HASH;
  const protocolTreasury = process.env.PROTOCOL_TREASURY_ADDRESS;

  if (!aiTreasurer || !mlHash || !slhHash || !protocolTreasury) {
    throw new Error("Missing AI_TREASURER_* or PROTOCOL_TREASURY_ADDRESS in packages/contracts/.env");
  }

  const [deployer] = await ethers.getSigners();
  const deployerAddr = await deployer.getAddress();
  const startBal = await ethers.provider.getBalance(deployerAddr);
  console.log(`X Layer TESTNET (1952) Deployer: ${deployerAddr}`);
  console.log(`Starting Test OKB balance: ${ethers.formatEther(startBal)} OKB\n`);

  const receipts: Array<{ name: string; address?: string; txHash: string; gasUsed: bigint; costWei: bigint }> = [];
  const track = async (name: string, tx: any, address?: string) => {
    const receipt = await tx.wait();
    const gasUsed = BigInt(receipt.gasUsed);
    const effPrice = BigInt(receipt.gasPrice ?? receipt.effectiveGasPrice ?? 0n);
    const costWei = gasUsed * effPrice;
    receipts.push({ name, address, txHash: receipt.hash, gasUsed, costWei });
    console.log(
      `[DEPLOYED] ${name.padEnd(28)} ${address ?? ""} | gas=${gasUsed} | ${ethers.formatEther(costWei)} test OKB | ${TESTNET_EXPLORER}/tx/${receipt.hash}`
    );
    return receipt;
  };

  // 1. Deploy clearly-labeled Test Token MockUSDT0 (tUSD₮0, 6 decimals)
  const UsdtFactory = await ethers.getContractFactory("MockUSDT0");
  const mockUsdt = await UsdtFactory.deploy();
  const mockUsdtTx = mockUsdt.deploymentTransaction()!;
  await mockUsdt.waitForDeployment();
  const mockUsdtAddr = await mockUsdt.getAddress();
  await track("MockUSDT0 (TEST TOKEN)", mockUsdtTx, mockUsdtAddr);

  // 2. Deploy PQKeyRegistry bound to chain ID 1952
  const RegFactory = await ethers.getContractFactory("PQKeyRegistry");
  const registry = await RegFactory.deploy(aiTreasurer, mlHash, slhHash, TESTNET_CHAIN_ID);
  const regTx = registry.deploymentTransaction()!;
  await registry.waitForDeployment();
  const registryAddr = await registry.getAddress();
  await track("PQKeyRegistry (chain 1952)", regTx, registryAddr);

  // 3. Deploy AjoCreditSBT
  const SbtFactory = await ethers.getContractFactory("AjoCreditSBT");
  const creditSBT = await SbtFactory.deploy(registryAddr);
  const sbtTx = creditSBT.deploymentTransaction()!;
  await creditSBT.waitForDeployment();
  const sbtAddr = await creditSBT.getAddress();
  await track("AjoCreditSBT", sbtTx, sbtAddr);

  // 4. Deploy AjoSafeCore
  const CoreFactory = await ethers.getContractFactory("AjoSafeCore");
  const core = await CoreFactory.deploy(mockUsdtAddr, registryAddr, sbtAddr, protocolTreasury);
  const coreTx = core.deploymentTransaction()!;
  await core.waitForDeployment();
  const coreAddr = await core.getAddress();
  await track("AjoSafeCore", coreTx, coreAddr);

  // 5. One-time immutable binding: AjoCreditSBT -> AjoSafeCore
  const bindTx = await creditSBT.bindCore(coreAddr);
  const bindReceipt = await track("AjoCreditSBT.bindCore", bindTx);

  // 6. Mint free test tUSD₮0 (5.00 tUSD₮0 each) to deployer + 3 proof wallets
  const mintTargets = [
    deployerAddr,
    process.env.PROOF_MEMBER1_PRIVATE_KEY ? new ethers.Wallet(process.env.PROOF_MEMBER1_PRIVATE_KEY).address : null,
    process.env.PROOF_MEMBER2_PRIVATE_KEY ? new ethers.Wallet(process.env.PROOF_MEMBER2_PRIVATE_KEY).address : null,
    process.env.PROOF_MEMBER3_PRIVATE_KEY ? new ethers.Wallet(process.env.PROOF_MEMBER3_PRIVATE_KEY).address : null,
  ].filter(Boolean) as string[];

  for (const target of mintTargets) {
    const mTx = await mockUsdt.mint(target, 5_000_000n); // 5.00 tUSD₮0
    await track(`Mint 5 tUSD₮0 -> ${target.slice(0, 8)}`, mTx);
  }

  const endBal = await ethers.provider.getBalance(deployerAddr);
  const totalTestOkbSpent = startBal - endBal;

  const outDir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(outDir, { recursive: true });
  const manifest = {
    network: "X Layer Testnet",
    isTestnet: true,
    chainId: 1952,
    rpcUrl: process.env.XLAYER_TESTNET_RPC_URL || "https://testrpc.xlayer.tech/terigon",
    explorerBaseUrl: TESTNET_EXPLORER,
    deployedAt: new Date().toISOString(),
    deployer: deployerAddr,
    aiTreasurer,
    protocolTreasury,
    contracts: {
      MockUSDT0_TEST_TOKEN: mockUsdtAddr,
      PQKeyRegistry: registryAddr,
      AjoCreditSBT: sbtAddr,
      AjoSafeCore: coreAddr,
    },
    bindCoreTx: bindReceipt.hash,
    totalTestOkbSpent: ethers.formatEther(totalTestOkbSpent),
    transactions: receipts.map((r) => ({
      name: r.name,
      address: r.address ?? null,
      txHash: r.txHash,
      explorerUrl: `${TESTNET_EXPLORER}/tx/${r.txHash}`,
      gasUsed: r.gasUsed.toString(),
      costTestOkb: ethers.formatEther(r.costWei),
    })),
  };

  const outPath = path.join(outDir, "xlayer-testnet-1952.json");
  fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2));

  // Sync packages/web/.env.local to X Layer Testnet (1952) automatically
  const webEnvPath = path.join(__dirname, "..", "..", "web", ".env.local");
  if (fs.existsSync(webEnvPath)) {
    let envTxt = fs.readFileSync(webEnvPath, "utf8");
    envTxt = replaceOrAppend(envTxt, "NEXT_PUBLIC_CHAIN_ID", "1952");
    envTxt = replaceOrAppend(
      envTxt,
      "NEXT_PUBLIC_XLAYER_RPC_URL",
      process.env.XLAYER_TESTNET_RPC_URL || "https://testrpc.xlayer.tech/terigon"
    );
    envTxt = replaceOrAppend(envTxt, "NEXT_PUBLIC_EXPLORER_URL", TESTNET_EXPLORER);
    envTxt = replaceOrAppend(envTxt, "NEXT_PUBLIC_USDT0_ADDRESS", mockUsdtAddr);
    envTxt = replaceOrAppend(envTxt, "NEXT_PUBLIC_PQ_REGISTRY_ADDRESS", registryAddr);
    envTxt = replaceOrAppend(envTxt, "NEXT_PUBLIC_AJOSAFE_CORE_ADDRESS", coreAddr);
    envTxt = replaceOrAppend(envTxt, "NEXT_PUBLIC_CREDIT_SBT_ADDRESS", sbtAddr);
    envTxt = replaceOrAppend(envTxt, "NEXT_PUBLIC_ARENA_CIRCLE_ID", "1");
    envTxt = replaceOrAppend(
      envTxt,
      "XLAYER_RPC_URL",
      process.env.XLAYER_TESTNET_RPC_URL || "https://testrpc.xlayer.tech/terigon"
    );
    fs.writeFileSync(webEnvPath, envTxt, { encoding: "utf8", mode: 0o600 });
    console.log(`\nSynced packages/web/.env.local to X Layer Testnet (1952).`);
  }

  console.log(`\nSaved testnet deployment manifest to ${outPath}`);
  console.log(`Total Test OKB spent: ${ethers.formatEther(totalTestOkbSpent)} OKB (0 mainnet OKB spent)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
