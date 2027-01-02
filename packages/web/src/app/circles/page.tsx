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
import { ArrowRight } from "lucide-react";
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

  // Create circle form
  const [demoMode, setDemoMode] = useState(true);
  const [memberCount, setMemberCount] = useState(3);
  const [contributionStr, setContributionStr] = useState("0.10");
  const [roundDurationSec, setRoundDurationSec] = useState(600);
  const [minInsBps, setMinInsBps] = useState(100);
  const [maxInsBps, setMaxInsBps] = useState(400);

  // Join / Vouch form
  const [joinCircleId, setJoinCircleId] = useState("");
  const [voucherAddr, setVoucherAddr] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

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
    if (isConfirmed) refetchNextId();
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
      setRoundDurationSec(604800);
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
        throw new Error(`Contribution must be between 0.01 and 100 ${TOKEN_SHORT_SYMBOL}`);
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
    <div className="space-y-10">
      <div className="border-b border-ink pb-4">
        <h1 className="font-serif text-3xl font-semibold text-ink">Ajo circles ledger</h1>
        <p className="mt-2 text-sm text-inkSecondary">
          Start a new rotating savings group in {TOKEN_SHORT_SYMBOL} or join an open circle directly
          or through a voucher invite link.
        </p>
      </div>

      {!coreAddress && (
        <div className="border border-ink bg-ruled p-4 text-sm text-ink">
          AjoSafeCore is not configured in this environment yet. Live circles will appear below once
          contracts are deployed.
        </div>
      )}

      {formError && (
        <div className="border border-stampRed bg-stampRedWash p-3.5 text-sm text-stampRed">
          {formError}
        </div>
      )}
      {writeError && (
        <div className="border border-stampRed bg-stampRedWash p-3.5 text-sm text-stampRed">
          Transaction failed: {writeError.message}
        </div>
      )}
      {txHash && (
        <div className="ledger-box p-3.5 text-xs">
          <span className="font-medium text-ink">
            {isConfirming ? "Confirming..." : isConfirmed ? "Confirmed:" : "Submitted:"}{" "}
          </span>
          <a
            href={explorerTxUrl(txHash)}
            target="_blank"
            rel="noreferrer"
            className="break-all font-mono underline"
          >
            {txHash}
          </a>
        </div>
      )}

      {/* Forms: Create & Join */}
      <div className="grid gap-6 lg:grid-cols-2">
        <form onSubmit={handleCreateCircle} className="ledger-sheet space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-3">
            <h2 className="font-serif text-xl font-medium text-ink">Start a circle</h2>
            <label className="inline-flex cursor-pointer items-center gap-2 font-mono text-xs text-ink">
              <input
                type="checkbox"
                checked={demoMode}
                onChange={(e) => handleToggleDemoMode(e.target.checked)}
                className="h-3.5 w-3.5 accent-ink"
              />
              Fast demo mode
            </label>
          </div>

          <p className="text-xs text-inkSecondary">
            {demoMode
              ? "Fast demo mode: 10-minute rounds and tiny amounts so a 3-member cycle finishes in one sitting."
              : "Standard mode: custom round length up to 30 days and up to 100 per contribution."}
          </p>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-inkSecondary">Members (3–10)</label>
              <input
                type="number"
                min={3}
                max={10}
                value={memberCount}
                onChange={(e) => setMemberCount(Number(e.target.value))}
                className="ledger-input tabular-nums font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-inkSecondary">
                Per round ({TOKEN_SHORT_SYMBOL})
              </label>
              <input
                type="text"
                value={contributionStr}
                onChange={(e) => setContributionStr(e.target.value)}
                placeholder="0.10"
                className="ledger-input tabular-nums font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs text-inkSecondary">Round (sec)</label>
              <input
                type="number"
                min={600}
                value={roundDurationSec}
                onChange={(e) => setRoundDurationSec(Number(e.target.value))}
                className="ledger-input tabular-nums font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-inkSecondary">Min ins (bps)</label>
              <input
                type="number"
                min={100}
                max={400}
                value={minInsBps}
                onChange={(e) => setMinInsBps(Number(e.target.value))}
                className="ledger-input tabular-nums font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-inkSecondary">Max ins (bps)</label>
              <input
                type="number"
                min={100}
                max={400}
                value={maxInsBps}
                onChange={(e) => setMaxInsBps(Number(e.target.value))}
                className="ledger-input tabular-nums font-mono"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={!isConnected || wrongChain || !coreAddress || isWriting}
            className="btn-ink w-full"
          >
            {isWriting ? "Confirm in wallet..." : "Create circle onchain"}
          </button>
        </form>

        <form onSubmit={handleJoinCircle} className="ledger-sheet flex flex-col justify-between space-y-4 p-5">
          <div className="space-y-4">
            <div className="border-b border-hairline pb-3">
              <h2 className="font-serif text-xl font-medium text-ink">
                Join an open circle
              </h2>
            </div>
            <p className="text-xs text-inkSecondary">
              Enter a Circle ID to join directly, or include a voucher address from a shareable
              invite link for 15%–20% first-loss backing.
            </p>
            <div>
              <label className="mb-1 block text-xs text-inkSecondary">Circle ID</label>
              <input
                type="text"
                value={joinCircleId}
                onChange={(e) => setJoinCircleId(e.target.value)}
                placeholder="1"
                className="ledger-input font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-inkSecondary">
                Voucher address (optional)
              </label>
              <input
                type="text"
                value={voucherAddr}
                onChange={(e) => setVoucherAddr(e.target.value)}
                placeholder="0x... leave empty for direct join"
                className="ledger-input font-mono text-xs"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={!isConnected || wrongChain || !coreAddress || isWriting || !joinCircleId}
            className="btn-paper w-full"
          >
            {isWriting
              ? "Confirm in wallet..."
              : voucherAddr.trim()
              ? "Join circle with vouch"
              : "Join circle directly"}
          </button>
        </form>
      </div>

      {/* Ledger Rows List */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between border-b border-ink pb-2">
          <h2 className="font-serif text-2xl font-medium text-ink">Recorded circles</h2>
          <span className="font-mono text-xs text-inkMuted">
            {circles.length > 0 ? `${circles.length} onchain` : "—"}
          </span>
        </div>

        {loadingCircles ? (
          <p className="py-4 font-mono text-xs text-inkMuted">Loading circles from RPC...</p>
        ) : circles.length === 0 ? (
          <div className="border-b border-hairline py-6 text-sm text-inkSecondary">
            {coreAddress
              ? "No circles recorded onchain yet."
              : "No contract deployed yet — circle rows will appear here after deployment."}
          </div>
        ) : (
          <div className="divide-y divide-hairline border-b border-ink">
            {/* Desktop column header */}
            <div className="hidden grid-cols-12 gap-3 bg-ruled px-3 py-2 font-mono text-xs text-inkSecondary sm:grid">
              <span className="col-span-2">Circle</span>
              <span className="col-span-2">Status</span>
              <span className="col-span-2 text-right">Contribution</span>
              <span className="col-span-2 text-right">Members</span>
              <span className="col-span-2 text-right">Round</span>
              <span className="col-span-2 text-right">Card</span>
            </div>

            {circles.map((c) => (
              <Link
                key={c.id.toString()}
                href={`/circles/${c.id.toString()}`}
                className="ledger-row-enter grid grid-cols-2 gap-y-2 px-3 py-3.5 text-sm transition-colors hover:bg-ruled/60 sm:grid-cols-12 sm:items-center sm:gap-3"
              >
                <div className="font-mono font-semibold text-ink sm:col-span-2">
                  #{c.id.toString()}
                  {c.demoMode && (
                    <span className="ml-2 text-[10px] font-normal text-inkMuted">demo</span>
                  )}
                </div>

                <div className="text-right font-mono text-xs sm:col-span-2 sm:text-left">
                  <span
                    className={
                      c.status === 2
                        ? "text-stampGreen"
                        : c.status === 1
                        ? "text-ink"
                        : "text-inkSecondary"
                    }
                  >
                    {STATUS_LABELS[c.status] ?? "—"}
                  </span>
                </div>

                <div className="tabular-nums font-mono text-xs text-ink sm:col-span-2 sm:text-right">
                  {formatUsdt0(c.contributionAmount)} {TOKEN_SHORT_SYMBOL}
                </div>

                <div className="tabular-nums text-right font-mono text-xs text-inkSecondary sm:col-span-2">
                  {c.currentMembers}/{c.memberCount}
                </div>

                <div className="tabular-nums font-mono text-xs text-inkSecondary sm:col-span-2 sm:text-right">
                  R{c.currentRound}/{c.memberCount}
                </div>

                <div className="flex items-center justify-end gap-1 font-mono text-xs text-ink underline underline-offset-4 sm:col-span-2">
                  Open <ArrowRight size={14} strokeWidth={1.5} />
                </div>

                <div className="col-span-2 font-mono text-[11px] text-inkMuted sm:hidden">
                  Creator {shortenAddress(c.creator)}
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
    <Suspense fallback={<div className="font-mono text-xs text-inkMuted">Loading circles...</div>}>
      <CirclesContent />
    </Suspense>
  );
}
