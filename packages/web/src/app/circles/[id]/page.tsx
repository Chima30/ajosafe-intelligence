"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  useAccount,
  useChainId,
  usePublicClient,
  useWaitForTransactionReceipt,
  useWriteContract,
} from "wagmi";
import { isAddress, maxUint256, type Address, type Hex } from "viem";
import {
  Award,
  Copy,
  Gavel,
  Lock,
  RefreshCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Users,
} from "lucide-react";
import {
  AJO_CREDIT_SBT_ABI,
  AJOSAFE_CORE_ABI,
  ERC20_ABI,
} from "@/lib/contracts/abis";
import {
  CONTRACTS,
  explorerTxUrl,
  formatUsdt0,
  parseUsdt0,
  shortenAddress,
  TOKEN_SHORT_SYMBOL,
  XLAYER_CHAIN_ID,
} from "@/lib/contracts/config";
import { buildClaimPayoutPayload } from "@/lib/pq/payloads";
import { signPayloadClientMLDSA } from "@/lib/pq/clientKeyfile";
import type { CircleScoringResult } from "@/lib/treasurer/scoring";
import { usePQShield } from "@/components/Providers";

interface CircleDetailState {
  id: bigint;
  creator: Address;
  memberCount: number;
  contributionAmount: bigint;
  roundDuration: bigint;
  minInsuranceBps: number;
  maxInsuranceBps: number;
  insuranceRateBps: number;
  slotAuctionFloor: bigint;
  demoMode: boolean;
  rotationLocked: boolean;
  status: number;
  currentRound: number;
  roundStartTime: bigint;
  insurancePool: bigint;
  voucherRebatePool: bigint;
  totalSettledVolume: bigint;
  members: Address[];
  rotationOrder: Address[];
  roundContributionCount: number;
  roundClaimed: boolean;
  netPayoutPreview: bigint;
  memberContribStatus: Record<string, boolean>;
  memberDefaultCounts: Record<string, number>;
}

const STATUS_NAMES = ["Forming", "Active", "Completed"];

export default function CircleDetailPage() {
  const params = useParams();
  const circleIdStr = String(params?.id || "");
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const publicClient = usePublicClient();
  const { keypair } = usePQShield();

  const coreAddress = CONTRACTS.ajoCore;
  const wrongChain = isConnected && chainId !== XLAYER_CHAIN_ID;

  const [circle, setCircle] = useState<CircleDetailState | null>(null);
  const [allowance, setAllowance] = useState<bigint>(0n);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // AI Treasurer scoring state
  const [scoring, setScoring] = useState<CircleScoringResult | null>(null);
  const [scoringLoading, setScoringLoading] = useState(false);

  // Vouch invite form
  const [vouchInvitee, setVouchInvitee] = useState("");
  const [vouchPledgeBps, setVouchPledgeBps] = useState(1800);
  const [copiedLink, setCopiedLink] = useState(false);

  // Slot auction form
  const [bidSlotTarget, setBidSlotTarget] = useState(1);
  const [bidAmountStr, setBidAmountStr] = useState("0.05");

  const {
    writeContract,
    data: txHash,
    isPending: isWriting,
    error: writeError,
  } = useWriteContract();
  const { isLoading: isConfirming, isSuccess: isConfirmed } = useWaitForTransactionReceipt({
    hash: txHash,
  });

  const loadCircle = useCallback(async () => {
    if (!coreAddress || !publicClient || !/^\d+$/.test(circleIdStr)) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const id = BigInt(circleIdStr);
      const [info, members, rotation, preview] = await Promise.all([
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
        publicClient.readContract({
          address: coreAddress,
          abi: AJOSAFE_CORE_ABI,
          functionName: "getRotationOrder",
          args: [id],
        }),
        publicClient.readContract({
          address: coreAddress,
          abi: AJOSAFE_CORE_ABI,
          functionName: "previewRoundPayout",
          args: [id],
        }),
      ]);

      const currentRound = Number(info[12]);
      const [contribCount, claimed] =
        currentRound > 0
          ? await Promise.all([
              publicClient.readContract({
                address: coreAddress,
                abi: AJOSAFE_CORE_ABI,
                functionName: "roundContributionCount",
                args: [id, currentRound],
              }),
              publicClient.readContract({
                address: coreAddress,
                abi: AJOSAFE_CORE_ABI,
                functionName: "roundClaimed",
                args: [id, currentRound],
              }),
            ])
          : [0, false];

      const memberContribStatus: Record<string, boolean> = {};
      const memberDefaultCounts: Record<string, number> = {};
      await Promise.all(
        members.map(async (m) => {
          const [didContrib, defCount] = await Promise.all([
            currentRound > 0
              ? publicClient.readContract({
                  address: coreAddress,
                  abi: AJOSAFE_CORE_ABI,
                  functionName: "hasContributed",
                  args: [id, currentRound, m],
                })
              : Promise.resolve(false),
            publicClient.readContract({
              address: coreAddress,
              abi: AJOSAFE_CORE_ABI,
              functionName: "memberDefaultCount",
              args: [id, m],
            }),
          ]);
          memberContribStatus[m.toLowerCase()] = Boolean(didContrib);
          memberDefaultCounts[m.toLowerCase()] = Number(defCount);
        })
      );

      if (address && CONTRACTS.usdt0) {
        const userAllowance = await publicClient.readContract({
          address: CONTRACTS.usdt0,
          abi: ERC20_ABI,
          functionName: "allowance",
          args: [address, coreAddress],
        });
        setAllowance(userAllowance);
      }

      setCircle({
        id: info[0],
        creator: info[1],
        memberCount: Number(info[2]),
        contributionAmount: info[3],
        roundDuration: info[4],
        minInsuranceBps: Number(info[5]),
        maxInsuranceBps: Number(info[6]),
        insuranceRateBps: Number(info[7]),
        slotAuctionFloor: info[8],
        demoMode: info[9],
        rotationLocked: info[10],
        status: Number(info[11]),
        currentRound,
        roundStartTime: info[13],
        insurancePool: info[14],
        voucherRebatePool: info[15],
        totalSettledVolume: info[16],
        members: [...members],
        rotationOrder: [...rotation],
        roundContributionCount: Number(contribCount),
        roundClaimed: Boolean(claimed),
        netPayoutPreview: preview[5],
        memberContribStatus,
        memberDefaultCounts,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load circle from X Layer RPC");
    } finally {
      setLoading(false);
    }
  }, [address, circleIdStr, coreAddress, publicClient]);

  useEffect(() => {
    loadCircle();
  }, [loadCircle, isConfirmed]);

  const handleRunRiskScoring = async () => {
    if (!circle) return;
    setScoringLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/treasurer/score", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          circleId: circle.id.toString(),
          members: circle.members,
          contributionAmountMicro: circle.contributionAmount.toString(),
          minInsuranceBps: circle.minInsuranceBps,
          maxInsuranceBps: circle.maxInsuranceBps,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Scoring failed");
      setScoring(data as CircleScoringResult);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to score circle");
    } finally {
      setScoringLoading(false);
    }
  };

  const handleRequestSignedRotationAndLock = async () => {
    if (!circle || !coreAddress) return;
    setErrorMsg(null);
    setInfoMsg("Requesting ML-DSA-65 signed rotation proposal from AI Treasurer...");
    try {
      const res = await fetch("/api/treasurer/sign-rotation", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ circleId: circle.id.toString() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "AI Treasurer refused to sign rotation");
      setScoring(data.scoring as CircleScoringResult);

      const p = data.proposal;
      setInfoMsg("AI Treasurer ML-DSA-65 signature received. Confirm lockRotation in your wallet.");
      writeContract({
        address: coreAddress,
        abi: AJOSAFE_CORE_ABI,
        functionName: "lockRotation",
        args: [
          circle.id,
          p.rotationOrder as Address[],
          p.insuranceRateBps,
          BigInt(p.slotAuctionFloor),
          p.treasurerPublicKeyHex as Hex,
          p.signatureHex as Hex,
          BigInt(p.nonce),
          BigInt(p.expiry),
        ],
        chainId: XLAYER_CHAIN_ID,
      });
    } catch (err) {
      setInfoMsg(null);
      setErrorMsg(err instanceof Error ? err.message : "Failed to lock rotation");
    }
  };

  const handleApproveUsdt = () => {
    if (!coreAddress || !CONTRACTS.usdt0) return;
    setErrorMsg(null);
    writeContract({
      address: CONTRACTS.usdt0,
      abi: ERC20_ABI,
      functionName: "approve",
      args: [coreAddress, maxUint256],
      chainId: XLAYER_CHAIN_ID,
    });
  };

  const handleContribute = () => {
    if (!circle || !coreAddress) return;
    setErrorMsg(null);
    writeContract({
      address: coreAddress,
      abi: AJOSAFE_CORE_ABI,
      functionName: "contribute",
      args: [circle.id],
      chainId: XLAYER_CHAIN_ID,
    });
  };

  const handleCreateVouchInvite = () => {
    if (!circle || !coreAddress) return;
    setErrorMsg(null);
    const invitee = vouchInvitee.trim()
      ? (vouchInvitee.trim() as Address)
      : ("0x0000000000000000000000000000000000000000" as Address);
    if (vouchInvitee.trim() && !isAddress(invitee)) {
      setErrorMsg("Enter a valid invitee address or leave blank for an open invite link");
      return;
    }
    writeContract({
      address: coreAddress,
      abi: AJOSAFE_CORE_ABI,
      functionName: "createVouchInvite",
      args: [circle.id, invitee, vouchPledgeBps, 1],
      chainId: XLAYER_CHAIN_ID,
    });
  };

  const handleCopyVouchLink = () => {
    if (!circle || !address) return;
    const url = `${window.location.origin}/circles?join=${circle.id.toString()}&voucher=${address}`;
    navigator.clipboard.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const handleBidSlot = () => {
    if (!circle || !coreAddress) return;
    setErrorMsg(null);
    try {
      const amount = parseUsdt0(bidAmountStr);
      writeContract({
        address: coreAddress,
        abi: AJOSAFE_CORE_ABI,
        functionName: "bidSlot",
        args: [circle.id, bidSlotTarget, amount],
        chainId: XLAYER_CHAIN_ID,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Invalid bid amount");
    }
  };

  const handlePQClaimPayout = () => {
    if (!circle || !coreAddress || !address) return;
    setErrorMsg(null);
    if (!keypair) {
      setErrorMsg("Load your encrypted ML-DSA-65 keyfile on the PQ Shield page before claiming.");
      return;
    }
    try {
      const nonce = BigInt(Date.now());
      const expiry = BigInt(Math.floor(Date.now() / 1000) + 1800);
      const payload = buildClaimPayoutPayload({
        coreAddress,
        circleId: circle.id,
        round: circle.currentRound,
        netPayout: circle.netPayoutPreview,
        recipient: address,
        nonce,
        expiry,
      });
      const { signatureHex } = signPayloadClientMLDSA(keypair, payload);
      setInfoMsg("ML-DSA-65 payout proof signed locally in browser. Confirm transaction in wallet.");
      writeContract({
        address: coreAddress,
        abi: AJOSAFE_CORE_ABI,
        functionName: "claimPayout",
        args: [
          circle.id,
          circle.currentRound,
          keypair.publicKeyHex,
          signatureHex,
          nonce,
          expiry,
        ],
        chainId: XLAYER_CHAIN_ID,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to sign ML-DSA-65 claim");
    }
  };

  const handleResolveDefault = (defaulter: Address) => {
    if (!circle || !coreAddress) return;
    setErrorMsg(null);
    writeContract({
      address: coreAddress,
      abi: AJOSAFE_CORE_ABI,
      functionName: "resolveDefault",
      args: [circle.id, defaulter],
      chainId: XLAYER_CHAIN_ID,
    });
  };

  const handleFinalizeCycle = () => {
    if (!circle || !coreAddress) return;
    setErrorMsg(null);
    writeContract({
      address: coreAddress,
      abi: AJOSAFE_CORE_ABI,
      functionName: "finalizeCycle",
      args: [circle.id],
      chainId: XLAYER_CHAIN_ID,
    });
  };

  const handleMintCreditPassport = async () => {
    if (!circle || !address || !CONTRACTS.creditSBT) return;
    setErrorMsg(null);
    setInfoMsg("Requesting SLH-DSA-SHA2-128s Credit Passport attestation from AI Treasurer...");
    try {
      const res = await fetch("/api/treasurer/sign-credit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ circleId: circle.id.toString(), member: address }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to generate credit attestation");
      const a = data.attestation;
      setInfoMsg("SLH-DSA attestation signed. Confirm mintOrUpgradePassport in your wallet.");
      writeContract({
        address: CONTRACTS.creditSBT,
        abi: AJO_CREDIT_SBT_ABI,
        functionName: "mintOrUpgradePassport",
        args: [
          a.member as Address,
          BigInt(a.circleId),
          a.cyclesCompleted,
          BigInt(a.totalUsdtSettled),
          a.onTimeRatioBps,
          a.tier,
          a.slhPublicKeyHex as Hex,
          a.slhSignatureHex as Hex,
          BigInt(a.nonce),
          BigInt(a.expiry),
        ],
        chainId: XLAYER_CHAIN_ID,
      });
    } catch (err) {
      setInfoMsg(null);
      setErrorMsg(err instanceof Error ? err.message : "Credit passport mint request failed");
    }
  };

  if (!coreAddress) {
    return (
      <div className="card-panel space-y-2 text-sm text-amber-200">
        <p>AjoSafeCore contract address is not configured yet.</p>
        <Link href="/circles" className="text-emerald-400 hover:underline">
          Back to Circles
        </Link>
      </div>
    );
  }

  if (loading) {
    return <div className="text-sm text-slate-400">Loading Circle #{circleIdStr} from X Layer...</div>;
  }

  if (!circle) {
    return (
      <div className="card-panel space-y-2 text-sm text-red-200">
        <p>{errorMsg || `Circle #${circleIdStr} was not found.`}</p>
        <Link href="/circles" className="text-emerald-400 hover:underline">
          Back to Circles
        </Link>
      </div>
    );
  }

  const scheduledRecipient =
    circle.rotationLocked && circle.currentRound > 0
      ? circle.rotationOrder[circle.currentRound - 1]
      : null;
  const isScheduledRecipient =
    Boolean(address && scheduledRecipient) &&
    address!.toLowerCase() === scheduledRecipient!.toLowerCase();
  const isCurrentMember = Boolean(
    address && circle.members.some((m) => m.toLowerCase() === address.toLowerCase())
  );
  const needsApproval = allowance < circle.contributionAmount;
  const roundDeadlinePassed =
    circle.status === 1 &&
    BigInt(Math.floor(Date.now() / 1000)) >= circle.roundStartTime + circle.roundDuration;
  const canFinalize =
    circle.status === 1 && circle.currentRound === circle.memberCount && circle.roundClaimed;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-white">Circle #{circle.id.toString()}</h1>
            <span className="rounded bg-panel px-2.5 py-0.5 text-xs font-medium text-emerald-300">
              {STATUS_NAMES[circle.status]}
            </span>
            {circle.demoMode && (
              <span className="rounded bg-amber-950 px-2.5 py-0.5 font-mono text-xs text-amber-300">
                FAST DEMO (10m)
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Contribution: {formatUsdt0(circle.contributionAmount)} {TOKEN_SHORT_SYMBOL} • Round{" "}
            {circle.currentRound}/{circle.memberCount} • Insurance Pool:{" "}
            {formatUsdt0(circle.insurancePool)} {TOKEN_SHORT_SYMBOL}
          </p>
        </div>

        <button type="button" onClick={loadCircle} className="btn-secondary text-xs">
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh State
        </button>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-red-800 bg-red-950/60 p-3 text-sm text-red-200">
          {errorMsg}
        </div>
      )}
      {writeError && (
        <div className="rounded-lg border border-red-800 bg-red-950/60 p-3 text-sm text-red-200">
          Transaction failed: {writeError.message}
        </div>
      )}
      {infoMsg && (
        <div className="rounded-lg border border-emerald-800 bg-emerald-950/50 p-3 text-sm text-emerald-200">
          {infoMsg}
        </div>
      )}
      {txHash && (
        <div className="rounded-lg border border-border bg-panel p-3 text-xs">
          {isConfirming ? "Confirming..." : isConfirmed ? "Confirmed:" : "Submitted:"}{" "}
          <a
            href={explorerTxUrl(txHash)}
            target="_blank"
            rel="noreferrer"
            className="break-all font-mono text-emerald-400 hover:underline"
          >
            {txHash}
          </a>
        </div>
      )}

      {/* Key Metrics */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="card-panel">
          <div className="text-xs text-slate-400">Members</div>
          <div className="mt-1 font-mono text-xl font-bold text-white">
            {circle.members.length}/{circle.memberCount}
          </div>
        </div>
        <div className="card-panel">
          <div className="text-xs text-slate-400">Insurance Rate</div>
          <div className="mt-1 font-mono text-xl font-bold text-white">
            {circle.rotationLocked
              ? `${(circle.insuranceRateBps / 100).toFixed(2)}%`
              : `${(circle.minInsuranceBps / 100).toFixed(1)}–${(circle.maxInsuranceBps / 100).toFixed(1)}%`}
          </div>
        </div>
        <div className="card-panel">
          <div className="text-xs text-slate-400">Round Pot Funded</div>
          <div className="mt-1 font-mono text-xl font-bold text-white">
            {circle.roundContributionCount}/{circle.memberCount}
          </div>
        </div>
        <div className="card-panel">
          <div className="text-xs text-slate-400">Est. Net Payout</div>
          <div className="mt-1 font-mono text-xl font-bold text-emerald-400">
            {circle.rotationLocked ? `${formatUsdt0(circle.netPayoutPreview)} USD₮0` : "Pending Lock"}
          </div>
        </div>
      </div>

      {/* Forming Controls: Vouch Invite + Slot Bid + AI Lock */}
      {circle.status === 0 && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="card-panel space-y-3">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-emerald-400" />
              <h2 className="text-base font-semibold text-white">Vouch Invite Link (15%–20% Pledge)</h2>
            </div>
            <p className="text-xs text-slate-400">
              Pledge 15%–20% of your future payout as first-loss cover for an invitee and earn 25%
              of their protocol fees if they finish clean.
            </p>
            <input
              type="text"
              value={vouchInvitee}
              onChange={(e) => setVouchInvitee(e.target.value)}
              placeholder="Invitee 0x... (leave blank for open shareable link)"
              className="input-field font-mono text-xs"
            />
            <div className="flex items-center gap-3">
              <label className="text-xs text-slate-400">Pledge (bps):</label>
              <input
                type="number"
                min={1500}
                max={2000}
                value={vouchPledgeBps}
                onChange={(e) => setVouchPledgeBps(Number(e.target.value))}
                className="input-field w-28"
              />
              <span className="font-mono text-xs text-emerald-400">
                {(vouchPledgeBps / 100).toFixed(1)}%
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!isCurrentMember || wrongChain || isWriting}
                onClick={handleCreateVouchInvite}
                className="btn-primary text-xs"
              >
                Authorize Vouch Onchain
              </button>
              <button
                type="button"
                disabled={!isCurrentMember}
                onClick={handleCopyVouchLink}
                className="btn-secondary text-xs"
              >
                <Copy className="h-3.5 w-3.5" />
                {copiedLink ? "Copied Invite URL!" : "Copy Shareable URL"}
              </button>
            </div>
          </div>

          <div className="card-panel space-y-3">
            <div className="flex items-center gap-2">
              <Gavel className="h-4 w-4 text-emerald-400" />
              <h2 className="text-base font-semibold text-white">Pre-Lock Slot Auction Bid</h2>
            </div>
            <p className="text-xs text-slate-400">
              Bid a USD₮0 premium for an earlier payout slot before round 1 locks. 90% goes pro-rata
              to later-slot members; 10% protocol fee; losing bids refund automatically.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs text-slate-400">Target Slot</label>
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, circle.memberCount - 1)}
                  value={bidSlotTarget}
                  onChange={(e) => setBidSlotTarget(Number(e.target.value))}
                  className="input-field"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">Premium (USD₮0)</label>
                <input
                  type="text"
                  value={bidAmountStr}
                  onChange={(e) => setBidAmountStr(e.target.value)}
                  className="input-field"
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {needsApproval && (
                <button
                  type="button"
                  disabled={!isConnected || wrongChain || isWriting}
                  onClick={handleApproveUsdt}
                  className="btn-secondary text-xs"
                >
                  Approve USD₮0
                </button>
              )}
              <button
                type="button"
                disabled={!isCurrentMember || wrongChain || isWriting}
                onClick={handleBidSlot}
                className="btn-primary text-xs"
              >
                Place Slot Bid
              </button>
            </div>
          </div>
        </div>
      )}

      {/* AI Treasurer Transparent Risk Breakdown */}
      <div className="card-panel space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Scale className="h-5 w-5 text-emerald-400" />
            <div>
              <h2 className="text-base font-semibold text-white">
                AI Treasurer Risk Math (40 / 25 / 20 / 15 Deterministic Model)
              </h2>
              <p className="text-xs text-slate-400">
                Reads live X Layer RPC balances, tx count, PQ Shield, Credit SBT tier, and vouches.
                No LLM wrapper.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleRunRiskScoring}
              disabled={scoringLoading || circle.members.length < 3}
              className="btn-secondary text-xs"
            >
              {scoringLoading ? "Scoring Live RPC..." : "Run Live Risk Breakdown"}
            </button>
            {circle.status === 0 && circle.members.length === circle.memberCount && (
              <button
                type="button"
                disabled={!isConnected || wrongChain || isWriting}
                onClick={handleRequestSignedRotationAndLock}
                className="btn-primary text-xs"
              >
                <Lock className="h-3.5 w-3.5" />
                Sign with AI ML-DSA-65 &amp; Lock Rotation
              </button>
            )}
          </div>
        </div>

        {scoring && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-4 rounded-lg bg-obsidian p-3 font-mono text-xs text-slate-300">
              <span>Block: {scoring.blockNumber}</span>
              <span>Avg Score: {scoring.averageScore}/100</span>
              <span>
                Recommended Insurance: {(scoring.recommendedInsuranceRateBps / 100).toFixed(2)}%
              </span>
              <span>
                Slot Floor: {formatUsdt0(BigInt(scoring.recommendedSlotAuctionFloorMicro))} USD₮0
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border text-slate-400">
                  <tr>
                    <th className="py-2 pr-3">Slot</th>
                    <th className="py-2 pr-3">Member</th>
                    <th className="py-2 pr-3">Score</th>
                    <th className="py-2 pr-3">SBT (40%)</th>
                    <th className="py-2 pr-3">Vouch (25%)</th>
                    <th className="py-2 pr-3">Maturity (20%)</th>
                    <th className="py-2 pr-3">Liquidity (15%)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border font-mono">
                  {scoring.members.map((m) => (
                    <tr key={m.address}>
                      <td className="py-2.5 pr-3 text-emerald-400">#{m.recommendedSlot}</td>
                      <td className="py-2.5 pr-3 text-slate-200">{shortenAddress(m.address)}</td>
                      <td className="py-2.5 pr-3 font-bold text-white">
                        {m.totalScore} ({m.riskBand})
                      </td>
                      <td className="py-2.5 pr-3 text-slate-300" title={m.breakdown.sbtRepayment.reason}>
                        {m.breakdown.sbtRepayment.weightedPoints}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-300" title={m.breakdown.vouchBacking.reason}>
                        {m.breakdown.vouchBacking.weightedPoints}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-300" title={m.breakdown.walletMaturity.reason}>
                        {m.breakdown.walletMaturity.weightedPoints}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-300" title={m.breakdown.liquidityRatio.reason}>
                        {m.breakdown.liquidityRatio.weightedPoints}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Active Round Actions */}
      {circle.status === 1 && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="card-panel space-y-4">
            <h2 className="text-base font-semibold text-white">
              Round {circle.currentRound} Contribution &amp; PQ Payout
            </h2>
            <p className="text-xs text-slate-400">
              Scheduled recipient:{" "}
              <span className="font-mono text-emerald-400">
                {scheduledRecipient ? shortenAddress(scheduledRecipient) : "N/A"}
              </span>
            </p>

            <div className="flex flex-wrap gap-3">
              {needsApproval ? (
                <button
                  type="button"
                  disabled={!isConnected || wrongChain || isWriting}
                  onClick={handleApproveUsdt}
                  className="btn-secondary"
                >
                  Approve {TOKEN_SHORT_SYMBOL} Spending
                </button>
              ) : (
                <button
                  type="button"
                  disabled={
                    !isCurrentMember ||
                    wrongChain ||
                    isWriting ||
                    Boolean(address && circle.memberContribStatus[address.toLowerCase()])
                  }
                  onClick={handleContribute}
                  className="btn-primary"
                >
                  {address && circle.memberContribStatus[address.toLowerCase()]
                    ? "Contributed This Round"
                    : `Contribute ${formatUsdt0(circle.contributionAmount)} ${TOKEN_SHORT_SYMBOL}`}
                </button>
              )}

              <button
                type="button"
                disabled={
                  !isScheduledRecipient ||
                  wrongChain ||
                  isWriting ||
                  circle.roundClaimed ||
                  circle.roundContributionCount < circle.memberCount
                }
                onClick={handlePQClaimPayout}
                className="btn-primary"
              >
                <ShieldCheck className="h-4 w-4" />
                Claim Pot with ML-DSA-65 Proof
              </button>
            </div>

            {canFinalize && (
              <button
                type="button"
                disabled={!isConnected || wrongChain || isWriting}
                onClick={handleFinalizeCycle}
                className="btn-secondary w-full"
              >
                Finalize Cycle &amp; Split Insurance Surplus (50/50)
              </button>
            )}
          </div>

          {/* Rotation Schedule & Default Resolution */}
          <div className="card-panel space-y-3">
            <h2 className="text-base font-semibold text-white">Rotation Order &amp; Round Status</h2>
            <div className="space-y-2">
              {circle.rotationOrder.map((member, idx) => {
                const contributed = circle.memberContribStatus[member.toLowerCase()];
                const defaults = circle.memberDefaultCounts[member.toLowerCase()] || 0;
                return (
                  <div
                    key={member}
                    className="flex items-center justify-between rounded-lg bg-obsidian px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-emerald-400">R{idx + 1}</span>
                      <span className="font-mono text-slate-200">{shortenAddress(member)}</span>
                      {defaults > 0 && (
                        <span className="rounded bg-red-950 px-1.5 py-0.5 text-[10px] text-red-300">
                          {defaults} default(s)
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={contributed ? "text-emerald-400" : "text-amber-300"}>
                        {contributed ? "Paid" : "Pending"}
                      </span>
                      {!contributed && roundDeadlinePassed && (
                        <button
                          type="button"
                          onClick={() => handleResolveDefault(member)}
                          disabled={wrongChain || isWriting}
                          className="rounded bg-red-700 px-2 py-1 text-[11px] font-medium text-white hover:bg-red-600"
                        >
                          <ShieldAlert className="mr-1 inline h-3 w-3" />
                          Resolve Default
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Completed Cycle: Mint SLH-DSA Credit Passport */}
      {circle.status === 2 && (
        <div className="card-panel flex flex-wrap items-center justify-between gap-4 border-emerald-800/70">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-emerald-400">
              <Award className="h-5 w-5" />
              <h2 className="text-base font-semibold">Cycle Completed — Mint Credit Passport</h2>
            </div>
            <p className="text-xs text-slate-300">
              Request a live SLH-DSA-SHA2-128s attestation from the AI Treasurer and mint/upgrade your
              soulbound Credit Passport onchain.
            </p>
          </div>
          <button
            type="button"
            disabled={!isCurrentMember || wrongChain || isWriting || !CONTRACTS.creditSBT}
            onClick={handleMintCreditPassport}
            className="btn-primary"
          >
            Mint / Upgrade SLH-DSA Credit Passport
          </button>
        </div>
      )}
    </div>
  );
}
