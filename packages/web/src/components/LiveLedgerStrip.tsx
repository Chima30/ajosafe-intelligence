"use client";

import React, { useEffect, useState } from "react";
import {
  ACTIVE_CHAIN_ID,
  CONTRACTS,
  explorerAddressUrl,
  explorerTxUrl,
  ML_DSA_65_PRECOMPILE,
  NETWORK_LABEL,
  shortenAddress,
  SLH_DSA_128S_PRECOMPILE,
  TOKEN_SHORT_SYMBOL,
} from "@/lib/contracts/config";

interface ArenaStatus {
  verifiedBlockedCount: number;
  latestTxHash: string | null;
}

/**
 * Live ledger strip showing real configured state only.
 * Displays em-dash (—) wherever onchain data is not loaded or not deployed yet.
 */
export function LiveLedgerStrip() {
  const [arena, setArena] = useState<ArenaStatus | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/arena/attempts")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setArena({
          verifiedBlockedCount: Number(data.verifiedBlockedCount ?? 0),
          latestTxHash: data.attempts?.[0]?.txHash ?? null,
        });
      })
      .catch(() => {
        if (active) setArena(null);
      });
    return () => {
      active = false;
    };
  }, []);

  const rows: Array<{ label: string; value: React.ReactNode }> = [
    {
      label: "Active network",
      value: `${NETWORK_LABEL} (Chain ${ACTIVE_CHAIN_ID})`,
    },
    {
      label: "PQKeyRegistry",
      value: CONTRACTS.pqRegistry ? (
        <a
          href={explorerAddressUrl(CONTRACTS.pqRegistry)}
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2 hover:text-ink"
        >
          {shortenAddress(CONTRACTS.pqRegistry)}
        </a>
      ) : (
        "—"
      ),
    },
    {
      label: "AjoSafeCore",
      value: CONTRACTS.ajoCore ? (
        <a
          href={explorerAddressUrl(CONTRACTS.ajoCore)}
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2 hover:text-ink"
        >
          {shortenAddress(CONTRACTS.ajoCore)}
        </a>
      ) : (
        "—"
      ),
    },
    {
      label: "AjoCreditSBT",
      value: CONTRACTS.creditSBT ? (
        <a
          href={explorerAddressUrl(CONTRACTS.creditSBT)}
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2 hover:text-ink"
        >
          {shortenAddress(CONTRACTS.creditSBT)}
        </a>
      ) : (
        "—"
      ),
    },
    {
      label: `Settlement token (${TOKEN_SHORT_SYMBOL})`,
      value: CONTRACTS.usdt0 ? (
        <a
          href={explorerAddressUrl(CONTRACTS.usdt0)}
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2 hover:text-ink"
        >
          {shortenAddress(CONTRACTS.usdt0)}
        </a>
      ) : (
        "—"
      ),
    },
    {
      label: "PQ precompiles (ML-DSA / SLH-DSA)",
      value: `${shortenAddress(ML_DSA_65_PRECOMPILE)} / ${shortenAddress(SLH_DSA_128S_PRECOMPILE)}`,
    },
    {
      label: "Latest blocked attack tx",
      value: arena?.latestTxHash ? (
        <a
          href={explorerTxUrl(arena.latestTxHash)}
          target="_blank"
          rel="noreferrer"
          className="text-stampRed underline underline-offset-2"
        >
          {shortenAddress(arena.latestTxHash)}
        </a>
      ) : (
        "—"
      ),
    },
    {
      label: "Verified blocked attacks",
      value:
        CONTRACTS.ajoCore && arena !== null ? String(arena.verifiedBlockedCount) : "—",
    },
  ];

  return (
    <div className="ledger-sheet">
      <div className="flex items-center justify-between border-b border-ink bg-ruled px-4 py-2">
        <span className="font-mono text-xs font-medium text-ink">Live ledger status</span>
        <span className="font-mono text-xs text-inkMuted">Dashes mean not yet deployed</span>
      </div>
      <div className="grid divide-y divide-hairline sm:grid-cols-2 sm:divide-y-0">
        {rows.map((row, idx) => (
          <div
            key={row.label}
            className={`flex items-baseline justify-between gap-4 px-4 py-2.5 text-xs ${
              idx % 2 === 1 ? "sm:border-l sm:border-hairline" : ""
            } ${idx < rows.length - 2 ? "sm:border-b sm:border-hairline" : ""}`}
          >
            <span className="text-inkSecondary">{row.label}</span>
            <span className="tabular-nums font-mono font-medium text-ink">{row.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
