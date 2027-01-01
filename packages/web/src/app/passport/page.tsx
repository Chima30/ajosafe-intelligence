"use client";

import React, { useState } from "react";
import { useAccount, useReadContract } from "wagmi";
import { isAddress, type Address } from "viem";
import { Award, ExternalLink, Search, ShieldCheck } from "lucide-react";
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

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h1 className="text-2xl font-bold text-white">SLH-DSA Soulbound Credit Passport</h1>
        <p className="max-w-3xl text-sm text-slate-400">
          Non-transferable ERC-721 repayment credentials attested with stateless hash-based
          SLH-DSA-SHA2-128s signatures verified directly on X Layer precompile{" "}
          <span className="font-mono text-xs text-slate-300">{SLH_DSA_128S_PRECOMPILE}</span>. Any
          external lender can query{" "}
          <span className="font-mono text-xs text-slate-300">getCreditTier(address)</span> onchain.
        </p>
      </div>

      {/* Address Lookup */}
      <div className="card-panel flex flex-col gap-3 sm:flex-row">
        <input
          type="text"
          value={lookupInput}
          onChange={(e) => setLookupInput(e.target.value)}
          placeholder={
            address
              ? `Viewing connected wallet ${address} — or paste any 0x address`
              : "Paste any X Layer 0x address to inspect Credit Passport"
          }
          className="input-field font-mono text-xs"
        />
        <div className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-panel px-3 py-2 text-xs text-slate-300">
          <Search className="h-3.5 w-3.5" />
          Live RPC Read
        </div>
      </div>

      {!sbtAddress ? (
        <div className="rounded-xl border border-amber-800/80 bg-amber-950/30 p-4 text-sm text-amber-200">
          AjoCreditSBT contract address is not configured yet (awaiting{" "}
          {IS_TESTNET ? "testnet" : "mainnet"} deployment). No placeholder passport metrics are
          displayed.
        </div>
      ) : !targetAddress ? (
        <div className="card-panel text-sm text-slate-400">
          Connect your wallet or enter an X Layer address above to view its Credit Passport.
        </div>
      ) : isLoading ? (
        <div className="card-panel text-sm text-slate-400">
          Loading Credit Passport from X Layer RPC...
        </div>
      ) : (
        <>
          <div className="card-panel space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Award className="h-8 w-8 text-emerald-400" />
                <div>
                  <h2 className="text-xl font-bold text-white">
                    {TIER_NAMES[tier] || "Unrated"} Tier{" "}
                    {tokenId && tokenId > 0n ? `(SBT #${tokenId.toString()})` : "(Not Minted Yet)"}
                  </h2>
                  <p className="font-mono text-xs text-slate-400">{targetAddress}</p>
                </div>
              </div>
              <a
                href={explorerAddressUrl(targetAddress)}
                target="_blank"
                rel="noreferrer"
                className="btn-secondary text-xs"
              >
                View on OKLink <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div className="rounded-lg bg-obsidian p-3">
                <div className="text-xs text-slate-400">Cycles Completed</div>
                <div className="mt-1 font-mono text-xl font-bold text-white">{cyclesCompleted}</div>
              </div>
              <div className="rounded-lg bg-obsidian p-3">
                <div className="text-xs text-slate-400">{TOKEN_SHORT_SYMBOL} Settled</div>
                <div className="mt-1 font-mono text-xl font-bold text-white">
                  {formatUsdt0(totalUsdtSettled)}
                </div>
              </div>
              <div className="rounded-lg bg-obsidian p-3">
                <div className="text-xs text-slate-400">On-Time Ratio</div>
                <div className="mt-1 font-mono text-xl font-bold text-emerald-400">
                  {(onTimeRatioBps / 100).toFixed(1)}%
                </div>
              </div>
              <div className="rounded-lg bg-obsidian p-3">
                <div className="text-xs text-slate-400">On-Time Streak</div>
                <div className="mt-1 font-mono text-xl font-bold text-amber-400">
                  {currentStreak} <span className="text-xs text-slate-400">(best {bestStreak})</span>
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-border bg-obsidian p-3 font-mono text-xs">
              <div className="flex items-center gap-1.5 text-emerald-400">
                <ShieldCheck className="h-4 w-4" />
                <span>SLH-DSA-SHA2-128s Attestation Hash (Soulbound • Non-Transferable)</span>
              </div>
              <div className="mt-1 break-all text-slate-300">
                {attestationHash &&
                attestationHash !==
                  "0x0000000000000000000000000000000000000000000000000000000000000000"
                  ? attestationHash
                  : "Complete a circle cycle and mint your passport to record an SLH-DSA attestation."}
              </div>
            </div>
          </div>

          {tier > 0 && (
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
