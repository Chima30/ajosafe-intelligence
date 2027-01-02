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
import { Menu, X } from "lucide-react";
import {
  ACTIVE_CHAIN_ID,
  IS_TESTNET,
  NETWORK_LABEL,
  shortenAddress,
  TOKEN_SHORT_SYMBOL,
  XLAYER_CHAIN_ID,
} from "@/lib/contracts/config";
import { usePQShield } from "./Providers";

const NAV_LINKS = [
  { href: "/", label: "Ledger" },
  { href: "/shield", label: "PQ Shield" },
  { href: "/circles", label: "Circles" },
  { href: "/arena", label: "Attack Arena" },
  { href: "/passport", label: "Passport" },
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
    <header className="sticky top-0 z-40 border-b border-ink bg-paper">
      {IS_TESTNET && (
        <div className="border-b border-hairline bg-ruled px-4 py-1.5 text-center font-mono text-xs text-ink">
          X Layer Testnet (Chain {ACTIVE_CHAIN_ID}) · Test token {TOKEN_SHORT_SYMBOL} · No real funds
        </div>
      )}

      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-baseline gap-2 whitespace-nowrap">
            <span className="font-serif text-xl font-semibold tracking-tight text-ink">
              AjoSafe
            </span>
            <span className="hidden font-mono text-xs text-inkMuted sm:inline">
              {IS_TESTNET ? `Testnet ${ACTIVE_CHAIN_ID}` : `X Layer ${ACTIVE_CHAIN_ID}`}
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
                  className={`px-3 py-1.5 text-sm transition-colors ${
                    active
                      ? "border-b-2 border-ink font-medium text-ink"
                      : "text-inkSecondary hover:text-ink"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2.5">
          <Link
            href="/shield"
            className={`hidden font-mono text-xs sm:inline-block ${
              keypair ? "text-stampGreen" : "text-inkMuted hover:text-ink"
            }`}
          >
            {keypair ? "PQ key ready" : "No PQ key"}
          </Link>

          {!isConnected ? (
            <button
              type="button"
              onClick={handleConnect}
              disabled={isConnecting}
              className="btn-ink whitespace-nowrap px-3.5 py-2 text-xs sm:text-sm"
            >
              {isConnecting ? "Connecting..." : "Connect wallet"}
            </button>
          ) : wrongChain ? (
            <button
              type="button"
              onClick={() => switchChain({ chainId: XLAYER_CHAIN_ID })}
              disabled={isSwitching}
              className="btn-red whitespace-nowrap px-3.5 py-2 text-xs sm:text-sm"
            >
              {isSwitching ? "Switching..." : `Switch to ${ACTIVE_CHAIN_ID}`}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => disconnect()}
              className="btn-paper whitespace-nowrap px-3 py-2 font-mono text-xs"
              title="Click to disconnect wallet"
            >
              {shortenAddress(address!)}
            </button>
          )}

          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            className="border border-ink bg-stock p-2 text-ink md:hidden"
            aria-label="Toggle menu"
          >
            {mobileOpen ? <X size={16} strokeWidth={1.5} /> : <Menu size={16} strokeWidth={1.5} />}
          </button>
        </div>
      </div>

      {connectError && (
        <div className="border-t border-stampRed bg-stampRedWash px-4 py-2 text-xs text-stampRed">
          Wallet connection failed: {connectError.message}
        </div>
      )}

      {wrongChain && (
        <div className="border-t border-stampRed bg-stampRedWash px-4 py-2 text-center text-xs text-stampRed">
          Wallet is on chain {chainId}. Switch to {NETWORK_LABEL} (chain {ACTIVE_CHAIN_ID}) to verify
          post-quantum signatures.
        </div>
      )}

      {mobileOpen && (
        <nav className="border-t border-ink bg-stock px-4 py-3 md:hidden">
          <div className="flex flex-col divide-y divide-hairline">
            {NAV_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className="py-2.5 text-sm font-medium text-ink"
              >
                {link.label}
              </Link>
            ))}
            <Link
              href="/shield"
              onClick={() => setMobileOpen(false)}
              className="py-2.5 font-mono text-xs text-inkSecondary"
            >
              PQ Shield status: {keypair ? "Key loaded in session" : "No key loaded"}
            </Link>
          </div>
        </nav>
      )}
    </header>
  );
}
