import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Providers } from "@/components/Providers";
import { Navbar } from "@/components/Navbar";
import { ACTIVE_CHAIN_ID, NETWORK_LABEL } from "@/lib/contracts/config";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const metadata: Metadata = {
  title: "AjoSafe Intelligence — Post-Quantum Rotating Savings on X Layer",
  description:
    "Post-quantum ajo/esusu rotating savings protocol on X Layer mainnet (chain 196) guarded by ML-DSA-65 payout proofs, deterministic AI Treasurer risk scoring, and SLH-DSA-SHA2-128s Credit Passports.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${mono.variable}`}>
      <body className="flex min-h-screen flex-col font-sans">
        <Providers>
          <Navbar />
          <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">{children}</main>
          <footer className="border-t border-border bg-surface/60 py-6 text-xs text-slate-400">
            <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 sm:flex-row sm:items-center sm:justify-between">
              <p>
                AjoSafe Intelligence — {NETWORK_LABEL} (Chain ID {ACTIVE_CHAIN_ID}) • Direct
                precompile calls (ML-DSA-65 <span className="font-mono">0x786C...0100</span> &amp;
                SLH-DSA <span className="font-mono">0x786C...0101</span>)
              </p>
              <p className="text-slate-500">
                Prototype software. No external audit. Backup your encrypted PQ keyfile.
              </p>
            </div>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
