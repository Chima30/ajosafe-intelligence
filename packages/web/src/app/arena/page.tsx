"use client";

import React, { useEffect, useState } from "react";
import {
  useAccount,
  useChainId,
  usePublicClient,
  useWalletClient,
} from "wagmi";
import { encodeFunctionData, type Hex } from "viem";
import { ExternalLink, ShieldAlert, ShieldCheck, Skull } from "lucide-react";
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
  const [blockedCount, setBlockedCount] = useState<number>(0);
  const [attackPending, setAttackPending] = useState(false);
  const [lastRevertTx, setLastRevertTx] = useState<Hex | null>(null);
  const [attackOutput, setAttackOutput] = useState<string | null>(null);

  const coreAddress = CONTRACTS.ajoCore;
  const wrongChain = isConnected && chainId !== XLAYER_CHAIN_ID;

  const loadAttempts = async () => {
    try {
      const res = await fetch("/api/arena/attempts");
      const data = await res.json();
      if (res.ok) {
        setBlockedCount(data.verifiedBlockedCount ?? 0);
        setAttempts(data.attempts ?? []);
      }
    } catch {
      // ignore initial fetch errors
    }
  };

  useEffect(() => {
    loadAttempts();
  }, []);

  /**
   * Sends a genuine ECDSA-only claimPayout call with empty PQ signature bytes ("0x", "0x")
   * and an explicit gas limit so the wallet broadcasts it onchain and the EVM reverts it live.
   */
  const handleAttemptECDSASteal = async () => {
    setAttackOutput(null);
    setLastRevertTx(null);
    if (!coreAddress) {
      setAttackOutput("AjoSafeCore contract is not configured yet (awaiting mainnet deployment).");
      return;
    }
    if (!walletClient || !publicClient || !address) {
      setAttackOutput(`Connect your wallet on ${NETWORK_LABEL} (chain ID ${ACTIVE_CHAIN_ID}) first.`);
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

      // Explicit gas skips local eth_estimateGas failure so the attacker can broadcast
      // a live reverting transaction on X Layer mainnet and inspect the reverted tx hash.
      const txHash = await walletClient.sendTransaction({
        account: address,
        to: coreAddress,
        data,
        gas: 160_000n,
        chainId: XLAYER_CHAIN_ID,
      });

      setLastRevertTx(txHash);
      setAttackOutput("ECDSA-only attack broadcasted. Waiting for X Layer block receipt...");

      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
      if (receipt.status === "reverted") {
        setAttackOutput(
          "ATTACK BLOCKED ONCHAIN: EVM reverted the ECDSA-only claim. Pot funds did not move."
        );
        await fetch("/api/arena/attempts", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ txHash }),
        });
        await loadAttempts();
      } else {
        setAttackOutput("Unexpected receipt status: " + receipt.status);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Attack simulation reverted";
      setAttackOutput(`Blocked before/during execution: ${msg}`);
    } finally {
      setAttackPending(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <div className="inline-flex items-center gap-2 rounded-md border border-red-900 bg-red-950/50 px-3 py-1 font-mono text-xs text-red-300">
          PUBLIC SECURITY CHALLENGE • NO REAL MEMBER FUNDS AT RISK
        </div>
        <h1 className="text-2xl font-bold text-white">Try to Steal the Pot — Attack Arena</h1>
        <p className="max-w-3xl text-sm text-slate-400">
          Even if an attacker steals a member&apos;s ECDSA private key,{" "}
          <span className="font-mono text-xs text-slate-200">AjoSafeCore.claimPayout()</span>{" "}
          reverts unless accompanied by a valid 1,952-byte ML-DSA-65 public key and 3,309-byte
          post-quantum signature verified by X Layer precompile{" "}
          <span className="font-mono text-xs text-slate-200">{ML_DSA_65_PRECOMPILE}</span>.
          Attackers pay their own gas against a tiny demo circle; no real member funds are held here.
        </p>
      </div>

      {/* Live Counter */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="card-panel">
          <div className="text-xs text-slate-400">Verified Blocked Attacks</div>
          <div className="mt-1 font-mono text-2xl font-bold text-red-400">{blockedCount}</div>
          <div className="mt-1 text-[11px] text-slate-500">
            Counted only from RPC-verified reverted tx receipts
          </div>
        </div>
        <div className="card-panel">
          <div className="text-xs text-slate-400">Target Demo Circle</div>
          <div className="mt-1 font-mono text-2xl font-bold text-white">
            {coreAddress ? `#${arenaCircleId}` : "Pending Deploy"}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Isolated micro-USDT0 demo pot</div>
        </div>
        <div className="card-panel">
          <div className="text-xs text-slate-400">Precompile Guard</div>
          <div className="mt-1 font-mono text-sm font-bold text-emerald-400">
            ML-DSA-65 (FIPS 204)
          </div>
          <div className="mt-1 font-mono text-[11px] text-slate-500">0x786C...0100</div>
        </div>
      </div>

      {/* Side-by-side Attack vs Valid PQ Claim */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="card-panel space-y-4 border-red-900/70">
          <div className="flex items-center gap-2 text-red-400">
            <Skull className="h-5 w-5" />
            <h2 className="text-lg font-semibold">Attack: ECDSA-Only Claim (No PQ Proof)</h2>
          </div>
          <p className="text-xs text-slate-300">
            Submits <span className="font-mono">claimPayout(circleId, round, &quot;0x&quot;, &quot;0x&quot;, ...)</span>{" "}
            directly to <span className="font-mono">AjoSafeCore</span> using your EVM wallet
            signature alone. Watch X Layer revert the transaction onchain.
          </p>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-slate-400">Arena Circle ID</label>
              <input
                type="text"
                value={arenaCircleId}
                onChange={(e) => setArenaCircleId(e.target.value)}
                className="input-field font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Round</label>
              <input
                type="number"
                min={1}
                max={10}
                value={arenaRound}
                onChange={(e) => setArenaRound(Number(e.target.value))}
                className="input-field font-mono"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={!isConnected || wrongChain || !coreAddress || attackPending}
            onClick={handleAttemptECDSASteal}
            className="btn-danger w-full"
          >
            <ShieldAlert className="h-4 w-4" />
            {attackPending
              ? "Broadcasting ECDSA Attack..."
              : "Attempt ECDSA-Only Pot Steal (You Pay Gas)"}
          </button>

          {attackOutput && (
            <div className="rounded-lg border border-red-800 bg-red-950/50 p-3 text-xs text-red-200">
              {attackOutput}
              {lastRevertTx && (
                <a
                  href={explorerTxUrl(lastRevertTx)}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 flex items-center gap-1 font-mono text-emerald-400 hover:underline"
                >
                  Inspect Reverted Tx on OKLink <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          )}
        </div>

        <div className="card-panel space-y-4 border-emerald-900/70">
          <div className="flex items-center gap-2 text-emerald-400">
            <ShieldCheck className="h-5 w-5" />
            <h2 className="text-lg font-semibold">Legitimate Claim: ML-DSA-65 PQ Proof</h2>
          </div>
          <p className="text-xs text-slate-300">
            When the scheduled member holds their encrypted <span className="font-mono">.pqkey.json</span>{" "}
            file, their browser signs the canonical domain-separated payload (chain ID{" "}
            {ACTIVE_CHAIN_ID}, contract, circle ID, net payout, recipient, round, nonce, expiry)
            with ML-DSA-65:
          </p>
          <ol className="list-decimal space-y-1.5 pl-5 text-xs text-slate-300">
            <li>
              <span className="font-mono">PQKeyRegistry</span> verifies{" "}
              <span className="font-mono">keccak256(publicKey) == pqKeyHash[recipient]</span>.
            </li>
            <li>
              Calls X Layer precompile <span className="font-mono">0x786C...0100</span> directly
              with <span className="font-mono">publicKey(1952B) || signature(3309B) || digest(32B)</span>.
            </li>
            <li>
              Consumes the one-time nonce so the signature can never be replayed, and releases the
              USD₮0 pot exclusively to the scheduled member.
            </li>
          </ol>
        </div>
      </div>

      {/* Live Reverted Tx Log */}
      <div className="card-panel space-y-3">
        <h2 className="text-base font-semibold text-white">Verified Blocked Attack Log</h2>
        {attempts.length === 0 ? (
          <p className="text-xs text-slate-400">
            No reverted ECDSA-only attack transactions recorded in this session yet.
          </p>
        ) : (
          <div className="space-y-2 font-mono text-xs">
            {attempts.map((a) => (
              <div
                key={a.txHash}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-obsidian px-3 py-2"
              >
                <span className="text-red-400">REVERTED</span>
                <span className="text-slate-300">Attacker: {shortenAddress(a.attacker)}</span>
                <span className="text-slate-400">Block #{a.blockNumber}</span>
                <a
                  href={explorerTxUrl(a.txHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-emerald-400 hover:underline"
                >
                  {a.txHash.slice(0, 14)}…
                </a>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
