import { NextResponse } from "next/server";
import { createPublicClient, http, isAddress, type Address } from "viem";
import { z } from "zod";
import { AJO_CREDIT_SBT_ABI, AJOSAFE_CORE_ABI } from "@/lib/contracts/abis";
import { ACTIVE_CHAIN, ACTIVE_RPC_URL, CONTRACTS } from "@/lib/contracts/config";
import { computeCreditTierFromStats, signCreditAttestationSLHDSA } from "@/lib/treasurer/signer";

const signCreditSchema = z.object({
  circleId: z.string().regex(/^\d+$/),
  member: z.string().refine((v) => isAddress(v), "Invalid member address"),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = signCreditSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request parameters", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    if (!CONTRACTS.ajoCore || !CONTRACTS.creditSBT) {
      return NextResponse.json(
        { error: "AjoSafeCore and AjoCreditSBT addresses are not configured yet" },
        { status: 503 }
      );
    }

    const rpcUrl = process.env.XLAYER_RPC_URL || ACTIVE_RPC_URL;
    const client = createPublicClient({
      chain: ACTIVE_CHAIN,
      transport: http(rpcUrl),
    });

    const circleId = BigInt(parsed.data.circleId);
    const member = parsed.data.member as Address;

    const [circleInfo, memberFlag, onTimeCount, defaultCount, existingPassport] = await Promise.all([
      client.readContract({
        address: CONTRACTS.ajoCore,
        abi: AJOSAFE_CORE_ABI,
        functionName: "getCircle",
        args: [circleId],
      }),
      client.readContract({
        address: CONTRACTS.ajoCore,
        abi: AJOSAFE_CORE_ABI,
        functionName: "isMember",
        args: [circleId, member],
      }),
      client.readContract({
        address: CONTRACTS.ajoCore,
        abi: AJOSAFE_CORE_ABI,
        functionName: "memberOnTimeCount",
        args: [circleId, member],
      }),
      client.readContract({
        address: CONTRACTS.ajoCore,
        abi: AJOSAFE_CORE_ABI,
        functionName: "memberDefaultCount",
        args: [circleId, member],
      }),
      client.readContract({
        address: CONTRACTS.creditSBT,
        abi: AJO_CREDIT_SBT_ABI,
        functionName: "getCreditPassport",
        args: [member],
      }),
    ]);

    const status = Number(circleInfo[11]);
    if (status !== 2) {
      return NextResponse.json(
        { error: "Circle must be finalized (Completed) before minting a Credit Passport" },
        { status: 409 }
      );
    }
    if (!memberFlag) {
      return NextResponse.json(
        { error: "Address is not a member of this circle" },
        { status: 403 }
      );
    }

    const memberCount = Number(circleInfo[2]);
    const contributionAmount = circleInfo[3];
    const circleVolume = BigInt(memberCount) * contributionAmount;

    const prevCycles = Number(existingPassport.cyclesCompleted);
    const prevVolume = existingPassport.totalUsdtSettled;
    const prevOnTimeBps = Number(existingPassport.onTimeRatioBps);

    const newCycles = prevCycles + 1;
    const newTotalVolume = prevVolume + circleVolume;
    const circleOnTimeBps =
      memberCount > 0 ? Math.round((Number(onTimeCount) * 10_000) / memberCount) : 0;
    const combinedOnTimeBps =
      prevCycles > 0
        ? Math.round((prevOnTimeBps * prevCycles + circleOnTimeBps) / newCycles)
        : circleOnTimeBps;

    const tier = computeCreditTierFromStats(newCycles, combinedOnTimeBps);
    const nowSec = BigInt(Math.floor(Date.now() / 1000));
    const nonce = BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000));
    const expiry = nowSec + 1800n;

    const signed = signCreditAttestationSLHDSA({
      creditSbtAddress: CONTRACTS.creditSBT,
      circleId,
      member,
      cyclesCompleted: newCycles,
      totalUsdtSettled: newTotalVolume,
      onTimeRatioBps: combinedOnTimeBps,
      tier,
      nonce,
      expiry,
    });

    return NextResponse.json({
      creditSbtAddress: CONTRACTS.creditSBT,
      attestation: {
        member,
        circleId: circleId.toString(),
        cyclesCompleted: newCycles,
        totalUsdtSettled: newTotalVolume.toString(),
        onTimeRatioBps: combinedOnTimeBps,
        defaultsInCircle: Number(defaultCount),
        tier,
        slhPublicKeyHex: signed.slhPublicKeyHex,
        slhPublicKeyHash: signed.slhPublicKeyHash,
        slhSignatureHex: signed.slhSignatureHex,
        attestationHash: signed.attestationHash,
        nonce: signed.nonce,
        expiry: signed.expiry,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to sign credit attestation";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
