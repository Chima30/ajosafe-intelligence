"use client";

import React, { useState } from "react";
import { useAccount, useReadContract } from "wagmi";
import { isAddress, type Address } from "viem";
import { ExternalLink } from "lucide-react";
import { AJO_CREDIT_SBT_ABI } from "@/lib/contracts/abis";
import {
  CONTRACTS,
  explorerAddressUrl,
  formatUsdt0,
  IS_TESTNET,
  SLH_DSA_128S_PRECOMPILE,
  TIER_NAMES,
  TOKEN_SHORT_SYMBOL,
} from "@/lib/contracts/config";
import { ProofCardGenerator } from "@/components/ProofCardGenerator";
import { InkStamp } from "@/components/InkStamp";

const ZERO_HASH =
  "0x0000000000000000000000000000000000000000000000000000000000000000";

export default function PassportPage() {
  const { address } = useAccount();
  const [lookupInput, setLookupInput] = useState("");
  const targetAddress: Address | undefined = isAddress(lookupInput.trim())
    ? (lookupInput.trim() as Address)
    : address;

  const sbtAddress = CONTRACTS.creditSBT;

  const { data: passport, isLoading } = useReadContract({
    address: sbtAddress ?? undefined,
    abi: AJO_CREDIT_SBT_ABI,
    functionName: "getCreditPassport",
    args: targetAddress ? [targetAddress] : undefined,
    query: { enabled: Boolean(sbtAddress && targetAddress) },
  });

  const { data: tokenId } = useReadContract({
    address: sbtAddress ?? undefined,
    abi: AJO_CREDIT_SBT_ABI,
    functionName: "tokenIdOf",
    args: targetAddress ? [targetAddress] : undefined,
    query: { enabled: Boolean(sbtAddress && targetAddress) },
  });

  const tier = passport ? Number(passport.tier) : 0;
  const cyclesCompleted = passport ? Number(passport.cyclesCompleted) : 0;
  const totalUsdtSettled = passport ? passport.totalUsdtSettled : 0n;
  const onTimeRatioBps = passport ? Number(passport.onTimeRatioBps) : 0;
  const currentStreak = passport ? Number(passport.currentStreak) : 0;
  const bestStreak = passport ? Number(passport.bestStreak) : 0;
  const attestationHash = passport ? String(passport.lastAttestationHash) : "";
  const hasAttestation = Boolean(attestationHash && attestationHash !== ZERO_HASH);

  return (
    <div className="space-y-8">
      <div className="border-b border-ink pb-4">
        <h1 className="font-serif text-3xl font-semibold text-ink">
          SLH-DSA credit passport
        </h1>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-inkSecondary">
          Non-transferable ERC-721 repayment records attested with stateless hash-based
          SLH-DSA-SHA2-128s signatures verified on precompile{" "}
          <span className="font-mono text-xs text-ink">{SLH_DSA_128S_PRECOMPILE.slice(0, 12)}…0101</span>.
          External lenders can query{" "}
          <span className="font-mono text-xs text-ink">getCreditTier(address)</span> directly.
        </p>
      </div>

      {/* Address Lookup */}
      <div className="space-y-1.5">
        <input
          type="text"
          value={lookupInput}
          onChange={(e) => setLookupInput(e.target.value)}
          placeholder={
            address
              ? `Connected ${address.slice(0, 10)}… or paste any 0x address`
              : "Paste 0x address to inspect passport"
          }
          className="ledger-input font-mono text-xs"
        />
        <p className="font-mono text-[11px] text-inkMuted">
          Reads AjoCreditSBT.getCreditPassport(address) live from X Layer RPC.
        </p>
      </div>

      {!sbtAddress ? (
        <div className="space-y-6">
          <div className="border border-ink bg-ruled p-4 text-sm text-ink">
            AjoCreditSBT is not deployed in this{" "}
            {IS_TESTNET ? "testnet" : "mainnet"} environment yet. No live passport data is loaded;
            the blank record card below shows the layout only.
          </div>

          <div className="ledger-sheet p-5">
            <div className="flex items-center justify-between border-b border-ink pb-3">
              <div>
                <div className="font-mono text-xs text-inkMuted">
                  Unpopulated record · Awaiting deployment
                </div>
                <div className="font-serif text-2xl font-medium text-ink">Tier: —</div>
              </div>
              <span className="border border-hairline bg-ruled px-2 py-0.5 font-mono text-[11px] text-inkSecondary">
                Not minted
              </span>
            </div>
            <div className="grid grid-cols-2 divide-y divide-hairline border-b border-ink py-2 sm:grid-cols-4 sm:divide-x sm:divide-y-0">
              <div className="py-2 sm:pr-3">
                <div className="text-xs text-inkSecondary">Cycles completed</div>
                <div className="mt-1 tabular-nums font-mono text-2xl font-semibold text-ink">—</div>
              </div>
              <div className="py-2 sm:px-3">
                <div className="text-xs text-inkSecondary">{TOKEN_SHORT_SYMBOL} settled</div>
                <div className="mt-1 tabular-nums font-mono text-2xl font-semibold text-ink">—</div>
              </div>
              <div className="py-2 sm:px-3">
                <div className="text-xs text-inkSecondary">On-time ratio</div>
                <div className="mt-1 tabular-nums font-mono text-2xl font-semibold text-ink">—</div>
              </div>
              <div className="py-2 sm:pl-3">
                <div className="text-xs text-inkSecondary">On-time streak</div>
                <div className="mt-1 tabular-nums font-mono text-2xl font-semibold text-ink">—</div>
              </div>
            </div>
            <div className="pt-3 font-mono text-xs text-inkMuted">
              SLH-DSA-SHA2-128s attestation hash: —
            </div>
          </div>
        </div>
      ) : !targetAddress ? (
        <div className="ledger-box p-5 text-sm text-inkSecondary">
          Connect your wallet or paste an X Layer address above to read its Credit Passport.
        </div>
      ) : isLoading ? (
        <div className="font-mono text-xs text-inkMuted">
          Reading AjoCreditSBT passport from RPC...
        </div>
      ) : (
        <>
          <div className="ledger-sheet p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-ink pb-4">
              <div>
                <div className="font-mono text-xs text-inkMuted">
                  Soulbound ERC-721 ·{" "}
                  {tokenId && tokenId > 0n ? `SBT #${tokenId.toString()}` : "Not minted yet"}
                </div>
                <h2 className="mt-1 font-serif text-3xl font-semibold text-ink">
                  {TIER_NAMES[tier] || "Unrated"} Tier
                </h2>
                <p className="mt-1 break-all font-mono text-xs text-inkSecondary">
                  {targetAddress}
                </p>
              </div>

              <div className="flex items-center gap-3">
                {tier > 0 && hasAttestation && <InkStamp label="VERIFIED" />}
                <a
                  href={explorerAddressUrl(targetAddress)}
                  target="_blank"
                  rel="noreferrer"
                  className="btn-paper py-1.5 text-xs"
                >
                  Explorer <ExternalLink size={14} strokeWidth={1.5} />
                </a>
              </div>
            </div>

            <div className="grid grid-cols-2 divide-y divide-hairline border-b border-ink py-2 sm:grid-cols-4 sm:divide-x sm:divide-y-0">
              <div className="py-2 sm:pr-4">
                <div className="text-xs text-inkSecondary">Cycles completed</div>
                <div className="mt-1 tabular-nums font-mono text-2xl font-semibold text-ink">
                  {cyclesCompleted}
                </div>
              </div>
              <div className="py-2 sm:px-4">
                <div className="text-xs text-inkSecondary">{TOKEN_SHORT_SYMBOL} settled</div>
                <div className="mt-1 tabular-nums font-mono text-2xl font-semibold text-ink">
                  {formatUsdt0(totalUsdtSettled)}
                </div>
              </div>
              <div className="py-2 sm:px-4">
                <div className="text-xs text-inkSecondary">On-time ratio</div>
                <div className="mt-1 tabular-nums font-mono text-2xl font-semibold text-stampGreen">
                  {(onTimeRatioBps / 100).toFixed(1)}%
                </div>
              </div>
              <div className="py-2 sm:pl-4">
                <div className="text-xs text-inkSecondary">Streak (best)</div>
                <div className="mt-1 tabular-nums font-mono text-2xl font-semibold text-ink">
                  {currentStreak}{" "}
                  <span className="text-sm font-normal text-inkMuted">({bestStreak})</span>
                </div>
              </div>
            </div>

            <div className="pt-4 font-mono text-xs">
              <div className="text-inkSecondary">
                SLH-DSA-SHA2-128s attestation hash (non-transferable)
              </div>
              <div className="mt-1 break-all text-ink">
                {hasAttestation
                  ? attestationHash
                  : "— Complete a circle cycle and mint your passport to record an SLH-DSA attestation."}
              </div>
            </div>
          </div>

          {tier > 0 && hasAttestation && (
            <ProofCardGenerator
              memberAddress={targetAddress}
              tier={tier}
              cyclesCompleted={cyclesCompleted}
              totalUsdtSettledMicro={totalUsdtSettled}
              onTimeRatioBps={onTimeRatioBps}
              currentStreak={currentStreak}
              bestStreak={bestStreak}
              attestationHash={attestationHash}
            />
          )}
        </>
      )}
    </div>
  );
}
