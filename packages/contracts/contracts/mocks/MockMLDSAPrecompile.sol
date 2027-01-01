// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/*
 * MockMLDSAPrecompile — LOCAL HARDHAT TEST MOCK ONLY.
 * Injected via `hardhat_setCode` at X Layer's exact ML-DSA-65 precompile address
 * (0x786C617965720000000000000000000000000100) during local Hardhat tests because
 * Hardhat's local EVM does not implement X Layer's custom post-quantum precompile.
 *
 * Test helpers generate REAL ML-DSA-65 signatures with noble/post-quantum, verify
 * them cryptographically offchain, and record the keccak256 of the exact raw precompile
 * input bytes (`publicKey || signature || message`) in slot 0 via `hardhat_setStorageAt`.
 * Any 1-bit tamper in publicKey, signature, or message produces a different digest and
 * returns 32-byte word 0x...00 (invalid), mirroring mainnet behavior.
 *
 * Never deployed to X Layer mainnet.
 */
contract MockMLDSAPrecompile {
    // Storage slot 0: mapping(bytes32 inputDigest => bool verifiedByNoblePostQuantum)
    mapping(bytes32 => bool) internal _verifiedInputs;

    uint256 internal constant MIN_INPUT_LEN = 1952 + 3309 + 1;

    fallback() external {
        bytes32 out = bytes32(0);
        if (msg.data.length >= MIN_INPUT_LEN) {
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
