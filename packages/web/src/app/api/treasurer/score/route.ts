import { NextResponse } from "next/server";
import { isAddress, type Address } from "viem";
import { z } from "zod";
import { CONTRACTS } from "@/lib/contracts/config";
import { scoreCircleLive } from "@/lib/treasurer/scoring";

const addressSchema = z.string().refine((val) => isAddress(val), {
  message: "Invalid EVM address",
});

const scoreRequestSchema = z.object({
  circleId: z.string().regex(/^\d+$/).optional(),
  members: z.array(addressSchema).min(3).max(10),
  contributionAmountMicro: z.string().regex(/^\d+$/),
  minInsuranceBps: z.number().int().min(100).max(400).optional(),
  maxInsuranceBps: z.number().int().min(100).max(400).optional(),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = scoreRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request parameters", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { circleId, members, contributionAmountMicro, minInsuranceBps, maxInsuranceBps } =
      parsed.data;

    // Enforce unique members
    const unique = new Set(members.map((m) => m.toLowerCase()));
    if (unique.size !== members.length) {
      return NextResponse.json({ error: "Duplicate member addresses provided" }, { status: 400 });
    }

    const result = await scoreCircleLive({
      usdt0Address: CONTRACTS.usdt0,
      pqRegistryAddress: CONTRACTS.pqRegistry,
      ajoCoreAddress: CONTRACTS.ajoCore,
      creditSBTAddress: CONTRACTS.creditSBT,
      circleId: circleId ? BigInt(circleId) : null,
      members: members as Address[],
      contributionAmountMicro: BigInt(contributionAmountMicro),
      minInsuranceBps,
      maxInsuranceBps,
    });

    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to score circle";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
