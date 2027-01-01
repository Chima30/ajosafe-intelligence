import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { ethers } from "ethers";

const XLAYER_RPC = process.env.XLAYER_RPC_URL || "https://rpc.xlayer.tech";
const ML_DSA_65_PRECOMPILE = "0x786c617965720000000000000000000000000100";
const SLH_DSA_128S_PRECOMPILE = "0x786c617965720000000000000000000000000101";
const USDT0_ADDRESS = "0x779Ded0c9e1022225f8E0630b35a9b54bE713736";

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.length;
  }
  return out;
}

async function main() {
  const provider = new ethers.JsonRpcProvider(XLAYER_RPC);
  const network = await provider.getNetwork();
  console.log(`Connected to X Layer RPC: chainId=${network.chainId.toString()}`);

  // 1. Verify USDT0 metadata onchain
  const erc20 = new ethers.Contract(
    USDT0_ADDRESS,
    [
      "function symbol() view returns (string)",
      "function name() view returns (string)",
      "function decimals() view returns (uint8)",
    ],
    provider
  );
  const [symbol, name, decimals] = await Promise.all([
    erc20.symbol(),
    erc20.name(),
    erc20.decimals(),
  ]);
  console.log(`USDT0 verified onchain: name="${name}", symbol="${symbol}", decimals=${decimals}`);

  // 2. Verify ML-DSA-65 precompile wire format (read-only eth_call)
  const mlKeys = ml_dsa65.keygen();
  const msg32 = ethers.getBytes(ethers.keccak256(ethers.toUtf8Bytes("AjoSafe Intelligence ML-DSA-65 Wire Check")));
  const mlSig = ml_dsa65.sign(msg32, mlKeys.secretKey);

  const mlValidInput = ethers.hexlify(concatBytes(mlKeys.publicKey, mlSig, msg32));
  const mlTamperedSig = new Uint8Array(mlSig);
  mlTamperedSig[0] ^= 0xff;
  const mlTamperedInput = ethers.hexlify(concatBytes(mlKeys.publicKey, mlTamperedSig, msg32));

  const [mlValidRes, mlTamperedRes, mlGas] = await Promise.all([
    provider.call({ to: ML_DSA_65_PRECOMPILE, data: mlValidInput }),
    provider.call({ to: ML_DSA_65_PRECOMPILE, data: mlTamperedInput }),
    provider.estimateGas({ to: ML_DSA_65_PRECOMPILE, data: mlValidInput }),
  ]);

  console.log(`ML-DSA-65 precompile valid result:    ${mlValidRes} (expected 0x...01)`);
  console.log(`ML-DSA-65 precompile tampered result: ${mlTamperedRes} (expected 0x...00)`);
  console.log(`ML-DSA-65 precompile gas estimate:    ${mlGas.toString()}`);

  if (BigInt(mlValidRes) !== 1n || BigInt(mlTamperedRes) !== 0n) {
    throw new Error("ML-DSA-65 precompile verification mismatch!");
  }

  // 3. Verify SLH-DSA-SHA2-128s precompile wire format (read-only eth_call)
  const slhKeys = slh_dsa_sha2_128s.keygen();
  const slhSig = slh_dsa_sha2_128s.sign(msg32, slhKeys.secretKey);

  const slhValidInput = ethers.hexlify(concatBytes(slhKeys.publicKey, msg32, slhSig));
  const slhTamperedSig = new Uint8Array(slhSig);
  slhTamperedSig[0] ^= 0xff;
  const slhTamperedInput = ethers.hexlify(concatBytes(slhKeys.publicKey, msg32, slhTamperedSig));

  const [slhValidRes, slhTamperedRes, slhGas] = await Promise.all([
    provider.call({ to: SLH_DSA_128S_PRECOMPILE, data: slhValidInput }),
    provider.call({ to: SLH_DSA_128S_PRECOMPILE, data: slhTamperedInput }),
    provider.estimateGas({ to: SLH_DSA_128S_PRECOMPILE, data: slhValidInput }),
  ]);

  console.log(`SLH-DSA-128s precompile valid result:    ${slhValidRes} (expected 0x...01)`);
  console.log(`SLH-DSA-128s precompile tampered result: ${slhTamperedRes} (expected 0x...00)`);
  console.log(`SLH-DSA-128s precompile gas estimate:    ${slhGas.toString()}`);

  if (BigInt(slhValidRes) !== 1n || BigInt(slhTamperedRes) !== 0n) {
    throw new Error("SLH-DSA-128s precompile verification mismatch!");
  }

  console.log("ALL LIVE X LAYER READ-ONLY PRECOMPILE CHECKS PASSED!");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
