import { NextResponse } from "next/server";
import { createPublicClient, http, type Hex } from "viem";
import { z } from "zod";
import { ACTIVE_CHAIN, ACTIVE_RPC_URL, CONTRACTS } from "@/lib/contracts/config";

interface VerifiedAttackRecord {
  txHash: Hex;
  attacker: string;
  blockNumber: string;
  status: "reverted";
  recordedAt: string;
}

// In-memory runtime log of onchain-verified reverted ECDSA-only attack attempts
const verifiedAttempts: VerifiedAttackRecord[] = [];

const submitAttemptSchema = z.object({
  txHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/, "Invalid transaction hash"),
});

export async function GET() {
  return NextResponse.json({
    arenaCircleId: CONTRACTS.arenaCircleId ? CONTRACTS.arenaCircleId.toString() : null,
    coreAddress: CONTRACTS.ajoCore,
    verifiedBlockedCount: verifiedAttempts.length,
    attempts: verifiedAttempts.slice(0, 25),
  });
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = submitAttemptSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid transaction hash" }, { status: 400 });
    }

    if (!CONTRACTS.ajoCore) {
      return NextResponse.json(
        { error: "AjoSafeCore contract address is not configured yet" },
        { status: 503 }
      );
    }

    const txHash = parsed.data.txHash as Hex;
    if (verifiedAttempts.some((a) => a.txHash.toLowerCase() === txHash.toLowerCase())) {
      return NextResponse.json({
        alreadyRecorded: true,
        verifiedBlockedCount: verifiedAttempts.length,
      });
    }

    const rpcUrl = process.env.XLAYER_RPC_URL || ACTIVE_RPC_URL;
    const client = createPublicClient({
      chain: ACTIVE_CHAIN,
      transport: http(rpcUrl),
    });

    const receipt = await client.getTransactionReceipt({ hash: txHash });
    if (receipt.status !== "reverted") {
      return NextResponse.json(
        { error: "Transaction did not revert onchain; only reverted attacks are logged" },
        { status: 400 }
      );
    }
    if (!receipt.to || receipt.to.toLowerCase() !== CONTRACTS.ajoCore.toLowerCase()) {
      return NextResponse.json(
        { error: "Transaction target does not match AjoSafeCore contract" },
        { status: 400 }
      );
    }

    const record: VerifiedAttackRecord = {
      txHash,
      attacker: receipt.from,
      blockNumber: receipt.blockNumber.toString(),
      status: "reverted",
      recordedAt: new Date().toISOString(),
    };
    verifiedAttempts.unshift(record);

    return NextResponse.json({
      recorded: record,
      verifiedBlockedCount: verifiedAttempts.length,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to verify attack receipt on RPC";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
