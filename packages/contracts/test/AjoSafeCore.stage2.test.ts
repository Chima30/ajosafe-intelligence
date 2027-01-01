import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { Signer } from "ethers";
import { AjoCreditSBT, AjoSafeCore, MockUSDT0, PQKeyRegistry } from "../typechain-types";
import {
  ACTION_CLAIM_PAYOUT,
  ACTION_LOCK_ROTATION,
  ACTION_MINT_CREDIT_SBT,
  generateMLDSAKeypair,
  generateSLHDSAKeypair,
  getActiveChainId,
  installAllMockPrecompiles,
  PQKeypair,
  signMLDSAPayload,
  signSLHDSAPayload,
  tamperFirstByte,
} from "./helpers/pqTestHelper";

describe("Stage 2 — AjoCreditSBT (SLH-DSA), Vouching, Slot Auction, and Default Resolution", function () {
  let usdt0: MockUSDT0;
  let registry: PQKeyRegistry;
  let creditSBT: AjoCreditSBT;
  let core: AjoSafeCore;
  let activeChainId: bigint;

  let treasurer: Signer;
  let treasury: Signer;
  let alice: Signer;
  let bob: Signer;
  let charlie: Signer;
  let dave: Signer;

  let treasurerAddr: string;
  let treasuryAddr: string;
  let aliceAddr: string;
  let bobAddr: string;
  let charlieAddr: string;
  let daveAddr: string;

  let treasurerKeys: PQKeypair;
  let treasurerSlhKeys: PQKeypair;
  let aliceKeys: PQKeypair;
  let bobKeys: PQKeypair;
  let charlieKeys: PQKeypair;

  const ONE_USDT = 1_000_000n;
  const FAST_DEMO_DURATION = 600n;

  async function signLockRotation(
    circleId: bigint,
    rotationOrder: string[],
    insuranceRateBps: number,
    slotAuctionFloor: bigint,
    nonce: bigint,
    expiry: bigint
  ) {
    const extraDataHash = ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(
        ["address[]", "uint16", "uint256"],
        [rotationOrder, insuranceRateBps, slotAuctionFloor]
      )
    );
    return signMLDSAPayload(treasurerKeys, {
      chainId: activeChainId,
      targetContract: await core.getAddress(),
      circleId,
      actionType: ACTION_LOCK_ROTATION,
      amount: BigInt(insuranceRateBps),
      recipient: treasurerAddr,
      extraDataHash,
      nonce,
      expiry,
    });
  }

  async function signClaimPayout(
    circleId: bigint,
    round: number,
    netPayout: bigint,
    recipientAddr: string,
    nonce: bigint,
    expiry: bigint,
    signerKeys: PQKeypair
  ) {
    const extraDataHash = ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(["uint8"], [round])
    );
    return signMLDSAPayload(signerKeys, {
      chainId: activeChainId,
      targetContract: await core.getAddress(),
      circleId,
      actionType: ACTION_CLAIM_PAYOUT,
      amount: netPayout,
      recipient: recipientAddr,
      extraDataHash,
      nonce,
      expiry,
    });
  }

  async function signCreditAttestation(
    memberAddr: string,
    circleId: bigint,
    cyclesCompleted: number,
    totalUsdtSettled: bigint,
    onTimeRatioBps: number,
    tier: number,
    nonce: bigint,
    expiry: bigint,
    slhKeys: PQKeypair = treasurerSlhKeys
  ) {
    const extraDataHash = ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint32", "uint256", "uint16", "uint8"],
        [cyclesCompleted, totalUsdtSettled, onTimeRatioBps, tier]
      )
    );
    return signSLHDSAPayload(slhKeys, {
      chainId: activeChainId,
      targetContract: await creditSBT.getAddress(),
      circleId,
      actionType: ACTION_MINT_CREDIT_SBT,
      amount: totalUsdtSettled,
      recipient: memberAddr,
      extraDataHash,
      nonce,
      expiry,
    });
  }

  beforeEach(async function () {
    await installAllMockPrecompiles();

    [, treasurer, treasury, alice, bob, charlie, dave] = await ethers.getSigners();
    treasurerAddr = await treasurer.getAddress();
    treasuryAddr = await treasury.getAddress();
    aliceAddr = await alice.getAddress();
    bobAddr = await bob.getAddress();
    charlieAddr = await charlie.getAddress();
    daveAddr = await dave.getAddress();

    treasurerKeys = generateMLDSAKeypair();
    treasurerSlhKeys = generateSLHDSAKeypair();
    aliceKeys = generateMLDSAKeypair();
    bobKeys = generateMLDSAKeypair();
    charlieKeys = generateMLDSAKeypair();

    const UsdtFactory = await ethers.getContractFactory("MockUSDT0");
    usdt0 = await UsdtFactory.deploy();
    await usdt0.waitForDeployment();

    activeChainId = await getActiveChainId();

    const RegistryFactory = await ethers.getContractFactory("PQKeyRegistry");
    registry = await RegistryFactory.deploy(
      treasurerAddr,
      treasurerKeys.publicKeyHash,
      treasurerSlhKeys.publicKeyHash,
      activeChainId
    );
    await registry.waitForDeployment();

    const SbtFactory = await ethers.getContractFactory("AjoCreditSBT");
    creditSBT = await SbtFactory.deploy(await registry.getAddress());
    await creditSBT.waitForDeployment();

    const CoreFactory = await ethers.getContractFactory("AjoSafeCore");
    core = await CoreFactory.deploy(
      await usdt0.getAddress(),
      await registry.getAddress(),
      await creditSBT.getAddress(),
      treasuryAddr
    );
    await core.waitForDeployment();
    await creditSBT.bindCore(await core.getAddress());

    await registry.connect(alice).registerPQKey(aliceKeys.publicKeyHex);
    await registry.connect(bob).registerPQKey(bobKeys.publicKeyHex);
    await registry.connect(charlie).registerPQKey(charlieKeys.publicKeyHex);

    const coreAddr = await core.getAddress();
    for (const signer of [alice, bob, charlie, dave]) {
      await usdt0.mint(await signer.getAddress(), 20_000_000n);
      await usdt0.connect(signer).approve(coreAddr, ethers.MaxUint256);
    }
  });

  describe("Vouching & Voucher Fee Rebates", function () {
    it("enforces 15%–20% pledge bounds, escrows voucher pledge until finalize, and pays 25% invitee fee rebate when clean", async function () {
      await core.connect(alice).createCircle(3, ONE_USDT, FAST_DEMO_DURATION, 100, 400, true);

      // Pledge outside 15%–20% reverts
      await expect(
        core.connect(alice).createVouchInvite(1n, charlieAddr, 1000, 1)
      ).to.be.revertedWithCustomError(core, "InvalidVouchPledge");
      await expect(
        core.connect(alice).createVouchInvite(1n, charlieAddr, 2500, 1)
      ).to.be.revertedWithCustomError(core, "InvalidVouchPledge");

      // Alice creates a 20% vouch invite for Charlie
      await expect(core.connect(alice).createVouchInvite(1n, charlieAddr, 2000, 1))
        .to.emit(core, "VouchInviteCreated")
        .withArgs(1n, aliceAddr, charlieAddr, 2000, 1);

      await core.connect(bob).joinCircle(1n);
      await expect(core.connect(charlie).joinCircleWithVouch(1n, aliceAddr))
        .to.emit(core, "MemberJoinedWithVouch")
        .withArgs(1n, charlieAddr, aliceAddr, 2000, 2n);

      const rotationOrder = [aliceAddr, bobAddr, charlieAddr];
      const expiry = BigInt((await time.latest()) + 7200);
      const lockSig = await signLockRotation(1n, rotationOrder, 200, 0n, 1n, expiry);
      await core.lockRotation(
        1n,
        rotationOrder,
        200,
        0n,
        treasurerKeys.publicKeyHex,
        lockSig.signatureHex,
        1n,
        expiry
      );

      const preview = await core.previewRoundPayout(1n);
      // netPayout = 2,910,000. Alice pledged 20% => 582,000 held in voucherEscrow, 2,328,000 transferred now
      const expectedEscrow = (preview.netPayout * 2000n) / 10_000n;
      const expectedImmediate = preview.netPayout - expectedEscrow;

      // Round 1 (Alice claims)
      await core.connect(alice).contribute(1n);
      await core.connect(bob).contribute(1n);
      await core.connect(charlie).contribute(1n);
      const sig1 = await signClaimPayout(1n, 1, preview.netPayout, aliceAddr, 1n, expiry, aliceKeys);
      const aliceBalBeforeR1 = await usdt0.balanceOf(aliceAddr);
      await core
        .connect(alice)
        .claimPayout(1n, 1, aliceKeys.publicKeyHex, sig1.signatureHex, 1n, expiry);
      expect((await usdt0.balanceOf(aliceAddr)) - aliceBalBeforeR1).to.equal(expectedImmediate);
      expect(await core.voucherEscrow(1n, aliceAddr)).to.equal(expectedEscrow);

      // Rounds 2 & 3 finish clean
      for (const [round, signer, addr, keys] of [
        [2, bob, bobAddr, bobKeys],
        [3, charlie, charlieAddr, charlieKeys],
      ] as const) {
        await core.connect(alice).contribute(1n);
        await core.connect(bob).contribute(1n);
        await core.connect(charlie).contribute(1n);
        const sig = await signClaimPayout(
          1n,
          round,
          preview.netPayout,
          addr,
          BigInt(round),
          expiry,
          keys
        );
        await core
          .connect(signer)
          .claimPayout(1n, round, keys.publicKeyHex, sig.signatureHex, BigInt(round), expiry);
      }

      // Finalize releases Alice's full 582,000 escrow + 7,500 voucher fee rebate (25% of Charlie's fees) + 30,000 insurance surplus
      const aliceBeforeFin = await usdt0.balanceOf(aliceAddr);
      await expect(core.finalizeCycle(1n))
        .to.emit(core, "VoucherEscrowReleased")
        .withArgs(1n, aliceAddr, expectedEscrow)
        .and.to.emit(core, "VoucherRebatePaid")
        .withArgs(1n, aliceAddr, charlieAddr, 7_500n);

      expect((await usdt0.balanceOf(aliceAddr)) - aliceBeforeFin).to.equal(
        expectedEscrow + 7_500n + 30_000n
      );
      expect(await usdt0.balanceOf(await core.getAddress())).to.equal(0n);

      // Verify onchain streak counter recorded 3 consecutive on-time rounds for every member
      const [aliceStreak, aliceBest] = await creditSBT.getOnTimeStreak(aliceAddr);
      expect(aliceStreak).to.equal(3n);
      expect(aliceBest).to.equal(3n);
    });
  });

  describe("Slot Auction (bidSlot & pro-rata later-slot split)", function () {
    it("splits winning bid 10% protocol / 90% pro-rata to later slots and refunds losing bids", async function () {
      await core.connect(alice).createCircle(3, ONE_USDT, FAST_DEMO_DURATION, 100, 400, true);
      await core.connect(bob).joinCircle(1n);
      await core.connect(charlie).joinCircle(1n);

      // Bob bids 200,000 (0.20 USDT0) for Slot 1; Charlie bids 40,000 (below 50,000 floor) for Slot 1
      await expect(core.connect(bob).bidSlot(1n, 1, 200_000n))
        .to.emit(core, "SlotBidPlaced")
        .withArgs(1n, bobAddr, 1, 200_000n);
      await core.connect(charlie).bidSlot(1n, 1, 40_000n);

      const aliceBefore = await usdt0.balanceOf(aliceAddr);
      const charlieBefore = await usdt0.balanceOf(charlieAddr);
      const treasuryBefore = await usdt0.balanceOf(treasuryAddr);

      // AI Treasurer assigns Bob to Slot 1, Alice to Slot 2, Charlie to Slot 3; slotAuctionFloor = 50,000
      const rotationOrder = [bobAddr, aliceAddr, charlieAddr];
      const expiry = BigInt((await time.latest()) + 3600);
      const lockSig = await signLockRotation(1n, rotationOrder, 200, 50_000n, 10n, expiry);

      // Winning bid = 200,000 => 10% (20,000) to protocol, 90% (180,000) split equally to Slot 2 (Alice 90,000) & Slot 3 (Charlie 90,000)
      // Losing bid = 40,000 refunded in full to Charlie
      await expect(
        core.lockRotation(
          1n,
          rotationOrder,
          200,
          50_000n,
          treasurerKeys.publicKeyHex,
          lockSig.signatureHex,
          10n,
          expiry
        )
      )
        .to.emit(core, "SlotAuctionSettled")
        .withArgs(1n, bobAddr, 1, 200_000n, 20_000n, 180_000n)
        .and.to.emit(core, "SlotBidRefunded")
        .withArgs(1n, charlieAddr, 40_000n);

      expect((await usdt0.balanceOf(treasuryAddr)) - treasuryBefore).to.equal(20_000n);
      expect((await usdt0.balanceOf(aliceAddr)) - aliceBefore).to.equal(90_000n);
      expect((await usdt0.balanceOf(charlieAddr)) - charlieBefore).to.equal(90_000n + 40_000n);
      expect(await usdt0.balanceOf(await core.getAddress())).to.equal(0n);
    });
  });

  describe("Default Resolution (voucher first-loss -> insurance pool -> defaulter docked)", function () {
    it("slashes voucher escrowed stake first, completes pot from insurance pool, docks defaulter payout, and resets streak", async function () {
      await core.connect(alice).createCircle(3, ONE_USDT, FAST_DEMO_DURATION, 400, 400, true); // 4% insurance so pool has buffer
      await core.connect(alice).createVouchInvite(1n, charlieAddr, 2000, 1); // 20% pledge
      await core.connect(bob).joinCircle(1n);
      await core.connect(charlie).joinCircleWithVouch(1n, aliceAddr);

      const rotationOrder = [aliceAddr, bobAddr, charlieAddr];
      const expiry = BigInt((await time.latest()) + 7200);
      const lockSig = await signLockRotation(1n, rotationOrder, 400, 0n, 1n, expiry);
      await core.lockRotation(
        1n,
        rotationOrder,
        400,
        0n,
        treasurerKeys.publicKeyHex,
        lockSig.signatureHex,
        1n,
        expiry
      );

      // Round 1: all 3 contribute on time, Alice claims (20% held in voucherEscrow = 570,000)
      // per-member contribution = 1,000,000; 4% insurance = 40,000; potSlice = 960,000
      // grossPot = 3,000,000; roundPot = 2,880,000; fee = 30,000; netPayout = 2,850,000
      // Alice's 20% escrow = 570,000
      const preview = await core.previewRoundPayout(1n);
      expect(preview.netPayout).to.equal(2_850_000n);

      await core.connect(alice).contribute(1n);
      await core.connect(bob).contribute(1n);
      await core.connect(charlie).contribute(1n);
      const sig1 = await signClaimPayout(1n, 1, preview.netPayout, aliceAddr, 1n, expiry, aliceKeys);
      await core
        .connect(alice)
        .claimPayout(1n, 1, aliceKeys.publicKeyHex, sig1.signatureHex, 1n, expiry);

      expect(await core.voucherEscrow(1n, aliceAddr)).to.equal(570_000n);
      expect((await creditSBT.getOnTimeStreak(charlieAddr))[0]).to.equal(1n);

      // Round 2: Alice & Bob contribute, Charlie MISSES Round 2!
      await core.connect(alice).contribute(1n);
      await core.connect(bob).contribute(1n);

      // Cannot resolve before round deadline passes
      await expect(core.resolveDefault(1n, charlieAddr)).to.be.revertedWithCustomError(
        core,
        "RoundDeadlineNotPassed"
      );

      // Advance past 10-minute deadline
      await time.increase(601);

      // Needed potSlice = 960,000
      // Voucher liquid escrow covers first 570,000 (100% of Alice's 20% pledge!)
      // Remaining shortfall = 390,000; insurancePool has 120,000 (R1) + 80,000 (R2) = 200,000 -> insurance covers 200,000
      // Defaulter (Charlie) gets docked 1,000,000 from Round 3 payout!
      await expect(core.resolveDefault(1n, charlieAddr))
        .to.emit(core, "DefaultResolved")
        .withArgs(1n, 2, charlieAddr, aliceAddr, 570_000n, 0n, 200_000n, ONE_USDT);

      expect(await core.voucherEscrow(1n, aliceAddr)).to.equal(0n);
      expect(await core.memberPayoutDock(1n, charlieAddr)).to.equal(ONE_USDT);
      expect(await core.memberDefaultCount(1n, charlieAddr)).to.equal(1n);
      // Charlie's streak reset to 0
      expect((await creditSBT.getOnTimeStreak(charlieAddr))[0]).to.equal(0n);

      // Round 2 can now be claimed by Bob (pot = 960,000*2 + 570,000 + 200,000 = 2,690,000; minus 30,000 fee = 2,660,000)
      const bobR2Net = 2_690_000n - 30_000n;
      const sig2 = await signClaimPayout(1n, 2, bobR2Net, bobAddr, 2n, expiry, bobKeys);
      const bobBefore = await usdt0.balanceOf(bobAddr);
      await core.connect(bob).claimPayout(1n, 2, bobKeys.publicKeyHex, sig2.signatureHex, 2n, expiry);
      expect((await usdt0.balanceOf(bobAddr)) - bobBefore).to.equal(bobR2Net);

      // Round 3: All 3 contribute, Charlie claims Round 3 -> 1,000,000 is docked automatically into insurancePool!
      await core.connect(alice).contribute(1n);
      await core.connect(bob).contribute(1n);
      await core.connect(charlie).contribute(1n);

      const sig3 = await signClaimPayout(1n, 3, preview.netPayout, charlieAddr, 3n, expiry, charlieKeys);
      const charlieBefore = await usdt0.balanceOf(charlieAddr);
      await core
        .connect(charlie)
        .claimPayout(1n, 3, charlieKeys.publicKeyHex, sig3.signatureHex, 3n, expiry);

      // Charlie receives netPayout (2,850,000) - docked (1,000,000) = 1,850,000
      expect((await usdt0.balanceOf(charlieAddr)) - charlieBefore).to.equal(1_850_000n);
      expect(await core.memberPayoutDock(1n, charlieAddr)).to.equal(0n);

      // Finalize: Alice and Bob (2 zero-default members) split 50% of insurance pool (120,000 + 1,000,000 = 1,120,000)
      // Charlie gets 0% of insurance surplus; Alice gets NO voucher rebate because Charlie defaulted
      const charlieBeforeFin = await usdt0.balanceOf(charlieAddr);
      const aliceBeforeFin = await usdt0.balanceOf(aliceAddr);
      await core.finalizeCycle(1n);

      expect((await usdt0.balanceOf(charlieAddr)) - charlieBeforeFin).to.equal(0n);
      expect((await usdt0.balanceOf(aliceAddr)) - aliceBeforeFin).to.equal(280_000n); // 50% of 1,120,000 / 2
      expect(await usdt0.balanceOf(await core.getAddress())).to.equal(0n);
    });
  });

  describe("AjoCreditSBT (SLH-DSA-SHA2-128s Soulbound Credit Passport)", function () {
    it("mints and upgrades with valid SLH-DSA attestation, rejects tampered/replayed/forged proofs, and blocks all transfers", async function () {
      const expiry = BigInt((await time.latest()) + 3600);

      // Initially tier 0
      expect(await creditSBT.getCreditTier(aliceAddr)).to.equal(0n);

      // 1. Tampered SLH-DSA signature reverts
      const validAttestation = await signCreditAttestation(
        aliceAddr,
        1n,
        1,
        3_000_000n,
        10_000,
        2, // Silver
        1n,
        expiry
      );
      await expect(
        creditSBT.mintOrUpgradePassport(
          aliceAddr,
          1n,
          1,
          3_000_000n,
          10_000,
          2,
          treasurerSlhKeys.publicKeyHex,
          tamperFirstByte(validAttestation.signatureHex),
          1n,
          expiry
        )
      ).to.be.revertedWithCustomError(registry, "InvalidSLHDSASignature");

      // 2. Wrong SLH-DSA key (attacker keypair) reverts
      const rogueSlh = generateSLHDSAKeypair();
      const rogueAttest = await signCreditAttestation(
        aliceAddr,
        1n,
        1,
        3_000_000n,
        10_000,
        2,
        1n,
        expiry,
        rogueSlh
      );
      await expect(
        creditSBT.mintOrUpgradePassport(
          aliceAddr,
          1n,
          1,
          3_000_000n,
          10_000,
          2,
          rogueSlh.publicKeyHex,
          rogueAttest.signatureHex,
          1n,
          expiry
        )
      ).to.be.revertedWithCustomError(registry, "InvalidSLHDSASignature");

      // 3. Valid SLH-DSA-SHA2-128s attestation mints Soulbound Passport #1
      await expect(
        creditSBT.mintOrUpgradePassport(
          aliceAddr,
          1n,
          1,
          3_000_000n,
          10_000,
          2,
          treasurerSlhKeys.publicKeyHex,
          validAttestation.signatureHex,
          1n,
          expiry
        )
      )
        .to.emit(creditSBT, "CreditPassportMinted")
        .withArgs(aliceAddr, 1n, 1n, 2, 1, 3_000_000n, 10_000, validAttestation.digest);

      expect(await creditSBT.ownerOf(1n)).to.equal(aliceAddr);
      expect(await creditSBT.getCreditTier(aliceAddr)).to.equal(2n);

      // Verify onchain tokenURI decodes cleanly as JSON
      const uri = await creditSBT.tokenURI(1n);
      expect(uri.startsWith("data:application/json;base64,")).to.equal(true);
      const decoded = JSON.parse(
        Buffer.from(uri.replace("data:application/json;base64,", ""), "base64").toString("utf8")
      );
      expect(decoded.name).to.equal("AjoSafe Credit Passport #1");
      expect(decoded.attributes.find((a: { trait_type: string }) => a.trait_type === "Tier").value).to.equal("Silver");

      // 4. Replayed nonce reverts
      await expect(
        creditSBT.mintOrUpgradePassport(
          aliceAddr,
          1n,
          1,
          3_000_000n,
          10_000,
          2,
          treasurerSlhKeys.publicKeyHex,
          validAttestation.signatureHex,
          1n,
          expiry
        )
      ).to.be.revertedWithCustomError(registry, "NonceAlreadyUsed");

      // 5. Soulbound enforcement: transferFrom, safeTransferFrom, approve, setApprovalForAll all revert
      await expect(
        creditSBT.connect(alice).transferFrom(aliceAddr, bobAddr, 1n)
      ).to.be.revertedWithCustomError(creditSBT, "SoulboundNonTransferable");

      await expect(
        creditSBT.connect(alice)["safeTransferFrom(address,address,uint256)"](aliceAddr, bobAddr, 1n)
      ).to.be.revertedWithCustomError(creditSBT, "SoulboundNonTransferable");

      await expect(
        creditSBT.connect(alice).approve(bobAddr, 1n)
      ).to.be.revertedWithCustomError(creditSBT, "SoulboundNonTransferable");

      await expect(
        creditSBT.connect(alice).setApprovalForAll(bobAddr, true)
      ).to.be.revertedWithCustomError(creditSBT, "SoulboundNonTransferable");

      // 6. Upgrade existing passport with a fresh SLH-DSA attestation (same tokenId #1, upgraded to Tier 3 Gold)
      const upgradeAttest = await signCreditAttestation(
        aliceAddr,
        2n,
        2,
        6_000_000n,
        10_000,
        3,
        2n,
        expiry
      );
      await expect(
        creditSBT.mintOrUpgradePassport(
          aliceAddr,
          2n,
          2,
          6_000_000n,
          10_000,
          3,
          treasurerSlhKeys.publicKeyHex,
          upgradeAttest.signatureHex,
          2n,
          expiry
        )
      ).to.emit(creditSBT, "CreditPassportUpgraded");

      expect(await creditSBT.getCreditTier(aliceAddr)).to.equal(3n);
      expect(await creditSBT.balanceOf(aliceAddr)).to.equal(1n);
    });
  });
});
