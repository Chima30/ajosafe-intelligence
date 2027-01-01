import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { bytesToHex, hexToBytes, isAddress, keccak256, type Address, type Hex } from "viem";
import {
  buildCreditSbtPayload,
  buildLockRotationPayload,
  hashPQPayload,
} from "../pq/payloads";

interface TreasurerEnvKeys {
  treasurerAddress: Address;
  mldsaPublicKeyHex: Hex;
  mldsaSecretKeyHex: Hex;
  slhdsaPublicKeyHex: Hex;
  slhdsaSecretKeyHex: Hex;
}

function readEnvHex(name: string, expectedBytes: number): Hex {
  const val = process.env[name]?.trim();
  if (!val) {
    throw new Error(`Missing server environment variable: ${name}`);
  }
  const normalized = (val.startsWith("0x") ? val : `0x${val}`) as Hex;
  const bytes = hexToBytes(normalized);
  if (bytes.length !== expectedBytes) {
    throw new Error(
      `Invalid byte length for ${name}: got ${bytes.length}, expected ${expectedBytes}`
    );
  }
  return normalized;
}

export function loadTreasurerKeysFromEnv(): TreasurerEnvKeys {
  const addr = process.env.AI_TREASURER_ADDRESS?.trim();
  if (!addr || !isAddress(addr)) {
    throw new Error("Missing or invalid server environment variable: AI_TREASURER_ADDRESS");
  }

  return {
    treasurerAddress: addr as Address,
    mldsaPublicKeyHex: readEnvHex("AI_TREASURER_MLDSA_PUBLIC_KEY_HEX", 1952),
    mldsaSecretKeyHex: readEnvHex("AI_TREASURER_MLDSA_SECRET_KEY_HEX", 4032),
    slhdsaPublicKeyHex: readEnvHex("AI_TREASURER_SLHDSA_PUBLIC_KEY_HEX", 32),
    slhdsaSecretKeyHex: readEnvHex("AI_TREASURER_SLHDSA_SECRET_KEY_HEX", 64),
  };
}

export function signRotationProposalMLDSA(params: {
  chainId?: bigint;
  coreAddress: Address;
  circleId: bigint;
  rotationOrder: Address[];
  insuranceRateBps: number;
  slotAuctionFloor: bigint;
  nonce: bigint;
  expiry: bigint;
  keys?: TreasurerEnvKeys;
}): {
  treasurerAddress: Address;
  treasurerPublicKeyHex: Hex;
  treasurerPublicKeyHash: Hex;
  signatureHex: Hex;
  payloadDigest: Hex;
  nonce: string;
  expiry: string;
} {
  const keys = params.keys ?? loadTreasurerKeysFromEnv();
  const payload = buildLockRotationPayload({
    chainId: params.chainId,
    coreAddress: params.coreAddress,
    treasurerAddress: keys.treasurerAddress,
    circleId: params.circleId,
    rotationOrder: params.rotationOrder,
    insuranceRateBps: params.insuranceRateBps,
    slotAuctionFloor: params.slotAuctionFloor,
    nonce: params.nonce,
    expiry: params.expiry,
  });

  const digest = hashPQPayload(payload);
  const msgBytes = hexToBytes(digest);
  const skBytes = hexToBytes(keys.mldsaSecretKeyHex);
  const pkBytes = hexToBytes(keys.mldsaPublicKeyHex);

  const signature = ml_dsa65.sign(msgBytes, skBytes);
  if (!ml_dsa65.verify(signature, msgBytes, pkBytes)) {
    throw new Error("Server ML-DSA-65 self-verification failed");
  }

  return {
    treasurerAddress: keys.treasurerAddress,
    treasurerPublicKeyHex: keys.mldsaPublicKeyHex,
    treasurerPublicKeyHash: keccak256(keys.mldsaPublicKeyHex),
    signatureHex: bytesToHex(signature),
    payloadDigest: digest,
    nonce: params.nonce.toString(),
    expiry: params.expiry.toString(),
  };
}

export function signCreditAttestationSLHDSA(params: {
  chainId?: bigint;
  creditSbtAddress: Address;
  circleId: bigint;
  member: Address;
  cyclesCompleted: number;
  totalUsdtSettled: bigint;
  onTimeRatioBps: number;
  tier: number;
  nonce: bigint;
  expiry: bigint;
  keys?: TreasurerEnvKeys;
}): {
  treasurerAddress: Address;
  slhPublicKeyHex: Hex;
  slhPublicKeyHash: Hex;
  slhSignatureHex: Hex;
  attestationHash: Hex;
  nonce: string;
  expiry: string;
} {
  const keys = params.keys ?? loadTreasurerKeysFromEnv();
  const payload = buildCreditSbtPayload({
    chainId: params.chainId,
    creditSbtAddress: params.creditSbtAddress,
    circleId: params.circleId,
    member: params.member,
    cyclesCompleted: params.cyclesCompleted,
    totalUsdtSettled: params.totalUsdtSettled,
    onTimeRatioBps: params.onTimeRatioBps,
    tier: params.tier,
    nonce: params.nonce,
    expiry: params.expiry,
  });

  const digest = hashPQPayload(payload);
  const msgBytes = hexToBytes(digest);
  const skBytes = hexToBytes(keys.slhdsaSecretKeyHex);
  const pkBytes = hexToBytes(keys.slhdsaPublicKeyHex);

  const signature = slh_dsa_sha2_128s.sign(msgBytes, skBytes);
  if (!slh_dsa_sha2_128s.verify(signature, msgBytes, pkBytes)) {
    throw new Error("Server SLH-DSA-SHA2-128s self-verification failed");
  }

  return {
    treasurerAddress: keys.treasurerAddress,
    slhPublicKeyHex: keys.slhdsaPublicKeyHex,
    slhPublicKeyHash: keccak256(keys.slhdsaPublicKeyHex),
    slhSignatureHex: bytesToHex(signature),
    attestationHash: digest,
    nonce: params.nonce.toString(),
    expiry: params.expiry.toString(),
  };
}

export function computeCreditTierFromStats(
  cyclesCompleted: number,
  onTimeRatioBps: number
): number {
  if (cyclesCompleted >= 5 && onTimeRatioBps >= 9800) return 5; // Diamond
  if (cyclesCompleted >= 3 && onTimeRatioBps >= 9500) return 4; // Platinum
  if (cyclesCompleted >= 2 && onTimeRatioBps >= 9000) return 3; // Gold
  if (cyclesCompleted >= 1 && onTimeRatioBps >= 8000) return 2; // Silver
  return 1; // Bronze
}
