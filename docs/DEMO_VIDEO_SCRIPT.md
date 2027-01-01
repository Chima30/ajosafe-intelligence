# AjoSafe Intelligence — Demo Video Script (2:45)

**Target length:** 2 minutes 45 seconds  
**Format:** Screen recording + voiceover (no fluff, live X Layer mainnet proof first)

---

### [0:00 – 0:25] Hook & The Problem (Landing Page `/`)
**On screen:** Open AjoSafe Intelligence landing page on X Layer Mainnet (Chain ID 196). Highlight the headline and verified contract panel.  
**Voiceover:**  
"Across emerging markets, rotating savings groups—ajo and esusu—move billions every year. But one rogue organizer can swap the payout order or disappear with the pot, one stolen wallet key can drain a member's payout, and savers finish with zero credit history. AjoSafe Intelligence fixes all three on X Layer mainnet using post-quantum cryptography."

### [0:25 – 0:55] Live Stolen-Key Attack Fails (`/arena`)
**On screen:** Open **Try to Steal the Pot (`/arena`)**. Click **"Attempt ECDSA-Only Pot Steal"** against the isolated demo circle. Wallet signs with ECDSA alone -> transaction reverts on X Layer -> click the **OKLink Explorer link** showing `Status: Fail / Reverted`.  
**Voiceover:**  
"Watch what happens when an attacker steals a member's ECDSA private key and tries to claim the pot without a post-quantum signature. On X Layer mainnet, `AjoSafeCore.claimPayout` immediately reverts—zero funds move. Anyone can test this live in our public Attack Arena."

### [0:55 – 1:25] PQ Shield & AI Treasurer Risk Math (`/shield` -> `/circles/1`)
**On screen:** Show **PQ Shield (`/shield`)** with the registered 1,952-byte ML-DSA-65 key hash and encrypted `.pqkey.json` flow. Switch to the **Circle Dashboard (`/circles/1`)** and click **"Run Live Risk Breakdown"**. Point to the exact 40/25/20/15 table (SBT 40%, Vouch 25%, Maturity 20%, Liquidity 15%), recommended insurance rate (1%–4%), and rotation order.  
**Voiceover:**  
"Each member registers an ML-DSA-65 key hash in `PQKeyRegistry`—keeping their private key in an encrypted local keyfile. When a circle fills, our deterministic AI Treasurer reads live X Layer balances, tx counts, vouches, and Credit SBT history—no LLM black box—and signs the locked rotation order and insurance rate with ML-DSA-65. Once locked onchain, nobody can tamper with the payout order."

### [1:25 – 2:00] Valid ML-DSA-65 Payout Settles (`/circles/1` -> OKLink)
**On screen:** Click **"Claim Pot with ML-DSA-65 Proof"**. Browser signs the replay-protected payload (chain 196, contract, circle, amount, recipient, nonce, expiry) -> wallet confirms -> show green confirmation and open the **OKLink tx link** showing USD₮0 transferred to the scheduled member and 1% coordination fee split.  
**Voiceover:**  
"Now the legitimate member claims the exact same round with their ML-DSA-65 proof. `PQKeyRegistry` calls X Layer's ML-DSA-65 precompile at `0x786C...0100` directly, consumes the one-time nonce, and releases the USD₮0 pot—while holding any active voucher pledge in escrow until the cycle completes."

### [2:00 – 2:35] SLH-DSA Credit Passport & Proof Card (`/passport`)
**On screen:** Open **Credit Passport (`/passport`)** showing Tier, cycles completed, USD₮0 settled, on-time ratio, consecutive streak counter, and the **SLH-DSA-SHA2-128s attestation hash**. Scroll to the **Shareable Proof Card**, toggle between *Cycle Complete* and *Zero-Default Streak*, and show the OKLink explorer link.  
**Voiceover:**  
"When the cycle finishes, unused insurance splits 50/50 with zero-default savers, clean vouchers earn their 25% fee rebate, and the AI Treasurer signs a stateless hash-based SLH-DSA-SHA2-128s attestation verified by precompile `0x786C...0101` to mint a non-transferable Credit Passport. External lenders can query `getCreditTier(address)` directly onchain."

### [2:35 – 2:45] Closing
**On screen:** Return to Landing Page showing verified contract addresses and GitHub repo.  
**Voiceover:**  
"Zero admin withdraw paths. Real ML-DSA-65 and SLH-DSA precompile verification on X Layer mainnet. That's AjoSafe Intelligence."
