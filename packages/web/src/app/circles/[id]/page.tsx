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
import { Copy, RefreshCw } from "lucide-react";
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
import { CircleRing } from "@/components/CircleRing";
import { InkStamp } from "@/components/InkStamp";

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
  matrixPaid: Record<string, boolean[]>; // memberAddr -> array of length memberCount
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

  // AI Treasurer scoring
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

      const memberCount = Number(info[2]);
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
      const matrixPaid: Record<string, boolean[]> = {};
      const memberDefaultCounts: Record<string, number> = {};

      await Promise.all(
        members.map(async (m) => {
          const roundPromises = Array.from({ length: memberCount }, (_, idx) => {
            const r = idx + 1;
            if (currentRound === 0 || r > currentRound) return Promise.resolve(false);
            return publicClient.readContract({
              address: coreAddress,
              abi: AJOSAFE_CORE_ABI,
              functionName: "hasContributed",
              args: [id, r, m],
            });
          });
          const [roundFlags, defCount] = await Promise.all([
            Promise.all(roundPromises),
            publicClient.readContract({
              address: coreAddress,
              abi: AJOSAFE_CORE_ABI,
              functionName: "memberDefaultCount",
              args: [id, m],
            }),
          ]);
          matrixPaid[m.toLowerCase()] = roundFlags.map(Boolean);
          memberContribStatus[m.toLowerCase()] =
            currentRound > 0 ? Boolean(roundFlags[currentRound - 1]) : false;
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
        memberCount,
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
        matrixPaid,
        memberDefaultCounts,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load circle from RPC");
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
    setInfoMsg("Requesting ML-DSA-65 signed rotation proposal from AI treasurer...");
    try {
      const res = await fetch("/api/treasurer/sign-rotation", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ circleId: circle.id.toString() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "AI treasurer refused to sign rotation");
      setScoring(data.scoring as CircleScoringResult);

      const p = data.proposal;
      setInfoMsg("ML-DSA-65 rotation signature received. Confirm lockRotation in your wallet.");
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
      setInfoMsg("ML-DSA-65 claim signed in browser. Confirm claimPayout in your wallet.");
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
    setInfoMsg("Requesting SLH-DSA-SHA2-128s passport attestation from AI treasurer...");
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

  // Honest sample layout preview when contracts are not yet deployed
  if (!coreAddress) {
    const sampleRows = [
      { slot: 1, name: "Member 1 (Sample)", r1: true, r2: false, r3: false, collector: true },
      { slot: 2, name: "Member 2 (Sample)", r1: true, r2: false, r3: false, collector: false },
      { slot: 3, name: "Member 3 (Sample)", r1: false, r2: false, r3: false, collector: false },
    ];
    return (
      <div className="space-y-8">
        <div className="border-b border-ink pb-4">
          <div className="font-mono text-xs text-inkMuted">
            Sample contribution card layout · AjoSafeCore not deployed yet
          </div>
          <h1 className="mt-1 font-serif text-3xl font-semibold text-ink">
            Circle #{circleIdStr || "1"} contribution card
          </h1>
        </div>

        <div className="border border-ink bg-ruled p-4 text-sm text-ink">
          AjoSafeCore is not deployed in this environment yet. The card below is a clearly labelled
          sample layout showing how live members, rounds, ticks, pot totals, and AI risk rows
          render once deployed. No real funds or onchain data are shown here.
        </div>

        {/* Ledger Totals Strip */}
        <div className="grid grid-cols-2 gap-4 border-y border-ink py-4 sm:grid-cols-4">
          <div>
            <div className="text-xs text-inkSecondary">Pot total (sample)</div>
            <div className="ledger-double-rule mt-1 inline-block pb-0.5 tabular-nums font-mono text-2xl font-semibold text-ink">
              — {TOKEN_SHORT_SYMBOL}
            </div>
          </div>
          <div>
            <div className="text-xs text-inkSecondary">Round</div>
            <div className="mt-1 tabular-nums font-mono text-2xl font-semibold text-ink">—</div>
          </div>
          <div>
            <div className="text-xs text-inkSecondary">Members paid</div>
            <div className="mt-1 tabular-nums font-mono text-2xl font-semibold text-ink">—</div>
          </div>
          <div>
            <div className="text-xs text-inkSecondary">Insurance pool</div>
            <div className="mt-1 tabular-nums font-mono text-2xl font-semibold text-ink">—</div>
          </div>
        </div>

        {/* Contribution Card + Ring */}
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="ledger-sheet lg:col-span-7">
            <div className="flex items-center justify-between border-b border-ink bg-ruled px-4 py-2.5 font-mono text-xs">
              <span className="font-medium text-ink">Sample contribution card</span>
              <span className="text-inkMuted">Not live onchain</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-ink font-mono text-inkSecondary">
                  <tr>
                    <th className="px-4 py-2.5">Slot &amp; member</th>
                    <th className="px-3 py-2.5 text-center">R1</th>
                    <th className="px-3 py-2.5 text-center">R2</th>
                    <th className="px-3 py-2.5 text-center">R3</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline font-mono">
                  {sampleRows.map((row) => (
                    <tr key={row.slot} className={row.collector ? "bg-ruled/70" : ""}>
                      <td className="px-4 py-3 text-ink">
                        <span className="mr-2 text-inkMuted">#{row.slot}</span>
                        {row.name}
                        {row.collector && (
                          <span className="ml-2 border border-ink px-1.5 py-0.5 text-[10px]">
                            Collector
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-center">
                        {row.r1 ? (
                          <span className="font-semibold text-stampGreen">✓</span>
                        ) : (
                          <span className="text-inkMuted">—</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-center text-inkMuted">—</td>
                      <td className="px-3 py-3 text-center text-inkMuted">—</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="ledger-sheet flex items-center justify-center p-5 lg:col-span-5">
            <CircleRing
              members={sampleRows.map((r) => ({
                slot: r.slot,
                label: `M${r.slot} (sample)`,
                paid: r.r1,
                isCollector: r.collector,
              }))}
              centerTop="Sample card"
              centerBottom="Not live"
              caption="Live circle ring loads automatically after deployment"
            />
          </div>
        </div>

        <Link href="/circles" className="btn-paper">
          Back to circles ledger
        </Link>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="font-mono text-xs text-inkMuted">
        Reading Circle #{circleIdStr} from X Layer RPC...
      </div>
    );
  }

  if (!circle) {
    return (
      <div className="ledger-sheet space-y-3 p-5 text-sm">
        <p className="text-stampRed">{errorMsg || `Circle #${circleIdStr} was not found.`}</p>
        <Link href="/circles" className="btn-paper text-xs">
          Back to circles ledger
        </Link>
      </div>
    );
  }

  const orderedMembers = circle.rotationLocked ? circle.rotationOrder : circle.members;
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
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-ink pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-inkMuted">
            <span>Circle #{circle.id.toString()}</span>
            <span>·</span>
            <span>{STATUS_NAMES[circle.status]}</span>
            {circle.demoMode && (
              <>
                <span>·</span>
                <span>Fast demo (10m rounds)</span>
              </>
            )}
          </div>
          <h1 className="mt-1 font-serif text-3xl font-semibold text-ink">
            Ajo contribution card
          </h1>
        </div>

        <div className="flex items-center gap-3">
          {circle.status === 2 && <InkStamp label="CLEARED" size="sm" />}
          <button type="button" onClick={loadCircle} className="btn-paper py-1.5 text-xs">
            <RefreshCw size={14} strokeWidth={1.5} />
            Refresh
          </button>
        </div>
      </div>

      {/* Notices */}
      {errorMsg && (
        <div className="border border-stampRed bg-stampRedWash p-3.5 text-sm text-stampRed">
          {errorMsg}
        </div>
      )}
      {writeError && (
        <div className="border border-stampRed bg-stampRedWash p-3.5 text-sm text-stampRed">
          Transaction failed: {writeError.message}
        </div>
      )}
      {infoMsg && <div className="border border-ink bg-ruled p-3.5 text-sm text-ink">{infoMsg}</div>}
      {txHash && (
        <div className="ledger-box flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
          <div>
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
          {isConfirmed && <InkStamp label="PAID" size="sm" />}
        </div>
      )}

      {/* Large Mono Ledger Totals */}
      <div className="grid grid-cols-2 gap-4 border-b border-ink pb-5 sm:grid-cols-4">
        <div>
          <div className="text-xs text-inkSecondary">Round net pot</div>
          <div className="ledger-double-rule mt-1 inline-block pb-0.5 tabular-nums font-mono text-2xl font-semibold text-ink">
            {circle.rotationLocked
              ? `${formatUsdt0(circle.netPayoutPreview)} ${TOKEN_SHORT_SYMBOL}`
              : "—"}
          </div>
        </div>
        <div>
          <div className="text-xs text-inkSecondary">Round</div>
          <div className="mt-1 tabular-nums font-mono text-2xl font-semibold text-ink">
            {circle.currentRound}/{circle.memberCount}
          </div>
        </div>
        <div>
          <div className="text-xs text-inkSecondary">Members paid</div>
          <div className="mt-1 tabular-nums font-mono text-2xl font-semibold text-stampGreen">
            {circle.roundContributionCount}/{circle.memberCount}
          </div>
        </div>
        <div>
          <div className="text-xs text-inkSecondary">Insurance pool</div>
          <div className="mt-1 tabular-nums font-mono text-2xl font-semibold text-ink">
            {formatUsdt0(circle.insurancePool)} {TOKEN_SHORT_SYMBOL}
          </div>
        </div>
      </div>

      {/* THE CONTRIBUTION CARD + ROTATION RING */}
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="ledger-sheet lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink bg-ruled px-4 py-2.5 font-mono text-xs">
            <span className="font-medium text-ink">
              Contribution card ({formatUsdt0(circle.contributionAmount)} {TOKEN_SHORT_SYMBOL}/round)
            </span>
            <span className="text-inkSecondary">
              Insurance{" "}
              {circle.rotationLocked
                ? `${(circle.insuranceRateBps / 100).toFixed(2)}%`
                : `${(circle.minInsuranceBps / 100).toFixed(1)}–${(circle.maxInsuranceBps / 100).toFixed(1)}%`}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-ink font-mono text-inkSecondary">
                <tr>
                  <th className="px-4 py-2.5">Member</th>
                  {Array.from({ length: circle.memberCount }, (_, i) => (
                    <th key={i} className="px-2.5 py-2.5 text-center">
                      R{i + 1}
                    </th>
                  ))}
                  <th className="px-3 py-2.5 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline font-mono">
                {orderedMembers.map((member, idx) => {
                  const key = member.toLowerCase();
                  const rowFlags = circle.matrixPaid[key] ?? [];
                  const defaults = circle.memberDefaultCounts[key] || 0;
                  const isCollector =
                    scheduledRecipient?.toLowerCase() === key && circle.status === 1;
                  const paidCurrent = Boolean(circle.memberContribStatus[key]);

                  return (
                    <tr
                      key={member}
                      className={`ledger-row-enter ${isCollector ? "bg-ruled/80" : ""}`}
                    >
                      <td className="px-4 py-3 text-ink">
                        <span className="mr-2 text-inkMuted">#{idx + 1}</span>
                        <span>{shortenAddress(member)}</span>
                        {isCollector && (
                          <span className="ml-2 border border-ink bg-stock px-1.5 py-0.5 text-[10px]">
                            Collector
                          </span>
                        )}
                      </td>
                      {Array.from({ length: circle.memberCount }, (_, rIdx) => (
                        <td key={rIdx} className="px-2.5 py-3 text-center">
                          {rowFlags[rIdx] ? (
                            <span className="font-semibold text-stampGreen" title="Paid">
                              ✓
                            </span>
                          ) : (
                            <span className="text-inkMuted">—</span>
                          )}
                        </td>
                      ))}
                      <td className="px-3 py-3 text-right">
                        {defaults > 0 ? (
                          <span className="text-stampRed">{defaults} default</span>
                        ) : paidCurrent ? (
                          <span className="text-stampGreen">Paid</span>
                        ) : circle.status === 1 && roundDeadlinePassed ? (
                          <button
                            type="button"
                            onClick={() => handleResolveDefault(member)}
                            disabled={wrongChain || isWriting}
                            className="border border-stampRed bg-stampRedWash px-2 py-0.5 text-[11px] text-stampRed hover:bg-stampRed hover:text-stock"
                          >
                            Resolve default
                          </button>
                        ) : (
                          <span className="text-inkMuted">Pending</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="ledger-sheet flex flex-col items-center justify-center p-5 lg:col-span-5">
          <CircleRing
            members={orderedMembers.map((m, idx) => ({
              slot: idx + 1,
              label: shortenAddress(m),
              paid: Boolean(circle.memberContribStatus[m.toLowerCase()]),
              isCollector: scheduledRecipient?.toLowerCase() === m.toLowerCase(),
              defaulted: (circle.memberDefaultCounts[m.toLowerCase()] || 0) > 0,
            }))}
            centerTop={circle.status === 1 ? `Round ${circle.currentRound}` : STATUS_NAMES[circle.status]}
            centerBottom={
              circle.rotationLocked
                ? `${formatUsdt0(circle.netPayoutPreview)} ${TOKEN_SHORT_SYMBOL}`
                : `${circle.members.length}/${circle.memberCount} joined`
            }
            caption="Current collector ringed in ink · Green check marks paid this round"
          />
        </div>
      </div>

      {/* Active Round Actions */}
      {circle.status === 1 && (
        <div className="ledger-sheet space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-3">
            <div>
              <h2 className="font-serif text-xl font-medium text-ink">
                Round {circle.currentRound} settlement
              </h2>
              <p className="text-xs text-inkSecondary">
                Scheduled collector:{" "}
                <span className="font-mono text-ink">
                  {scheduledRecipient ? shortenAddress(scheduledRecipient) : "—"}
                </span>
              </p>
            </div>
            {circle.roundClaimed && <InkStamp label="CLEARED" size="sm" />}
          </div>

          <div className="flex flex-wrap gap-3">
            {needsApproval ? (
              <button
                type="button"
                disabled={!isConnected || wrongChain || isWriting}
                onClick={handleApproveUsdt}
                className="btn-paper w-full sm:w-auto"
              >
                Approve {TOKEN_SHORT_SYMBOL} spending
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
                className="btn-ink w-full sm:w-auto"
              >
                {address && circle.memberContribStatus[address.toLowerCase()]
                  ? "Paid this round"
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
              className="btn-green w-full sm:w-auto"
            >
              Claim {formatUsdt0(circle.netPayoutPreview)} {TOKEN_SHORT_SYMBOL} with ML-DSA-65
            </button>
          </div>

          {canFinalize && (
            <div className="border-t border-hairline pt-4">
              <button
                type="button"
                disabled={!isConnected || wrongChain || isWriting}
                onClick={handleFinalizeCycle}
                className="btn-paper w-full sm:w-auto"
              >
                Finalize cycle and split insurance surplus (50/50)
              </button>
            </div>
          )}
        </div>
      )}

      {/* Completed Cycle: Mint SLH-DSA Credit Passport */}
      {circle.status === 2 && (
        <div className="ledger-sheet flex flex-wrap items-center justify-between gap-4 p-5">
          <div>
            <h2 className="font-serif text-xl font-medium text-ink">
              Cycle complete — mint your credit passport
            </h2>
            <p className="mt-1 text-xs text-inkSecondary">
              Request an SLH-DSA-SHA2-128s attestation from the AI treasurer and mint or upgrade
              your non-transferable AjoCreditSBT record.
            </p>
          </div>
          <button
            type="button"
            disabled={!isCurrentMember || wrongChain || isWriting || !CONTRACTS.creditSBT}
            onClick={handleMintCreditPassport}
            className="btn-green w-full sm:w-auto"
          >
            Mint SLH-DSA credit passport
          </button>
        </div>
      )}

      {/* Forming Controls: Vouch Invite + Slot Auction */}
      {circle.status === 0 && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="ledger-box space-y-3 p-5">
            <h2 className="font-serif text-lg font-medium text-ink">
              Vouch invite link (15%–20% pledge)
            </h2>
            <p className="text-xs text-inkSecondary">
              Pledge 15%–20% of your future payout as first-loss cover for an invitee and earn 25%
              of their coordination fees if they finish clean.
            </p>
            <input
              type="text"
              value={vouchInvitee}
              onChange={(e) => setVouchInvitee(e.target.value)}
              placeholder="Invitee 0x... (leave blank for open link)"
              className="ledger-input font-mono text-xs"
            />
            <div className="flex items-center gap-3">
              <label className="text-xs text-inkSecondary">Pledge (bps):</label>
              <input
                type="number"
                min={1500}
                max={2000}
                value={vouchPledgeBps}
                onChange={(e) => setVouchPledgeBps(Number(e.target.value))}
                className="ledger-input w-28 tabular-nums font-mono"
              />
              <span className="tabular-nums font-mono text-xs text-ink">
                {(vouchPledgeBps / 100).toFixed(1)}%
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!isCurrentMember || wrongChain || isWriting}
                onClick={handleCreateVouchInvite}
                className="btn-ink text-xs"
              >
                Authorize vouch onchain
              </button>
              <button
                type="button"
                disabled={!isCurrentMember}
                onClick={handleCopyVouchLink}
                className="btn-paper text-xs"
              >
                <Copy size={14} strokeWidth={1.5} />
                {copiedLink ? "Copied link" : "Copy invite URL"}
              </button>
            </div>
          </div>

          <div className="ledger-box space-y-3 p-5">
            <h2 className="font-serif text-lg font-medium text-ink">Pre-lock slot auction</h2>
            <p className="text-xs text-inkSecondary">
              Bid a {TOKEN_SHORT_SYMBOL} premium for an earlier slot before round 1 locks. 90% goes
              pro-rata to later-slot members, 10% protocol fee, losing bids refund in full.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs text-inkSecondary">Target slot</label>
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, circle.memberCount - 1)}
                  value={bidSlotTarget}
                  onChange={(e) => setBidSlotTarget(Number(e.target.value))}
                  className="ledger-input tabular-nums font-mono"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-inkSecondary">
                  Premium ({TOKEN_SHORT_SYMBOL})
                </label>
                <input
                  type="text"
                  value={bidAmountStr}
                  onChange={(e) => setBidAmountStr(e.target.value)}
                  className="ledger-input tabular-nums font-mono"
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {needsApproval && (
                <button
                  type="button"
                  disabled={!isConnected || wrongChain || isWriting}
                  onClick={handleApproveUsdt}
                  className="btn-paper text-xs"
                >
                  Approve {TOKEN_SHORT_SYMBOL}
                </button>
              )}
              <button
                type="button"
                disabled={!isCurrentMember || wrongChain || isWriting}
                onClick={handleBidSlot}
                className="btn-ink text-xs"
              >
                Place slot bid
              </button>
            </div>
          </div>
        </div>
      )}

      {/* AI Treasurer Deterministic Risk Table */}
      <div className="ledger-sheet">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink bg-ruled px-4 py-3">
          <div>
            <h2 className="font-serif text-lg font-medium text-ink">
              AI treasurer risk breakdown (40 / 25 / 20 / 15)
            </h2>
            <p className="text-xs text-inkSecondary">
              Deterministic weighted math from live X Layer RPC data. Lowest risk collects first.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleRunRiskScoring}
              disabled={scoringLoading || circle.members.length < 3}
              className="btn-paper py-1.5 text-xs"
            >
              {scoringLoading ? "Scoring live RPC..." : "Calculate risk scores"}
            </button>
            {circle.status === 0 && circle.members.length === circle.memberCount && (
              <button
                type="button"
                disabled={!isConnected || wrongChain || isWriting}
                onClick={handleRequestSignedRotationAndLock}
                className="btn-green py-1.5 text-xs"
              >
                Sign ML-DSA-65 and lock rotation
              </button>
            )}
          </div>
        </div>

        {scoring ? (
          <div className="p-4 space-y-3">
            <div className="flex flex-wrap gap-x-6 gap-y-1 border-b border-hairline pb-3 font-mono text-xs text-inkSecondary">
              <span>Block {scoring.blockNumber}</span>
              <span>Average score {scoring.averageScore}/100</span>
              <span>Insurance {(scoring.recommendedInsuranceRateBps / 100).toFixed(2)}%</span>
              <span>
                Slot floor {formatUsdt0(BigInt(scoring.recommendedSlotAuctionFloorMicro))}{" "}
                {TOKEN_SHORT_SYMBOL}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-ink font-mono text-inkSecondary">
                  <tr>
                    <th className="py-2 pr-3">Slot</th>
                    <th className="py-2 pr-3">Member</th>
                    <th className="py-2 pr-3 text-right">Score</th>
                    <th className="py-2 pr-3 text-right">SBT 40%</th>
                    <th className="py-2 pr-3 text-right">Vouch 25%</th>
                    <th className="py-2 pr-3 text-right">Maturity 20%</th>
                    <th className="py-2 text-right">Liquidity 15%</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline tabular-nums font-mono">
                  {scoring.members.map((m) => (
                    <tr key={m.address}>
                      <td className="py-2.5 pr-3 text-inkMuted">#{m.recommendedSlot}</td>
                      <td className="py-2.5 pr-3 text-ink">{shortenAddress(m.address)}</td>
                      <td className="py-2.5 pr-3 text-right font-semibold text-ink">
                        {m.totalScore}
                      </td>
                      <td
                        className="py-2.5 pr-3 text-right text-inkSecondary"
                        title={m.breakdown.sbtRepayment.reason}
                      >
                        {m.breakdown.sbtRepayment.weightedPoints}
                      </td>
                      <td
                        className="py-2.5 pr-3 text-right text-inkSecondary"
                        title={m.breakdown.vouchBacking.reason}
                      >
                        {m.breakdown.vouchBacking.weightedPoints}
                      </td>
                      <td
                        className="py-2.5 pr-3 text-right text-inkSecondary"
                        title={m.breakdown.walletMaturity.reason}
                      >
                        {m.breakdown.walletMaturity.weightedPoints}
                      </td>
                      <td
                        className="py-2.5 text-right text-inkSecondary"
                        title={m.breakdown.liquidityRatio.reason}
                      >
                        {m.breakdown.liquidityRatio.weightedPoints}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="px-4 py-4 font-mono text-xs text-inkMuted">
            Click &quot;Calculate risk scores&quot; to inspect live 40/25/20/15 feature math.
          </div>
        )}
      </div>
    </div>
  );
}
