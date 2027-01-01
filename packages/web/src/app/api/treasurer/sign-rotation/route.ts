import { NextResponse } from "next/server";
import { createPublicClient, http, isAddress, type Address } from "viem";
import { z } from "zod";
import { AJOSAFE_CORE_ABI } from "@/lib/contracts/abis";
import { ACTIVE_CHAIN, ACTIVE_RPC_URL, CONTRACTS } from "@/lib/contracts/config";
import { scoreCircleLive } from "@/lib/treasurer/scoring";
import { signRotationProposalMLDSA } from "@/lib/treasurer/signer";

const signRotationSchema = z.object({
  circleId: z.string().regex(/^\d+$/),
  coreAddress: z
    .string()
    .refine((v) => isAddress(v), "Invalid core contract address")
    .optional(),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = signRotationSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request parameters", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const coreAddress = (parsed.data.coreAddress as Address | undefined) ?? CONTRACTS.ajoCore;
    if (!coreAddress) {
      return NextResponse.json(
        { error: "AjoSafeCore contract address is not configured yet" },
        { status: 503 }
      );
    }

    const rpcUrl = process.env.XLAYER_RPC_URL || ACTIVE_RPC_URL;
    const client = createPublicClient({
      chain: ACTIVE_CHAIN,
      transport: http(rpcUrl),
    });

    const circleId = BigInt(parsed.data.circleId);
    const [circleInfo, members] = await Promise.all([
      client.readContract({
        address: coreAddress,
        abi: AJOSAFE_CORE_ABI,
        functionName: "getCircle",
        args: [circleId],
      }),
      client.readContract({
        address: coreAddress,
        abi: AJOSAFE_CORE_ABI,
        functionName: "getCircleMembers",
        args: [circleId],
      }),
    ]);

    const memberCount = Number(circleInfo[2]);
    const contributionAmount = circleInfo[3];
    const minInsuranceBps = Number(circleInfo[5]);
    const maxInsuranceBps = Number(circleInfo[6]);
    const rotationLocked = circleInfo[10];
    const status = Number(circleInfo[11]);

    if (rotationLocked || status !== 0) {
      return NextResponse.json(
        { error: "Circle rotation is already locked or not in Forming status" },
        { status: 409 }
      );
    }
    if (members.length !== memberCount) {
      return NextResponse.json(
        { error: `Circle is not full yet (${members.length}/${memberCount} members)` },
        { status: 409 }
      );
    }

    const scoring = await scoreCircleLive({
      rpcUrl,
      usdt0Address: CONTRACTS.usdt0,
      pqRegistryAddress: CONTRACTS.pqRegistry,
      ajoCoreAddress: coreAddress,
      creditSBTAddress: CONTRACTS.creditSBT,
      circleId,
      members: [...members],
      contributionAmountMicro: contributionAmount,
      minInsuranceBps,
      maxInsuranceBps,
    });

    const nowSec = BigInt(Math.floor(Date.now() / 1000));
    const nonce = BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000));
    const expiry = nowSec + 1800n; // 30-minute validity window

    const signed = signRotationProposalMLDSA({
      coreAddress,
      circleId,
      rotationOrder: scoring.rotationOrder,
      insuranceRateBps: scoring.recommendedInsuranceRateBps,
      slotAuctionFloor: BigInt(scoring.recommendedSlotAuctionFloorMicro),
      nonce,
      expiry,
    });

    return NextResponse.json({
      circleId: circleId.toString(),
      coreAddress,
      scoring,
      proposal: {
        rotationOrder: scoring.rotationOrder,
        insuranceRateBps: scoring.recommendedInsuranceRateBps,
        slotAuctionFloor: scoring.recommendedSlotAuctionFloorMicro,
        treasurerAddress: signed.treasurerAddress,
        treasurerPublicKeyHex: signed.treasurerPublicKeyHex,
        treasurerPublicKeyHash: signed.treasurerPublicKeyHash,
        signatureHex: signed.signatureHex,
        payloadDigest: signed.payloadDigest,
        nonce: signed.nonce,
        expiry: signed.expiry,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to sign rotation proposal";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
