# AjoSafe Intelligence — Hackathon Submission Pack

**Event:** X Layer × Pump.fun Post-Quantum Ecosystem Hackathon  
**Target Chain:** X Layer Mainnet (Chain ID 196)

---

## Project Overview

**AjoSafe Intelligence** is a post-quantum rotating savings (ajo/esusu) protocol on X Layer mainnet. Members pool USD₮0 each round and one scheduled member collects the pot per round. A transparent, deterministic AI Treasurer scores member risk from live onchain data (40% Credit SBT history, 25% vouch backing, 20% wallet maturity & balance stability, 15% liquidity ratio), locks the rotation order and 1%–4% insurance rate with an **ML-DSA-65** signature, and requires every pot payout to be authorized with the recipient's **ML-DSA-65** signature verified directly on X Layer's precompile (`0x786C...0100`). Completing a cycle mints or upgrades a soulbound ERC-721 Credit Passport signed with stateless hash-based **SLH-DSA-SHA2-128s** (`0x786C...0101`).

## Team

- **John Madubuike Chimaobi (Chima30)** — Solo Builder, Smart Contracts, Post-Quantum Integration, AI Risk Engine & Product Design (Abuja, Nigeria | GitHub: `https://github.com/Chima30`).

## Target Users

1. **Ajo / Esusu Rotating Savings Circles:** everyday savers and community groups seeking organizer-proof USD₮0 pooling with automatic default cover and zero hidden rotation swaps.
2. **Peer-Vouched Newcomers:** underbanked savers who can enter lower-risk payout slots by getting backed by an existing member pledging 15%–20% of their future payout as first-loss cover.
3. **X Layer DeFi Lenders & Credit Protocols:** external protocols reading `AjoCreditSBT.getCreditTier(address)` as an unforgeable, post-quantum-verified repayment credential.

## Business Model

- **1.00% Coordination Fee** on each round pot (hard-capped at 3.00% maximum in smart contract code): **75%** routes to the immutable protocol treasury and **25%** rewards vouchers whose invitees finish with zero defaults.
- **10.00% Slot Auction Fee** on pre-lock bids for earlier payout slots (the remaining **90.00%** is distributed pro-rata to members accepting later slots).
- **50.00% Insurance Pool Surplus Reserve** at cycle completion (the remaining **50.00%** is refunded directly to zero-default members).
- **Zero Admin Withdraw Path:** no `owner`, no `withdraw`, and no `sweep` exists in `AjoSafeCore.sol`.

## Post-Quantum Integration Depth

AjoSafe Intelligence uses **both** X Layer mainnet post-quantum precompiles directly in Solidity with real `@noble/post-quantum` signatures (`ml_dsa65` and `slh_dsa_sha2_128s`)—zero unverified SDK dependencies:

1. **ML-DSA-65 (`0x786C617965720000000000000000000000000100`) — Active Capital Protection:**
   - `PQKeyRegistry.sol` binds EVM addresses to 1,952-byte ML-DSA-65 public key hashes and requires old-PQ-key signatures for key rotation.
   - `AjoSafeCore.lockRotation()` verifies the AI Treasurer's ML-DSA-65 signature over the rotation order, insurance rate, and slot floor.
   - `AjoSafeCore.claimPayout()` enforces replay-protected ML-DSA-65 verification (chain ID 196, contract address, circle ID, action type, amount, recipient, nonce, expiry). **ECDSA alone always reverts**, demonstrated publicly in the **Try to Steal the Pot Attack Arena**.
2. **SLH-DSA-SHA2-128s (`0x786C617965720000000000000000000000000101`) — Decade-Proof Credit Passports:**
   - `AjoCreditSBT.sol` verifies 7,856-byte SLH-DSA-SHA2-128s attestations directly onchain to mint/upgrade non-transferable credit passports with an onchain consecutive on-time streak counter.

## Mainnet Contract Addresses & Proof Transaction Links

> **Status:** Ready for Stage 5 mainnet deployment immediately after written OKB cost approval.

| Artifact | Value / Link |
|---|---|
| X Layer Mainnet USD₮0 (verified) | `0x779Ded0c9e1022225f8E0630b35a9b54bE713736` (`USD₮0`, 6 decimals) |
| ML-DSA-65 Precompile (verified live) | `0x786C617965720000000000000000000000000100` |
| SLH-DSA-SHA2-128s Precompile (verified live) | `0x786C617965720000000000000000000000000101` |
| `PQKeyRegistry.sol` | `[FILL AFTER STAGE 5 DEPLOY]` |
| `AjoSafeCore.sol` | `[FILL AFTER STAGE 5 DEPLOY]` |
| `AjoCreditSBT.sol` | `[FILL AFTER STAGE 5 DEPLOY]` |
| Proof Tx — PQ Shield Registration | `[FILL AFTER STAGE 5 PROOF]` |
| Proof Tx — Vouch + Slot Bid + AI ML-DSA Lock | `[FILL AFTER STAGE 5 PROOF]` |
| Proof Tx — Blocked ECDSA Attack (Reverted) | `[FILL AFTER STAGE 5 PROOF]` |
| Proof Tx — Valid ML-DSA-65 Pot Claim | `[FILL AFTER STAGE 5 PROOF]` |
| Proof Tx — Finalize + SLH-DSA Credit SBT Mint | `[FILL AFTER STAGE 5 PROOF]` |
