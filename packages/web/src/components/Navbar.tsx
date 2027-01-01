"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  useAccount,
  useChainId,
  useConnect,
  useDisconnect,
  useSwitchChain,
} from "wagmi";
import { Menu, Shield, ShieldCheck, Wallet, X, AlertTriangle } from "lucide-react";
import {
  ACTIVE_CHAIN_ID,
  IS_TESTNET,
  NETWORK_LABEL,
  shortenAddress,
  TOKEN_SYMBOL,
  XLAYER_CHAIN_ID,
} from "@/lib/contracts/config";
import { usePQShield } from "./Providers";

const NAV_LINKS = [
  { href: "/", label: "Overview" },
  { href: "/shield", label: "PQ Shield" },
  { href: "/circles", label: "Circles" },
  { href: "/arena", label: "Attack Arena" },
  { href: "/passport", label: "Credit Passport" },
];

export function Navbar() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { connect, connectors, isPending: isConnecting, error: connectError } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, isPending: isSwitching } = useSwitchChain();
  const { keypair } = usePQShield();

  const wrongChain = isConnected && chainId !== XLAYER_CHAIN_ID;

  const handleConnect = () => {
    const connector = connectors[0];
    if (connector) {
      connect({ connector, chainId: XLAYER_CHAIN_ID });
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-obsidian/95 backdrop-blur">
      {IS_TESTNET && (
        <div className="border-b border-amber-800/80 bg-amber-950/80 px-4 py-1.5 text-center font-mono text-xs text-amber-200">
          X LAYER TESTNET (CHAIN ID {ACTIVE_CHAIN_ID}) • USING TEST TOKEN {TOKEN_SYMBOL} — NOT MAINNET FUNDS
        </div>
      )}
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2 text-base font-bold text-white">
            <Shield className="h-5 w-5 text-emerald-500" />
            <span>AjoSafe</span>
            <span
              className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-medium ${
                IS_TESTNET
                  ? "bg-amber-950 text-amber-300"
                  : "bg-panel text-emerald-400"
              }`}
            >
              {NETWORK_LABEL} {ACTIVE_CHAIN_ID}
            </span>
          </Link>

          <nav className="hidden items-center gap-1 md:flex">
            {NAV_LINKS.map((link) => {
              const active =
                link.href === "/" ? pathname === "/" : pathname.startsWith(link.href);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
                    active
                      ? "bg-panel text-white"
                      : "text-slate-400 hover:bg-panel/60 hover:text-slate-200"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          <Link
            href="/shield"
            className={`hidden items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium sm:inline-flex ${
              keypair
                ? "border-emerald-800 bg-emerald-950/60 text-emerald-300"
                : "border-border bg-panel text-slate-400"
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            {keypair ? "PQ Key Loaded" : "No PQ Key"}
          </Link>

          {!isConnected ? (
            <button
              type="button"
              onClick={handleConnect}
              disabled={isConnecting}
              className="btn-primary py-2 text-xs sm:text-sm"
            >
              <Wallet className="h-4 w-4" />
              {isConnecting ? "Connecting..." : "Connect Wallet"}
            </button>
          ) : wrongChain ? (
            <button
              type="button"
              onClick={() => switchChain({ chainId: XLAYER_CHAIN_ID })}
              disabled={isSwitching}
              className="btn-danger py-2 text-xs sm:text-sm"
            >
              <AlertTriangle className="h-4 w-4" />
              {isSwitching ? "Switching..." : `Switch to ${NETWORK_LABEL} (${ACTIVE_CHAIN_ID})`}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => disconnect()}
              className="btn-secondary py-2 font-mono text-xs"
              title="Click to disconnect"
            >
              {shortenAddress(address!)}
            </button>
          )}

          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            className="rounded-lg border border-border p-2 text-slate-300 md:hidden"
            aria-label="Toggle navigation"
          >
            {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {connectError && (
        <div className="border-t border-red-900 bg-red-950/60 px-4 py-2 text-xs text-red-200">
          Wallet error: {connectError.message}. Install OKX Wallet or another EVM wallet extension.
        </div>
      )}

      {wrongChain && (
        <div className="border-t border-amber-800 bg-amber-950/60 px-4 py-2 text-center text-xs text-amber-200">
          Wrong network detected (chain ID {chainId}). AjoSafe Intelligence is currently configured
          for {NETWORK_LABEL} (chain ID {ACTIVE_CHAIN_ID}) for ML-DSA-65 and SLH-DSA precompile
          verification.
        </div>
      )}

      {mobileOpen && (
        <nav className="border-t border-border bg-surface px-4 py-3 md:hidden">
          <div className="flex flex-col gap-1">
            {NAV_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className="rounded-md px-3 py-2 text-sm font-medium text-slate-200 hover:bg-panel"
              >
                {link.label}
              </Link>
            ))}
          </div>
        </nav>
      )}
    </header>
  );
}
