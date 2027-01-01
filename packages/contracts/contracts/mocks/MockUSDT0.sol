// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/**
 * @title MockUSDT0
 * @notice TEST TOKEN ONLY — for local Hardhat tests and X Layer Testnet (chain ID 1952).
 *         Clearly labeled "Test USD₮0 (AjoSafe Testnet)" / symbol "tUSD₮0" (6 decimals).
 *         NEVER deployed to X Layer mainnet (mainnet uses real USD₮0 at
 *         0x779Ded0c9e1022225f8E0630b35a9b54bE713736).
 */
contract MockUSDT0 is ERC20 {
    bool public constant IS_TEST_TOKEN = true;

    constructor() ERC20("Test USD\u20ae0 (AjoSafe Testnet)", "tUSD\u20ae0") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}
