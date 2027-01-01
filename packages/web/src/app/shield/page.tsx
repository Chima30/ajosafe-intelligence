"use client";

import React, { useState } from "react";
import {
  useAccount,
  useChainId,
  useReadContract,
  useWaitForTransactionReceipt,
  useWriteContract,
} from "wagmi";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { PQ_KEY_REGISTRY_ABI } from "@/lib/contracts/abis";
import {
  ACTIVE_CHAIN_ID,
  CONTRACTS,
  explorerTxUrl,
  NETWORK_LABEL,
  XLAYER_CHAIN_ID,
} from "@/lib/contracts/config";
import {
  decryptPQKeyfile,
  encryptPQKeyfile,
  generateBrowserMLDSAKeypair,
  signPayloadClientMLDSA,
  type EncryptedPQKeyfile,
  type LocalPQKeypair,
} from "@/lib/pq/clientKeyfile";
import { buildRotateKeyPayload } from "@/lib/pq/payloads";
import { usePQShield } from "@/components/Providers";

const ZERO_HASH =
  "0x0000000000000000000000000000000000000000000000000000000000000000";

export default function ShieldPage() {
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { keypair, setKeypair } = usePQShield();

  const [passphrase, setPassphrase] = useState("");
  const [downloadedBackup, setDownloadedBackup] = useState(false);
  const [importPassphrase, setImportPassphrase] = useState("");
  const [importFileJson, setImportFileJson] = useState<string>("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [pendingRotationKey, setPendingRotationKey] = useState<LocalPQKeypair | null>(null);

  const registryAddress = CONTRACTS.pqRegistry;
  const wrongChain = isConnected && chainId !== XLAYER_CHAIN_ID;

  const {
    data: onchainKeyHash,
    refetch: refetchKeyHash,
    isLoading: loadingKeyHash,
  } = useReadContract({
    address: registryAddress ?? undefined,
    abi: PQ_KEY_REGISTRY_ABI,
    functionName: "pqKeyHash",
    args: address ? [address] : undefined,
    query: { enabled: Boolean(registryAddress && address) },
  });

  const {
    writeContract,
    data: txHash,
    isPending: isWriting,
    error: writeError,
  } = useWriteContract();

  const { isLoading: isConfirming, isSuccess: isConfirmed } = useWaitForTransactionReceipt({
    hash: txHash,
  });

  const isRegisteredOnchain = Boolean(onchainKeyHash && onchainKeyHash !== ZERO_HASH);
  const loadedMatchesOnchain =
    Boolean(isRegisteredOnchain && keypair) &&
    keypair!.publicKeyHash.toLowerCase() === String(onchainKeyHash).toLowerCase();

  const handleGenerate = () => {
    setErrorMsg(null);
    setStatusMsg(null);
    const fresh = generateBrowserMLDSAKeypair();
    setKeypair(fresh);
    setDownloadedBackup(false);
    setStatusMsg(
      "Generated a fresh ML-DSA-65 keypair (1,952-byte public key) inside your browser. Encrypt and download your backup before registering onchain."
    );
  };

  const handleDownloadBackup = async (target: LocalPQKeypair) => {
    setErrorMsg(null);
    try {
      const encrypted = await encryptPQKeyfile(target, passphrase);
      const blob = new Blob([JSON.stringify(encrypted, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `ajosafe-mldsa65-${target.publicKeyHash.slice(0, 10)}.pqkey.json`;
      a.click();
      URL.revokeObjectURL(url);
      setDownloadedBackup(true);
      setStatusMsg("Encrypted .pqkey.json backup downloaded. Store it safely offline.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to encrypt keyfile");
    }
  };

  const handleRegisterOnchain = () => {
    setErrorMsg(null);
    if (!registryAddress) {
      setErrorMsg("PQKeyRegistry address is not configured yet (awaiting deployment).");
      return;
    }
    if (!keypair) {
      setErrorMsg("Generate or import an ML-DSA-65 keypair first.");
      return;
    }
    if (!downloadedBackup) {
      setErrorMsg(
        "Download your encrypted keyfile backup before registering onchain so you cannot lock yourself out of future payouts."
      );
      return;
    }
    writeContract({
      address: registryAddress,
      abi: PQ_KEY_REGISTRY_ABI,
      functionName: "registerPQKey",
      args: [keypair.publicKeyHex],
      chainId: XLAYER_CHAIN_ID,
    });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setImportFileJson(String(reader.result || ""));
    };
    reader.readAsText(file);
  };

  const handleImport = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      if (!importFileJson) throw new Error("Choose a .pqkey.json file first");
      const parsed = JSON.parse(importFileJson) as EncryptedPQKeyfile;
      const unlocked = await decryptPQKeyfile(parsed, importPassphrase);
      setKeypair(unlocked);
      setDownloadedBackup(true);
      setStatusMsg("ML-DSA-65 keyfile decrypted and loaded into this browser session.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to import keyfile");
    }
  };

  const handlePrepareRotation = () => {
    setErrorMsg(null);
    const nextKp = generateBrowserMLDSAKeypair();
    setPendingRotationKey(nextKp);
    setDownloadedBackup(false);
    setStatusMsg(
      "Generated a new ML-DSA-65 keypair for rotation. Download its encrypted backup, then sign the rotation with your old PQ key."
    );
  };

  const handleExecuteRotation = () => {
    setErrorMsg(null);
    if (!registryAddress || !address || !keypair || !pendingRotationKey) {
      setErrorMsg("Connect your wallet and load both current and replacement PQ keys.");
      return;
    }
    try {
      const nonce = BigInt(Date.now());
      const expiry = BigInt(Math.floor(Date.now() / 1000) + 1800);
      const payload = buildRotateKeyPayload({
        registryAddress,
        account: address,
        newPublicKeyHash: pendingRotationKey.publicKeyHash,
        nonce,
        expiry,
      });
      const { signatureHex } = signPayloadClientMLDSA(keypair, payload);
      writeContract({
        address: registryAddress,
        abi: PQ_KEY_REGISTRY_ABI,
        functionName: "rotatePQKey",
        args: [
          keypair.publicKeyHex,
          pendingRotationKey.publicKeyHex,
          signatureHex,
          nonce,
          expiry,
        ],
        chainId: XLAYER_CHAIN_ID,
      });
      setKeypair(pendingRotationKey);
      setPendingRotationKey(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to sign rotation transaction");
    }
  };

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h1 className="text-2xl font-bold text-white">OKX Wallet PQ Pre-Upgrade Shield</h1>
        <p className="max-w-2xl text-sm text-slate-400">
          Bind a browser-generated ML-DSA-65 keypair to your X Layer address. Every ajo payout
          requires a post-quantum signature verified by precompile{" "}
          <span className="font-mono text-xs text-slate-300">0x786C...0100</span>—so a stolen ECDSA
          wallet key alone cannot claim the pot.
        </p>
      </div>

      {/* Live Registration Status */}
      <div className="card-panel space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-white">Onchain PQ Shield Status</h2>
          {registryAddress && address && (
            <button
              type="button"
              onClick={() => refetchKeyHash()}
              className="btn-secondary py-1.5 text-xs"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          )}
        </div>

        {!isConnected ? (
          <p className="text-sm text-slate-400">
            Connect your wallet on {NETWORK_LABEL} (chain {ACTIVE_CHAIN_ID}) to check status.
          </p>
        ) : !registryAddress ? (
          <p className="text-sm text-amber-300">
            PQKeyRegistry address is not configured in this environment yet. You can still generate,
            encrypt, and test your ML-DSA-65 keyfile locally below.
          </p>
        ) : loadingKeyHash ? (
          <p className="text-sm text-slate-400">Reading pqKeyHash from X Layer RPC...</p>
        ) : isRegisteredOnchain ? (
          <div className="space-y-1.5 text-sm">
            <div className="flex items-center gap-2 text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
              <span>ML-DSA-65 key hash registered onchain</span>
            </div>
            <p className="break-all font-mono text-xs text-slate-300">{String(onchainKeyHash)}</p>
            {keypair ? (
              loadedMatchesOnchain ? (
                <p className="text-xs text-emerald-300">
                  Loaded session key matches your onchain PQ key hash. Ready to sign payout claims.
                </p>
              ) : (
                <p className="text-xs text-amber-300">
                  Warning: The key loaded in this browser does not match your onchain hash. Import
                  your registered .pqkey.json file below.
                </p>
              )
            ) : (
              <p className="text-xs text-amber-300">
                No PQ key loaded in this session. Import your encrypted .pqkey.json file below to
                claim payouts.
              </p>
            )}
          </div>
        ) : (
          <p className="text-sm text-slate-300">
            Not registered yet. Complete Steps 1–3 below to activate your PQ Shield.
          </p>
        )}
      </div>

      {/* Feedback alerts */}
      {errorMsg && (
        <div className="rounded-lg border border-red-800 bg-red-950/60 p-4 text-sm text-red-200">
          {errorMsg}
        </div>
      )}
      {writeError && (
        <div className="rounded-lg border border-red-800 bg-red-950/60 p-4 text-sm text-red-200">
          Transaction failed: {writeError.message}
        </div>
      )}
      {statusMsg && (
        <div className="rounded-lg border border-emerald-800 bg-emerald-950/50 p-4 text-sm text-emerald-200">
          {statusMsg}
        </div>
      )}
      {txHash && (
        <div className="rounded-lg border border-border bg-panel p-4 text-sm">
          <p className="text-slate-200">
            {isConfirming
              ? "Confirming transaction on X Layer..."
              : isConfirmed
              ? "Transaction confirmed on X Layer."
              : "Transaction submitted."}
          </p>
          <a
            href={explorerTxUrl(txHash)}
            target="_blank"
            rel="noreferrer"
            className="mt-1 inline-block break-all font-mono text-xs text-emerald-400 hover:underline"
          >
            {txHash}
          </a>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* New User Flow */}
        <div className="card-panel space-y-5">
          <div className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-emerald-400" />
            <h2 className="text-lg font-semibold text-white">Generate &amp; Register PQ Shield</h2>
          </div>

          <div className="rounded-lg border border-amber-800/80 bg-amber-950/30 p-3 text-xs text-amber-200">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <p>
                <strong>Backup warning:</strong> Your ML-DSA-65 private key is generated locally in
                this browser and never sent to any server. If you lose both your encrypted{" "}
                <span className="font-mono">.pqkey.json</span> file and passphrase, you cannot sign
                payout claims or rotate your key.
              </p>
            </div>
          </div>

          <div className="space-y-3">
            <button type="button" onClick={handleGenerate} className="btn-secondary w-full">
              1. Generate ML-DSA-65 Keypair (Browser)
            </button>

            {keypair && (
              <div className="rounded-lg bg-obsidian p-3 font-mono text-xs">
                <div className="text-slate-400">Public Key Hash (keccak256 of 1,952 bytes):</div>
                <div className="mt-1 break-all text-emerald-400">{keypair.publicKeyHash}</div>
              </div>
            )}

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-300">
                2. Encryption Passphrase (min 8 chars)
              </label>
              <input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Enter a strong passphrase"
                className="input-field"
              />
              <button
                type="button"
                disabled={!keypair || passphrase.length < 8}
                onClick={() => keypair && handleDownloadBackup(keypair)}
                className="btn-secondary w-full"
              >
                <Download className="h-4 w-4" />
                Download Encrypted Keyfile (.pqkey.json)
              </button>
            </div>

            <button
              type="button"
              disabled={
                !isConnected ||
                wrongChain ||
                !registryAddress ||
                !keypair ||
                !downloadedBackup ||
                isRegisteredOnchain ||
                isWriting
              }
              onClick={handleRegisterOnchain}
              className="btn-primary w-full"
            >
              <ShieldCheck className="h-4 w-4" />
              {isWriting
                ? "Submitting Transaction..."
                : isRegisteredOnchain
                ? "Already Registered Onchain"
                : "3. Register PQ Key Onchain"}
            </button>
          </div>
        </div>

        {/* Returning User Import + Rotation */}
        <div className="space-y-6">
          <div className="card-panel space-y-4">
            <div className="flex items-center gap-2">
              <Upload className="h-5 w-5 text-emerald-400" />
              <h2 className="text-lg font-semibold text-white">Returning User: Import Keyfile</h2>
            </div>

            <div className="space-y-3">
              <input
                type="file"
                accept=".json,.pqkey.json"
                onChange={handleFileChange}
                className="block w-full text-xs text-slate-300 file:mr-3 file:rounded-md file:border-0 file:bg-panel file:px-3 file:py-2 file:text-xs file:font-semibold file:text-slate-200 hover:file:bg-slate-700"
              />
              <input
                type="password"
                value={importPassphrase}
                onChange={(e) => setImportPassphrase(e.target.value)}
                placeholder="Keyfile decryption passphrase"
                className="input-field"
              />
              <button
                type="button"
                disabled={!importFileJson || !importPassphrase}
                onClick={handleImport}
                className="btn-primary w-full"
              >
                Decrypt &amp; Load PQ Key into Session
              </button>
            </div>
          </div>

          {/* Key Rotation */}
          <div className="card-panel space-y-4">
            <h2 className="text-base font-semibold text-white">Rotate Registered PQ Key</h2>
            <p className="text-xs text-slate-400">
              Requires a valid ML-DSA-65 signature from your currently registered old key.
            </p>
            {!pendingRotationKey ? (
              <button
                type="button"
                disabled={!loadedMatchesOnchain}
                onClick={handlePrepareRotation}
                className="btn-secondary w-full"
              >
                Generate Replacement ML-DSA-65 Key
              </button>
            ) : (
              <div className="space-y-3">
                <div className="rounded-lg bg-obsidian p-2.5 font-mono text-xs text-amber-300">
                  New Key Hash: {pendingRotationKey.publicKeyHash}
                </div>
                <button
                  type="button"
                  disabled={passphrase.length < 8}
                  onClick={() => handleDownloadBackup(pendingRotationKey)}
                  className="btn-secondary w-full"
                >
                  <Download className="h-4 w-4" />
                  Download New Key Backup
                </button>
                <button
                  type="button"
                  disabled={!downloadedBackup || isWriting || wrongChain}
                  onClick={handleExecuteRotation}
                  className="btn-primary w-full"
                >
                  Sign with Old PQ Key &amp; Rotate Onchain
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
