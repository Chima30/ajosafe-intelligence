import { ethers, network } from "hardhat";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";

export const XLAYER_MAINNET_CHAIN_ID = 196n;
export const XLAYER_TESTNET_CHAIN_ID = 1952n;

export async function getActiveChainId(): Promise<bigint> {
  return (await ethers.provider.getNetwork()).chainId;
}
export const ML_DSA_65_PRECOMPILE = "0x786C617965720000000000000000000000000100";
export const SLH_DSA_128S_PRECOMPILE = "0x786C617965720000000000000000000000000101";

export const ACTION_ROTATE_KEY = ethers.keccak256(ethers.toUtf8Bytes("AJOSAFE_ROTATE_PQ_KEY"));
export const ACTION_LOCK_ROTATION = ethers.keccak256(ethers.toUtf8Bytes("AJOSAFE_LOCK_ROTATION"));
export const ACTION_CLAIM_PAYOUT = ethers.keccak256(ethers.toUtf8Bytes("AJOSAFE_CLAIM_PAYOUT"));
export const ACTION_MINT_CREDIT_SBT = ethers.keccak256(ethers.toUtf8Bytes("AJOSAFE_MINT_CREDIT_SBT"));

export interface PQKeypair {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
  publicKeyHex: string;
  publicKeyHash: string;
}

export interface PQPayloadInput {
  chainId: bigint;
  targetContract: string;
  circleId: bigint;
  actionType: string;
  amount: bigint;
  recipient: string;
  extraDataHash: string;
  nonce: bigint;
  expiry: bigint;
}

export function generateMLDSAKeypair(): PQKeypair {
  const { publicKey, secretKey } = ml_dsa65.keygen();
  const publicKeyHex = ethers.hexlify(publicKey);
  const publicKeyHash = ethers.keccak256(publicKeyHex);
  return { publicKey, secretKey, publicKeyHex, publicKeyHash };
}

export function generateSLHDSAKeypair(): PQKeypair {
  const { publicKey, secretKey } = slh_dsa_sha2_128s.keygen();
  const publicKeyHex = ethers.hexlify(publicKey);
  const publicKeyHash = ethers.keccak256(publicKeyHex);
  return { publicKey, secretKey, publicKeyHex, publicKeyHash };
}

/**
 * LOCAL TEST MOCK INSTALLER (ML-DSA-65):
 * Installs MockMLDSAPrecompile bytecode at X Layer's exact ML-DSA-65 precompile address
 * (0x786C617965720000000000000000000000000100) in Hardhat's local EVM.
 */
export async function installMockMLDSAPrecompile(): Promise<void> {
  const factory = await ethers.getContractFactory("MockMLDSAPrecompile");
  const deployed = await factory.deploy();
  await deployed.waitForDeployment();
  const runtimeCode = await ethers.provider.getCode(await deployed.getAddress());
  await network.provider.send("hardhat_setCode", [ML_DSA_65_PRECOMPILE, runtimeCode]);
}

/**
 * LOCAL TEST MOCK INSTALLER (SLH-DSA-SHA2-128s):
 * Installs MockSLHDSAPrecompile bytecode at X Layer's exact SLH-DSA precompile address
 * (0x786C617965720000000000000000000000000101) in Hardhat's local EVM.
 */
export async function installMockSLHDSAPrecompile(): Promise<void> {
  const factory = await ethers.getContractFactory("MockSLHDSAPrecompile");
  const deployed = await factory.deploy();
  await deployed.waitForDeployment();
  const runtimeCode = await ethers.provider.getCode(await deployed.getAddress());
  await network.provider.send("hardhat_setCode", [SLH_DSA_128S_PRECOMPILE, runtimeCode]);
}

export async function installAllMockPrecompiles(): Promise<void> {
  await installMockMLDSAPrecompile();
  await installMockSLHDSAPrecompile();
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, arr) => sum + arr.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.length;
  }
  return out;
}

/**
 * Computes the exact canonical digest matching PQKeyRegistry.hashPayload().
 */
export function hashPQPayload(payload: PQPayloadInput): string {
  const abiCoder = ethers.AbiCoder.defaultAbiCoder();
  const encoded = abiCoder.encode(
    [
      "string",
      "uint256",
      "address",
      "uint256",
      "bytes32",
      "uint256",
      "address",
      "bytes32",
      "uint256",
      "uint256",
    ],
    [
      "AJOSAFE_PQ_PAYLOAD_V1",
      payload.chainId,
      payload.targetContract,
      payload.circleId,
      payload.actionType,
      payload.amount,
      payload.recipient,
      payload.extraDataHash,
      payload.nonce,
      payload.expiry,
    ]
  );
  return ethers.keccak256(encoded);
}

/**
 * Produces a REAL ML-DSA-65 signature via @noble/post-quantum, verifies it cryptographically
 * offchain, and mirrors the verified input digest in MockMLDSAPrecompile slot 0 so Hardhat's
 * local EVM faithfully executes the precompile call.
 */
export async function signMLDSA(
  keypair: PQKeypair,
  messageHex: string
): Promise<{ signature: Uint8Array; signatureHex: string }> {
  const msgBytes = ethers.getBytes(messageHex);
  const signature = ml_dsa65.sign(msgBytes, keypair.secretKey);

  const valid = ml_dsa65.verify(signature, msgBytes, keypair.publicKey);
  if (!valid) {
    throw new Error("Offchain ML-DSA-65 verification failed unexpectedly");
  }

  const rawPrecompileInput = concatBytes(keypair.publicKey, signature, msgBytes);
  const inputDigest = ethers.keccak256(rawPrecompileInput);

  const storageSlot = ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(["bytes32", "uint256"], [inputDigest, 0n])
  );
  await network.provider.send("hardhat_setStorageAt", [
    ML_DSA_65_PRECOMPILE,
    storageSlot,
    ethers.zeroPadValue("0x01", 32),
  ]);

  return {
    signature,
    signatureHex: ethers.hexlify(signature),
  };
}

export async function signMLDSAPayload(
  keypair: PQKeypair,
  payload: PQPayloadInput
): Promise<{ digest: string; signature: Uint8Array; signatureHex: string }> {
  const digest = hashPQPayload(payload);
  const { signature, signatureHex } = await signMLDSA(keypair, digest);
  return { digest, signature, signatureHex };
}

/**
 * Produces a REAL SLH-DSA-SHA2-128s signature via @noble/post-quantum, verifies it offchain,
 * and mirrors the verified input digest (`publicKey(32) || message(32) || signature(7856)`)
 * in MockSLHDSAPrecompile slot 0 for local Hardhat tests.
 */
export async function signSLHDSA(
  keypair: PQKeypair,
  message32Hex: string
): Promise<{ signature: Uint8Array; signatureHex: string }> {
  const msgBytes = ethers.getBytes(message32Hex);
  if (msgBytes.length !== 32) {
    throw new Error(`SLH-DSA precompile expects 32-byte message, got ${msgBytes.length}`);
  }
  const signature = slh_dsa_sha2_128s.sign(msgBytes, keypair.secretKey);

  const valid = slh_dsa_sha2_128s.verify(signature, msgBytes, keypair.publicKey);
  if (!valid) {
    throw new Error("Offchain SLH-DSA-SHA2-128s verification failed unexpectedly");
  }

  const rawPrecompileInput = concatBytes(keypair.publicKey, msgBytes, signature);
  const inputDigest = ethers.keccak256(rawPrecompileInput);

  const storageSlot = ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(["bytes32", "uint256"], [inputDigest, 0n])
  );
  await network.provider.send("hardhat_setStorageAt", [
    SLH_DSA_128S_PRECOMPILE,
    storageSlot,
    ethers.zeroPadValue("0x01", 32),
  ]);

  return {
    signature,
    signatureHex: ethers.hexlify(signature),
  };
}

export async function signSLHDSAPayload(
  keypair: PQKeypair,
  payload: PQPayloadInput
): Promise<{ digest: string; signature: Uint8Array; signatureHex: string }> {
  const digest = hashPQPayload(payload);
  const { signature, signatureHex } = await signSLHDSA(keypair, digest);
  return { digest, signature, signatureHex };
}

export function tamperFirstByte(hexData: string): string {
  const bytes = ethers.getBytes(hexData);
  const copy = new Uint8Array(bytes);
  copy[0] ^= 0xff;
  return ethers.hexlify(copy);
}
