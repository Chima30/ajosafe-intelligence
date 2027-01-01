import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { PQKeyRegistry } from "../typechain-types";
import {
  ACTION_CLAIM_PAYOUT,
  ACTION_ROTATE_KEY,
  XLAYER_MAINNET_CHAIN_ID,
  XLAYER_TESTNET_CHAIN_ID,
  generateMLDSAKeypair,
  generateSLHDSAKeypair,
  getActiveChainId,
  hashPQPayload,
  installMockMLDSAPrecompile,
  PQKeypair,
  signMLDSA,
  signMLDSAPayload,
  tamperFirstByte,
} from "./helpers/pqTestHelper";

describe("PQKeyRegistry (Stage 1 — real ML-DSA-65 via @noble/post-quantum, local precompile mock)", function () {
  let registry: PQKeyRegistry;
  let activeChainId: bigint;
  let treasurerKeys: PQKeypair;
  let treasurerSlhKeys: PQKeypair;
  let aliceKeys: PQKeypair;
  let aliceNewKeys: PQKeypair;
  let treasurerAddress: string;
  let aliceAddress: string;

  beforeEach(async function () {
    await installMockMLDSAPrecompile();

    const [, treasurer, alice] = await ethers.getSigners();
    treasurerAddress = await treasurer.getAddress();
    aliceAddress = await alice.getAddress();

    treasurerKeys = generateMLDSAKeypair();
    treasurerSlhKeys = generateSLHDSAKeypair();
    aliceKeys = generateMLDSAKeypair();
    aliceNewKeys = generateMLDSAKeypair();

    activeChainId = await getActiveChainId();

    const Factory = await ethers.getContractFactory("PQKeyRegistry");
    registry = await Factory.deploy(
      treasurerAddress,
      treasurerKeys.publicKeyHash,
      treasurerSlhKeys.publicKeyHash,
      activeChainId
    );
    await registry.waitForDeployment();
  });

  describe("Initialization", function () {
    it("stores AI Treasurer ML-DSA-65 and SLH-DSA-128s public key hashes and configurable EXPECTED_CHAIN_ID", async function () {
      expect(await registry.aiTreasurer()).to.equal(treasurerAddress);
      expect(await registry.aiTreasurerMLDSAKeyHash()).to.equal(treasurerKeys.publicKeyHash);
      expect(await registry.aiTreasurerSLHDSAKeyHash()).to.equal(treasurerSlhKeys.publicKeyHash);
      expect(await registry.pqKeyHash(treasurerAddress)).to.equal(treasurerKeys.publicKeyHash);
      expect(await registry.EXPECTED_CHAIN_ID()).to.equal(activeChainId);

      // Verify both 1952 (testnet) and 196 (mainnet) are accepted at deploy time, while other chains revert
      const Factory = await ethers.getContractFactory("PQKeyRegistry");
      const testnetReg = await Factory.deploy(
        treasurerAddress,
        treasurerKeys.publicKeyHash,
        treasurerSlhKeys.publicKeyHash,
        XLAYER_TESTNET_CHAIN_ID
      );
      expect(await testnetReg.EXPECTED_CHAIN_ID()).to.equal(1952n);

      const mainnetReg = await Factory.deploy(
        treasurerAddress,
        treasurerKeys.publicKeyHash,
        treasurerSlhKeys.publicKeyHash,
        XLAYER_MAINNET_CHAIN_ID
      );
      expect(await mainnetReg.EXPECTED_CHAIN_ID()).to.equal(196n);

      await expect(
        Factory.deploy(
          treasurerAddress,
          treasurerKeys.publicKeyHash,
          treasurerSlhKeys.publicKeyHash,
          1n
        )
      ).to.be.revertedWithCustomError(registry, "UnsupportedChainId");
    });

    it("rejects zero address or zero key hashes in constructor", async function () {
      const Factory = await ethers.getContractFactory("PQKeyRegistry");
      await expect(
        Factory.deploy(
          ethers.ZeroAddress,
          treasurerKeys.publicKeyHash,
          treasurerSlhKeys.publicKeyHash,
          activeChainId
        )
      ).to.be.revertedWithCustomError(registry, "ZeroAddress");
      await expect(
        Factory.deploy(
          treasurerAddress,
          ethers.ZeroHash,
          treasurerSlhKeys.publicKeyHash,
          activeChainId
        )
      ).to.be.revertedWithCustomError(registry, "ZeroKeyHash");
      await expect(
        Factory.deploy(
          treasurerAddress,
          treasurerKeys.publicKeyHash,
          ethers.ZeroHash,
          activeChainId
        )
      ).to.be.revertedWithCustomError(registry, "ZeroKeyHash");
    });
  });

  describe("registerPQKey and verifyMLDSA", function () {
    it("registers a 1,952-byte ML-DSA-65 public key and verifies a real signature", async function () {
      const [, , alice] = await ethers.getSigners();
      await expect(registry.connect(alice).registerPQKey(aliceKeys.publicKeyHex))
        .to.emit(registry, "PQKeyRegistered")
        .withArgs(aliceAddress, aliceKeys.publicKeyHash);

      expect(await registry.pqKeyHash(aliceAddress)).to.equal(aliceKeys.publicKeyHash);

      const message = ethers.keccak256(ethers.toUtf8Bytes("AjoSafe PQ verification message"));
      const { signatureHex } = await signMLDSA(aliceKeys, message);

      expect(
        await registry.verifyMLDSA(aliceAddress, aliceKeys.publicKeyHex, signatureHex, message)
      ).to.equal(true);
    });

    it("rejects wrong public key length and duplicate registration", async function () {
      const [, , alice] = await ethers.getSigners();
      await expect(registry.connect(alice).registerPQKey("0x1234"))
        .to.be.revertedWithCustomError(registry, "InvalidPublicKeyLength")
        .withArgs(2, 1952);

      await registry.connect(alice).registerPQKey(aliceKeys.publicKeyHex);
      await expect(registry.connect(alice).registerPQKey(aliceNewKeys.publicKeyHex))
        .to.be.revertedWithCustomError(registry, "KeyAlreadyRegistered")
        .withArgs(aliceAddress);
    });

    it("returns false for tampered signature, wrong message, wrong pubkey, or unregistered address", async function () {
      const [, , alice, bob] = await ethers.getSigners();
      await registry.connect(alice).registerPQKey(aliceKeys.publicKeyHex);

      const message = ethers.keccak256(ethers.toUtf8Bytes("valid-msg"));
      const wrongMessage = ethers.keccak256(ethers.toUtf8Bytes("tampered-msg"));
      const { signatureHex } = await signMLDSA(aliceKeys, message);

      expect(
        await registry.verifyMLDSA(
          aliceAddress,
          aliceKeys.publicKeyHex,
          tamperFirstByte(signatureHex),
          message
        )
      ).to.equal(false);

      expect(
        await registry.verifyMLDSA(aliceAddress, aliceKeys.publicKeyHex, signatureHex, wrongMessage)
      ).to.equal(false);

      expect(
        await registry.verifyMLDSA(aliceAddress, aliceNewKeys.publicKeyHex, signatureHex, message)
      ).to.equal(false);

      expect(
        await registry.verifyMLDSA(await bob.getAddress(), aliceKeys.publicKeyHex, signatureHex, message)
      ).to.equal(false);
    });
  });

  describe("rotatePQKey", function () {
    it("rotates key when signed by the old ML-DSA-65 key, invalidates old key, and prevents replay", async function () {
      const [, , alice] = await ethers.getSigners();
      await registry.connect(alice).registerPQKey(aliceKeys.publicKeyHex);

      const expiry = BigInt((await time.latest()) + 3600);
      const nonce = 1n;
      const registryAddr = await registry.getAddress();

      const payload = {
        chainId: activeChainId,
        targetContract: registryAddr,
        circleId: 0n,
        actionType: ACTION_ROTATE_KEY,
        amount: 0n,
        recipient: aliceAddress,
        extraDataHash: aliceNewKeys.publicKeyHash,
        nonce,
        expiry,
      };
      expect(await registry.hashPayload(payload)).to.equal(hashPQPayload(payload));

      const { signatureHex } = await signMLDSAPayload(aliceKeys, payload);

      await expect(
        registry
          .connect(alice)
          .rotatePQKey(aliceKeys.publicKeyHex, aliceNewKeys.publicKeyHex, signatureHex, nonce, expiry)
      )
        .to.emit(registry, "PQKeyRotated")
        .withArgs(aliceAddress, aliceKeys.publicKeyHash, aliceNewKeys.publicKeyHash, nonce);

      expect(await registry.pqKeyHash(aliceAddress)).to.equal(aliceNewKeys.publicKeyHash);
      expect(await registry.usedNonces(aliceAddress, nonce)).to.equal(true);

      // Replaying the same rotation nonce must revert
      await expect(
        registry
          .connect(alice)
          .rotatePQKey(aliceNewKeys.publicKeyHex, aliceKeys.publicKeyHex, signatureHex, nonce, expiry)
      ).to.be.revertedWithCustomError(registry, "NonceAlreadyUsed");

      // Old key can no longer verify signatures; new key can
      const msg = ethers.keccak256(ethers.toUtf8Bytes("post-rotation"));
      const oldSig = await signMLDSA(aliceKeys, msg);
      const newSig = await signMLDSA(aliceNewKeys, msg);

      expect(
        await registry.verifyMLDSA(aliceAddress, aliceKeys.publicKeyHex, oldSig.signatureHex, msg)
      ).to.equal(false);
      expect(
        await registry.verifyMLDSA(aliceAddress, aliceNewKeys.publicKeyHex, newSig.signatureHex, msg)
      ).to.equal(true);
    });

    it("rejects key rotation signed by the new key instead of the old key or tampered signature", async function () {
      const [, , alice] = await ethers.getSigners();
      await registry.connect(alice).registerPQKey(aliceKeys.publicKeyHex);

      const expiry = BigInt((await time.latest()) + 3600);
      const nonce = 7n;
      const payload = {
        chainId: activeChainId,
        targetContract: await registry.getAddress(),
        circleId: 0n,
        actionType: ACTION_ROTATE_KEY,
        amount: 0n,
        recipient: aliceAddress,
        extraDataHash: aliceNewKeys.publicKeyHash,
        nonce,
        expiry,
      };

      // Attacker signs with new key (does not own old key)
      const attackerSig = await signMLDSAPayload(aliceNewKeys, payload);
      await expect(
        registry
          .connect(alice)
          .rotatePQKey(
            aliceKeys.publicKeyHex,
            aliceNewKeys.publicKeyHex,
            attackerSig.signatureHex,
            nonce,
            expiry
          )
      ).to.be.revertedWithCustomError(registry, "InvalidMLDSASignature");

      // Expired signature reverts
      const expired = BigInt((await time.latest()) - 10);
      const expiredPayload = { ...payload, expiry: expired };
      const expiredSig = await signMLDSAPayload(aliceKeys, expiredPayload);
      await expect(
        registry
          .connect(alice)
          .rotatePQKey(
            aliceKeys.publicKeyHex,
            aliceNewKeys.publicKeyHex,
            expiredSig.signatureHex,
            nonce,
            expired
          )
      ).to.be.revertedWithCustomError(registry, "SignatureExpired");
    });

    it("updates aiTreasurerMLDSAKeyHash when the AI Treasurer rotates its key", async function () {
      const [, treasurer] = await ethers.getSigners();
      const newTreasurerKeys = generateMLDSAKeypair();
      const expiry = BigInt((await time.latest()) + 3600);
      const nonce = 99n;

      const payload = {
        chainId: activeChainId,
        targetContract: await registry.getAddress(),
        circleId: 0n,
        actionType: ACTION_ROTATE_KEY,
        amount: 0n,
        recipient: treasurerAddress,
        extraDataHash: newTreasurerKeys.publicKeyHash,
        nonce,
        expiry,
      };
      const { signatureHex } = await signMLDSAPayload(treasurerKeys, payload);

      await registry
        .connect(treasurer)
        .rotatePQKey(
          treasurerKeys.publicKeyHex,
          newTreasurerKeys.publicKeyHex,
          signatureHex,
          nonce,
          expiry
        );

      expect(await registry.aiTreasurerMLDSAKeyHash()).to.equal(newTreasurerKeys.publicKeyHash);
    });
  });

  describe("verifyAndConsumeMLDSA replay and domain protection", function () {
    it("enforces targetContract == msg.sender, active chainId (1952 or 196), expiry, and one-time nonce consumption", async function () {
      const [, , alice, caller] = await ethers.getSigners();
      await registry.connect(alice).registerPQKey(aliceKeys.publicKeyHex);

      const callerAddr = await caller.getAddress();
      const expiry = BigInt((await time.latest()) + 3600);
      const payload = {
        chainId: activeChainId,
        targetContract: callerAddr,
        circleId: 1n,
        actionType: ACTION_CLAIM_PAYOUT,
        amount: 1_000_000n,
        recipient: aliceAddress,
        extraDataHash: ethers.keccak256(ethers.toUtf8Bytes("round-1")),
        nonce: 42n,
        expiry,
      };
      const { signatureHex } = await signMLDSAPayload(aliceKeys, payload);

      // Wrong caller cannot consume payload bound to callerAddr
      await expect(
        registry
          .connect(alice)
          .verifyAndConsumeMLDSA(aliceAddress, payload, aliceKeys.publicKeyHex, signatureHex)
      ).to.be.revertedWithCustomError(registry, "InvalidTargetContract");

      // Cross-chain replay (e.g. signing for 196 while deployed on 1952 or vice versa) reverts
      const otherChainId = activeChainId === 1952n ? 196n : 1952n;
      const wrongChainPayload = { ...payload, chainId: otherChainId };
      await expect(
        registry
          .connect(caller)
          .verifyAndConsumeMLDSA(aliceAddress, wrongChainPayload, aliceKeys.publicKeyHex, signatureHex)
      ).to.be.revertedWithCustomError(registry, "InvalidChainId");

      // Valid consumption succeeds once
      await expect(
        registry
          .connect(caller)
          .verifyAndConsumeMLDSA(aliceAddress, payload, aliceKeys.publicKeyHex, signatureHex)
      )
        .to.emit(registry, "NonceConsumed")
        .withArgs(aliceAddress, 42n, ACTION_CLAIM_PAYOUT, callerAddr);

      // Replay reverts
      await expect(
        registry
          .connect(caller)
          .verifyAndConsumeMLDSA(aliceAddress, payload, aliceKeys.publicKeyHex, signatureHex)
      ).to.be.revertedWithCustomError(registry, "NonceAlreadyUsed");
    });
  });
});
