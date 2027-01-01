import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { ethers } from "ethers";

/**
 * Generates fresh post-quantum signing keys (ML-DSA-65 + SLH-DSA-SHA2-128s) for the AI Treasurer
 * service. Output is printed to stdout for your local .env / Vercel env vars ONLY.
 * Never commit secret keys to git.
 */
function main() {
  const wallet = ethers.Wallet.createRandom();
  const ml = ml_dsa65.keygen();
  const slh = slh_dsa_sha2_128s.keygen();

  const mlPubHex = ethers.hexlify(ml.publicKey);
  const mlSecHex = ethers.hexlify(ml.secretKey);
  const mlPubHash = ethers.keccak256(mlPubHex);

  const slhPubHex = ethers.hexlify(slh.publicKey);
  const slhSecHex = ethers.hexlify(slh.secretKey);
  const slhPubHash = ethers.keccak256(slhPubHex);

  console.log("# Fresh AI Treasurer Identity & Post-Quantum Keys (keep secret keys private!)");
  console.log(`AI_TREASURER_ADDRESS=${wallet.address}`);
  console.log(`AI_TREASURER_MLDSA_KEY_HASH=${mlPubHash}`);
  console.log(`AI_TREASURER_SLHDSA_KEY_HASH=${slhPubHash}`);
  console.log("");
  console.log("# Server-only keys for packages/web/.env.local & Vercel Environment Variables:");
  console.log(`AI_TREASURER_MLDSA_PUBLIC_KEY_HEX=${mlPubHex}`);
  console.log(`AI_TREASURER_MLDSA_SECRET_KEY_HEX=${mlSecHex}`);
  console.log(`AI_TREASURER_SLHDSA_PUBLIC_KEY_HEX=${slhPubHex}`);
  console.log(`AI_TREASURER_SLHDSA_SECRET_KEY_HEX=${slhSecHex}`);
}

main();
