import { encodeAbiParameters, keccak256, toBytes, type Address, type Hex } from "viem";
import { ACTIVE_CHAIN_ID } from "../contracts/config";

export const ACTION_ROTATE_KEY = keccak256(toBytes("AJOSAFE_ROTATE_PQ_KEY"));
export const ACTION_LOCK_ROTATION = keccak256(toBytes("AJOSAFE_LOCK_ROTATION"));
export const ACTION_CLAIM_PAYOUT = keccak256(toBytes("AJOSAFE_CLAIM_PAYOUT"));
export const ACTION_MINT_CREDIT_SBT = keccak256(toBytes("AJOSAFE_MINT_CREDIT_SBT"));

export interface PQPayload {
  chainId: bigint;
  targetContract: Address;
  circleId: bigint;
  actionType: Hex;
  amount: bigint;
  recipient: Address;
  extraDataHash: Hex;
  nonce: bigint;
  expiry: bigint;
}

/**
 * Matches PQKeyRegistry.hashPayload() bit-for-bit, binding the active chain ID (1952 or 196).
 */
export function hashPQPayload(payload: PQPayload): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "string" },
        { type: "uint256" },
        { type: "address" },
        { type: "uint256" },
        { type: "bytes32" },
        { type: "uint256" },
        { type: "address" },
        { type: "bytes32" },
        { type: "uint256" },
        { type: "uint256" },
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
    )
  );
}

export function buildLockRotationPayload(params: {
  chainId?: bigint;
  coreAddress: Address;
  treasurerAddress: Address;
  circleId: bigint;
  rotationOrder: Address[];
  insuranceRateBps: number;
  slotAuctionFloor: bigint;
  nonce: bigint;
  expiry: bigint;
}): PQPayload {
  const extraDataHash = keccak256(
    encodeAbiParameters(
      [{ type: "address[]" }, { type: "uint16" }, { type: "uint256" }],
      [params.rotationOrder, params.insuranceRateBps, params.slotAuctionFloor]
    )
  );
  return {
    chainId: params.chainId ?? BigInt(ACTIVE_CHAIN_ID),
    targetContract: params.coreAddress,
    circleId: params.circleId,
    actionType: ACTION_LOCK_ROTATION,
    amount: BigInt(params.insuranceRateBps),
    recipient: params.treasurerAddress,
    extraDataHash,
    nonce: params.nonce,
    expiry: params.expiry,
  };
}

export function buildClaimPayoutPayload(params: {
  chainId?: bigint;
  coreAddress: Address;
  circleId: bigint;
  round: number;
  netPayout: bigint;
  recipient: Address;
  nonce: bigint;
  expiry: bigint;
}): PQPayload {
  const extraDataHash = keccak256(encodeAbiParameters([{ type: "uint8" }], [params.round]));
  return {
    chainId: params.chainId ?? BigInt(ACTIVE_CHAIN_ID),
    targetContract: params.coreAddress,
    circleId: params.circleId,
    actionType: ACTION_CLAIM_PAYOUT,
    amount: params.netPayout,
    recipient: params.recipient,
    extraDataHash,
    nonce: params.nonce,
    expiry: params.expiry,
  };
}

export function buildCreditSbtPayload(params: {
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
}): PQPayload {
  const extraDataHash = keccak256(
    encodeAbiParameters(
      [{ type: "uint32" }, { type: "uint256" }, { type: "uint16" }, { type: "uint8" }],
      [params.cyclesCompleted, params.totalUsdtSettled, params.onTimeRatioBps, params.tier]
    )
  );
  return {
    chainId: params.chainId ?? BigInt(ACTIVE_CHAIN_ID),
    targetContract: params.creditSbtAddress,
    circleId: params.circleId,
    actionType: ACTION_MINT_CREDIT_SBT,
    amount: params.totalUsdtSettled,
    recipient: params.member,
    extraDataHash,
    nonce: params.nonce,
    expiry: params.expiry,
  };
}

export function buildRotateKeyPayload(params: {
  chainId?: bigint;
  registryAddress: Address;
  account: Address;
  newPublicKeyHash: Hex;
  nonce: bigint;
  expiry: bigint;
}): PQPayload {
  return {
    chainId: params.chainId ?? BigInt(ACTIVE_CHAIN_ID),
    targetContract: params.registryAddress,
    circleId: 0n,
    actionType: ACTION_ROTATE_KEY,
    amount: 0n,
    recipient: params.account,
    extraDataHash: params.newPublicKeyHash,
    nonce: params.nonce,
    expiry: params.expiry,
  };
}
