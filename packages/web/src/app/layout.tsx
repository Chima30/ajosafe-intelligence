import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans, IBM_Plex_Serif } from "next/font/google";
import "./globals.css";
import { Providers } from "@/components/Providers";
import { Navbar } from "@/components/Navbar";
import {
  ACTIVE_CHAIN_ID,
  CONTRACTS,
  explorerAddressUrl,
  NETWORK_LABEL,
} from "@/lib/contracts/config";

const serif = IBM_Plex_Serif({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
  variable: "--font-serif",
});

const sans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
  variable: "--font-sans",
});

const mono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
  variable: "--font-mono",
});

export const metadata: Metadata = {
  title: "AjoSafe Intelligence — Post-Quantum Rotating Savings Ledger",
  description:
    "An open ajo and esusu contribution ledger on X Layer with deterministic AI risk ordering, ML-DSA-65 payout locks, and SLH-DSA soulbound credit passports.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${serif.variable} ${sans.variable} ${mono.variable}`}
    >
      <body className="flex min-h-screen flex-col bg-paper font-sans text-ink">
        <Providers>
          <Navbar />
          <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
            {children}
          </main>
          <footer className="border-t border-ink bg-ruled/60 py-8 text-xs text-inkSecondary">
            <div className="mx-auto flex max-w-5xl flex-col gap-4 px-4 sm:px-6">
              <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                <div className="font-mono">
                  AjoSafe Intelligence · {NETWORK_LABEL} (Chain {ACTIVE_CHAIN_ID})
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <a
                    href="https://github.com/Chima30/ajosafe-intelligence"
                    target="_blank"
                    rel="noreferrer"
                    className="underline underline-offset-4 hover:text-ink"
                  >
                    GitHub repository
                  </a>
                  <a
                    href={CONTRACTS.explorerBaseUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="underline underline-offset-4 hover:text-ink"
                  >
                    OKLink explorer
                  </a>
                  {CONTRACTS.ajoCore && (
                    <a
                      href={explorerAddressUrl(CONTRACTS.ajoCore)}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono underline underline-offset-4 hover:text-ink"
                    >
                      AjoSafeCore
                    </a>
                  )}
                  {CONTRACTS.pqRegistry && (
                    <a
                      href={explorerAddressUrl(CONTRACTS.pqRegistry)}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono underline underline-offset-4 hover:text-ink"
                    >
                      PQKeyRegistry
                    </a>
                  )}
                </div>
              </div>
              <div className="flex flex-col justify-between gap-2 border-t border-hairline pt-3 text-inkMuted sm:flex-row">
                <span>
                  Built for the X Layer × Pump.fun Post-Quantum Ecosystem Hackathon.
                </span>
                <span>
                  Prototype software · No external audit · Back up your encrypted PQ keyfile.
                </span>
              </div>
            </div>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
