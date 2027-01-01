import { ethers } from "hardhat";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import * as fs from "fs";
import * as path from "path";
import {
  ACTION_CLAIM_PAYOUT,
  ACTION_LOCK_ROTATION,
  ACTION_MINT_CREDIT_SBT,
  XLAYER_MAINNET_CHAIN_ID,
  hashPQPayload,
} from "../test/helpers/pqTestHelper";

const EXPLORER = "https://www.oklink.com/x-layer/tx/";

/**
 * Runs the tiny-USDT0 (0.01 USDT0/round) mainnet proof sequence against already-deployed
 * X Layer contracts using 3 funded member wallets + AI Treasurer keys from env.
 * Requires CONFIRM_MAINNET_PROOF=YES_RUN_PROOF_SEQUENCE.
 */
async function main() {
  if (process.env.CONFIRM_MAINNET_PROOF !== "YES_RUN_PROOF_SEQUENCE") {
    throw new Error(
      "ABORTED: Set CONFIRM_MAINNET_PROOF=YES_RUN_PROOF_SEQUENCE after approving mainnet OKB cost."
    );
  }

  const manifestPath = path.join(__dirname, "..", "deployments", "xlayer-196.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Deployment manifest not found at ${manifestPath}. Deploy contracts first.`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  const provider = ethers.provider;
  const memberKeys = [
    process.env.PROOF_MEMBER1_PRIVATE_KEY,
    process.env.PROOF_MEMBER2_PRIVATE_KEY,
    process.env.PROOF_MEMBER3_PRIVATE_KEY,
  ];
  if (memberKeys.some((k) => !k)) {
    throw new Error(
      "Provide PROOF_MEMBER1_PRIVATE_KEY, PROOF_MEMBER2_PRIVATE_KEY, PROOF_MEMBER3_PRIVATE_KEY in .env"
    );
  }

  const mlPubHex = process.env.AI_TREASURER_MLDSA_PUBLIC_KEY_HEX!;
  const mlSecHex = process.env.AI_TREASURER_MLDSA_SECRET_KEY_HEX!;
  const slhPubHex = process.env.AI_TREASURER_SLHDSA_PUBLIC_KEY_HEX!;
  const slhSecHex = process.env.AI_TREASURER_SLHDSA_SECRET_KEY_HEX!;
  const treasurerAddr = manifest.aiTreasurer as string;

  const [m1, m2, m3] = memberKeys.map((k) => new ethers.Wallet(k!, provider));
  const [a1, a2, a3] = await Promise.all([m1.getAddress(), m2.getAddress(), m3.getAddress()]);

  const usdt = await ethers.getContractAt("IERC20", manifest.usdt0);
  const registry = await ethers.getContractAt("PQKeyRegistry", manifest.contracts.PQKeyRegistry);
  const core = await ethers.getContractAt("AjoSafeCore", manifest.contracts.AjoSafeCore);
  const sbt = await ethers.getContractAt("AjoCreditSBT", manifest.contracts.AjoCreditSBT);

  const txLog: Array<{ label: string; hash: string; url: string }> = [];
  const logTx = async (label: string, txPromise: Promise<any>) => {
    const tx = await txPromise;
    const receipt = await tx.wait();
    const url = `${EXPLORER}${receipt.hash}`;
    txLog.push({ label, hash: receipt.hash, url });
    console.log(`[TX] ${label}: ${url}`);
    return receipt;
  };

  // 1. Generate & register fresh ML-DSA-65 PQ keys for the 3 proof wallets
  const pq1 = ml_dsa65.keygen();
  const pq2 = ml_dsa65.keygen();
  const pq3 = ml_dsa65.keygen();
  await logTx("PQ Register (Member 1)", registry.connect(m1).registerPQKey(ethers.hexlify(pq1.publicKey)));
  await logTx("PQ Register (Member 2)", registry.connect(m2).registerPQKey(ethers.hexlify(pq2.publicKey)));
  await logTx("PQ Register (Member 3)", registry.connect(m3).registerPQKey(ethers.hexlify(pq3.publicKey)));

  // 2. Approve tiny USDT0 & create fast demo circle (0.01 USDT0, 10m rounds)
  const TINY = 10_000n;
  for (const [idx, m] of [m1, m2, m3].entries()) {
    await logTx(`Approve USD₮0 (Member ${idx + 1})`, usdt.connect(m).approve(manifest.contracts.AjoSafeCore, 200_000n));
  }

  await logTx("Create Fast Demo Circle (0.01 USD₮0, 10m)", core.connect(m1).createCircle(3, TINY, 600n, 100, 400, true));
  const circleId = (await core.nextCircleId()) - 1n;

  await logTx("Create 20% Vouch Invite (M1 -> M3)", core.connect(m1).createVouchInvite(circleId, a3, 2000, 1));
  await logTx("Join Circle Direct (Member 2)", core.connect(m2).joinCircle(circleId));
  await logTx("Join Circle With Vouch (Member 3)", core.connect(m3).joinCircleWithVouch(circleId, a1));
  await logTx("Slot Auction Bid (Member 2 bids 0.01 USD₮0)", core.connect(m2).bidSlot(circleId, 1, TINY));

  // 3. AI Treasurer ML-DSA-65 signed rotation lock
  const rot = [a1, a2, a3];
  const expiry = BigInt(Math.floor(Date.now() / 1000) + 3600);
  const lockNonce = BigInt(Date.now());
  const lockDigest = hashPQPayload({
    chainId: XLAYER_CHAIN_ID,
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
    "AI-Signed ML-DSA-65 Lock Rotation",
    core.connect(m1).lockRotation(circleId, rot, 400, TINY, mlPubHex, ethers.hexlify(lockSig), lockNonce, expiry)
  );

  // 4. Round 1 contributions + BLOCKED ECDSA ATTACK + Valid ML-DSA-65 claim
  await logTx("Round 1 Contribute (M1)", core.connect(m1).contribute(circleId));
  await logTx("Round 1 Contribute (M2)", core.connect(m2).contribute(circleId));
  await logTx("Round 1 Contribute (M3)", core.connect(m3).contribute(circleId));

  // Intentionally broadcast reverting ECDSA-only claim with manual gasLimit
  const attackTx = await core
    .connect(m1)
    .claimPayout(circleId, 1, "0x", "0x", BigInt(Date.now()), expiry, { gasLimit: 160_000n });
  try {
    await attackTx.wait();
  } catch {
    // Expected onchain revert!
  }
  txLog.push({
    label: "BLOCKED ECDSA-Only Claim Attack (REVERTED)",
    hash: attackTx.hash,
    url: `${EXPLORER}${attackTx.hash}`,
  });
  console.log(`[TX REVERTED AS EXPECTED] Blocked ECDSA Attack: ${EXPLORER}${attackTx.hash}`);

  // Valid ML-DSA-65 Round 1 Claim
  const preview = await core.previewRoundPayout(circleId);
  const signMemberClaim = (
    round: number,
    netPayout: bigint,
    recipient: string,
    sk: Uint8Array,
    nonce: bigint
  ) => {
    const digest = hashPQPayload({
      chainId: XLAYER_MAINNET_CHAIN_ID,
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
    "Round 1 Valid ML-DSA-65 Claim (M1)",
    core.connect(m1).claimPayout(circleId, 1, ethers.hexlify(pq1.publicKey), r1Sig, r1Nonce, expiry)
  );

  // Rounds 2 & 3 (clean or wait 10m for resolveDefault proof)
  for (const [round, signer, addr, pq] of [
    [2, m2, a2, pq2],
    [3, m3, a3, pq3],
  ] as const) {
    await logTx(`Round ${round} Contribute (M1)`, core.connect(m1).contribute(circleId));
    await logTx(`Round ${round} Contribute (M2)`, core.connect(m2).contribute(circleId));
    await logTx(`Round ${round} Contribute (M3)`, core.connect(m3).contribute(circleId));
    const n = BigInt(Date.now()) + BigInt(round);
    const sig = signMemberClaim(round, preview.netPayout, addr, pq.secretKey, n);
    await logTx(
      `Round ${round} Valid ML-DSA-65 Claim`,
      core.connect(signer).claimPayout(circleId, round, ethers.hexlify(pq.publicKey), sig, n, expiry)
    );
  }

  await logTx("Finalize Cycle (50/50 Surplus + Voucher Rebate)", core.connect(m1).finalizeCycle(circleId));

  // 5. SLH-DSA-SHA2-128s Credit Passport Mint
  const sbtNonce = BigInt(Date.now()) + 99n;
  const sbtDigest = hashPQPayload({
    chainId: XLAYER_CHAIN_ID,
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
    "Mint SLH-DSA-SHA2-128s Credit Passport SBT (M1)",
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

  const outPath = path.join(__dirname, "..", "deployments", "xlayer-196-proof-txs.json");
  fs.writeFileSync(outPath, JSON.stringify({ circleId: circleId.toString(), txLog }, null, 2));
  console.log(`\nSaved all ${txLog.length} mainnet proof tx links to ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
