import { defineChain, isAddress, type Address } from "viem";

export const XLAYER_CHAIN_ID = 196;

export const ML_DSA_65_PRECOMPILE: Address =
  "0x786C617965720000000000000000000000000100";
export const SLH_DSA_128S_PRECOMPILE: Address =
  "0x786C617965720000000000000000000000000101";
export const DEFAULT_USDT0_ADDRESS: Address =
  "0x779Ded0c9e1022225f8E0630b35a9b54bE713736";

export const xLayerMainnet = defineChain({
  id: XLAYER_CHAIN_ID,
  name: "X Layer",
  nativeCurrency: {
    name: "OKB",
    symbol: "OKB",
    decimals: 18,
  },
  rpcUrls: {
    default: {
      http: [process.env.NEXT_PUBLIC_XLAYER_RPC_URL || "https://rpc.xlayer.tech"],
    },
  },
  blockExplorers: {
    default: {
      name: "OKLink X Layer",
      url: process.env.NEXT_PUBLIC_EXPLORER_URL || "https://www.oklink.com/x-layer",
    },
  },
});

function envAddress(value: string | undefined): Address | null {
  if (!value) return null;
  const trimmed = value.trim();
  return isAddress(trimmed) ? (trimmed as Address) : null;
}

export const CONTRACTS = {
  usdt0: (envAddress(process.env.NEXT_PUBLIC_USDT0_ADDRESS) ?? DEFAULT_USDT0_ADDRESS) as Address,
  pqRegistry: envAddress(process.env.NEXT_PUBLIC_PQ_REGISTRY_ADDRESS),
  ajoCore: envAddress(process.env.NEXT_PUBLIC_AJOSAFE_CORE_ADDRESS),
  creditSBT: envAddress(process.env.NEXT_PUBLIC_CREDIT_SBT_ADDRESS),
  arenaCircleId: process.env.NEXT_PUBLIC_ARENA_CIRCLE_ID
    ? BigInt(process.env.NEXT_PUBLIC_ARENA_CIRCLE_ID)
    : null,
  explorerBaseUrl: process.env.NEXT_PUBLIC_EXPLORER_URL || "https://www.oklink.com/x-layer",
};

export function areContractsConfigured(): boolean {
  return Boolean(CONTRACTS.pqRegistry && CONTRACTS.ajoCore && CONTRACTS.creditSBT);
}

export function explorerTxUrl(txHash: string): string {
  return `${CONTRACTS.explorerBaseUrl}/tx/${txHash}`;
}

export function explorerAddressUrl(address: string): string {
  return `${CONTRACTS.explorerBaseUrl}/address/${address}`;
}

export function formatUsdt0(microAmount: bigint): string {
  const negative = microAmount < 0n;
  const abs = negative ? -microAmount : microAmount;
  const whole = abs / 1_000_000n;
  const frac = (abs % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  const formatted = frac.length > 0 ? `${whole.toString()}.${frac}` : whole.toString();
  return negative ? `-${formatted}` : formatted;
}

export function parseUsdt0(input: string): bigint {
  const cleaned = input.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(cleaned)) {
    throw new Error("Enter a valid USDT0 amount (up to 6 decimals)");
  }
  const [whole, frac = ""] = cleaned.split(".");
  return BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, "0"));
}

export function shortenAddress(addr: string): string {
  if (addr.length < 10) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export const TIER_NAMES: Record<number, string> = {
  0: "Unrated",
  1: "Bronze",
  2: "Silver",
  3: "Gold",
  4: "Platinum",
  5: "Diamond",
};
