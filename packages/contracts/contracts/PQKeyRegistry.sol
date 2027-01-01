// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IPQKeyRegistry} from "./interfaces/IPQKeyRegistry.sol";

/**
 * @title PQKeyRegistry
 * @notice OKX Wallet Post-Quantum Pre-Upgrade Shield on X Layer mainnet (chain ID 196).
 *         Binds EVM addresses to ML-DSA-65 public key hashes and verifies ML-DSA-65 and
 *         SLH-DSA-SHA2-128s signatures directly against the X Layer verifier precompiles.
 */
contract PQKeyRegistry is IPQKeyRegistry {
    // Verified X Layer mainnet post-quantum precompiles
    address public constant override ML_DSA_65_PRECOMPILE =
        0x786C617965720000000000000000000000000100;
    address public constant override SLH_DSA_128S_PRECOMPILE =
        0x786C617965720000000000000000000000000101;

    uint256 public constant XLAYER_MAINNET_CHAIN_ID = 196;
    uint256 public constant XLAYER_TESTNET_CHAIN_ID = 1952;
    uint256 public immutable override EXPECTED_CHAIN_ID;

    // Exact FIPS 204 (ML-DSA-65) and FIPS 205 (SLH-DSA-SHA2-128s) byte lengths
    uint256 public constant ML_DSA_65_PK_LEN = 1952;
    uint256 public constant ML_DSA_65_SIG_LEN = 3309;
    uint256 public constant SLH_DSA_128S_PK_LEN = 32;
    uint256 public constant SLH_DSA_128S_SIG_LEN = 7856;

    bytes32 public constant override ACTION_ROTATE_KEY = keccak256("AJOSAFE_ROTATE_PQ_KEY");
    bytes32 public constant override ACTION_LOCK_ROTATION = keccak256("AJOSAFE_LOCK_ROTATION");
    bytes32 public constant override ACTION_CLAIM_PAYOUT = keccak256("AJOSAFE_CLAIM_PAYOUT");
    bytes32 public constant override ACTION_MINT_CREDIT_SBT = keccak256("AJOSAFE_MINT_CREDIT_SBT");

    address public immutable override aiTreasurer;
    bytes32 public override aiTreasurerMLDSAKeyHash;
    bytes32 public immutable override aiTreasurerSLHDSAKeyHash;

    mapping(address => bytes32) public override pqKeyHash;
    mapping(address => mapping(uint256 => bool)) public override usedNonces;

    event AITreasurerInitialized(
        address indexed aiTreasurer,
        bytes32 indexed mldsaKeyHash,
        bytes32 indexed slhdsaKeyHash
    );
    event PQKeyRegistered(address indexed account, bytes32 indexed keyHash);
    event PQKeyRotated(
        address indexed account,
        bytes32 indexed oldKeyHash,
        bytes32 indexed newKeyHash,
        uint256 nonce
    );
    event NonceConsumed(
        address indexed signer,
        uint256 indexed nonce,
        bytes32 indexed actionType,
        address targetContract
    );

    error ZeroAddress();
    error ZeroKeyHash();
    error UnsupportedChainId(uint256 chainId);
    error InvalidChainId(uint256 actual, uint256 expected);
    error InvalidPublicKeyLength(uint256 actual, uint256 expected);
    error InvalidSignatureLength(uint256 actual, uint256 expected);
    error KeyAlreadyRegistered(address account);
    error KeyNotRegistered(address account);
    error IdenticalKeyRotation();
    error InvalidTargetContract(address payloadTarget, address caller);
    error SignatureExpired(uint256 expiry, uint256 currentTimestamp);
    error NonceAlreadyUsed(address signer, uint256 nonce);
    error InvalidMLDSASignature();
    error InvalidSLHDSASignature();

    constructor(
        address _aiTreasurer,
        bytes32 _aiTreasurerMLDSAKeyHash,
        bytes32 _aiTreasurerSLHDSAKeyHash,
        uint256 _expectedChainId
    ) {
        if (_aiTreasurer == address(0)) revert ZeroAddress();
        if (_aiTreasurerMLDSAKeyHash == bytes32(0)) revert ZeroKeyHash();
        if (_aiTreasurerSLHDSAKeyHash == bytes32(0)) revert ZeroKeyHash();
        if (
            _expectedChainId != XLAYER_MAINNET_CHAIN_ID &&
            _expectedChainId != XLAYER_TESTNET_CHAIN_ID
        ) {
            revert UnsupportedChainId(_expectedChainId);
        }

        EXPECTED_CHAIN_ID = _expectedChainId;
        aiTreasurer = _aiTreasurer;
        aiTreasurerMLDSAKeyHash = _aiTreasurerMLDSAKeyHash;
        aiTreasurerSLHDSAKeyHash = _aiTreasurerSLHDSAKeyHash;
        pqKeyHash[_aiTreasurer] = _aiTreasurerMLDSAKeyHash;

        emit AITreasurerInitialized(
            _aiTreasurer,
            _aiTreasurerMLDSAKeyHash,
            _aiTreasurerSLHDSAKeyHash
        );
        emit PQKeyRegistered(_aiTreasurer, _aiTreasurerMLDSAKeyHash);
    }

    /**
     * @notice Binds caller's EVM address to the keccak256 hash of their 1,952-byte ML-DSA-65 public key.
     */
    function registerPQKey(bytes calldata publicKey) external {
        if (publicKey.length != ML_DSA_65_PK_LEN) {
            revert InvalidPublicKeyLength(publicKey.length, ML_DSA_65_PK_LEN);
        }
        if (pqKeyHash[msg.sender] != bytes32(0)) {
            revert KeyAlreadyRegistered(msg.sender);
        }

        bytes32 keyHash = keccak256(publicKey);
        pqKeyHash[msg.sender] = keyHash;

        emit PQKeyRegistered(msg.sender, keyHash);
    }

    /**
     * @notice Rotates caller's ML-DSA-65 public key. Requires a valid ML-DSA-65 signature
     *         from the currently registered old PQ key so a stolen ECDSA key alone cannot swap keys.
     */
    function rotatePQKey(
        bytes calldata oldPublicKey,
        bytes calldata newPublicKey,
        bytes calldata signature,
        uint256 nonce,
        uint256 expiry
    ) external {
        if (block.chainid != EXPECTED_CHAIN_ID) {
            revert InvalidChainId(block.chainid, EXPECTED_CHAIN_ID);
        }
        if (oldPublicKey.length != ML_DSA_65_PK_LEN) {
            revert InvalidPublicKeyLength(oldPublicKey.length, ML_DSA_65_PK_LEN);
        }
        if (newPublicKey.length != ML_DSA_65_PK_LEN) {
            revert InvalidPublicKeyLength(newPublicKey.length, ML_DSA_65_PK_LEN);
        }
        if (signature.length != ML_DSA_65_SIG_LEN) {
            revert InvalidSignatureLength(signature.length, ML_DSA_65_SIG_LEN);
        }

        bytes32 currentHash = pqKeyHash[msg.sender];
        if (currentHash == bytes32(0)) revert KeyNotRegistered(msg.sender);

        bytes32 newKeyHash = keccak256(newPublicKey);
        if (newKeyHash == currentHash) revert IdenticalKeyRotation();

        if (block.timestamp > expiry) revert SignatureExpired(expiry, block.timestamp);
        if (usedNonces[msg.sender][nonce]) revert NonceAlreadyUsed(msg.sender, nonce);

        PQPayload memory payload = PQPayload({
            chainId: EXPECTED_CHAIN_ID,
            targetContract: address(this),
            circleId: 0,
            actionType: ACTION_ROTATE_KEY,
            amount: 0,
            recipient: msg.sender,
            extraDataHash: newKeyHash,
            nonce: nonce,
            expiry: expiry
        });

        bytes memory message = abi.encodePacked(hashPayload(payload));
        if (!_verifyMLDSAMemory(msg.sender, oldPublicKey, signature, message)) {
            revert InvalidMLDSASignature();
        }

        usedNonces[msg.sender][nonce] = true;
        pqKeyHash[msg.sender] = newKeyHash;
        if (msg.sender == aiTreasurer) {
            aiTreasurerMLDSAKeyHash = newKeyHash;
        }

        emit NonceConsumed(msg.sender, nonce, ACTION_ROTATE_KEY, address(this));
        emit PQKeyRotated(msg.sender, currentHash, newKeyHash, nonce);
    }

    /**
     * @notice Canonical domain-separated digest for replay-protected post-quantum actions.
     */
    function hashPayload(PQPayload memory payload) public pure override returns (bytes32) {
        return
            keccak256(
                abi.encode(
                    "AJOSAFE_PQ_PAYLOAD_V1",
                    payload.chainId,
                    payload.targetContract,
                    payload.circleId,
                    payload.actionType,
                    payload.amount,
                    payload.recipient,
                    payload.extraDataHash,
                    payload.nonce,
                    payload.expiry
                )
            );
    }

    /**
     * @notice Verifies that `publicKey` matches `signer`'s registered hash and calls the
     *         X Layer ML-DSA-65 verifier precompile directly.
     */
    function verifyMLDSA(
        address signer,
        bytes calldata publicKey,
        bytes calldata signature,
        bytes calldata message
    ) public view override returns (bool) {
        return _verifyMLDSAMemory(signer, publicKey, signature, message);
    }

    /**
     * @notice Verifies a replay-protected ML-DSA-65 payload bound to `msg.sender` and consumes the nonce.
     */
    function verifyAndConsumeMLDSA(
        address signer,
        PQPayload calldata payload,
        bytes calldata publicKey,
        bytes calldata signature
    ) external override returns (bool) {
        if (block.chainid != EXPECTED_CHAIN_ID) {
            revert InvalidChainId(block.chainid, EXPECTED_CHAIN_ID);
        }
        if (payload.chainId != EXPECTED_CHAIN_ID) {
            revert InvalidChainId(payload.chainId, EXPECTED_CHAIN_ID);
        }
        if (payload.targetContract != msg.sender) {
            revert InvalidTargetContract(payload.targetContract, msg.sender);
        }
        if (block.timestamp > payload.expiry) {
            revert SignatureExpired(payload.expiry, block.timestamp);
        }
        if (usedNonces[signer][payload.nonce]) {
            revert NonceAlreadyUsed(signer, payload.nonce);
        }

        bytes memory message = abi.encodePacked(hashPayload(payload));
        if (!_verifyMLDSAMemory(signer, publicKey, signature, message)) {
            revert InvalidMLDSASignature();
        }

        usedNonces[signer][payload.nonce] = true;
        emit NonceConsumed(signer, payload.nonce, payload.actionType, msg.sender);
        return true;
    }

    /**
     * @notice Calls the X Layer SLH-DSA-SHA2-128s verifier precompile directly.
     *         Precompile input layout: publicKey (32 bytes) || message (32 bytes) || signature (7,856 bytes).
     */
    function verifySLHDSA(
        bytes calldata publicKey,
        bytes32 message,
        bytes calldata signature
    ) public view override returns (bool) {
        if (publicKey.length != SLH_DSA_128S_PK_LEN) return false;
        if (signature.length != SLH_DSA_128S_SIG_LEN) return false;

        (bool success, bytes memory result) = SLH_DSA_128S_PRECOMPILE.staticcall(
            abi.encodePacked(publicKey, message, signature)
        );
        return success && result.length == 32 && uint256(bytes32(result)) == 1;
    }

    /**
     * @notice Verifies a replay-protected SLH-DSA-SHA2-128s attestation from the AI Treasurer
     *         bound to `msg.sender` and consumes the nonce.
     */
    function verifyAndConsumeAITreasurerSLHDSA(
        PQPayload calldata payload,
        bytes calldata publicKey,
        bytes calldata signature
    ) external override returns (bool) {
        if (block.chainid != EXPECTED_CHAIN_ID) {
            revert InvalidChainId(block.chainid, EXPECTED_CHAIN_ID);
        }
        if (payload.chainId != EXPECTED_CHAIN_ID) {
            revert InvalidChainId(payload.chainId, EXPECTED_CHAIN_ID);
        }
        if (payload.targetContract != msg.sender) {
            revert InvalidTargetContract(payload.targetContract, msg.sender);
        }
        if (block.timestamp > payload.expiry) {
            revert SignatureExpired(payload.expiry, block.timestamp);
        }
        if (usedNonces[aiTreasurer][payload.nonce]) {
            revert NonceAlreadyUsed(aiTreasurer, payload.nonce);
        }
        if (publicKey.length != SLH_DSA_128S_PK_LEN) {
            revert InvalidPublicKeyLength(publicKey.length, SLH_DSA_128S_PK_LEN);
        }
        if (keccak256(publicKey) != aiTreasurerSLHDSAKeyHash) {
            revert InvalidSLHDSASignature();
        }

        bytes32 digest = hashPayload(payload);
        if (!verifySLHDSA(publicKey, digest, signature)) {
            revert InvalidSLHDSASignature();
        }

        usedNonces[aiTreasurer][payload.nonce] = true;
        emit NonceConsumed(aiTreasurer, payload.nonce, payload.actionType, msg.sender);
        return true;
    }

    function _verifyMLDSAMemory(
        address signer,
        bytes calldata publicKey,
        bytes calldata signature,
        bytes memory message
    ) internal view returns (bool) {
        if (signer == address(0)) return false;
        if (publicKey.length != ML_DSA_65_PK_LEN) return false;
        if (signature.length != ML_DSA_65_SIG_LEN) return false;
        if (message.length == 0) return false;

        bytes32 registeredHash = pqKeyHash[signer];
        if (registeredHash == bytes32(0)) return false;
        if (keccak256(publicKey) != registeredHash) return false;

        (bool success, bytes memory result) = ML_DSA_65_PRECOMPILE.staticcall(
            abi.encodePacked(publicKey, signature, message)
        );
        return success && result.length == 32 && uint256(bytes32(result)) == 1;
    }
}
