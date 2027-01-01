import assert from "node:assert/strict";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { bytesToHex, concatHex, createPublicClient, http, type Address } from "viem";
import {
  MAINNET_USDT0_ADDRESS,
  ML_DSA_65_PRECOMPILE,
  SLH_DSA_128S_PRECOMPILE,
  xLayerMainnet,
  xLayerTestnet,
} from "../src/lib/contracts/config";
import { scoreCircleLive } from "../src/lib/treasurer/scoring";
import {
  computeCreditTierFromStats,
  signCreditAttestationSLHDSA,
  signRotationProposalMLDSA,
} from "../src/lib/treasurer/signer";

async function run() {
  const sampleMembers: Address[] = [
    "0x000000000000000000000000000000000000dEaD",
    MAINNET_USDT0_ADDRESS,
    "0x0000000000000000000000000000000000000001",
  ];

  // 1. Live X Layer TESTNET (1952) RPC scoring
  const testnetRpc = "https://testrpc.xlayer.tech/terigon";
  const testnetScoring = await scoreCircleLive({
    chainId: 1952,
    rpcUrl: testnetRpc,
    usdt0Address: null,
    members: sampleMembers,
    contributionAmountMicro: 1_000_000n,
    minInsuranceBps: 100,
    maxInsuranceBps: 400,
  });

  assert.equal(testnetScoring.chainId, 1952, "Expected chainId 1952 for testnet");
  assert.ok(BigInt(testnetScoring.blockNumber) > 0n, "Expected live testnet block number > 0");
  assert.equal(testnetScoring.rotationOrder.length, 3);
  console.log(
    `[PASS] Live X Layer TESTNET (1952, block ${testnetScoring.blockNumber}): avgScore=${testnetScoring.averageScore}, insuranceRate=${testnetScoring.recommendedInsuranceRateBps}bps`
  );

  // 2. Verify ML-DSA-65 & SLH-DSA-128s payloads signed for chainId 1952 against LIVE X Layer Testnet precompiles
  const mlKp = ml_dsa65.keygen();
  const slhKp = slh_dsa_sha2_128s.keygen();
  const testKeys = {
    treasurerAddress: "0x1111111111111111111111111111111111111111" as Address,
    mldsaPublicKeyHex: bytesToHex(mlKp.publicKey),
    mldsaSecretKeyHex: bytesToHex(mlKp.secretKey),
    slhdsaPublicKeyHex: bytesToHex(slhKp.publicKey),
    slhdsaSecretKeyHex: bytesToHex(slhKp.secretKey),
  };

  const rotTestnet = signRotationProposalMLDSA({
    chainId: 1952n,
    coreAddress: "0x2222222222222222222222222222222222222222",
    circleId: 1n,
    rotationOrder: testnetScoring.rotationOrder,
    insuranceRateBps: testnetScoring.recommendedInsuranceRateBps,
    slotAuctionFloor: BigInt(testnetScoring.recommendedSlotAuctionFloorMicro),
    nonce: 1n,
    expiry: BigInt(Math.floor(Date.now() / 1000) + 1800),
    keys: testKeys,
  });

  const testnetClient = createPublicClient({
    chain: xLayerTestnet,
    transport: http(testnetRpc),
  });

  const mlTestRes = await testnetClient.call({
    to: ML_DSA_65_PRECOMPILE,
    data: concatHex([
      rotTestnet.treasurerPublicKeyHex,
      rotTestnet.signatureHex,
      rotTestnet.payloadDigest,
    ]),
  });
  assert.equal(BigInt(mlTestRes.data ?? "0x0"), 1n, "Testnet ML-DSA-65 precompile must return 1");
  console.log("[PASS] ML-DSA-65 rotation proposal (chain 1952) verified LIVE on X Layer Testnet 0x786C...0100");

  const tier = computeCreditTierFromStats(1, 10_000);
  const creditTestnet = signCreditAttestationSLHDSA({
    chainId: 1952n,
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

  const slhTestRes = await testnetClient.call({
    to: SLH_DSA_128S_PRECOMPILE,
    data: concatHex([
      creditTestnet.slhPublicKeyHex,
      creditTestnet.attestationHash,
      creditTestnet.slhSignatureHex,
    ]),
  });
  assert.equal(BigInt(slhTestRes.data ?? "0x0"), 1n, "Testnet SLH-DSA-128s precompile must return 1");
  console.log("[PASS] SLH-DSA-128s credit attestation (chain 1952) verified LIVE on X Layer Testnet 0x786C...0101");

  // 3. Also verify mainnet (196) scoring still works seamlessly with one config switch
  const mainnetScoring = await scoreCircleLive({
    chainId: 196,
    rpcUrl: "https://rpc.xlayer.tech",
    usdt0Address: MAINNET_USDT0_ADDRESS,
    members: sampleMembers,
    contributionAmountMicro: 1_000_000n,
  });
  assert.equal(mainnetScoring.chainId, 196, "Expected chainId 196 for mainnet");
  const mainnetClient = createPublicClient({
    chain: xLayerMainnet,
    transport: http("https://rpc.xlayer.tech"),
  });
  assert.ok((await mainnetClient.getBlockNumber()) > 0n);
  console.log(
    `[PASS] Mainnet (196, block ${mainnetScoring.blockNumber}) one-switch path verified intact.`
  );

  console.log("ALL TESTNET (1952) + MAINNET (196) AI TREASURER TESTS PASSED!");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
