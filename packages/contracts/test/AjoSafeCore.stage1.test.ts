import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { Signer } from "ethers";
import { AjoCreditSBT, AjoSafeCore, MockUSDT0, PQKeyRegistry } from "../typechain-types";
import {
  ACTION_CLAIM_PAYOUT,
  ACTION_LOCK_ROTATION,
  generateMLDSAKeypair,
  generateSLHDSAKeypair,
  getActiveChainId,
  installMockMLDSAPrecompile,
  PQKeypair,
  signMLDSAPayload,
  tamperFirstByte,
} from "./helpers/pqTestHelper";

describe("AjoSafeCore (Stage 1 — real ML-DSA-65 via @noble/post-quantum, local precompile mock)", function () {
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
  let outsider: Signer;

  let treasurerAddr: string;
  let treasuryAddr: string;
  let aliceAddr: string;
  let bobAddr: string;
  let charlieAddr: string;
  let outsiderAddr: string;

  let treasurerKeys: PQKeypair;
  let treasurerSlhKeys: PQKeypair;
  let aliceKeys: PQKeypair;
  let bobKeys: PQKeypair;
  let charlieKeys: PQKeypair;

  const ONE_USDT = 1_000_000n; // 1.00 USDT0 (6 decimals)
  const FAST_DEMO_DURATION = 600n; // 10-minute rounds

  async function signLockRotation(
    circleId: bigint,
    rotationOrder: string[],
    insuranceRateBps: number,
    slotAuctionFloor: bigint,
    nonce: bigint,
    expiry: bigint,
    signerKeys: PQKeypair = treasurerKeys
  ) {
    const extraDataHash = ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(
        ["address[]", "uint16", "uint256"],
        [rotationOrder, insuranceRateBps, slotAuctionFloor]
      )
    );
    const payload = {
      chainId: activeChainId,
      targetContract: await core.getAddress(),
      circleId,
      actionType: ACTION_LOCK_ROTATION,
      amount: BigInt(insuranceRateBps),
      recipient: treasurerAddr,
      extraDataHash,
      nonce,
      expiry,
    };
    return signMLDSAPayload(signerKeys, payload);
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
    const payload = {
      chainId: activeChainId,
      targetContract: await core.getAddress(),
      circleId,
      actionType: ACTION_CLAIM_PAYOUT,
      amount: netPayout,
      recipient: recipientAddr,
      extraDataHash,
      nonce,
      expiry,
    };
    return signMLDSAPayload(signerKeys, payload);
  }

  async function createAndLock3MemberDemoCircle(insuranceRateBps = 200) {
    await core
      .connect(alice)
      .createCircle(3, ONE_USDT, FAST_DEMO_DURATION, 100, 400, true);
    await core.connect(bob).joinCircle(1n);
    await core.connect(charlie).joinCircle(1n);

    const rotationOrder = [aliceAddr, bobAddr, charlieAddr];
    const slotFloor = 50_000n; // 0.05 USDT0
    const expiry = BigInt((await time.latest()) + 3600);
    const { signatureHex } = await signLockRotation(
      1n,
      rotationOrder,
      insuranceRateBps,
      slotFloor,
      100n,
      expiry
    );

    await core.lockRotation(
      1n,
      rotationOrder,
      insuranceRateBps,
      slotFloor,
      treasurerKeys.publicKeyHex,
      signatureHex,
      100n,
      expiry
    );

    return { circleId: 1n, rotationOrder, slotFloor };
  }

  beforeEach(async function () {
    await installMockMLDSAPrecompile();

    [, treasurer, treasury, alice, bob, charlie, outsider] = await ethers.getSigners();
    treasurerAddr = await treasurer.getAddress();
    treasuryAddr = await treasury.getAddress();
    aliceAddr = await alice.getAddress();
    bobAddr = await bob.getAddress();
    charlieAddr = await charlie.getAddress();
    outsiderAddr = await outsider.getAddress();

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

    // Register PQ Shield keys for members
    await registry.connect(alice).registerPQKey(aliceKeys.publicKeyHex);
    await registry.connect(bob).registerPQKey(bobKeys.publicKeyHex);
    await registry.connect(charlie).registerPQKey(charlieKeys.publicKeyHex);

    // Mint tiny test USDT0 and approve AjoSafeCore
    const coreAddr = await core.getAddress();
    for (const signer of [alice, bob, charlie, outsider]) {
      await usdt0.mint(await signer.getAddress(), 20_000_000n); // 20 USDT0
      await usdt0.connect(signer).approve(coreAddr, ethers.MaxUint256);
    }
  });

  describe("createCircle and joinCircle", function () {
    it("creates a fast demo circle (10-minute rounds) and enrolls members cleanly", async function () {
      await expect(
        core.connect(alice).createCircle(3, ONE_USDT, FAST_DEMO_DURATION, 100, 400, true)
      )
        .to.emit(core, "CircleCreated")
        .withArgs(1n, aliceAddr, 3, ONE_USDT, FAST_DEMO_DURATION, 100, 400, true);

      await expect(core.connect(bob).joinCircle(1n))
        .to.emit(core, "MemberJoined")
        .withArgs(1n, bobAddr, 1n);

      await core.connect(charlie).joinCircle(1n);

      const members = await core.getCircleMembers(1n);
      expect(members).to.deep.equal([aliceAddr, bobAddr, charlieAddr]);

      await expect(core.connect(outsider).joinCircle(1n)).to.be.revertedWithCustomError(
        core,
        "CircleFull"
      );
    });

    it("enforces hard bounds on member count, contribution caps, duration, and insurance bounds", async function () {
      await expect(
        core.connect(alice).createCircle(2, ONE_USDT, FAST_DEMO_DURATION, 100, 400, true)
      ).to.be.revertedWithCustomError(core, "InvalidMemberCount");

      await expect(
        core.connect(alice).createCircle(11, ONE_USDT, FAST_DEMO_DURATION, 100, 400, true)
      ).to.be.revertedWithCustomError(core, "InvalidMemberCount");

      await expect(
        core.connect(alice).createCircle(3, 5_000n, FAST_DEMO_DURATION, 100, 400, true)
      ).to.be.revertedWithCustomError(core, "InvalidContributionAmount");

      await expect(
        core.connect(alice).createCircle(3, 200_000_000n, FAST_DEMO_DURATION, 100, 400, true)
      ).to.be.revertedWithCustomError(core, "InvalidContributionAmount");

      await expect(
        core.connect(alice).createCircle(3, ONE_USDT, 300n, 100, 400, true)
      ).to.be.revertedWithCustomError(core, "InvalidRoundDuration");

      await expect(
        core.connect(alice).createCircle(3, ONE_USDT, FAST_DEMO_DURATION, 50, 400, true)
      ).to.be.revertedWithCustomError(core, "InvalidInsuranceBounds");

      await expect(
        core.connect(alice).createCircle(3, ONE_USDT, FAST_DEMO_DURATION, 100, 500, true)
      ).to.be.revertedWithCustomError(core, "InvalidInsuranceBounds");
    });
  });

  describe("lockRotation hard bounds & AI Treasurer ML-DSA-65 verification", function () {
    it("locks rotation with valid AI Treasurer ML-DSA-65 signature and prevents any re-lock", async function () {
      await core.connect(alice).createCircle(3, ONE_USDT, FAST_DEMO_DURATION, 100, 300, true);
      await core.connect(bob).joinCircle(1n);
      await core.connect(charlie).joinCircle(1n);

      const rotationOrder = [charlieAddr, aliceAddr, bobAddr];
      const expiry = BigInt((await time.latest()) + 3600);
      const { signatureHex } = await signLockRotation(1n, rotationOrder, 250, 100_000n, 1n, expiry);

      await expect(
        core.lockRotation(
          1n,
          rotationOrder,
          250,
          100_000n,
          treasurerKeys.publicKeyHex,
          signatureHex,
          1n,
          expiry
        )
      ).to.emit(core, "RotationLocked");

      expect(await core.getRotationOrder(1n)).to.deep.equal(rotationOrder);
      expect(await core.getScheduledRecipient(1n, 1)).to.equal(charlieAddr);

      // Rotation is permanently locked once set
      const secondSig = await signLockRotation(1n, rotationOrder, 250, 100_000n, 2n, expiry);
      await expect(
        core.lockRotation(
          1n,
          rotationOrder,
          250,
          100_000n,
          treasurerKeys.publicKeyHex,
          secondSig.signatureHex,
          2n,
          expiry
        )
      ).to.be.revertedWithCustomError(core, "RotationAlreadyLocked");
    });

    it("rejects out-of-bounds insurance rate, invalid rotation order, and forged/tampered AI signatures", async function () {
      await core.connect(alice).createCircle(3, ONE_USDT, FAST_DEMO_DURATION, 100, 300, true);
      await core.connect(bob).joinCircle(1n);
      await core.connect(charlie).joinCircle(1n);

      const rotationOrder = [aliceAddr, bobAddr, charlieAddr];
      const expiry = BigInt((await time.latest()) + 3600);

      // Insurance rate above circle max (350 > 300)
      const highRateSig = await signLockRotation(1n, rotationOrder, 350, 0n, 1n, expiry);
      await expect(
        core.lockRotation(
          1n,
          rotationOrder,
          350,
          0n,
          treasurerKeys.publicKeyHex,
          highRateSig.signatureHex,
          1n,
          expiry
        )
      ).to.be.revertedWithCustomError(core, "InvalidInsuranceRate");

      // Duplicate member in rotation order
      const dupOrder = [aliceAddr, aliceAddr, bobAddr];
      const dupSig = await signLockRotation(1n, dupOrder, 200, 0n, 2n, expiry);
      await expect(
        core.lockRotation(
          1n,
          dupOrder,
          200,
          0n,
          treasurerKeys.publicKeyHex,
          dupSig.signatureHex,
          2n,
          expiry
        )
      ).to.be.revertedWithCustomError(core, "InvalidRotationOrder");

      // Outsider in rotation order
      const badOrder = [aliceAddr, bobAddr, outsiderAddr];
      const badOrderSig = await signLockRotation(1n, badOrder, 200, 0n, 3n, expiry);
      await expect(
        core.lockRotation(
          1n,
          badOrder,
          200,
          0n,
          treasurerKeys.publicKeyHex,
          badOrderSig.signatureHex,
          3n,
          expiry
        )
      ).to.be.revertedWithCustomError(core, "InvalidRotationOrder");

      // Forged signature signed by Alice instead of AI Treasurer
      const forgedSig = await signLockRotation(1n, rotationOrder, 200, 0n, 4n, expiry, aliceKeys);
      await expect(
        core.lockRotation(
          1n,
          rotationOrder,
          200,
          0n,
          aliceKeys.publicKeyHex,
          forgedSig.signatureHex,
          4n,
          expiry
        )
      ).to.be.revertedWithCustomError(registry, "InvalidMLDSASignature");

      // Tampered AI Treasurer signature
      const validSig = await signLockRotation(1n, rotationOrder, 200, 0n, 5n, expiry);
      await expect(
        core.lockRotation(
          1n,
          rotationOrder,
          200,
          0n,
          treasurerKeys.publicKeyHex,
          tamperFirstByte(validSig.signatureHex),
          5n,
          expiry
        )
      ).to.be.revertedWithCustomError(registry, "InvalidMLDSASignature");
    });
  });

  describe("contribute and PQ-guarded claimPayout", function () {
    it("reverts ECDSA-only claim, tampered signature, wrong recipient, and replayed nonce; settles valid PQ claim", async function () {
      await createAndLock3MemberDemoCircle(200); // 2% insurance, 1% coordination fee

      // All 3 members contribute 1.00 USDT0 each for Round 1
      await core.connect(alice).contribute(1n);
      await core.connect(bob).contribute(1n);
      await core.connect(charlie).contribute(1n);

      // Verify exact contribution & insurance accounting:
      // 1,000,000 * 2% = 20,000 insurance per member => 60,000 total insurance
      // potSlice = 980,000 per member => 2,940,000 collected pot
      expect(await core.roundInsuranceCollected(1n, 1)).to.equal(60_000n);
      expect(await core.roundPotCollected(1n, 1)).to.equal(2_940_000n);

      // Coordination fee = 1% of 3,000,000 = 30,000 (75% = 22,500 protocol, 25% = 7,500 voucher pool)
      // netPayout = 2,940,000 - 30,000 = 2,910,000
      const preview = await core.previewRoundPayout(1n);
      expect(preview.grossPot).to.equal(3_000_000n);
      expect(preview.insuranceSliceTotal).to.equal(60_000n);
      expect(preview.coordinationFee).to.equal(30_000n);
      expect(preview.protocolFeeShare).to.equal(22_500n);
      expect(preview.voucherRebateShare).to.equal(7_500n);
      expect(preview.netPayout).to.equal(2_910_000n);

      const expiry = BigInt((await time.latest()) + 3600);

      // 1. Stolen ECDSA key attack: scheduled member calls claimPayout with empty PQ proof -> REVERTS
      await expect(
        core.connect(alice).claimPayout(1n, 1, "0x", "0x", 1n, expiry)
      ).to.be.revertedWithCustomError(core, "PQSignatureRequired");

      // 2. Wrong recipient (Bob tries to claim Alice's round 1 pot) -> REVERTS
      const bobSig = await signClaimPayout(1n, 1, preview.netPayout, bobAddr, 1n, expiry, bobKeys);
      await expect(
        core
          .connect(bob)
          .claimPayout(1n, 1, bobKeys.publicKeyHex, bobSig.signatureHex, 1n, expiry)
      )
        .to.be.revertedWithCustomError(core, "NotScheduledRecipient")
        .withArgs(bobAddr, aliceAddr);

      // 3. Tampered ML-DSA-65 signature -> REVERTS
      const aliceSig = await signClaimPayout(
        1n,
        1,
        preview.netPayout,
        aliceAddr,
        1n,
        expiry,
        aliceKeys
      );
      await expect(
        core
          .connect(alice)
          .claimPayout(
            1n,
            1,
            aliceKeys.publicKeyHex,
            tamperFirstByte(aliceSig.signatureHex),
            1n,
            expiry
          )
      ).to.be.revertedWithCustomError(registry, "InvalidMLDSASignature");

      // 4. Valid ML-DSA-65 claim -> SETTLES!
      const aliceBefore = await usdt0.balanceOf(aliceAddr);
      const treasuryBefore = await usdt0.balanceOf(treasuryAddr);

      await expect(
        core
          .connect(alice)
          .claimPayout(1n, 1, aliceKeys.publicKeyHex, aliceSig.signatureHex, 1n, expiry)
      )
        .to.emit(core, "PayoutClaimed")
        .withArgs(1n, 1, aliceAddr, 2_910_000n, 0n, 0n, 30_000n, 22_500n, 7_500n);

      expect((await usdt0.balanceOf(aliceAddr)) - aliceBefore).to.equal(2_910_000n);
      expect((await usdt0.balanceOf(treasuryAddr)) - treasuryBefore).to.equal(22_500n);
      expect(await core.roundClaimed(1n, 1)).to.equal(true);
      expect(await registry.usedNonces(aliceAddr, 1n)).to.equal(true);

      // 5. Replaying Alice's consumed nonce in another circle or round reverts
      await expect(
        core
          .connect(alice)
          .claimPayout(1n, 1, aliceKeys.publicKeyHex, aliceSig.signatureHex, 1n, expiry)
      ).to.be.revertedWithCustomError(core, "InvalidRound");
    });

    it("rejects nonce replay across circles when a member reuses a consumed nonce", async function () {
      await createAndLock3MemberDemoCircle(200);
      await core.connect(alice).contribute(1n);
      await core.connect(bob).contribute(1n);
      await core.connect(charlie).contribute(1n);

      const preview = await core.previewRoundPayout(1n);
      const expiry = BigInt((await time.latest()) + 3600);
      const sig1 = await signClaimPayout(1n, 1, preview.netPayout, aliceAddr, 555n, expiry, aliceKeys);
      await core
        .connect(alice)
        .claimPayout(1n, 1, aliceKeys.publicKeyHex, sig1.signatureHex, 555n, expiry);

      // Create second circle where Alice is also round 1 recipient, try reusing nonce 555
      await core.connect(alice).createCircle(3, ONE_USDT, FAST_DEMO_DURATION, 100, 400, true);
      await core.connect(bob).joinCircle(2n);
      await core.connect(charlie).joinCircle(2n);
      const rot = [aliceAddr, bobAddr, charlieAddr];
      const lockSig2 = await signLockRotation(2n, rot, 200, 0n, 200n, expiry);
      await core.lockRotation(
        2n,
        rot,
        200,
        0n,
        treasurerKeys.publicKeyHex,
        lockSig2.signatureHex,
        200n,
        expiry
      );
      await core.connect(alice).contribute(2n);
      await core.connect(bob).contribute(2n);
      await core.connect(charlie).contribute(2n);

      const sig2SameNonce = await signClaimPayout(
        2n,
        1,
        preview.netPayout,
        aliceAddr,
        555n,
        expiry,
        aliceKeys
      );
      await expect(
        core
          .connect(alice)
          .claimPayout(2n, 1, aliceKeys.publicKeyHex, sig2SameNonce.signatureHex, 555n, expiry)
      )
        .to.be.revertedWithCustomError(registry, "NonceAlreadyUsed")
        .withArgs(aliceAddr, 555n);
    });
  });

  describe("Full cycle settlement & finalizeCycle", function () {
    it("completes all 3 rounds, splits insurance surplus 50/50, and leaves zero stranded USDT0", async function () {
      await createAndLock3MemberDemoCircle(200); // 2% insurance => 60,000/round => 180,000 total pool
      const preview = await core.previewRoundPayout(1n);
      const expiry = BigInt((await time.latest()) + 7200);

      const rounds: Array<{ signer: Signer; addr: string; keys: PQKeypair; round: number }> = [
        { signer: alice, addr: aliceAddr, keys: aliceKeys, round: 1 },
        { signer: bob, addr: bobAddr, keys: bobKeys, round: 2 },
        { signer: charlie, addr: charlieAddr, keys: charlieKeys, round: 3 },
      ];

      for (const r of rounds) {
        await core.connect(alice).contribute(1n);
        await core.connect(bob).contribute(1n);
        await core.connect(charlie).contribute(1n);

        const sig = await signClaimPayout(
          1n,
          r.round,
          preview.netPayout,
          r.addr,
          BigInt(r.round),
          expiry,
          r.keys
        );
        await core
          .connect(r.signer)
          .claimPayout(1n, r.round, r.keys.publicKeyHex, sig.signatureHex, BigInt(r.round), expiry);
      }

      const aliceBefore = await usdt0.balanceOf(aliceAddr);
      const bobBefore = await usdt0.balanceOf(bobAddr);
      const charlieBefore = await usdt0.balanceOf(charlieAddr);
      const treasuryBefore = await usdt0.balanceOf(treasuryAddr);

      // Insurance pool = 180,000 -> 50% (90,000) to 3 zero-default members (30,000 each), 50% (90,000) to protocol
      // Unallocated voucher pool (Stage 1: no vouches) = 3 * 7,500 = 22,500 to protocol
      await expect(core.finalizeCycle(1n))
        .to.emit(core, "CycleFinalized")
        .withArgs(1n, 3n * 2_910_000n, 90_000n, 90_000n, 0n, 22_500n, 3n);

      expect((await usdt0.balanceOf(aliceAddr)) - aliceBefore).to.equal(30_000n);
      expect((await usdt0.balanceOf(bobAddr)) - bobBefore).to.equal(30_000n);
      expect((await usdt0.balanceOf(charlieAddr)) - charlieBefore).to.equal(30_000n);
      expect((await usdt0.balanceOf(treasuryAddr)) - treasuryBefore).to.equal(112_500n);

      // Exact conservation of funds: 0 wei stranded inside AjoSafeCore
      expect(await usdt0.balanceOf(await core.getAddress())).to.equal(0n);

      const circleInfo = await core.getCircle(1n);
      expect(circleInfo.status).to.equal(2n); // Completed
    });
  });

  describe("Security invariants: fee cap & zero admin withdraw path", function () {
    it("enforces fee cap <= 3% and exposes zero admin/owner/withdraw functions in ABI", async function () {
      expect(await core.COORDINATION_FEE_BPS()).to.equal(100n);
      expect(await core.MAX_COORDINATION_FEE_BPS()).to.equal(300n);
      expect(await core.COORDINATION_FEE_BPS()).to.be.lte(await core.MAX_COORDINATION_FEE_BPS());

      const functionNames = core.interface.fragments
        .filter((f) => f.type === "function")
        .map((f) => (f as { name: string }).name.toLowerCase());

      const forbiddenAdminTerms = [
        "withdraw",
        "sweep",
        "rescue",
        "drain",
        "owner",
        "admin",
        "settreasury",
        "setfee",
        "pause",
        "upgrade",
      ];

      for (const fn of functionNames) {
        for (const term of forbiddenAdminTerms) {
          expect(fn, `Unexpected privileged function found: ${fn}`).to.not.include(term);
        }
      }
    });
  });
});
