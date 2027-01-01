import { ethers } from "ethers";
import * as fs from "fs";
import * as path from "path";

/**
 * Generates (or reads existing) 4 fresh local-only EVM wallets directly in gitignored
 * packages/contracts/.env WITHOUT printing any private key or seed phrase.
 * Prints ONLY the 4 public deposit addresses.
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

  console.log("deployer: " + deployerAddr);
  console.log("proof wallet 1: " + m1Addr);
  console.log("proof wallet 2: " + m2Addr);
  console.log("proof wallet 3: " + m3Addr);
}

main();
