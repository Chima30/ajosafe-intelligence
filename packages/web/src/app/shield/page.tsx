"use client";

import React, { useState } from "react";
import {
  useAccount,
  useChainId,
  useReadContract,
  useWaitForTransactionReceipt,
  useWriteContract,
} from "wagmi";
import { Download, RefreshCw, Upload } from "lucide-react";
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
import { InkStamp } from "@/components/InkStamp";

const ZERO_HASH =
  "0x0000000000000000000000000000000000000000000000000000000000000000";

export default function ShieldPage() {
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { keypair, setKeypair } = usePQShield();

  const [mode, setMode] = useState<"setup" | "import" | "rotate">("setup");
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
      "Generated a 1,952-byte ML-DSA-65 keypair in your browser. Next, set a passphrase and download your encrypted keyfile."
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
      setStatusMsg("Encrypted .pqkey.json saved. Keep the file and passphrase safe offline.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to encrypt keyfile");
    }
  };

  const handleRegisterOnchain = () => {
    setErrorMsg(null);
    if (!registryAddress) {
      setErrorMsg("PQKeyRegistry address is not configured in this environment yet.");
      return;
    }
    if (!keypair) {
      setErrorMsg("Generate or import an ML-DSA-65 keypair first.");
      return;
    }
    if (!downloadedBackup) {
      setErrorMsg("Download your encrypted keyfile backup before registering onchain.");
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
    reader.onload = () => setImportFileJson(String(reader.result || ""));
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
      setStatusMsg("ML-DSA-65 keyfile unlocked and loaded into this browser session.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to import keyfile");
    }
  };

  const handlePrepareRotation = () => {
    setErrorMsg(null);
    const nextKp = generateBrowserMLDSAKeypair();
    setPendingRotationKey(nextKp);
    setDownloadedBackup(false);
    setStatusMsg("Replacement ML-DSA-65 key generated. Download its backup before signing rotation.");
  };

  const handleExecuteRotation = () => {
    setErrorMsg(null);
    if (!registryAddress || !address || !keypair || !pendingRotationKey) {
      setErrorMsg("Connect your wallet and load both your old and replacement PQ keys.");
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
      setErrorMsg(err instanceof Error ? err.message : "Failed to sign rotation");
    }
  };

  // Determine active step for the clean guided setup screen
  const currentStep = isRegisteredOnchain
    ? 4
    : !keypair
    ? 1
    : !downloadedBackup
    ? 2
    : 3;

  return (
    <div className="space-y-8">
      <div className="border-b border-ink pb-4">
        <h1 className="font-serif text-3xl font-semibold text-ink">Post-quantum payout shield</h1>
        <p className="mt-2 max-w-2xl text-sm text-inkSecondary">
          Bind a browser-generated ML-DSA-65 key to your wallet address. Payout claims require this
          signature onchain, so a stolen wallet key cannot take your pot.
        </p>
      </div>

      {/* Live Registration Status Sheet */}
      <div className="ledger-sheet p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-3">
          <div>
            <div className="font-mono text-xs text-inkMuted">Registry record</div>
            <div className="text-sm font-medium text-ink">
              {!isConnected
                ? `Connect your wallet on ${NETWORK_LABEL} (chain ${ACTIVE_CHAIN_ID})`
                : !registryAddress
                ? "PQKeyRegistry not deployed in this environment yet"
                : loadingKeyHash
                ? "Reading pqKeyHash from RPC..."
                : isRegisteredOnchain
                ? "ML-DSA-65 key hash registered onchain"
                : "No PQ key registered for this wallet"}
            </div>
          </div>

          <div className="flex items-center gap-3">
            {isRegisteredOnchain && <InkStamp label="VERIFIED" size="sm" />}
            {registryAddress && address && (
              <button
                type="button"
                onClick={() => refetchKeyHash()}
                className="btn-paper px-3 py-1.5 text-xs"
              >
                <RefreshCw size={14} strokeWidth={1.5} />
                Refresh
              </button>
            )}
          </div>
        </div>

        <dl className="divide-y divide-hairline pt-2 text-xs">
          <div className="flex flex-col justify-between gap-1 py-2 sm:flex-row">
            <dt className="text-inkSecondary">Onchain key hash</dt>
            <dd className="break-all font-mono text-ink">
              {isRegisteredOnchain ? String(onchainKeyHash) : "—"}
            </dd>
          </div>
          <div className="flex flex-col justify-between gap-1 py-2 sm:flex-row">
            <dt className="text-inkSecondary">Browser session key</dt>
            <dd className="break-all font-mono text-ink">
              {keypair ? keypair.publicKeyHash : "—"}
            </dd>
          </div>
          {isRegisteredOnchain && keypair && !loadedMatchesOnchain && (
            <div className="py-2 text-stampRed">
              Your loaded browser key does not match the hash registered onchain. Use the Import tab
              to load the registered .pqkey.json file.
            </div>
          )}
        </dl>
      </div>

      {/* Mode Switcher */}
      <div className="flex flex-wrap gap-2 border-b border-ink pb-3">
        <button
          type="button"
          onClick={() => setMode("setup")}
          className={mode === "setup" ? "btn-ink text-xs" : "btn-paper text-xs"}
        >
          New key setup
        </button>
        <button
          type="button"
          onClick={() => setMode("import")}
          className={mode === "import" ? "btn-ink text-xs" : "btn-paper text-xs"}
        >
          Import saved keyfile
        </button>
        <button
          type="button"
          onClick={() => setMode("rotate")}
          className={mode === "rotate" ? "btn-ink text-xs" : "btn-paper text-xs"}
        >
          Rotate existing key
        </button>
      </div>

      {errorMsg && (
        <div className="border border-stampRed bg-stampRedWash p-3.5 text-sm text-stampRed">
          {errorMsg}
        </div>
      )}
      {writeError && (
        <div className="border border-stampRed bg-stampRedWash p-3.5 text-sm text-stampRed">
          Transaction failed: {writeError.message}
        </div>
      )}
      {statusMsg && (
        <div className="border border-ink bg-ruled p-3.5 text-sm text-ink">{statusMsg}</div>
      )}
      {txHash && (
        <div className="ledger-box flex flex-wrap items-center justify-between gap-3 p-3.5 text-xs">
          <div>
            <span className="font-medium text-ink">
              {isConfirming
                ? "Confirming on X Layer..."
                : isConfirmed
                ? "Registration confirmed"
                : "Transaction submitted"}
            </span>
            <a
              href={explorerTxUrl(txHash)}
              target="_blank"
              rel="noreferrer"
              className="mt-1 block break-all font-mono text-ink underline"
            >
              {txHash}
            </a>
          </div>
          {isConfirmed && <InkStamp label="VERIFIED" size="sm" />}
        </div>
      )}

      {/* MODE 1: ONE CLEAR TASK PER STEP */}
      {mode === "setup" && (
        <div className="ledger-sheet p-5 sm:p-6">
          {/* Progress rule */}
          <div className="mb-6 grid grid-cols-3 border-b border-hairline pb-3 font-mono text-xs">
            <span className={currentStep >= 1 ? "font-semibold text-ink" : "text-inkMuted"}>
              01 Generate key
            </span>
            <span className={currentStep >= 2 ? "font-semibold text-ink" : "text-inkMuted"}>
              02 Back up keyfile
            </span>
            <span className={currentStep >= 3 ? "font-semibold text-ink" : "text-inkMuted"}>
              03 Register onchain
            </span>
          </div>

          {currentStep === 4 ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-serif text-xl font-medium text-ink">
                  Your PQ Shield is registered onchain
                </h2>
                <InkStamp label="VERIFIED" />
              </div>
              <p className="text-sm text-inkSecondary">
                This wallet is protected. When it is your turn to collect a circle pot, your browser
                will sign the payout claim with this ML-DSA-65 key.
              </p>
            </div>
          ) : currentStep === 1 ? (
            <div className="space-y-4">
              <h2 className="font-serif text-xl font-medium text-ink">
                Step 1: Generate your ML-DSA-65 keypair
              </h2>
              <p className="text-sm text-inkSecondary">
                Your 1,952-byte public key and secret key are created locally in this browser. The
                secret key is never sent to any server.
              </p>
              <button type="button" onClick={handleGenerate} className="btn-ink w-full sm:w-auto">
                Generate ML-DSA-65 keypair
              </button>
            </div>
          ) : currentStep === 2 ? (
            <div className="space-y-4">
              <h2 className="font-serif text-xl font-medium text-ink">
                Step 2: Download your encrypted backup file
              </h2>
              <div className="border-l-2 border-stampRed bg-ruled px-3.5 py-2.5 text-sm text-ink">
                <strong>Plain backup warning:</strong> If you lose both this file and your
                passphrase, nobody can recover your key or release your ajo payout. Save a copy
                outside this browser before continuing.
              </div>
              <div className="max-w-md space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-inkSecondary">
                    Passphrase (at least 8 characters)
                  </label>
                  <input
                    type="password"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="Choose a passphrase you will remember"
                    className="ledger-input"
                  />
                </div>
                <button
                  type="button"
                  disabled={!keypair || passphrase.length < 8}
                  onClick={() => keypair && handleDownloadBackup(keypair)}
                  className="btn-ink w-full sm:w-auto"
                >
                  <Download size={16} strokeWidth={1.5} />
                  Download encrypted .pqkey.json
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <h2 className="font-serif text-xl font-medium text-ink">
                Step 3: Register your key hash on X Layer
              </h2>
              <p className="text-sm text-inkSecondary">
                This sends one transaction to PQKeyRegistry binding your address to the keccak256
                hash of your ML-DSA-65 public key.
              </p>
              {keypair && (
                <div className="border border-hairline bg-paper p-3 font-mono text-xs break-all text-ink">
                  {keypair.publicKeyHash}
                </div>
              )}
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={
                    !isConnected || wrongChain || !registryAddress || !keypair || isWriting
                  }
                  onClick={handleRegisterOnchain}
                  className="btn-green w-full sm:w-auto"
                >
                  {isWriting ? "Confirm in wallet..." : "Register PQ key onchain"}
                </button>
                <button
                  type="button"
                  onClick={handleGenerate}
                  className="btn-paper w-full sm:w-auto text-xs"
                >
                  Start over with a fresh key
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* MODE 2: IMPORT SAVED KEYFILE */}
      {mode === "import" && (
        <div className="ledger-sheet max-w-xl space-y-4 p-5 sm:p-6">
          <h2 className="font-serif text-xl font-medium text-ink">
            Unlock a saved .pqkey.json file
          </h2>
          <p className="text-sm text-inkSecondary">
            Returning on a new device or browser tab? Select your encrypted keyfile and enter your
            passphrase to load it into this session.
          </p>
          <div>
            <label className="mb-1 block text-xs font-medium text-inkSecondary">
              Encrypted keyfile (.pqkey.json)
            </label>
            <input
              type="file"
              accept=".json,.pqkey.json"
              onChange={handleFileChange}
              className="block w-full border border-ink bg-paper p-2 text-xs text-ink file:mr-3 file:border file:border-ink file:bg-stock file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-ink"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-inkSecondary">Passphrase</label>
            <input
              type="password"
              value={importPassphrase}
              onChange={(e) => setImportPassphrase(e.target.value)}
              placeholder="Enter keyfile passphrase"
              className="ledger-input"
            />
          </div>
          <button
            type="button"
            disabled={!importFileJson || !importPassphrase}
            onClick={handleImport}
            className="btn-ink w-full sm:w-auto"
          >
            <Upload size={16} strokeWidth={1.5} />
            Unlock and load key
          </button>
        </div>
      )}

      {/* MODE 3: ROTATE KEY */}
      {mode === "rotate" && (
        <div className="ledger-sheet max-w-xl space-y-4 p-5 sm:p-6">
          <h2 className="font-serif text-xl font-medium text-ink">
            Rotate to a new ML-DSA-65 key
          </h2>
          <p className="text-sm text-inkSecondary">
            Rotation requires a valid ML-DSA-65 signature from your currently registered old key so
            a stolen wallet key alone cannot replace your shield.
          </p>
          {!pendingRotationKey ? (
            <button
              type="button"
              disabled={!loadedMatchesOnchain}
              onClick={handlePrepareRotation}
              className="btn-ink w-full sm:w-auto"
            >
              Generate replacement ML-DSA-65 key
            </button>
          ) : (
            <div className="space-y-3">
              <div className="border border-hairline bg-paper p-3 font-mono text-xs break-all">
                New hash: {pendingRotationKey.publicKeyHash}
              </div>
              <input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Passphrase for new keyfile backup (min 8 chars)"
                className="ledger-input"
              />
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={passphrase.length < 8}
                  onClick={() => handleDownloadBackup(pendingRotationKey)}
                  className="btn-paper"
                >
                  <Download size={16} strokeWidth={1.5} />
                  Download new key backup
                </button>
                <button
                  type="button"
                  disabled={!downloadedBackup || isWriting || wrongChain}
                  onClick={handleExecuteRotation}
                  className="btn-green"
                >
                  Sign with old PQ key and rotate
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
