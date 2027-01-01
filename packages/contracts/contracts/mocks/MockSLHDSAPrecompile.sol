// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/*
 * MockSLHDSAPrecompile — LOCAL HARDHAT TEST MOCK ONLY.
 * Injected via `hardhat_setCode` at X Layer's exact SLH-DSA-SHA2-128s precompile address
 * (0x786C617965720000000000000000000000000101) during local Hardhat tests because
 * Hardhat's local EVM does not implement X Layer's custom post-quantum precompile.
 *
 * Expected raw input layout: publicKey (32 bytes) || message (32 bytes) || signature (7,856 bytes)
 * Total length = 7,920 bytes.
 *
 * Test helpers generate REAL SLH-DSA-SHA2-128s signatures with noble/post-quantum, verify
 * them cryptographically offchain, and record keccak256(rawInput) in slot 0 via hardhat_setStorageAt.
 * Any 1-bit tamper returns 0x...00 (invalid). Never deployed to X Layer mainnet.
 */
contract MockSLHDSAPrecompile {
    mapping(bytes32 => bool) internal _verifiedInputs;

    uint256 internal constant EXACT_INPUT_LEN = 32 + 32 + 7856;

    fallback() external {
        bytes32 out = bytes32(0);
        if (msg.data.length == EXACT_INPUT_LEN) {
            bytes32 inputDigest = keccak256(msg.data);
            if (_verifiedInputs[inputDigest]) {
                out = bytes32(uint256(1));
            }
        }
        assembly {
            mstore(0x00, out)
            return(0x00, 0x20)
        }
    }
}
