"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  useAccount,
  useChainId,
  usePublicClient,
  useReadContract,
  useWaitForTransactionReceipt,
  useWriteContract,
} from "wagmi";
import { isAddress, type Address } from "viem";
import { ArrowRight, PlusCircle, UserPlus, Zap } from "lucide-react";
import { AJOSAFE_CORE_ABI } from "@/lib/contracts/abis";
import {
  CONTRACTS,
  explorerTxUrl,
  formatUsdt0,
  parseUsdt0,
  shortenAddress,
  TOKEN_SHORT_SYMBOL,
  XLAYER_CHAIN_ID,
} from "@/lib/contracts/config";

interface CircleSummary {
  id: bigint;
  creator: Address;
  memberCount: number;
  currentMembers: number;
  contributionAmount: bigint;
  roundDuration: bigint;
  insuranceRateBps: number;
  demoMode: boolean;
  status: number;
  currentRound: number;
}

const STATUS_LABELS = ["Forming", "Active", "Completed"];

function CirclesContent() {
  const searchParams = useSearchParams();
  const { isConnected } = useAccount();
  const chainId = useChainId();
  const publicClient = usePublicClient();

  const coreAddress = CONTRACTS.ajoCore;
  const wrongChain = isConnected && chainId !== XLAYER_CHAIN_ID;

  // Create circle form state
  const [demoMode, setDemoMode] = useState(true);
  const [memberCount, setMemberCount] = useState(3);
  const [contributionStr, setContributionStr] = useState("0.10");
  const [roundDurationSec, setRoundDurationSec] = useState(600);
  const [minInsBps, setMinInsBps] = useState(100);
  const [maxInsBps, setMaxInsBps] = useState(400);

  // Join / Vouch form state
  const [joinCircleId, setJoinCircleId] = useState("");
  const [voucherAddr, setVoucherAddr] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  // Live circles list
  const [circles, setCircles] = useState<CircleSummary[]>([]);
  const [loadingCircles, setLoadingCircles] = useState(false);

  useEffect(() => {
    const qJoin = searchParams.get("join");
    const qVoucher = searchParams.get("voucher");
    if (qJoin) setJoinCircleId(qJoin);
    if (qVoucher) setVoucherAddr(qVoucher);
  }, [searchParams]);

  const { data: nextCircleId, refetch: refetchNextId } = useReadContract({
    address: coreAddress ?? undefined,
    abi: AJOSAFE_CORE_ABI,
    functionName: "nextCircleId",
    query: { enabled: Boolean(coreAddress) },
  });

  const {
    writeContract,
    data: txHash,
    isPending: isWriting,
    error: writeError,
  } = useWriteContract();
  const { isLoading: isConfirming, isSuccess: isConfirmed } = useWaitForTransactionReceipt({
    hash: txHash,
  });

  useEffect(() => {
    if (isConfirmed) {
      refetchNextId();
    }
  }, [isConfirmed, refetchNextId]);

  useEffect(() => {
    let cancelled = false;
    async function loadCircles() {
      if (!coreAddress || !publicClient || !nextCircleId) {
        setCircles([]);
        return;
      }
      const total = Number(nextCircleId) - 1;
      if (total <= 0) {
        setCircles([]);
        return;
      }
      setLoadingCircles(true);
      try {
        const ids = Array.from({ length: Math.min(total, 25) }, (_, i) => BigInt(total - i));
        const loaded = await Promise.all(
          ids.map(async (id) => {
            const [info, members] = await Promise.all([
              publicClient.readContract({
                address: coreAddress,
                abi: AJOSAFE_CORE_ABI,
                functionName: "getCircle",
                args: [id],
              }),
              publicClient.readContract({
                address: coreAddress,
                abi: AJOSAFE_CORE_ABI,
                functionName: "getCircleMembers",
                args: [id],
              }),
            ]);
            return {
              id: info[0],
              creator: info[1],
              memberCount: Number(info[2]),
              currentMembers: members.length,
              contributionAmount: info[3],
              roundDuration: info[4],
              insuranceRateBps: Number(info[7]),
              demoMode: info[9],
              status: Number(info[11]),
              currentRound: Number(info[12]),
            };
          })
        );
        if (!cancelled) setCircles(loaded);
      } catch {
        if (!cancelled) setCircles([]);
      } finally {
        if (!cancelled) setLoadingCircles(false);
      }
    }
    loadCircles();
    return () => {
      cancelled = true;
    };
  }, [coreAddress, publicClient, nextCircleId, isConfirmed]);

  const handleToggleDemoMode = (enabled: boolean) => {
    setDemoMode(enabled);
    if (enabled) {
      setMemberCount(3);
      setContributionStr("0.10");
      setRoundDurationSec(600);
    } else {
      setRoundDurationSec(604800); // 7 days
      setContributionStr("10");
    }
  };

  const handleCreateCircle = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!coreAddress) {
      setFormError("AjoSafeCore address is not configured in this environment yet.");
      return;
    }
    try {
      const amountMicro = parseUsdt0(contributionStr);
      if (amountMicro < 10_000n || amountMicro > 100_000_000n) {
        throw new Error("Contribution must be between 0.01 and 100 USD₮0");
      }
      if (roundDurationSec < 600) {
        throw new Error("Round duration must be at least 600 seconds (10 minutes)");
      }
      writeContract({
        address: coreAddress,
        abi: AJOSAFE_CORE_ABI,
        functionName: "createCircle",
        args: [
          memberCount,
          amountMicro,
          BigInt(roundDurationSec),
          minInsBps,
          maxInsBps,
          demoMode,
        ],
        chainId: XLAYER_CHAIN_ID,
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Invalid circle parameters");
    }
  };

  const handleJoinCircle = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!coreAddress) {
      setFormError("AjoSafeCore address is not configured in this environment yet.");
      return;
    }
    if (!/^\d+$/.test(joinCircleId.trim())) {
      setFormError("Enter a valid numeric Circle ID");
      return;
    }
    const id = BigInt(joinCircleId.trim());
    const trimmedVoucher = voucherAddr.trim();
    if (trimmedVoucher.length > 0) {
      if (!isAddress(trimmedVoucher)) {
        setFormError("Voucher address is not a valid EVM address");
        return;
      }
      writeContract({
        address: coreAddress,
        abi: AJOSAFE_CORE_ABI,
        functionName: "joinCircleWithVouch",
        args: [id, trimmedVoucher as Address],
        chainId: XLAYER_CHAIN_ID,
      });
    } else {
      writeContract({
        address: coreAddress,
        abi: AJOSAFE_CORE_ABI,
        functionName: "joinCircle",
        args: [id],
        chainId: XLAYER_CHAIN_ID,
      });
    }
  };

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h1 className="text-2xl font-bold text-white">Ajo Circles</h1>
        <p className="text-sm text-slate-400">
          Create a rotating savings circle in USD₮0 or join via a direct or vouch-backed invite
          link.
        </p>
      </div>

      {!coreAddress && (
        <div className="rounded-xl border border-amber-800/80 bg-amber-950/30 p-4 text-sm text-amber-200">
          AjoSafeCore contract address is not set in environment variables yet. Once deployed to X
          Layer mainnet (or local Hardhat), circles will load live from RPC here.
        </div>
      )}

      {formError && (
        <div className="rounded-lg border border-red-800 bg-red-950/60 p-3 text-sm text-red-200">
          {formError}
        </div>
      )}
      {writeError && (
        <div className="rounded-lg border border-red-800 bg-red-950/60 p-3 text-sm text-red-200">
          Transaction error: {writeError.message}
        </div>
      )}
      {txHash && (
        <div className="rounded-lg border border-border bg-panel p-3 text-sm">
          <span className="text-slate-200">
            {isConfirming ? "Confirming on X Layer..." : isConfirmed ? "Confirmed!" : "Submitted:"}{" "}
          </span>
          <a
            href={explorerTxUrl(txHash)}
            target="_blank"
            rel="noreferrer"
            className="break-all font-mono text-xs text-emerald-400 hover:underline"
          >
            {txHash}
          </a>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Create Circle */}
        <form onSubmit={handleCreateCircle} className="card-panel space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <PlusCircle className="h-5 w-5 text-emerald-400" />
              <h2 className="text-lg font-semibold text-white">Create Circle</h2>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-amber-700/70 bg-amber-950/40 px-2.5 py-1 text-xs font-medium text-amber-300">
              <input
                type="checkbox"
                checked={demoMode}
                onChange={(e) => handleToggleDemoMode(e.target.checked)}
                className="accent-amber-500"
              />
              <Zap className="h-3.5 w-3.5" />
              Fast Demo Mode
            </label>
          </div>

          {demoMode && (
            <p className="rounded-lg border border-amber-900/60 bg-obsidian p-2.5 text-xs text-amber-200">
              <strong>Fast Demo Mode active:</strong> 10-minute rounds (600s), micro USD₮0 amounts
              (0.01–100 USD₮0), complete an entire 3-member cycle in one sitting.
            </p>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-slate-400">Members (3–10)</label>
              <input
                type="number"
                min={3}
                max={10}
                value={memberCount}
                onChange={(e) => setMemberCount(Number(e.target.value))}
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">
              Contribution ({TOKEN_SHORT_SYMBOL})
            </label>
              <input
                type="text"
                value={contributionStr}
                onChange={(e) => setContributionStr(e.target.value)}
                placeholder="0.10"
                className="input-field"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs text-slate-400">Round Duration (sec)</label>
              <input
                type="number"
                min={600}
                value={roundDurationSec}
                onChange={(e) => setRoundDurationSec(Number(e.target.value))}
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Min Insurance (bps)</label>
              <input
                type="number"
                min={100}
                max={400}
                value={minInsBps}
                onChange={(e) => setMinInsBps(Number(e.target.value))}
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Max Insurance (bps)</label>
              <input
                type="number"
                min={100}
                max={400}
                value={maxInsBps}
                onChange={(e) => setMaxInsBps(Number(e.target.value))}
                className="input-field"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={!isConnected || wrongChain || !coreAddress || isWriting}
            className="btn-primary w-full"
          >
            {isWriting ? "Creating Circle..." : "Create Circle Onchain"}
          </button>
        </form>

        {/* Join Circle / Vouch Invite */}
        <form onSubmit={handleJoinCircle} className="card-panel space-y-4">
          <div className="flex items-center gap-2">
            <UserPlus className="h-5 w-5 text-emerald-400" />
            <h2 className="text-lg font-semibold text-white">Join Circle or Accept Vouch Invite</h2>
          </div>
          <p className="text-xs text-slate-400">
            Leave Voucher Address empty to join directly, or paste your voucher&apos;s address (or
            open a shareable invite URL) to join with 15%–20% first-loss backing.
          </p>

          <div>
            <label className="mb-1 block text-xs text-slate-400">Circle ID</label>
            <input
              type="text"
              value={joinCircleId}
              onChange={(e) => setJoinCircleId(e.target.value)}
              placeholder="e.g. 1"
              className="input-field"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">
              Voucher Address (optional)
            </label>
            <input
              type="text"
              value={voucherAddr}
              onChange={(e) => setVoucherAddr(e.target.value)}
              placeholder="0x... (leave blank for direct join)"
              className="input-field font-mono text-xs"
            />
          </div>

          <button
            type="submit"
            disabled={!isConnected || wrongChain || !coreAddress || isWriting || !joinCircleId}
            className="btn-primary w-full"
          >
            {isWriting
              ? "Submitting..."
              : voucherAddr.trim()
              ? "Join Circle with Vouch Backing"
              : "Join Circle Directly"}
          </button>
        </form>
      </div>

      {/* Live Onchain Circles */}
      <section className="space-y-4">
        <h2 className="text-lg font-semibold text-white">Live Onchain Circles</h2>
        {loadingCircles ? (
          <p className="text-sm text-slate-400">Loading circles from X Layer RPC...</p>
        ) : circles.length === 0 ? (
          <div className="card-panel text-sm text-slate-400">
            {coreAddress
              ? "No circles found onchain yet. Create the first circle above."
              : "Connect a deployed AjoSafeCore contract to list live circles."}
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {circles.map((c) => (
              <Link
                key={c.id.toString()}
                href={`/circles/${c.id.toString()}`}
                className="card-panel block space-y-3 transition hover:border-emerald-600"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-sm font-bold text-white">
                    Circle #{c.id.toString()}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {c.demoMode && (
                      <span className="rounded bg-amber-950 px-2 py-0.5 font-mono text-[10px] text-amber-300">
                        FAST DEMO
                      </span>
                    )}
                    <span className="rounded bg-panel px-2 py-0.5 text-xs text-emerald-300">
                      {STATUS_LABELS[c.status] ?? "Unknown"}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs text-slate-400">
                  <div>
                    Contribution:{" "}
                    <span className="font-mono text-slate-200">
                      {formatUsdt0(c.contributionAmount)} {TOKEN_SHORT_SYMBOL}
                    </span>
                  </div>
                  <div>
                    Members:{" "}
                    <span className="font-mono text-slate-200">
                      {c.currentMembers}/{c.memberCount}
                    </span>
                  </div>
                  <div>
                    Round:{" "}
                    <span className="font-mono text-slate-200">
                      {c.currentRound}/{c.memberCount}
                    </span>
                  </div>
                  <div>
                    Creator:{" "}
                    <span className="font-mono text-slate-200">{shortenAddress(c.creator)}</span>
                  </div>
                </div>

                <div className="flex items-center gap-1 text-xs font-medium text-emerald-400">
                  Open Dashboard <ArrowRight className="h-3.5 w-3.5" />
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export default function CirclesPage() {
  return (
    <Suspense fallback={<div className="text-sm text-slate-400">Loading circles...</div>}>
      <CirclesContent />
    </Suspense>
  );
}
