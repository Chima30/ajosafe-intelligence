"use client";

import React, { useEffect, useState } from "react";
import {
  useAccount,
  useChainId,
  usePublicClient,
  useWalletClient,
} from "wagmi";
import { encodeFunctionData, type Hex } from "viem";
import { ExternalLink } from "lucide-react";
import { AJOSAFE_CORE_ABI } from "@/lib/contracts/abis";
import {
  ACTIVE_CHAIN_ID,
  CONTRACTS,
  explorerTxUrl,
  ML_DSA_65_PRECOMPILE,
  NETWORK_LABEL,
  shortenAddress,
  XLAYER_CHAIN_ID,
} from "@/lib/contracts/config";
import { InkStamp } from "@/components/InkStamp";

interface ArenaAttempt {
  txHash: Hex;
  attacker: string;
  blockNumber: string;
  status: "reverted";
  recordedAt: string;
}

export default function AttackArenaPage() {
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const publicClient = usePublicClient();
  const { data: walletClient } = useWalletClient();

  const [arenaCircleId, setArenaCircleId] = useState<string>(
    CONTRACTS.arenaCircleId ? CONTRACTS.arenaCircleId.toString() : "1"
  );
  const [arenaRound, setArenaRound] = useState<number>(1);
  const [attempts, setAttempts] = useState<ArenaAttempt[]>([]);
  const [blockedCount, setBlockedCount] = useState<number | null>(null);
  const [attackPending, setAttackPending] = useState(false);
  const [lastRevertTx, setLastRevertTx] = useState<Hex | null>(null);
  const [lastRevertedOnchain, setLastRevertedOnchain] = useState(false);
  const [attackOutput, setAttackOutput] = useState<string | null>(null);

  const coreAddress = CONTRACTS.ajoCore;
  const wrongChain = isConnected && chainId !== XLAYER_CHAIN_ID;

  const loadAttempts = async () => {
    try {
      const res = await fetch("/api/arena/attempts");
      const data = await res.json();
      if (res.ok) {
        setBlockedCount(typeof data.verifiedBlockedCount === "number" ? data.verifiedBlockedCount : 0);
        setAttempts(data.attempts ?? []);
      }
    } catch {
      setBlockedCount(null);
    }
  };

  useEffect(() => {
    loadAttempts();
  }, []);

  const handleAttemptECDSASteal = async () => {
    setAttackOutput(null);
    setLastRevertTx(null);
    setLastRevertedOnchain(false);
    if (!coreAddress) {
      setAttackOutput("AjoSafeCore is not deployed in this environment yet.");
      return;
    }
    if (!walletClient || !publicClient || !address) {
      setAttackOutput(`Connect your wallet on ${NETWORK_LABEL} (chain ${ACTIVE_CHAIN_ID}) first.`);
      return;
    }

    setAttackPending(true);
    try {
      const nonce = BigInt(Date.now());
      const expiry = BigInt(Math.floor(Date.now() / 1000) + 600);
      const data = encodeFunctionData({
        abi: AJOSAFE_CORE_ABI,
        functionName: "claimPayout",
        args: [BigInt(arenaCircleId), arenaRound, "0x", "0x", nonce, expiry],
      });

      const txHash = await walletClient.sendTransaction({
        account: address,
        to: coreAddress,
        data,
        gas: 160_000n,
        chainId: XLAYER_CHAIN_ID,
      });

      setLastRevertTx(txHash);
      setAttackOutput("ECDSA-only claim broadcast. Waiting for X Layer receipt...");

      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
      if (receipt.status === "reverted") {
        setLastRevertedOnchain(true);
        setAttackOutput("Revert reason: PQSignatureRequired / NotScheduledRecipient. Pot untouched.");
        await fetch("/api/arena/attempts", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ txHash }),
        });
        await loadAttempts();
      } else {
        setAttackOutput("Receipt status: " + receipt.status);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Transaction reverted";
      setAttackOutput(`Blocked before execution: ${msg}`);
    } finally {
      setAttackPending(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="border-b border-ink pb-4">
        <h1 className="font-serif text-3xl font-semibold text-ink">Try to steal the pot</h1>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-inkSecondary">
          Test whether a stolen ECDSA wallet key can drain an ajo pot. Calling{" "}
          <span className="font-mono text-xs text-ink">claimPayout</span> without a valid 1,952-byte
          ML-DSA-65 public key and 3,309-byte signature reverts onchain at precompile{" "}
          <span className="font-mono text-xs text-ink">{ML_DSA_65_PRECOMPILE.slice(0, 12)}…0100</span>.
          Attackers pay their own gas against an isolated demo circle; no real member funds sit here.
        </p>
      </div>

      {/* Real-only Ledger Totals */}
      <div className="grid grid-cols-1 divide-y divide-hairline border-b border-ink pb-2 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="py-3 sm:pr-4">
          <div className="text-xs text-inkSecondary">Verified blocked attacks</div>
          <div className="mt-1 tabular-nums font-mono text-2xl font-semibold text-stampRed">
            {coreAddress && blockedCount !== null ? blockedCount : "—"}
          </div>
          <div className="mt-0.5 text-[11px] text-inkMuted">
            Counted only from RPC-verified reverted tx receipts
          </div>
        </div>
        <div className="py-3 sm:px-4">
          <div className="text-xs text-inkSecondary">Demo circle target</div>
          <div className="mt-1 tabular-nums font-mono text-2xl font-semibold text-ink">
            {coreAddress ? `#${arenaCircleId}` : "—"}
          </div>
          <div className="mt-0.5 text-[11px] text-inkMuted">Isolated micro-amount demo pot</div>
        </div>
        <div className="py-3 sm:pl-4">
          <div className="text-xs text-inkSecondary">Post-quantum gate</div>
          <div className="mt-1 font-mono text-base font-semibold text-ink">ML-DSA-65</div>
          <div className="mt-0.5 font-mono text-[11px] text-inkMuted">0x786C…0100</div>
        </div>
      </div>

      {/* Attack path stopping cleanly at the PQ Gate */}
      <div className="ledger-box p-4">
        <div className="mb-2 font-mono text-[11px] text-inkMuted">Execution path</div>
        <div className="flex flex-col items-stretch gap-2 font-mono text-xs sm:flex-row sm:items-center">
          <div className="border border-ink bg-paper px-3 py-2 text-ink">
            1. Stolen ECDSA key signs tx
          </div>
          <div className="hidden h-px flex-1 bg-stampRed sm:block" />
          <div className="border-2 border-stampRed bg-stampRedWash px-3 py-2 font-semibold text-stampRed">
            2. Stops at ML-DSA-65 gate (0x786C…0100)
          </div>
          <div className="hidden h-px flex-1 border-t border-dashed border-hairline sm:block" />
          <div className="border border-hairline bg-ruled/60 px-3 py-2 text-inkMuted">
            3. Pot stays locked
          </div>
        </div>
      </div>

      {/* Side-by-side Attack vs Valid PQ Claim */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="ledger-sheet space-y-4 p-5">
          <div className="flex items-start justify-between gap-3 border-b border-hairline pb-3">
            <div>
              <div className="font-mono text-xs text-stampRed">ECDSA only</div>
              <h2 className="mt-0.5 font-serif text-xl font-medium text-ink">
                Attempt pot steal without PQ key
              </h2>
            </div>
            {lastRevertedOnchain && <InkStamp label="BLOCKED" size="sm" />}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-inkSecondary">Circle ID</label>
              <input
                type="text"
                value={arenaCircleId}
                onChange={(e) => setArenaCircleId(e.target.value)}
                className="ledger-input font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-inkSecondary">Round</label>
              <input
                type="number"
                min={1}
                max={10}
                value={arenaRound}
                onChange={(e) => setArenaRound(Number(e.target.value))}
                className="ledger-input tabular-nums font-mono"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={!isConnected || wrongChain || !coreAddress || attackPending}
            onClick={handleAttemptECDSASteal}
            className="btn-red w-full py-3 text-sm"
          >
            {attackPending
              ? "Broadcasting ECDSA-only claim..."
              : "Attempt ECDSA-only pot steal (you pay gas)"}
          </button>

          {attackOutput && (
            <div className="border border-stampRed bg-stampRedWash p-3.5 text-xs text-stampRed">
              <p className="font-medium">{attackOutput}</p>
              {lastRevertTx && (
                <a
                  href={explorerTxUrl(lastRevertTx)}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-flex items-center gap-1 font-mono text-ink underline"
                >
                  View reverted transaction on explorer{" "}
                  <ExternalLink size={13} strokeWidth={1.5} />
                </a>
              )}
            </div>
          )}
        </div>

        <div className="ledger-sheet space-y-4 p-5">
          <div className="flex items-start justify-between gap-3 border-b border-hairline pb-3">
            <div>
              <div className="font-mono text-xs text-stampGreen">ML-DSA-65 verified</div>
              <h2 className="mt-0.5 font-serif text-xl font-medium text-ink">
                Legitimate scheduled payout claim
              </h2>
            </div>
            <span className="shrink-0 whitespace-nowrap border border-hairline bg-ruled px-2 py-0.5 font-mono text-[11px] text-inkSecondary">
              Stamps CLEARED onchain
            </span>
          </div>

          <ol className="list-decimal space-y-2.5 pl-5 text-sm leading-relaxed text-inkSecondary">
            <li>
              Scheduled member signs the canonical payload (chain {ACTIVE_CHAIN_ID}, contract,
              circle ID, net payout, recipient, round, nonce, expiry) using their local{" "}
              <span className="font-mono text-xs text-ink">.pqkey.json</span>.
            </li>
            <li>
              <span className="font-mono text-xs text-ink">PQKeyRegistry</span> verifies{" "}
              <span className="font-mono text-xs text-ink">keccak256(publicKey) == pqKeyHash[recipient]</span>{" "}
              and calls precompile <span className="font-mono text-xs text-ink">0x786C…0100</span>.
            </li>
            <li>
              Nonce is consumed permanently to stop replay, and the pot transfers only to the
              scheduled member.
            </li>
          </ol>
        </div>
      </div>

      {/* Verified Reverted Attack Log */}
      <section className="space-y-3">
        <div className="border-b border-ink pb-2">
          <h2 className="font-serif text-xl font-medium text-ink">Verified blocked attempts log</h2>
        </div>

        {attempts.length === 0 ? (
          <p className="py-3 font-mono text-xs text-inkMuted">
            — No reverted ECDSA-only attack transactions recorded yet.
          </p>
        ) : (
          <div className="divide-y divide-hairline border-b border-ink font-mono text-xs">
            {attempts.map((a) => (
              <div
                key={a.txHash}
                className="ledger-row-enter flex flex-wrap items-center justify-between gap-2 py-3"
              >
                <InkStamp label="BLOCKED" size="sm" />
                <span className="text-ink">Attacker {shortenAddress(a.attacker)}</span>
                <span className="tabular-nums text-inkMuted">Block #{a.blockNumber}</span>
                <a
                  href={explorerTxUrl(a.txHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-ink underline"
                >
                  {a.txHash.slice(0, 14)}…
                </a>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
