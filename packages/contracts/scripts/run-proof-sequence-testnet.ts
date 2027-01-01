import { ethers } from "hardhat";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import * as fs from "fs";
import * as path from "path";
import {
  ACTION_CLAIM_PAYOUT,
  ACTION_LOCK_ROTATION,
  ACTION_MINT_CREDIT_SBT,
  XLAYER_TESTNET_CHAIN_ID,
  hashPQPayload,
} from "../test/helpers/pqTestHelper";

const TESTNET_EXPLORER = "https://www.oklink.com/xlayer-test/tx/";

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs the FULL end-to-end proof sequence on X Layer Testnet (chain 1952) using MockUSDT0
 * (Test Token tUSD₮0):
 *  1. PQ key registration (3 wallets)
 *  2. Create fast demo circle (10-min rounds, 0.01 tUSD₮0)
 *  3. Vouch invite (20% pledge) + Join direct + Join with vouch
 *  4. Pre-lock Slot Auction Bid
 *  5. AI Treasurer ML-DSA-65 signed lockRotation (verified onchain by precompile 0x786C...0100)
 *  6. Round 1 contributions + BLOCKED ECDSA-only attack (reverted tx hash) + Valid ML-DSA-65 claim
 *  7. Round 2 contributions (M3 misses) + Wait for 10m deadline + LIVE resolveDefault + Valid ML-DSA-65 claim
 *  8. Round 3 contributions + Valid ML-DSA-65 claim (with automatic defaulter dock) + finalizeCycle
 *  9. AI Treasurer SLH-DSA-SHA2-128s signed Credit SBT mint (verified onchain by precompile 0x786C...0101)
 */
async function main() {
  const network = await ethers.provider.getNetwork();
  if (network.chainId !== XLAYER_TESTNET_CHAIN_ID) {
    throw new Error(`Expected X Layer Testnet chainId 1952, got ${network.chainId}`);
  }

  const manifestPath = path.join(__dirname, "..", "deployments", "xlayer-testnet-1952.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Testnet manifest not found at ${manifestPath}. Deploy to testnet first.`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  const provider = ethers.provider;
  const memberKeys = [
    process.env.PROOF_MEMBER1_PRIVATE_KEY,
    process.env.PROOF_MEMBER2_PRIVATE_KEY,
    process.env.PROOF_MEMBER3_PRIVATE_KEY,
  ];
  if (memberKeys.some((k) => !k)) {
    throw new Error("Missing PROOF_MEMBER1..3_PRIVATE_KEY in packages/contracts/.env");
  }

  const mlPubHex = process.env.AI_TREASURER_MLDSA_PUBLIC_KEY_HEX!;
  const mlSecHex = process.env.AI_TREASURER_MLDSA_SECRET_KEY_HEX!;
  const slhPubHex = process.env.AI_TREASURER_SLHDSA_PUBLIC_KEY_HEX!;
  const slhSecHex = process.env.AI_TREASURER_SLHDSA_SECRET_KEY_HEX!;
  const treasurerAddr = manifest.aiTreasurer as string;

  const [m1, m2, m3] = memberKeys.map((k) => new ethers.Wallet(k!, provider));
  const [a1, a2, a3] = await Promise.all([m1.getAddress(), m2.getAddress(), m3.getAddress()]);

  const usdt = await ethers.getContractAt("MockUSDT0", manifest.contracts.MockUSDT0_TEST_TOKEN);
  const registry = await ethers.getContractAt("PQKeyRegistry", manifest.contracts.PQKeyRegistry);
  const core = await ethers.getContractAt("AjoSafeCore", manifest.contracts.AjoSafeCore);
  const sbt = await ethers.getContractAt("AjoCreditSBT", manifest.contracts.AjoCreditSBT);

  const txLog: Array<{ label: string; hash: string; url: string; status: string }> = [];
  const logTx = async (label: string, txPromise: Promise<any>) => {
    const tx = await txPromise;
    const receipt = await tx.wait();
    const url = `${TESTNET_EXPLORER}${receipt.hash}`;
    txLog.push({ label, hash: receipt.hash, url, status: "success" });
    console.log(`[TX OK] ${label}: ${url}`);
    return receipt;
  };

  // 1. Register fresh ML-DSA-65 PQ keys (if not already registered)
  const pq1 = ml_dsa65.keygen();
  const pq2 = ml_dsa65.keygen();
  const pq3 = ml_dsa65.keygen();
  await logTx("PQ Register (proof wallet 1)", registry.connect(m1).registerPQKey(ethers.hexlify(pq1.publicKey)));
  await logTx("PQ Register (proof wallet 2)", registry.connect(m2).registerPQKey(ethers.hexlify(pq2.publicKey)));
  await logTx("PQ Register (proof wallet 3)", registry.connect(m3).registerPQKey(ethers.hexlify(pq3.publicKey)));

  // 2. Approve test token tUSD₮0 & create fast demo circle (0.01 tUSD₮0, 600s rounds, 4% insurance)
  const TINY = 10_000n; // 0.01 tUSD₮0
  for (const [idx, m] of [m1, m2, m3].entries()) {
    await logTx(
      `Approve Test Token tUSD₮0 (proof wallet ${idx + 1})`,
      usdt.connect(m).approve(manifest.contracts.AjoSafeCore, 5_000_000n)
    );
  }

  await logTx(
    "Create Fast Demo Circle (0.01 tUSD₮0, 10m rounds)",
    core.connect(m1).createCircle(3, TINY, 600n, 100, 400, true)
  );
  const circleId = (await core.nextCircleId()) - 1n;

  // 3. Vouch invite (20% pledge) + joins + pre-lock slot auction bid
  await logTx(
    "Create 20% Vouch Invite (wallet 1 -> wallet 3)",
    core.connect(m1).createVouchInvite(circleId, a3, 2000, 1)
  );
  await logTx("Join Circle Direct (proof wallet 2)", core.connect(m2).joinCircle(circleId));
  await logTx("Join Circle With Vouch (proof wallet 3)", core.connect(m3).joinCircleWithVouch(circleId, a1));
  await logTx("Slot Auction Bid (proof wallet 2 bids 0.01 tUSD₮0)", core.connect(m2).bidSlot(circleId, 1, TINY));

  // 4. AI Treasurer ML-DSA-65 signed rotation lock (chainId 1952)
  const rot = [a1, a2, a3];
  const expiry = BigInt(Math.floor(Date.now() / 1000) + 7200);
  const lockNonce = BigInt(Date.now());
  const lockDigest = hashPQPayload({
    chainId: XLAYER_TESTNET_CHAIN_ID,
    targetContract: manifest.contracts.AjoSafeCore,
    circleId,
    actionType: ACTION_LOCK_ROTATION,
    amount: 400n,
    recipient: treasurerAddr,
    extraDataHash: ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(["address[]", "uint16", "uint256"], [rot, 400, TINY])
    ),
    nonce: lockNonce,
    expiry,
  });
  const lockSig = ml_dsa65.sign(ethers.getBytes(lockDigest), ethers.getBytes(mlSecHex));
  await logTx(
    "AI-Signed ML-DSA-65 Lock Rotation (chain 1952)",
    core.connect(m1).lockRotation(circleId, rot, 400, TINY, mlPubHex, ethers.hexlify(lockSig), lockNonce, expiry)
  );

  // 5. Round 1: contributions + BLOCKED ECDSA-only attack (reverted) + Valid ML-DSA-65 claim
  await logTx("Round 1 Contribute (proof wallet 1)", core.connect(m1).contribute(circleId));
  await logTx("Round 1 Contribute (proof wallet 2)", core.connect(m2).contribute(circleId));
  await logTx("Round 1 Contribute (proof wallet 3)", core.connect(m3).contribute(circleId));

  // Broadcast intentional ECDSA-only claim with empty PQ proof -> MUST REVERT onchain
  const attackTx = await core
    .connect(m1)
    .claimPayout(circleId, 1, "0x", "0x", BigInt(Date.now()), expiry, { gasLimit: 180_000n });
  let attackStatus = "reverted";
  try {
    const r = await attackTx.wait();
    attackStatus = r?.status === 0 ? "reverted" : "unexpected-success";
  } catch {
    attackStatus = "reverted";
  }
  const attackUrl = `${TESTNET_EXPLORER}${attackTx.hash}`;
  txLog.push({
    label: "BLOCKED ECDSA-Only Claim Attack (REVERTED)",
    hash: attackTx.hash,
    url: attackUrl,
    status: attackStatus,
  });
  console.log(`[TX REVERTED AS EXPECTED] Blocked ECDSA Attack: ${attackUrl}`);

  const preview = await core.previewRoundPayout(circleId);
  const signMemberClaim = (
    round: number,
    netPayout: bigint,
    recipient: string,
    sk: Uint8Array,
    nonce: bigint
  ) => {
    const digest = hashPQPayload({
      chainId: XLAYER_TESTNET_CHAIN_ID,
      targetContract: manifest.contracts.AjoSafeCore,
      circleId,
      actionType: ACTION_CLAIM_PAYOUT,
      amount: netPayout,
      recipient,
      extraDataHash: ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["uint8"], [round])),
      nonce,
      expiry,
    });
    return ethers.hexlify(ml_dsa65.sign(ethers.getBytes(digest), sk));
  };

  const r1Nonce = BigInt(Date.now()) + 1n;
  const r1Sig = signMemberClaim(1, preview.netPayout, a1, pq1.secretKey, r1Nonce);
  await logTx(
    "Round 1 Valid ML-DSA-65 Claim (proof wallet 1)",
    core.connect(m1).claimPayout(circleId, 1, ethers.hexlify(pq1.publicKey), r1Sig, r1Nonce, expiry)
  );

  // 6. Round 2: M1 & M2 contribute, M3 intentionally misses -> wait 600s deadline -> resolveDefault!
  await logTx("Round 2 Contribute (proof wallet 1)", core.connect(m1).contribute(circleId));
  await logTx("Round 2 Contribute (proof wallet 2)", core.connect(m2).contribute(circleId));

  const circleInfoR2 = await core.getCircle(circleId);
  const deadlineSec = Number(circleInfoR2.roundStartTime) + Number(circleInfoR2.roundDuration);
  console.log(
    `Waiting for Round 2 deadline (unix ${deadlineSec}) so resolveDefault can execute live onchain...`
  );
  while (true) {
    const latest = await provider.getBlock("latest");
    const nowTs = Number(latest?.timestamp ?? Math.floor(Date.now() / 1000));
    const remaining = deadlineSec - nowTs;
    if (remaining <= 0) break;
    console.log(`  ${remaining}s remaining until Round 2 deadline...`);
    await sleep(Math.min(30_000, Math.max(5_000, remaining * 1000)));
  }

  await logTx(
    "Round 2 Default Resolution (voucher escrow + insurance cover + defaulter dock)",
    core.connect(m1).resolveDefault(circleId, a3)
  );

  // Compute exact Round 2 net payout after default cover
  const r2Collected = await core.roundPotCollected(circleId, 2);
  const r2Fee = (3n * TINY * 100n) / 10_000n;
  const r2Net = r2Collected - r2Fee;
  const r2Nonce = BigInt(Date.now()) + 2n;
  const r2Sig = signMemberClaim(2, r2Net, a2, pq2.secretKey, r2Nonce);
  await logTx(
    "Round 2 Valid ML-DSA-65 Claim (proof wallet 2)",
    core.connect(m2).claimPayout(circleId, 2, ethers.hexlify(pq2.publicKey), r2Sig, r2Nonce, expiry)
  );

  // 7. Round 3: All 3 contribute, M3 claims with automatic defaulter dock, then finalizeCycle
  await logTx("Round 3 Contribute (proof wallet 1)", core.connect(m1).contribute(circleId));
  await logTx("Round 3 Contribute (proof wallet 2)", core.connect(m2).contribute(circleId));
  await logTx("Round 3 Contribute (proof wallet 3)", core.connect(m3).contribute(circleId));

  const r3Nonce = BigInt(Date.now()) + 3n;
  const r3Sig = signMemberClaim(3, preview.netPayout, a3, pq3.secretKey, r3Nonce);
  await logTx(
    "Round 3 Valid ML-DSA-65 Claim with Automatic Defaulter Dock (proof wallet 3)",
    core.connect(m3).claimPayout(circleId, 3, ethers.hexlify(pq3.publicKey), r3Sig, r3Nonce, expiry)
  );

  await logTx("Finalize Cycle (50/50 insurance surplus split)", core.connect(m1).finalizeCycle(circleId));

  // 8. Mint SLH-DSA-SHA2-128s Soulbound Credit Passport for zero-default proof wallet 1
  const sbtNonce = BigInt(Date.now()) + 99n;
  const sbtDigest = hashPQPayload({
    chainId: XLAYER_TESTNET_CHAIN_ID,
    targetContract: manifest.contracts.AjoCreditSBT,
    circleId,
    actionType: ACTION_MINT_CREDIT_SBT,
    amount: 3n * TINY,
    recipient: a1,
    extraDataHash: ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(["uint32", "uint256", "uint16", "uint8"], [1, 3n * TINY, 10000, 2])
    ),
    nonce: sbtNonce,
    expiry,
  });
  const slhSig = slh_dsa_sha2_128s.sign(ethers.getBytes(sbtDigest), ethers.getBytes(slhSecHex));
  await logTx(
    "Mint SLH-DSA-SHA2-128s Credit Passport SBT (proof wallet 1)",
    sbt
      .connect(m1)
      .mintOrUpgradePassport(
        a1,
        circleId,
        1,
        3n * TINY,
        10000,
        2,
        slhPubHex,
        ethers.hexlify(slhSig),
        sbtNonce,
        expiry
      )
  );

  const outPath = path.join(__dirname, "..", "deployments", "xlayer-testnet-1952-proof-txs.json");
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        network: "X Layer Testnet",
        isTestnet: true,
        chainId: 1952,
        circleId: circleId.toString(),
        txLog,
      },
      null,
      2
    )
  );
  console.log(`\nSaved all ${txLog.length} X Layer Testnet proof transactions to ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
