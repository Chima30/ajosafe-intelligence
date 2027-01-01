import { createPublicClient, formatUnits, http, type Address } from "viem";
import {
  AJO_CREDIT_SBT_ABI,
  AJOSAFE_CORE_ABI,
  ERC20_ABI,
  PQ_KEY_REGISTRY_ABI,
} from "../contracts/abis";
import {
  ACTIVE_CHAIN,
  ACTIVE_CHAIN_ID,
  ACTIVE_RPC_URL,
  CONTRACTS,
  TOKEN_SHORT_SYMBOL,
  xLayerMainnet,
  xLayerTestnet,
} from "../contracts/config";

export interface MemberOnchainSnapshot {
  address: Address;
  txCount: number;
  okbBalanceWei: string;
  okbBalanceFormatted: string;
  usdt0BalanceMicro: string;
  usdt0BalanceFormatted: string;
  pqKeyRegistered: boolean;
  sbtTier: number;
  sbtCyclesCompleted: number;
  sbtOnTimeRatioBps: number;
  sbtCurrentStreak: number;
  vouchActive: boolean;
  vouchPledgeBps: number;
  voucherAddress: Address | null;
  voucherSbtTier: number;
  slotBidTargetSlot: number | null;
  slotBidAmountMicro: string;
}

export interface FeatureBreakdown {
  sbtRepayment: {
    weight: 40;
    rawScore: number;
    weightedPoints: number;
    reason: string;
  };
  vouchBacking: {
    weight: 25;
    rawScore: number;
    weightedPoints: number;
    reason: string;
  };
  walletMaturity: {
    weight: 20;
    rawScore: number;
    weightedPoints: number;
    reason: string;
  };
  liquidityRatio: {
    weight: 15;
    rawScore: number;
    weightedPoints: number;
    reason: string;
  };
}

export interface MemberRiskReport {
  address: Address;
  totalScore: number;
  riskBand: "Low Risk" | "Moderate Risk" | "Elevated Risk";
  recommendedSlot: number;
  snapshot: MemberOnchainSnapshot;
  breakdown: FeatureBreakdown;
}

export interface CircleScoringResult {
  chainId: number;
  rpcUrl: string;
  blockNumber: string;
  circleId: string | null;
  memberCount: number;
  contributionAmountMicro: string;
  averageScore: number;
  recommendedInsuranceRateBps: number;
  recommendedSlotAuctionFloorMicro: string;
  rotationOrder: Address[];
  members: MemberRiskReport[];
  dataNotes: string[];
}

export interface ScoreCircleInput {
  chainId?: number;
  rpcUrl?: string;
  usdt0Address?: Address | null;
  pqRegistryAddress?: Address | null;
  ajoCoreAddress?: Address | null;
  creditSBTAddress?: Address | null;
  circleId?: bigint | null;
  members: Address[];
  contributionAmountMicro: bigint;
  minInsuranceBps?: number;
  maxInsuranceBps?: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function computeMemberScore(
  snapshot: MemberOnchainSnapshot,
  contributionAmountMicro: bigint,
  memberCount: number
): { totalScore: number; riskBand: MemberRiskReport["riskBand"]; breakdown: FeatureBreakdown } {
  // 1. Prior SBT repayment history (40% weight)
  const tierBase: Record<number, number> = {
    0: 15,
    1: 55,
    2: 70,
    3: 82,
    4: 92,
    5: 100,
  };
  let sbtRaw = tierBase[snapshot.sbtTier] ?? 15;
  if (snapshot.sbtTier > 0) {
    const ratioPenalty = snapshot.sbtOnTimeRatioBps < 10_000
      ? Math.round((10_000 - snapshot.sbtOnTimeRatioBps) / 200)
      : 0;
    const streakBonus = Math.min(10, snapshot.sbtCurrentStreak * 2);
    sbtRaw = clamp(sbtRaw - ratioPenalty + streakBonus, 0, 100);
  }
  const sbtPoints = round2(sbtRaw * 0.4);
  const sbtReason =
    snapshot.sbtTier > 0
      ? `Tier ${snapshot.sbtTier} SBT, ${snapshot.sbtCyclesCompleted} cycle(s), ${(snapshot.sbtOnTimeRatioBps / 100).toFixed(1)}% on-time, streak ${snapshot.sbtCurrentStreak}`
      : "No prior Credit SBT passport (neutral newcomer baseline 15/100)";

  // 2. Vouch backing (25% weight)
  let vouchRaw = 20;
  let vouchReason = "No active voucher pledge (unvouched baseline 20/100)";
  if (snapshot.vouchActive) {
    const pledgeExtra = Math.round(((clamp(snapshot.vouchPledgeBps, 1500, 2000) - 1500) / 500) * 25);
    const voucherTierBonus = Math.min(15, snapshot.voucherSbtTier * 3);
    vouchRaw = clamp(60 + pledgeExtra + voucherTierBonus, 0, 100);
    vouchReason = `Vouched at ${(snapshot.vouchPledgeBps / 100).toFixed(1)}% first-loss pledge (voucher SBT Tier ${snapshot.voucherSbtTier})`;
  }
  const vouchPoints = round2(vouchRaw * 0.25);

  // 3. Wallet maturity and balance stability (20% weight)
  const txScore = Math.min(50, Math.round(Math.log2(snapshot.txCount + 1) * 10));
  const okbWei = BigInt(snapshot.okbBalanceWei);
  const okbScore = okbWei >= 1_000_000_000_000_000n ? 20 : okbWei > 0n ? 10 : 0; // >= 0.001 OKB
  const pqScore = snapshot.pqKeyRegistered ? 20 : 0;
  const usdtMicro = BigInt(snapshot.usdt0BalanceMicro);
  const holdScore = usdtMicro >= contributionAmountMicro ? 10 : usdtMicro > 0n ? 5 : 0;
  const maturityRaw = clamp(txScore + okbScore + pqScore + holdScore, 0, 100);
  const maturityPoints = round2(maturityRaw * 0.2);
  const maturityReason = `${snapshot.txCount} tx(s), ${snapshot.okbBalanceFormatted} OKB, PQ Shield ${snapshot.pqKeyRegistered ? "active" : "unregistered"}`;

  // 4. Pot size vs wallet liquidity (15% weight)
  const totalObligation = contributionAmountMicro * BigInt(memberCount);
  let liqRaw = 0;
  if (contributionAmountMicro > 0n) {
    if (usdtMicro >= totalObligation) {
      liqRaw = 100;
    } else if (usdtMicro >= contributionAmountMicro * 2n) {
      liqRaw = 75;
    } else if (usdtMicro >= contributionAmountMicro) {
      liqRaw = 50;
    } else if (usdtMicro > 0n) {
      liqRaw = clamp(Number((usdtMicro * 40n) / contributionAmountMicro), 1, 40);
    }
  }
  const liqPoints = round2(liqRaw * 0.15);
  const coverageRounds =
    contributionAmountMicro > 0n
      ? (Number(usdtMicro) / Number(contributionAmountMicro)).toFixed(2)
      : "0.00";
  const liqReason = `${snapshot.usdt0BalanceFormatted} ${TOKEN_SHORT_SYMBOL} covers ${coverageRounds}x round contribution`;

  const totalScore = round2(sbtPoints + vouchPoints + maturityPoints + liqPoints);
  const riskBand: MemberRiskReport["riskBand"] =
    totalScore >= 65 ? "Low Risk" : totalScore >= 40 ? "Moderate Risk" : "Elevated Risk";

  return {
    totalScore,
    riskBand,
    breakdown: {
      sbtRepayment: { weight: 40, rawScore: sbtRaw, weightedPoints: sbtPoints, reason: sbtReason },
      vouchBacking: { weight: 25, rawScore: vouchRaw, weightedPoints: vouchPoints, reason: vouchReason },
      walletMaturity: {
        weight: 20,
        rawScore: maturityRaw,
        weightedPoints: maturityPoints,
        reason: maturityReason,
      },
      liquidityRatio: {
        weight: 15,
        rawScore: liqRaw,
        weightedPoints: liqPoints,
        reason: liqReason,
      },
    },
  };
}

export async function scoreCircleLive(input: ScoreCircleInput): Promise<CircleScoringResult> {
  const targetChainId = input.chainId ?? ACTIVE_CHAIN_ID;
  const chain = targetChainId === 196 ? xLayerMainnet : targetChainId === 1952 ? xLayerTestnet : ACTIVE_CHAIN;
  const rpcUrl = input.rpcUrl || process.env.XLAYER_RPC_URL || ACTIVE_RPC_URL;
  const usdt0Address = input.usdt0Address !== undefined ? input.usdt0Address : CONTRACTS.usdt0;
  const minInsuranceBps = clamp(input.minInsuranceBps ?? 100, 100, 400);
  const maxInsuranceBps = clamp(input.maxInsuranceBps ?? 400, minInsuranceBps, 400);

  const client = createPublicClient({
    chain,
    transport: http(rpcUrl),
  });

  const blockNumber = await client.getBlockNumber();
  const dataNotes: string[] = [
    `Live RPC read on ${chain.name} (chain ID ${targetChainId}). Wallet maturity uses live nonce (txCount), OKB balance, ${TOKEN_SHORT_SYMBOL} balance, and PQ Shield registration.`,
  ];
  if (!usdt0Address) {
    dataNotes.push("Stablecoin/test token contract address not configured; token balance reported as 0.");
  }
  if (!input.creditSBTAddress) {
    dataNotes.push("Credit SBT contract address not configured; SBT history defaulted to newcomer baseline (Tier 0).");
  }
  if (!input.pqRegistryAddress) {
    dataNotes.push("PQKeyRegistry contract address not configured; PQ Shield status reported as unregistered.");
  }

  const snapshots: MemberOnchainSnapshot[] = await Promise.all(
    input.members.map(async (member) => {
      const [txCount, okbBalance, usdt0Balance] = await Promise.all([
        client.getTransactionCount({ address: member }),
        client.getBalance({ address: member }),
        usdt0Address
          ? client.readContract({
              address: usdt0Address,
              abi: ERC20_ABI,
              functionName: "balanceOf",
              args: [member],
            })
          : Promise.resolve(0n),
      ]);

      let pqKeyRegistered = false;
      if (input.pqRegistryAddress) {
        try {
          const hash = await client.readContract({
            address: input.pqRegistryAddress,
            abi: PQ_KEY_REGISTRY_ABI,
            functionName: "pqKeyHash",
            args: [member],
          });
          pqKeyRegistered =
            hash !== "0x0000000000000000000000000000000000000000000000000000000000000000";
        } catch {
          pqKeyRegistered = false;
        }
      }

      let sbtTier = 0;
      let sbtCyclesCompleted = 0;
      let sbtOnTimeRatioBps = 0;
      let sbtCurrentStreak = 0;
      if (input.creditSBTAddress) {
        try {
          const passport = await client.readContract({
            address: input.creditSBTAddress,
            abi: AJO_CREDIT_SBT_ABI,
            functionName: "getCreditPassport",
            args: [member],
          });
          sbtTier = Number(passport.tier);
          sbtCyclesCompleted = Number(passport.cyclesCompleted);
          sbtOnTimeRatioBps = Number(passport.onTimeRatioBps);
          sbtCurrentStreak = Number(passport.currentStreak);
        } catch {
          sbtTier = 0;
        }
      }

      let vouchActive = false;
      let vouchPledgeBps = 0;
      let voucherAddress: Address | null = null;
      let voucherSbtTier = 0;
      let slotBidTargetSlot: number | null = null;
      let slotBidAmountMicro = 0n;

      if (input.ajoCoreAddress && input.circleId && input.circleId > 0n) {
        try {
          const [vouchData, bidData] = await Promise.all([
            client.readContract({
              address: input.ajoCoreAddress,
              abi: AJOSAFE_CORE_ABI,
              functionName: "vouches",
              args: [input.circleId, member],
            }),
            client.readContract({
              address: input.ajoCoreAddress,
              abi: AJOSAFE_CORE_ABI,
              functionName: "slotBids",
              args: [input.circleId, member],
            }),
          ]);

          if (vouchData[3]) {
            voucherAddress = vouchData[0];
            vouchPledgeBps = Number(vouchData[1]);
            vouchActive = true;
            if (input.creditSBTAddress) {
              try {
                voucherSbtTier = Number(
                  await client.readContract({
                    address: input.creditSBTAddress,
                    abi: AJO_CREDIT_SBT_ABI,
                    functionName: "getCreditTier",
                    args: [vouchData[0]],
                  })
                );
              } catch {
                voucherSbtTier = 0;
              }
            }
          }
          if (bidData[2]) {
            slotBidTargetSlot = Number(bidData[0]);
            slotBidAmountMicro = bidData[1];
          }
        } catch {
          // Circle may not exist onchain yet
        }
      }

      return {
        address: member,
        txCount,
        okbBalanceWei: okbBalance.toString(),
        okbBalanceFormatted: Number(formatUnits(okbBalance, 18)).toFixed(5),
        usdt0BalanceMicro: usdt0Balance.toString(),
        usdt0BalanceFormatted: formatUnits(usdt0Balance, 6),
        pqKeyRegistered,
        sbtTier,
        sbtCyclesCompleted,
        sbtOnTimeRatioBps,
        sbtCurrentStreak,
        vouchActive,
        vouchPledgeBps,
        voucherAddress,
        voucherSbtTier,
        slotBidTargetSlot,
        slotBidAmountMicro: slotBidAmountMicro.toString(),
      };
    })
  );

  // Compute deterministic scores
  const scored = snapshots.map((snapshot) => {
    const res = computeMemberScore(
      snapshot,
      input.contributionAmountMicro,
      input.members.length
    );
    return {
      address: snapshot.address,
      totalScore: res.totalScore,
      riskBand: res.riskBand,
      recommendedSlot: 0,
      snapshot,
      breakdown: res.breakdown,
    };
  });

  // Sort: highest trust score (lowest risk) first, highest risk last
  scored.sort((a, b) => {
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    if (b.snapshot.txCount !== a.snapshot.txCount) return b.snapshot.txCount - a.snapshot.txCount;
    return a.address.toLowerCase().localeCompare(b.address.toLowerCase());
  });

  // Compute slot auction floor (5% of contributionAmount, min 0.01 USDT0, max contributionAmount)
  const rawFloor = (input.contributionAmountMicro * 500n) / 10_000n;
  const floorMin = 10_000n;
  const slotFloor =
    rawFloor < floorMin
      ? input.contributionAmountMicro < floorMin
        ? input.contributionAmountMicro
        : floorMin
      : rawFloor;

  // Honor highest valid pre-lock slot bid meeting >= slotFloor (if any)
  const validBidders = scored
    .filter(
      (m) =>
        m.snapshot.slotBidTargetSlot !== null &&
        BigInt(m.snapshot.slotBidAmountMicro) >= slotFloor
    )
    .sort((a, b) => {
      const diff = BigInt(b.snapshot.slotBidAmountMicro) - BigInt(a.snapshot.slotBidAmountMicro);
      if (diff !== 0n) return diff > 0n ? 1 : -1;
      return b.totalScore - a.totalScore;
    });

  if (validBidders.length > 0) {
    const topBidder = validBidders[0];
    const desiredIdx = clamp((topBidder.snapshot.slotBidTargetSlot ?? 1) - 1, 0, scored.length - 2);
    const currentIdx = scored.findIndex(
      (m) => m.address.toLowerCase() === topBidder.address.toLowerCase()
    );
    if (currentIdx > desiredIdx) {
      const [moved] = scored.splice(currentIdx, 1);
      scored.splice(desiredIdx, 0, moved);
    }
  }

  scored.forEach((m, idx) => {
    m.recommendedSlot = idx + 1;
  });

  const avgScore = round2(
    scored.reduce((sum, m) => sum + m.totalScore, 0) / Math.max(1, scored.length)
  );

  const rawRateBps = avgScore >= 80 ? 100 : avgScore >= 60 ? 200 : avgScore >= 40 ? 300 : 400;
  const recommendedInsuranceRateBps = clamp(rawRateBps, minInsuranceBps, maxInsuranceBps);

  return {
    chainId: targetChainId,
    rpcUrl,
    blockNumber: blockNumber.toString(),
    circleId: input.circleId ? input.circleId.toString() : null,
    memberCount: input.members.length,
    contributionAmountMicro: input.contributionAmountMicro.toString(),
    averageScore: avgScore,
    recommendedInsuranceRateBps,
    recommendedSlotAuctionFloorMicro: slotFloor.toString(),
    rotationOrder: scored.map((m) => m.address),
    members: scored,
    dataNotes,
  };
}
