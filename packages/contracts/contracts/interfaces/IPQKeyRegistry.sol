// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IPQKeyRegistry {
    struct PQPayload {
        uint256 chainId;
        address targetContract;
        uint256 circleId;
        bytes32 actionType;
        uint256 amount;
        address recipient;
        bytes32 extraDataHash;
        uint256 nonce;
        uint256 expiry;
    }

    function EXPECTED_CHAIN_ID() external view returns (uint256);
    function ML_DSA_65_PRECOMPILE() external view returns (address);
    function SLH_DSA_128S_PRECOMPILE() external view returns (address);

    function ACTION_ROTATE_KEY() external view returns (bytes32);
    function ACTION_LOCK_ROTATION() external view returns (bytes32);
    function ACTION_CLAIM_PAYOUT() external view returns (bytes32);
    function ACTION_MINT_CREDIT_SBT() external view returns (bytes32);

    function aiTreasurer() external view returns (address);
    function aiTreasurerMLDSAKeyHash() external view returns (bytes32);
    function aiTreasurerSLHDSAKeyHash() external view returns (bytes32);
    function pqKeyHash(address account) external view returns (bytes32);
    function usedNonces(address signer, uint256 nonce) external view returns (bool);

    function hashPayload(PQPayload memory payload) external pure returns (bytes32);

    function verifyMLDSA(
        address signer,
        bytes calldata publicKey,
        bytes calldata signature,
        bytes calldata message
    ) external view returns (bool);

    function verifyAndConsumeMLDSA(
        address signer,
        PQPayload calldata payload,
        bytes calldata publicKey,
        bytes calldata signature
    ) external returns (bool);

    function verifySLHDSA(
        bytes calldata publicKey,
        bytes32 message,
        bytes calldata signature
    ) external view returns (bool);

    function verifyAndConsumeAITreasurerSLHDSA(
        PQPayload calldata payload,
        bytes calldata publicKey,
        bytes calldata signature
    ) external returns (bool);
}
