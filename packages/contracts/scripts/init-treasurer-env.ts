import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { ethers } from "ethers";
import * as fs from "fs";
import * as path from "path";

/**
 * Generates fresh AI Treasurer ML-DSA-65 + SLH-DSA-SHA2-128s keys and writes them directly
 * to gitignored packages/contracts/.env and packages/web/.env.local.
 * NEVER prints secret keys to stdout.
 */
function main() {
  const contractsEnvPath = path.join(__dirname, "..", ".env");
  const webEnvPath = path.join(__dirname, "..", "..", "web", ".env.local");

  if (fs.existsSync(contractsEnvPath) && fs.readFileSync(contractsEnvPath, "utf8").includes("AI_TREASURER_MLDSA_KEY_HASH=0x")) {
    console.log("AI Treasurer keys already initialized in packages/contracts/.env (skipping overwrite).");
    return;
  }

  const treasurerWallet = ethers.Wallet.createRandom();
  const ml = ml_dsa65.keygen();
  const slh = slh_dsa_sha2_128s.keygen();

  const mlPubHex = ethers.hexlify(ml.publicKey);
  const mlSecHex = ethers.hexlify(ml.secretKey);
  const mlPubHash = ethers.keccak256(mlPubHex);

  const slhPubHex = ethers.hexlify(slh.publicKey);
  const slhSecHex = ethers.hexlify(slh.secretKey);
  const slhPubHash = ethers.keccak256(slhPubHex);

  const contractsEnv = `# X Layer Mainnet (chain ID 196) — LOCAL ONLY, GITIGNORED
XLAYER_RPC_URL=https://rpc.xlayer.tech

# Add your fresh deployer & treasury addresses (or run: npm --prefix packages/contracts run init:wallets)
DEPLOYER_PRIVATE_KEY=
PROTOCOL_TREASURY_ADDRESS=

# Fresh AI Treasurer Post-Quantum Identity (auto-generated locally)
AI_TREASURER_ADDRESS=${treasurerWallet.address}
AI_TREASURER_MLDSA_KEY_HASH=${mlPubHash}
AI_TREASURER_SLHDSA_KEY_HASH=${slhPubHash}
AI_TREASURER_MLDSA_PUBLIC_KEY_HEX=${mlPubHex}
AI_TREASURER_MLDSA_SECRET_KEY_HEX=${mlSecHex}
AI_TREASURER_SLHDSA_PUBLIC_KEY_HEX=${slhPubHex}
AI_TREASURER_SLHDSA_SECRET_KEY_HEX=${slhSecHex}

# Safety locks (approved in writing)
CONFIRM_MAINNET_DEPLOY=YES_I_APPROVE_OKB_COST
CONFIRM_MAINNET_PROOF=YES_RUN_PROOF_SEQUENCE

# 3 fresh proof-sequence member wallets (0.0005 OKB + 0.02 USDT0 each)
PROOF_MEMBER1_PRIVATE_KEY=
PROOF_MEMBER2_PRIVATE_KEY=
PROOF_MEMBER3_PRIVATE_KEY=
`;

  const webEnv = `# Public X Layer Mainnet config — LOCAL ONLY, GITIGNORED
NEXT_PUBLIC_XLAYER_RPC_URL=https://rpc.xlayer.tech
NEXT_PUBLIC_EXPLORER_URL=https://www.oklink.com/x-layer
NEXT_PUBLIC_USDT0_ADDRESS=0x779Ded0c9e1022225f8E0630b35a9b54bE713736
NEXT_PUBLIC_PQ_REGISTRY_ADDRESS=
NEXT_PUBLIC_AJOSAFE_CORE_ADDRESS=
NEXT_PUBLIC_CREDIT_SBT_ADDRESS=
NEXT_PUBLIC_ARENA_CIRCLE_ID=

# Server-only AI Treasurer keys (NEVER prefix with NEXT_PUBLIC_)
XLAYER_RPC_URL=https://rpc.xlayer.tech
AI_TREASURER_ADDRESS=${treasurerWallet.address}
AI_TREASURER_MLDSA_PUBLIC_KEY_HEX=${mlPubHex}
AI_TREASURER_MLDSA_SECRET_KEY_HEX=${mlSecHex}
AI_TREASURER_SLHDSA_PUBLIC_KEY_HEX=${slhPubHex}
AI_TREASURER_SLHDSA_SECRET_KEY_HEX=${slhSecHex}
`;

  fs.writeFileSync(contractsEnvPath, contractsEnv, { encoding: "utf8", mode: 0o600 });
  fs.writeFileSync(webEnvPath, webEnv, { encoding: "utf8", mode: 0o600 });

  console.log("Initialized gitignored .env files with fresh AI Treasurer PQ keys.");
  console.log(`AI_TREASURER_ADDRESS:         ${treasurerWallet.address}`);
  console.log(`AI_TREASURER_MLDSA_KEY_HASH:  ${mlPubHash}`);
  console.log(`AI_TREASURER_SLHDSA_KEY_HASH: ${slhPubHash}`);
}

main();
