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

/**
 * Client-side HTML5 Canvas proof card rendered in the exact warm-paper ajo ledger material.
 * Only rendered when a member holds an attested onchain Credit Passport (tier > 0).
 */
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

    // Warm cotton ledger paper
    ctx.fillStyle = "#F6F2E9";
    ctx.fillRect(0, 0, w, h);

    // Inner raised stock sheet with 2px ink border + hard shadow
    ctx.fillStyle = "#151412";
    ctx.fillRect(36, 36, w - 64, h - 64);
    ctx.fillStyle = "#FCF9F2";
    ctx.fillRect(30, 30, w - 64, h - 64);
    ctx.strokeStyle = "#151412";
    ctx.lineWidth = 2;
    ctx.strokeRect(30, 30, w - 64, h - 64);

    // Ruled top header strip
    ctx.fillStyle = "#EDE6D8";
    ctx.fillRect(31, 31, w - 66, 54);
    ctx.beginPath();
    ctx.moveTo(30, 85);
    ctx.lineTo(w - 34, 85);
    ctx.strokeStyle = "#151412";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = "#151412";
    ctx.font = "600 15px monospace";
    ctx.fillText(
      cardType === "cycle"
        ? "AJOSAFE LEDGER RECORD · CYCLE COMPLETE"
        : "AJOSAFE LEDGER RECORD · ZERO-DEFAULT STREAK",
      56,
      63
    );

    ctx.fillStyle = "#4B473F";
    ctx.font = "500 14px monospace";
    ctx.textAlign = "right";
    ctx.fillText(`${NETWORK_LABEL} (Chain ${ACTIVE_CHAIN_ID})`, w - 58, 63);
    ctx.textAlign = "left";

    // Headline
    ctx.fillStyle = "#151412";
    ctx.font = "600 42px Georgia, serif";
    ctx.fillText(
      cardType === "cycle"
        ? `${tierLabel} Credit Passport`
        : `${currentStreak}-Round On-Time Streak`,
      56,
      152
    );

    ctx.fillStyle = "#4B473F";
    ctx.font = "400 17px system-ui, sans-serif";
    ctx.fillText(
      `Holder ${shortenAddress(memberAddress)} · Soulbound record attested with SLH-DSA-SHA2-128s`,
      56,
      186
    );

    // Rotated deep-green ink stamp top right (only drawn for attested real passport)
    ctx.save();
    ctx.translate(w - 170, 146);
    ctx.rotate(-0.07);
    ctx.fillStyle = "#E7F0EA";
    ctx.fillRect(-74, -22, 148, 44);
    ctx.strokeStyle = "#14532D";
    ctx.lineWidth = 3;
    ctx.strokeRect(-74, -22, 148, 44);
    ctx.fillStyle = "#14532D";
    ctx.font = "700 20px monospace";
    ctx.textAlign = "center";
    ctx.fillText(cardType === "cycle" ? "VERIFIED" : "CLEARED", 0, 7);
    ctx.restore();
    ctx.textAlign = "left";

    // Ruled ledger rows (4 figures in one clean accounting row)
    const tableTop = 222;
    const tableBottom = 330;
    ctx.strokeStyle = "#151412";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(56, tableTop);
    ctx.lineTo(w - 58, tableTop);
    ctx.moveTo(56, tableBottom);
    ctx.lineTo(w - 58, tableBottom);
    ctx.moveTo(56, tableBottom + 5);
    ctx.lineTo(w - 58, tableBottom + 5);
    ctx.stroke();

    const cols = [
      { label: "Cycles completed", value: String(cyclesCompleted) },
      { label: "Settled volume", value: `${volumeFormatted} ${TOKEN_SHORT_SYMBOL}` },
      { label: "On-time ratio", value: `${onTimePct}%` },
      { label: "Best streak", value: `${bestStreak} rounds` },
    ];
    const colW = (w - 114) / 4;
    cols.forEach((col, i) => {
      const x = 56 + i * colW;
      if (i > 0) {
        ctx.beginPath();
        ctx.moveTo(x - 12, tableTop + 12);
        ctx.lineTo(x - 12, tableBottom - 12);
        ctx.strokeStyle = "#D5CCB9";
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.fillStyle = "#6E685E";
      ctx.font = "500 13px system-ui, sans-serif";
      ctx.fillText(col.label, x, tableTop + 34);

      ctx.fillStyle = "#151412";
      ctx.font = "600 28px monospace";
      ctx.fillText(col.value, x, tableTop + 80);
    });

    // Attestation & Explorer footer rows
    ctx.fillStyle = "#4B473F";
    ctx.font = "500 13px monospace";
    ctx.fillText("SLH-DSA-SHA2-128s attestation hash", 56, 376);
    ctx.fillStyle = "#151412";
    ctx.font = "400 14px monospace";
    ctx.fillText(attestationHash || "—", 56, 400);

    ctx.strokeStyle = "#D5CCB9";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(56, 418);
    ctx.lineTo(w - 58, 418);
    ctx.stroke();

    ctx.fillStyle = "#4B473F";
    ctx.font = "400 13px monospace";
    ctx.fillText(`Verify on explorer: ${explorerUrl}`, 56, 448);
    ctx.fillStyle = "#6E685E";
    ctx.font = "400 13px system-ui, sans-serif";
    ctx.fillText(
      "AjoSafe Intelligence · Post-quantum rotating savings ledger on X Layer",
      56,
      478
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
    a.download = `ajosafe-${cardType}-record-${shortenAddress(memberAddress)}.png`;
    a.click();
  };

  const shareText = encodeURIComponent(
    cardType === "cycle"
      ? `Completed ${cyclesCompleted} ajo savings cycle(s) on ${NETWORK_LABEL} (chain ${ACTIVE_CHAIN_ID}) with AjoSafe — ${tierLabel} Credit Passport (${onTimePct}% on-time), SLH-DSA signed.${IS_TESTNET ? " (Testnet record)" : ""}\n\nVerify: ${explorerUrl}`
      : `Zero-default ${currentStreak}-round ajo streak on ${NETWORK_LABEL} (chain ${ACTIVE_CHAIN_ID}) with AjoSafe (${volumeFormatted} ${TOKEN_SHORT_SYMBOL} settled, ML-DSA-65 + SLH-DSA verified).${IS_TESTNET ? " (Testnet record)" : ""}\n\nVerify: ${explorerUrl}`
  );

  return (
    <div className="ledger-sheet">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink bg-ruled px-4 py-3">
        <div>
          <h3 className="text-sm font-semibold text-ink">Shareable ledger proof card</h3>
          <p className="text-xs text-inkSecondary">
            Drawn in your browser from live onchain passport data.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setCardType("cycle")}
            className={cardType === "cycle" ? "btn-ink py-1.5 text-xs" : "btn-paper py-1.5 text-xs"}
          >
            Cycle complete
          </button>
          <button
            type="button"
            onClick={() => setCardType("streak")}
            className={cardType === "streak" ? "btn-ink py-1.5 text-xs" : "btn-paper py-1.5 text-xs"}
          >
            Zero-default streak
          </button>
        </div>
      </div>

      <div className="p-4">
        <div className="border border-hairline bg-paper">
          <canvas ref={canvasRef} width={1104} height={540} className="h-auto w-full" />
        </div>

        <div className="mt-4 flex flex-wrap gap-3">
          <button type="button" onClick={handleDownload} className="btn-ink">
            <Download size={16} strokeWidth={1.5} />
            Download PNG record
          </button>
          <a
            href={`https://x.com/intent/tweet?text=${shareText}`}
            target="_blank"
            rel="noreferrer"
            className="btn-paper"
          >
            <Share2 size={16} strokeWidth={1.5} />
            Share on X
          </a>
        </div>
      </div>
    </div>
  );
}
