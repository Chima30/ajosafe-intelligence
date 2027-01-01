"use client";

import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { bytesToHex, hexToBytes, keccak256, type Hex } from "viem";
import { hashPQPayload, type PQPayload } from "./payloads";

export interface LocalPQKeypair {
  publicKeyHex: Hex;
  secretKeyHex: Hex;
  publicKeyHash: Hex;
  createdAt: string;
}

export interface EncryptedPQKeyfile {
  version: 1;
  scheme: "ML-DSA-65";
  kdf: "PBKDF2-SHA256";
  iterations: number;
  cipher: "AES-256-GCM";
  publicKeyHex: Hex;
  publicKeyHash: Hex;
  saltHex: Hex;
  ivHex: Hex;
  ciphertextHex: Hex;
  createdAt: string;
}

const SESSION_STORAGE_KEY = "ajosafe_pq_shield_session_v1";

export function generateBrowserMLDSAKeypair(): LocalPQKeypair {
  const { publicKey, secretKey } = ml_dsa65.keygen();
  const publicKeyHex = bytesToHex(publicKey);
  const secretKeyHex = bytesToHex(secretKey);
  const publicKeyHash = keccak256(publicKeyHex);
  return {
    publicKeyHex,
    secretKeyHex,
    publicKeyHash,
    createdAt: new Date().toISOString(),
  };
}

export function signPayloadClientMLDSA(
  keypair: LocalPQKeypair,
  payload: PQPayload
): { digest: Hex; signatureHex: Hex } {
  const digest = hashPQPayload(payload);
  const msgBytes = hexToBytes(digest);
  const skBytes = hexToBytes(keypair.secretKeyHex);
  const pkBytes = hexToBytes(keypair.publicKeyHex);

  const signature = ml_dsa65.sign(msgBytes, skBytes);
  const valid = ml_dsa65.verify(signature, msgBytes, pkBytes);
  if (!valid) {
    throw new Error("Local ML-DSA-65 self-verification failed");
  }
  return {
    digest,
    signatureHex: bytesToHex(signature),
  };
}

async function deriveAesKey(
  password: string,
  salt: Uint8Array,
  iterations: number
): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await window.crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return window.crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt as BufferSource,
      iterations,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptPQKeyfile(
  keypair: LocalPQKeypair,
  password: string
): Promise<EncryptedPQKeyfile> {
  if (password.length < 8) {
    throw new Error("Passphrase must be at least 8 characters");
  }
  const iterations = 210_000;
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const aesKey = await deriveAesKey(password, salt, iterations);

  const plaintext = hexToBytes(keypair.secretKeyHex);
  const encrypted = await window.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    aesKey,
    plaintext as BufferSource
  );

  return {
    version: 1,
    scheme: "ML-DSA-65",
    kdf: "PBKDF2-SHA256",
    iterations,
    cipher: "AES-256-GCM",
    publicKeyHex: keypair.publicKeyHex,
    publicKeyHash: keypair.publicKeyHash,
    saltHex: bytesToHex(salt),
    ivHex: bytesToHex(iv),
    ciphertextHex: bytesToHex(new Uint8Array(encrypted)),
    createdAt: keypair.createdAt,
  };
}

export async function decryptPQKeyfile(
  keyfile: EncryptedPQKeyfile,
  password: string
): Promise<LocalPQKeypair> {
  if (keyfile.version !== 1 || keyfile.scheme !== "ML-DSA-65") {
    throw new Error("Unsupported PQ keyfile format");
  }
  const salt = hexToBytes(keyfile.saltHex);
  const iv = hexToBytes(keyfile.ivHex);
  const ciphertext = hexToBytes(keyfile.ciphertextHex);
  const aesKey = await deriveAesKey(password, salt, keyfile.iterations);

  let decrypted: ArrayBuffer;
  try {
    decrypted = await window.crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      aesKey,
      ciphertext as BufferSource
    );
  } catch {
    throw new Error("Incorrect passphrase or corrupted keyfile");
  }

  const secretKeyHex = bytesToHex(new Uint8Array(decrypted));
  const computedHash = keccak256(keyfile.publicKeyHex);
  if (computedHash.toLowerCase() !== keyfile.publicKeyHash.toLowerCase()) {
    throw new Error("Public key hash mismatch in keyfile");
  }

  return {
    publicKeyHex: keyfile.publicKeyHex,
    secretKeyHex,
    publicKeyHash: computedHash,
    createdAt: keyfile.createdAt,
  };
}

export function saveSessionKeypair(keypair: LocalPQKeypair): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(keypair));
}

export function loadSessionKeypair(): LocalPQKeypair | null {
  if (typeof window === "undefined") return null;
  const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as LocalPQKeypair;
    if (!parsed.publicKeyHex || !parsed.secretKeyHex || !parsed.publicKeyHash) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearSessionKeypair(): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
}
