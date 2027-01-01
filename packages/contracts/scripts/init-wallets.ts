import { ethers } from "ethers";
import * as fs from "fs";
import * as path from "path";

/**
 * Optional local helper: generates fresh local EVM wallets (Deployer + 3 Proof Members)
 * directly into gitignored packages/contracts/.env without printing any private key.
 * Prints ONLY the public 0x addresses to fund on X Layer mainnet.
 */
function replaceOrAppend(content: string, key: string, value: string): string {
  const regex = new RegExp(`^${key}=.*$`, "m");
  if (regex.test(content)) {
    return content.replace(regex, `${key}=${value}`);
  }
  return `${content.trimEnd()}\n${key}=${value}\n`;
}

function main() {
  const envPath = path.join(__dirname, "..", ".env");
  if (!fs.existsSync(envPath)) {
    throw new Error("Run init-treasurer-env.ts first to create packages/contracts/.env");
  }

  let content = fs.readFileSync(envPath, "utf8");
  const getVal = (k: string) => {
    const m = content.match(new RegExp(`^${k}=(.*)$`, "m"));
    return m ? m[1].trim() : "";
  };

  const ensureWallet = (envKey: string) => {
    const existing = getVal(envKey);
    if (existing.startsWith("0x") && existing.length === 66) {
      return new ethers.Wallet(existing).address;
    }
    const fresh = ethers.Wallet.createRandom();
    content = replaceOrAppend(content, envKey, fresh.privateKey);
    return fresh.address;
  };

  const deployerAddr = ensureWallet("DEPLOYER_PRIVATE_KEY");
  if (!getVal("PROTOCOL_TREASURY_ADDRESS")) {
    content = replaceOrAppend(content, "PROTOCOL_TREASURY_ADDRESS", deployerAddr);
  }
  const m1Addr = ensureWallet("PROOF_MEMBER1_PRIVATE_KEY");
  const m2Addr = ensureWallet("PROOF_MEMBER2_PRIVATE_KEY");
  const m3Addr = ensureWallet("PROOF_MEMBER3_PRIVATE_KEY");

  fs.writeFileSync(envPath, content, { encoding: "utf8", mode: 0o600 });

  console.log("Fresh local-only EVM wallets saved to gitignored packages/contracts/.env.");
  console.log("Private keys were NOT printed. Public X Layer (Chain 196) deposit addresses:");
  console.log(`  Deployer / Treasury: ${deployerAddr}  (fund ~0.002 OKB)`);
  console.log(`  Proof Member 1:      ${m1Addr}  (fund ~0.0005 OKB + 0.03 USD₮0)`);
  console.log(`  Proof Member 2:      ${m2Addr}  (fund ~0.0005 OKB + 0.03 USD₮0)`);
  console.log(`  Proof Member 3:      ${m3Addr}  (fund ~0.0005 OKB + 0.03 USD₮0)`);
}

main();
