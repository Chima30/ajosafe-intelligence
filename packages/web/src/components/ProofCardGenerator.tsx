"use client";

import React, { useEffect, useRef, useState } from "react";
import { Download, Share2 } from "lucide-react";
import {
  ACTIVE_CHAIN_ID,
  explorerAddressUrl,
  formatUsdt0,
  IS_TESTNET,
  NETWORK_LABEL,
  shortenAddress,
  TIER_NAMES,
  TOKEN_SHORT_SYMBOL,
} from "@/lib/contracts/config";

interface ProofCardProps {
  memberAddress: string;
  tier: number;
  cyclesCompleted: number;
  totalUsdtSettledMicro: bigint;
  onTimeRatioBps: number;
  currentStreak: number;
  bestStreak: number;
  attestationHash: string;
}

export function ProofCardGenerator({
  memberAddress,
  tier,
  cyclesCompleted,
  totalUsdtSettledMicro,
  onTimeRatioBps,
  currentStreak,
  bestStreak,
  attestationHash,
}: ProofCardProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [cardType, setCardType] = useState<"cycle" | "streak">("cycle");

  const tierLabel = TIER_NAMES[tier] || "Unrated";
  const explorerUrl = explorerAddressUrl(memberAddress);
  const onTimePct = (onTimeRatioBps / 100).toFixed(1);
  const volumeFormatted = formatUsdt0(totalUsdtSettledMicro);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;

    // Clean obsidian dark card background
    ctx.fillStyle = "#0A0C0E";
    ctx.fillRect(0, 0, w, h);

    // Subtle border frame
    ctx.strokeStyle = cardType === "cycle" ? "#10B981" : "#F59E0B";
    ctx.lineWidth = 3;
    ctx.strokeRect(20, 20, w - 40, h - 40);

    // Header badge
    ctx.fillStyle = "#12161B";
    ctx.fillRect(48, 48, 320, 38);
    ctx.fillStyle = cardType === "cycle" ? "#34D399" : "#FBBF24";
    ctx.font = "bold 15px monospace";
    ctx.fillText(
      cardType === "cycle"
        ? "AJOSAFE // CYCLE COMPLETE PROOF"
        : "AJOSAFE // ZERO-DEFAULT STREAK",
      62,
      72
    );

    // Chain tag top right
    ctx.fillStyle = "#94A3B8";
    ctx.font = "14px monospace";
    ctx.textAlign = "right";
    ctx.fillText(
      `${NETWORK_LABEL.toUpperCase()} • CHAIN ${ACTIVE_CHAIN_ID}`,
      w - 48,
      72
    );
    ctx.textAlign = "left";

    // Main title
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "bold 40px system-ui, sans-serif";
    ctx.fillText(
      cardType === "cycle"
        ? `${tierLabel} Credit Passport`
        : `${currentStreak}-Round On-Time Streak`,
      48,
      152
    );

    // Subtitle
    ctx.fillStyle = "#94A3B8";
    ctx.font = "18px system-ui, sans-serif";
    ctx.fillText(
      `Member ${shortenAddress(memberAddress)} • Verified by SLH-DSA-SHA2-128s precompile`,
      48,
      190
    );

    // 4 Stat boxes
    const stats = [
      { label: "CYCLES COMPLETED", value: String(cyclesCompleted) },
      { label: "SETTLED VOLUME", value: `${volumeFormatted} ${TOKEN_SHORT_SYMBOL}` },
      { label: "ON-TIME RATIO", value: `${onTimePct}%` },
      { label: "BEST STREAK", value: `${bestStreak} rounds` },
    ];

    const boxW = 240;
    const boxH = 104;
    const startY = 232;
    stats.forEach((s, idx) => {
      const x = 48 + idx * (boxW + 16);
      ctx.fillStyle = "#12161B";
      ctx.fillRect(x, startY, boxW, boxH);
      ctx.strokeStyle = "#252D38";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x, startY, boxW, boxH);

      ctx.fillStyle = "#64748B";
      ctx.font = "bold 12px monospace";
      ctx.fillText(s.label, x + 16, startY + 34);

      ctx.fillStyle = "#F8FAFC";
      ctx.font = "bold 26px system-ui, sans-serif";
      ctx.fillText(s.value, x + 16, startY + 76);
    });

    // Attestation & Explorer footer
    ctx.fillStyle = "#12161B";
    ctx.fillRect(48, 366, w - 96, 98);
    ctx.strokeStyle = "#252D38";
    ctx.strokeRect(48, 366, w - 96, 98);

    ctx.fillStyle = "#10B981";
    ctx.font = "bold 13px monospace";
    ctx.fillText("POST-QUANTUM ATTESTATION HASH (SLH-DSA-SHA2-128s)", 68, 396);
    ctx.fillStyle = "#CBD5E1";
    ctx.font = "14px monospace";
    ctx.fillText(attestationHash || "Not attested yet", 68, 422);

    ctx.fillStyle = "#94A3B8";
    ctx.font = "13px monospace";
    ctx.fillText(`Explorer: ${explorerUrl}`, 68, 448);

    // Bottom line
    ctx.fillStyle = "#64748B";
    ctx.font = "13px system-ui, sans-serif";
    ctx.fillText(
      "AjoSafe Intelligence • Post-Quantum Rotating Savings on X Layer",
      48,
      h - 38
    );
  }, [
    attestationHash,
    bestStreak,
    cardType,
    currentStreak,
    cyclesCompleted,
    explorerUrl,
    memberAddress,
    onTimePct,
    tierLabel,
    volumeFormatted,
  ]);

  const handleDownload = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL("image/png");
    const a = document.createElement("a");
    a.href = url;
    a.download = `ajosafe-${cardType}-proof-${shortenAddress(memberAddress)}.png`;
    a.click();
  };

  const shareText = encodeURIComponent(
    cardType === "cycle"
      ? `Completed ${cyclesCompleted} post-quantum ajo savings cycle(s) on ${NETWORK_LABEL} (chain ${ACTIVE_CHAIN_ID}) with AjoSafe Intelligence — ${tierLabel} Credit Passport (${onTimePct}% on-time), attested with SLH-DSA-SHA2-128s.${IS_TESTNET ? " (Testnet proof)" : ""}\n\nVerify onchain: ${explorerUrl}`
      : `Zero-default ${currentStreak}-round on-time savings streak on ${NETWORK_LABEL} (chain ${ACTIVE_CHAIN_ID}) with AjoSafe Intelligence (${volumeFormatted} ${TOKEN_SHORT_SYMBOL} settled, ML-DSA-65 + SLH-DSA secured).${IS_TESTNET ? " (Testnet proof)" : ""}\n\nVerify onchain: ${explorerUrl}`
  );

  return (
    <div className="card-panel space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-white">Shareable Onchain Proof Card</h3>
          <p className="text-xs text-slate-400">
            Generated client-side from live onchain passport data, ready to post on X.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setCardType("cycle")}
            className={`rounded-md px-3 py-1.5 text-xs font-medium ${
              cardType === "cycle"
                ? "bg-emerald-600 text-white"
                : "border border-border bg-panel text-slate-300"
            }`}
          >
            Cycle Complete
          </button>
          <button
            type="button"
            onClick={() => setCardType("streak")}
            className={`rounded-md px-3 py-1.5 text-xs font-medium ${
              cardType === "streak"
                ? "bg-amber-600 text-white"
                : "border border-border bg-panel text-slate-300"
            }`}
          >
            Zero-Default Streak
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-border bg-obsidian">
        <canvas
          ref={canvasRef}
          width={1104}
          height={540}
          className="h-auto w-full"
        />
      </div>

      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={handleDownload} className="btn-primary">
          <Download className="h-4 w-4" />
          Download PNG Card
        </button>
        <a
          href={`https://x.com/intent/tweet?text=${shareText}`}
          target="_blank"
          rel="noreferrer"
          className="btn-secondary"
        >
          <Share2 className="h-4 w-4" />
          Post Proof on X
        </a>
      </div>
    </div>
  );
}
