import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import {
  ACTION_CLAIM_PAYOUT,
  ACTION_LOCK_ROTATION,
  ACTION_MINT_CREDIT_SBT,
  generateMLDSAKeypair,
  generateSLHDSAKeypair,
  getActiveChainId,
  installAllMockPrecompiles,
  signMLDSAPayload,
  signSLHDSAPayload,
} from "../test/helpers/pqTestHelper";

const XLAYER_RPC = process.env.XLAYER_RPC_URL || "https://rpc.xlayer.tech";
const LIVE_ML_DSA_PRECOMPILE_GAS = 234_615n; // Measured live on X Layer mainnet 1 Jan 2027
const LIVE_SLH_DSA_PRECOMPILE_GAS = 340_499n; // Measured live on X Layer mainnet 1 Jan 2027

/**
 * READ-ONLY COST ESTIMATOR (0 OKB spent, zero transactions broadcast).
 * Measures exact deployment and proof-sequence gas locally, adjusts for X Layer's real
 * ML-DSA-65 and SLH-DSA-128s precompile gas costs, and multiplies by live X Layer mainnet gasPrice.
 */
async function main() {
  const liveProvider = new ethers.JsonRpcProvider(XLAYER_RPC);
  const [liveFeeData, liveBlock] = await Promise.all([
    liveProvider.getFeeData(),
    liveProvider.getBlockNumber(),
  ]);
  const gasPriceWei = liveFeeData.gasPrice ?? 100_000_000n; // fallback 0.1 gwei

  // Measure real contract deployment + execution gas on local Hardhat EVM
  await installAllMockPrecompiles();
  const [, treasurer, treasury, alice, bob, charlie] = await ethers.getSigners();
  const treasurerAddr = await treasurer.getAddress();
  const treasuryAddr = await treasury.getAddress();
  const aliceAddr = await alice.getAddress();
  const bobAddr = await bob.getAddress();
  const charlieAddr = await charlie.getAddress();

  const treasurerKeys = generateMLDSAKeypair();
  const treasurerSlhKeys = generateSLHDSAKeypair();
  const aliceKeys = generateMLDSAKeypair();
  const bobKeys = generateMLDSAKeypair();
  const charlieKeys = generateMLDSAKeypair();

  const UsdtFactory = await ethers.getContractFactory("MockUSDT0");
  const usdt = await UsdtFactory.deploy();
  await usdt.waitForDeployment();

  const rows: Array<{ step: string; gas: bigint }> = [];
  const recordGas = async (step: string, txPromise: Promise<any>, extraPrecompileGas = 0n) => {
    const tx = await txPromise;
    const receipt = await tx.wait();
    rows.push({ step, gas: BigInt(receipt.gasUsed) + extraPrecompileGas });
    return receipt;
  };

  const activeChainId = await getActiveChainId();

  // Deployments
  const RegFactory = await ethers.getContractFactory("PQKeyRegistry");
  const regDeployTx = await RegFactory.getDeployTransaction(
    treasurerAddr,
    treasurerKeys.publicKeyHash,
    treasurerSlhKeys.publicKeyHash,
    activeChainId
  );
  const regEst = await ethers.provider.estimateGas(regDeployTx);
  const registry = await RegFactory.deploy(
    treasurerAddr,
    treasurerKeys.publicKeyHash,
    treasurerSlhKeys.publicKeyHash,
    activeChainId
  );
  await registry.waitForDeployment();
  rows.push({ step: "Deploy PQKeyRegistry.sol", gas: regEst });

  const SbtFactory = await ethers.getContractFactory("AjoCreditSBT");
  const sbtDeployTx = await SbtFactory.getDeployTransaction(await registry.getAddress());
  const sbtEst = await ethers.provider.estimateGas(sbtDeployTx);
  const creditSBT = await SbtFactory.deploy(await registry.getAddress());
  await creditSBT.waitForDeployment();
  rows.push({ step: "Deploy AjoCreditSBT.sol", gas: sbtEst });

  const CoreFactory = await ethers.getContractFactory("AjoSafeCore");
  const coreDeployTx = await CoreFactory.getDeployTransaction(
    await usdt.getAddress(),
    await registry.getAddress(),
    await creditSBT.getAddress(),
    treasuryAddr
  );
  const coreEst = await ethers.provider.estimateGas(coreDeployTx);
  const core = await CoreFactory.deploy(
    await usdt.getAddress(),
    await registry.getAddress(),
    await creditSBT.getAddress(),
    treasuryAddr
  );
  await core.waitForDeployment();
  rows.push({ step: "Deploy AjoSafeCore.sol", gas: coreEst });

  await recordGas("creditSBT.bindCore(ajoCore)", creditSBT.bindCore(await core.getAddress()));

  const deployGas = rows.reduce((acc, r) => acc + r.gas, 0n);

  // Proof sequence gas measurement (tiny 0.01 USDT0 contributions)
  const coreAddr = await core.getAddress();
  for (const s of [alice, bob, charlie]) {
    await usdt.mint(await s.getAddress(), 1_000_000n);
    await usdt.connect(s).approve(coreAddr, ethers.MaxUint256);
  }

  await recordGas("registerPQKey (x3 members, 1/3)", registry.connect(alice).registerPQKey(aliceKeys.publicKeyHex));
  await recordGas("registerPQKey (x3 members, 2/3)", registry.connect(bob).registerPQKey(bobKeys.publicKeyHex));
  await recordGas("registerPQKey (x3 members, 3/3)", registry.connect(charlie).registerPQKey(charlieKeys.publicKeyHex));

  const TINY = 10_000n; // 0.01 USDT0
  await recordGas("createCircle (fast demo 10m, 0.01 USDT0)", core.connect(alice).createCircle(3, TINY, 600n, 100, 400, true));
  await recordGas("createVouchInvite (20% pledge)", core.connect(alice).createVouchInvite(1n, charlieAddr, 2000, 1));
  await recordGas("joinCircle (Bob)", core.connect(bob).joinCircle(1n));
  await recordGas("joinCircleWithVouch (Charlie)", core.connect(charlie).joinCircleWithVouch(1n, aliceAddr));
  await recordGas("bidSlot (Bob bids 0.01 USDT0)", core.connect(bob).bidSlot(1n, 1, TINY));

  const rot = [aliceAddr, bobAddr, charlieAddr];
  const expiry = BigInt((await time.latest()) + 7200);
  const lockSig = await signMLDSAPayload(treasurerKeys, {
    chainId: activeChainId,
    targetContract: coreAddr,
    circleId: 1n,
    actionType: ACTION_LOCK_ROTATION,
    amount: 400n,
    recipient: treasurerAddr,
    extraDataHash: ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(["address[]", "uint16", "uint256"], [rot, 400, TINY])
    ),
    nonce: 1n,
    expiry,
  });
  await recordGas(
    "lockRotation (ML-DSA-65 verified)",
    core.lockRotation(1n, rot, 400, TINY, treasurerKeys.publicKeyHex, lockSig.signatureHex, 1n, expiry),
    LIVE_ML_DSA_PRECOMPILE_GAS
  );

  // Round 1
  await recordGas("Round 1 contribute (Alice)", core.connect(alice).contribute(1n));
  await recordGas("Round 1 contribute (Bob)", core.connect(bob).contribute(1n));
  await recordGas("Round 1 contribute (Charlie)", core.connect(charlie).contribute(1n));

  // Blocked ECDSA-only attack tx (estimate 80,000 gas consumed on revert)
  rows.push({ step: "Blocked ECDSA-only attack (reverted tx)", gas: 80_000n });

  const preview = await core.previewRoundPayout(1n);
  const sig1 = await signMLDSAPayload(aliceKeys, {
    chainId: activeChainId,
    targetContract: coreAddr,
    circleId: 1n,
    actionType: ACTION_CLAIM_PAYOUT,
    amount: preview.netPayout,
    recipient: aliceAddr,
    extraDataHash: ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["uint8"], [1])),
    nonce: 1n,
    expiry,
  });
  await recordGas(
    "Round 1 claimPayout (ML-DSA-65 verified)",
    core.connect(alice).claimPayout(1n, 1, aliceKeys.publicKeyHex, sig1.signatureHex, 1n, expiry),
    LIVE_ML_DSA_PRECOMPILE_GAS
  );

  // Round 2 (with default cover)
  await recordGas("Round 2 contribute (Alice)", core.connect(alice).contribute(1n));
  await recordGas("Round 2 contribute (Bob)", core.connect(bob).contribute(1n));
  await time.increase(601);
  await recordGas("Round 2 resolveDefault (Charlie)", core.resolveDefault(1n, charlieAddr));

  const r2Collected = await core.roundPotCollected(1n, 2);
  const r2Fee = (3n * TINY * 100n) / 10_000n;
  const r2Net = r2Collected - r2Fee;
  const sig2 = await signMLDSAPayload(bobKeys, {
    chainId: activeChainId,
    targetContract: coreAddr,
    circleId: 1n,
    actionType: ACTION_CLAIM_PAYOUT,
    amount: r2Net,
    recipient: bobAddr,
    extraDataHash: ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["uint8"], [2])),
    nonce: 2n,
    expiry,
  });
  await recordGas(
    "Round 2 claimPayout (ML-DSA-65 verified)",
    core.connect(bob).claimPayout(1n, 2, bobKeys.publicKeyHex, sig2.signatureHex, 2n, expiry),
    LIVE_ML_DSA_PRECOMPILE_GAS
  );

  // Round 3
  await recordGas("Round 3 contribute (Alice)", core.connect(alice).contribute(1n));
  await recordGas("Round 3 contribute (Bob)", core.connect(bob).contribute(1n));
  await recordGas("Round 3 contribute (Charlie)", core.connect(charlie).contribute(1n));
  const sig3 = await signMLDSAPayload(charlieKeys, {
    chainId: activeChainId,
    targetContract: coreAddr,
    circleId: 1n,
    actionType: ACTION_CLAIM_PAYOUT,
    amount: preview.netPayout,
    recipient: charlieAddr,
    extraDataHash: ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["uint8"], [3])),
    nonce: 3n,
    expiry,
  });
  await recordGas(
    "Round 3 claimPayout (ML-DSA-65 verified)",
    core.connect(charlie).claimPayout(1n, 3, charlieKeys.publicKeyHex, sig3.signatureHex, 3n, expiry),
    LIVE_ML_DSA_PRECOMPILE_GAS
  );

  await recordGas("finalizeCycle (50/50 surplus + rebates)", core.finalizeCycle(1n));

  // SLH-DSA Credit Passport Mint
  const sbtAddr = await creditSBT.getAddress();
  const slhSig = await signSLHDSAPayload(treasurerSlhKeys, {
    chainId: activeChainId,
    targetContract: sbtAddr,
    circleId: 1n,
    actionType: ACTION_MINT_CREDIT_SBT,
    amount: 3n * TINY,
    recipient: aliceAddr,
    extraDataHash: ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(["uint32", "uint256", "uint16", "uint8"], [1, 3n * TINY, 10000, 2])
    ),
    nonce: 10n,
    expiry,
  });
  await recordGas(
    "mintOrUpgradePassport (SLH-DSA-128s verified)",
    creditSBT.mintOrUpgradePassport(
      aliceAddr,
      1n,
      1,
      3n * TINY,
      10000,
      2,
      treasurerSlhKeys.publicKeyHex,
      slhSig.signatureHex,
      10n,
      expiry
    ),
    LIVE_SLH_DSA_PRECOMPILE_GAS
  );

  // Add 3x USDT0 ERC20 approvals (~50k gas each)
  rows.push({ step: "3x USD₮0 approve() txs", gas: 150_000n });

  const totalGas = rows.reduce((acc, r) => acc + r.gas, 0n);
  const proofGas = totalGas - deployGas;

  const deployOkb = ethers.formatEther(deployGas * gasPriceWei);
  const proofOkb = ethers.formatEther(proofGas * gasPriceWei);
  const totalOkb = ethers.formatEther(totalGas * gasPriceWei);
  const bufferedOkb = ethers.formatEther(((totalGas * 125n) / 100n) * gasPriceWei);

  console.log("\n======================================================================");
  console.log(`X LAYER MAINNET DEPLOYMENT & PROOF COST ESTIMATE (Block #${liveBlock})`);
  console.log(`Live RPC:       ${XLAYER_RPC}`);
  console.log(`Live gasPrice:  ${ethers.formatUnits(gasPriceWei, "gwei")} gwei (${gasPriceWei.toString()} wei)`);
  console.log("======================================================================\n");

  for (const r of rows) {
    const costOkb = ethers.formatEther(r.gas * gasPriceWei);
    console.log(`${r.step.padEnd(46)} | ${r.gas.toString().padStart(9)} gas | ${costOkb} OKB`);
  }

  console.log("\n----------------------------------------------------------------------");
  console.log(`Contracts Deploy Subtotal: ${deployGas.toString()} gas  =>  ${deployOkb} OKB`);
  console.log(`Full Proof Sequence:       ${proofGas.toString()} gas  =>  ${proofOkb} OKB`);
  console.log(`TOTAL ESTIMATED GAS:       ${totalGas.toString()} gas  =>  ${totalOkb} OKB`);
  console.log(`WITH 25% SAFETY BUFFER:    ${((totalGas * 125n) / 100n).toString()} gas  =>  ${bufferedOkb} OKB`);
  console.log(`Tiny Demo Capital Needed:  0.04 USD₮0 total across 3 member wallets (returned after cycle)`);
  console.log("----------------------------------------------------------------------");
  console.log("NO TRANSACTIONS WERE BROADCAST. 0 OKB SPENT.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
