# AjoSafe Intelligence

**Post-quantum rotating savings (ajo/esusu) protocol on X Layer mainnet (chain ID 196).**

Built for the **X Layer × Pump.fun Post-Quantum Ecosystem Hackathon**.

---

## 1. The Problem

Rotating savings groups (ajo / esusu / ROSCAs) move billions across emerging markets, yet suffer from four chronic failure modes:
1. **Organizer fraud & tampering:** coordinators delay payouts, secretly swap the payout rotation order, or vanish with the pot.
2. **Stolen wallet keys:** in onchain savings circles, a single compromised ECDSA key (phishing, malware, or future quantum attack) drains the member's scheduled pot.
3. **Default contagion:** when one member stops paying mid-cycle, the rest of the circle absorbs the loss.
4. **Zero portable credit record:** years of disciplined group savings leave members with no verifiable credit score for formal or DeFi lenders.

## 2. One-Sentence Pitch

AjoSafe Intelligence enforces trustless USD₮0 rotating savings on X Layer mainnet where a deterministic AI Treasurer prices risk and signs locked rotation orders with **ML-DSA-65**, pot payouts revert unless signed with the recipient's **ML-DSA-65** key, and completed cycles mint decade-proof **SLH-DSA-SHA2-128s** soulbound Credit Passports.

## 3. Target Users

- **Everyday ajo/esusu savers & diaspora groups** coordinating USD₮0 rotating pools without trusting a human organizer.
- **High-trust peer circles** using social vouching (15%–20% first-loss skin-in-the-game) to onboard new savers safely.
- **DeFi & RWA lenders on X Layer** querying `AjoCreditSBT.getCreditTier(address)` for portable, post-quantum-attested repayment reputation.

## 4. Business Model

| Revenue Stream | Rate | Distribution | Onchain Enforcement |
|---|---|---|---|
| Round coordination fee | **1.00%** of round pot | 75% protocol treasury, 25% voucher rebates | Hard-capped at **3.00%** max (`MAX_COORDINATION_FEE_BPS = 300`) |
| Pre-lock slot auction premium | Member bid (`>= slotAuctionFloor`) | 10% protocol treasury, 90% pro-rata to later-slot members | Settled atomically inside `lockRotation()` |
| Insurance pool surplus | Dynamic **1%–4%** per contribution | 50% zero-default members, 50% protocol reserve | Distributed automatically in `finalizeCycle()` |

**Zero admin withdraw path:** `AjoSafeCore` has no `owner`, no `withdraw`, no `sweep`, and no `pause`. Protocol fees transfer directly to an immutable `protocolTreasury` set once at deployment.

## 5. Why Post-Quantum Cryptography Is Essential Here

AjoSafe Intelligence calls X Layer's live post-quantum verifier precompiles directly—with zero unverified SDKs or placeholder checks:

1. **ML-DSA-65 (`0x786C617965720000000000000000000000000100`) guards active pots & AI decisions:**
   - **OKX Wallet PQ Pre-Upgrade Shield (`PQKeyRegistry.sol`):** members generate a 1,952-byte ML-DSA-65 public key in their browser, back it up in an AES-256-GCM encrypted `.pqkey.json` file, and register its hash onchain. Key rotation requires a signature from the **old** PQ key.
   - **Stolen-Key Protection (`AjoSafeCore.claimPayout`):** ECDSA alone always reverts (`PQSignatureRequired`). Even an attacker who steals a member's EVM private key cannot claim the pot.
   - **AI Treasurer Accountability (`AjoSafeCore.lockRotation`):** the AI Treasurer signs rotation order, dynamic insurance rate (1%–4%), and slot auction floor with ML-DSA-65. Once locked, nobody can alter the order.
2. **SLH-DSA-SHA2-128s (`0x786C617965720000000000000000000000000101`) guards decade-proof credit records:**
   - Credit histories must stay trustworthy for 10+ years ("harvest now, forge later" threat). `AjoCreditSBT.sol` requires a stateless hash-based SLH-DSA-SHA2-128s attestation (32-byte pubkey, 32-byte digest, 7,856-byte signature) verified directly onchain before minting or upgrading a non-transferable credit passport.

## 6. Architecture

```
packages/
├── contracts/                   # Solidity 0.8.24 (Cancun EVM) + Hardhat + @noble/post-quantum
│   ├── contracts/
│   │   ├── PQKeyRegistry.sol    # ML-DSA-65 & SLH-DSA precompile gateway + replay protection (chain 196)
│   │   ├── AjoSafeCore.sol      # Circles, vouching, slot auction, PQ payouts, defaults, finalize
│   │   ├── AjoCreditSBT.sol     # Non-transferable ERC-721 Credit Passport + onchain streak counter
│   │   └── mocks/               # LOCAL TEST MOCKS ONLY (MockUSDT0, MockMLDSAPrecompile, MockSLHDSAPrecompile)
│   ├── test/                    # 21 passing tests with real @noble/post-quantum signatures
│   └── scripts/                 # Live precompile verifier, keygen, OKB cost estimator, deploy & proof runner
└── web/                         # Next.js 14 + Tailwind + Wagmi/Viem + Vercel API routes
    ├── src/lib/treasurer/       # Deterministic 40/25/20/15 live-RPC risk engine + server-only PQ signer
    ├── src/lib/pq/              # Browser ML-DSA-65 keygen, AES-256-GCM .pqkey.json backup/import
    └── src/app/                 # Overview, /shield, /circles, /circles/[id], /arena, /passport + /api/*
```

## 7. Verified X Layer Mainnet Facts & Contract Addresses

- **Network:** X Layer Mainnet (`chainId: 196`), RPC `https://rpc.xlayer.tech`
- **USD₮0 (verified onchain):** `0x779Ded0c9e1022225f8E0630b35a9b54bE713736` (`symbol: USD₮0`, `decimals: 6`)
- **ML-DSA-65 Precompile (verified live):** `0x786C617965720000000000000000000000000100` (gas estimate `~234,615`)
- **SLH-DSA-SHA2-128s Precompile (verified live):** `0x786C617965720000000000000000000000000101` (gas estimate `~340,499`)
- **PQKeyRegistry:** _Pending written approval of mainnet OKB deployment cost_
- **AjoSafeCore:** _Pending written approval of mainnet OKB deployment cost_
- **AjoCreditSBT:** _Pending written approval of mainnet OKB deployment cost_
- **Mainnet Proof Tx Links:** _Generated by `npm --prefix packages/contracts run proof:xlayer` immediately after Stage 5 deployment approval_

## 8. How to Run Locally

```bash
# 1. Install dependencies
npm --prefix packages/contracts install
npm --prefix packages/web install

# 2. Compile & run full Stage 1 + Stage 2 smart contract test suite (21 tests)
npm run contracts:test

# 3. Run read-only live X Layer mainnet precompile & USD₮0 wire check (0 OKB spent)
npm run contracts:verify-precompile

# 4. Run Stage 3 AI Treasurer test suite against LIVE X Layer RPC & precompiles (0 OKB spent)
npm run web:test

# 5. Estimate exact mainnet deployment + proof sequence OKB cost (read-only, 0 OKB spent)
npm run contracts:estimate-mainnet

# 6. Run Next.js frontend locally
cp packages/web/.env.example packages/web/.env.local
npm run web:dev
```

## 9. Honest Limits

- **Hackathon prototype:** no external smart contract audit has been performed. Prototype contribution caps are hard-coded to `0.01–100 USD₮0` per round.
- **Self-custody of PQ keyfile:** your ML-DSA-65 private key never leaves your browser. If you lose both your encrypted `.pqkey.json` file and passphrase, you cannot sign payouts or rotate your PQ key.
- **Wallet age metric:** standard EVM RPC does not expose wallet creation timestamps without an external indexer; the AI Treasurer transparently scores wallet maturity from live transaction count (`nonce`), OKB balance, USD₮0 balance, and PQ Shield registration.
- **Local EVM mocks:** Hardhat's local EVM does not natively implement X Layer's custom precompiles, so local unit tests inject clearly labeled mock verifiers (`MockMLDSAPrecompile.sol`, `MockSLHDSAPrecompile.sol`) that accept only digests verified cryptographically by `@noble/post-quantum`. Production contracts call X Layer's hardcoded precompile addresses directly.
