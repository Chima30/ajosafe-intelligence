import assert from "node:assert/strict";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { bytesToHex, concatHex, createPublicClient, http, type Address } from "viem";
import {
  DEFAULT_USDT0_ADDRESS,
  ML_DSA_65_PRECOMPILE,
  SLH_DSA_128S_PRECOMPILE,
  xLayerMainnet,
} from "../src/lib/contracts/config";
import { scoreCircleLive } from "../src/lib/treasurer/scoring";
import {
  computeCreditTierFromStats,
  signCreditAttestationSLHDSA,
  signRotationProposalMLDSA,
} from "../src/lib/treasurer/signer";

async function run() {
  const rpcUrl = process.env.XLAYER_RPC_URL || "https://rpc.xlayer.tech";
  console.log(`Testing Stage 3 AI Treasurer against LIVE X Layer RPC: ${rpcUrl}`);

  // 1. Live X Layer RPC scoring test with 3 real addresses
  const sampleMembers: Address[] = [
    "0x000000000000000000000000000000000000dEaD",
    DEFAULT_USDT0_ADDRESS,
    "0x0000000000000000000000000000000000000001",
  ];

  const scoring = await scoreCircleLive({
    rpcUrl,
    usdt0Address: DEFAULT_USDT0_ADDRESS,
    members: sampleMembers,
    contributionAmountMicro: 1_000_000n, // 1.00 USDT0
    minInsuranceBps: 100,
    maxInsuranceBps: 400,
  });

  assert.equal(scoring.chainId, 196, "Expected chainId 196");
  assert.ok(BigInt(scoring.blockNumber) > 0n, "Expected live X Layer block number > 0");
  assert.equal(scoring.rotationOrder.length, 3, "Expected 3 members in rotation order");
  assert.ok(
    scoring.recommendedInsuranceRateBps >= 100 && scoring.recommendedInsuranceRateBps <= 400,
    "Insurance rate must be within 1%–4%"
  );
  assert.ok(
    BigInt(scoring.recommendedSlotAuctionFloorMicro) >= 10_000n &&
      BigInt(scoring.recommendedSlotAuctionFloorMicro) <= 1_000_000n,
    "Slot floor must be within bounds"
  );

  // Verify exact 40/25/20/15 weighted math sums to totalScore for every member
  for (const m of scoring.members) {
    const sum =
      Math.round(
        (m.breakdown.sbtRepayment.weightedPoints +
          m.breakdown.vouchBacking.weightedPoints +
          m.breakdown.walletMaturity.weightedPoints +
          m.breakdown.liquidityRatio.weightedPoints) *
          100
      ) / 100;
    assert.equal(sum, m.totalScore, `Feature math mismatch for ${m.address}`);
    assert.equal(m.breakdown.sbtRepayment.weight, 40);
    assert.equal(m.breakdown.vouchBacking.weight, 25);
    assert.equal(m.breakdown.walletMaturity.weight, 20);
    assert.equal(m.breakdown.liquidityRatio.weight, 15);
  }
  console.log(
    `[PASS] Live X Layer RPC scoring (block ${scoring.blockNumber}): avgScore=${scoring.averageScore}, insuranceRate=${scoring.recommendedInsuranceRateBps}bps, slotFloor=${scoring.recommendedSlotAuctionFloorMicro}`
  );

  // 2. Real ML-DSA-65 rotation signing verified LIVE against X Layer mainnet precompile 0x786C...0100
  const mlKp = ml_dsa65.keygen();
  const slhKp = slh_dsa_sha2_128s.keygen();
  const testKeys = {
    treasurerAddress: "0x1111111111111111111111111111111111111111" as Address,
    mldsaPublicKeyHex: bytesToHex(mlKp.publicKey),
    mldsaSecretKeyHex: bytesToHex(mlKp.secretKey),
    slhdsaPublicKeyHex: bytesToHex(slhKp.publicKey),
    slhdsaSecretKeyHex: bytesToHex(slhKp.secretKey),
  };

  const rotSigned = signRotationProposalMLDSA({
    coreAddress: "0x2222222222222222222222222222222222222222",
    circleId: 1n,
    rotationOrder: scoring.rotationOrder,
    insuranceRateBps: scoring.recommendedInsuranceRateBps,
    slotAuctionFloor: BigInt(scoring.recommendedSlotAuctionFloorMicro),
    nonce: 1n,
    expiry: BigInt(Math.floor(Date.now() / 1000) + 1800),
    keys: testKeys,
  });

  const client = createPublicClient({
    chain: xLayerMainnet,
    transport: http(rpcUrl),
  });

  const mlPrecompileCall = await client.call({
    to: ML_DSA_65_PRECOMPILE,
    data: concatHex([
      rotSigned.treasurerPublicKeyHex,
      rotSigned.signatureHex,
      rotSigned.payloadDigest,
    ]),
  });
  assert.equal(
    BigInt(mlPrecompileCall.data ?? "0x0"),
    1n,
    "Live X Layer ML-DSA-65 precompile must return 1 for signed rotation proposal"
  );
  console.log("[PASS] ML-DSA-65 rotation proposal verified LIVE on X Layer precompile 0x786C...0100");

  // 3. Real SLH-DSA-SHA2-128s credit attestation verified LIVE against X Layer mainnet precompile 0x786C...0101
  const tier = computeCreditTierFromStats(1, 10_000);
  assert.equal(tier, 2, "1 cycle at 100% on-time should earn Tier 2 (Silver)");

  const creditSigned = signCreditAttestationSLHDSA({
    creditSbtAddress: "0x3333333333333333333333333333333333333333",
    circleId: 1n,
    member: sampleMembers[0],
    cyclesCompleted: 1,
    totalUsdtSettled: 3_000_000n,
    onTimeRatioBps: 10_000,
    tier,
    nonce: 2n,
    expiry: BigInt(Math.floor(Date.now() / 1000) + 1800),
    keys: testKeys,
  });

  const slhPrecompileCall = await client.call({
    to: SLH_DSA_128S_PRECOMPILE,
    data: concatHex([
      creditSigned.slhPublicKeyHex,
      creditSigned.attestationHash,
      creditSigned.slhSignatureHex,
    ]),
  });
  assert.equal(
    BigInt(slhPrecompileCall.data ?? "0x0"),
    1n,
    "Live X Layer SLH-DSA-128s precompile must return 1 for signed credit attestation"
  );
  console.log("[PASS] SLH-DSA-SHA2-128s credit attestation verified LIVE on X Layer precompile 0x786C...0101");

  console.log("ALL STAGE 3 AI TREASURER TESTS PASSED!");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
