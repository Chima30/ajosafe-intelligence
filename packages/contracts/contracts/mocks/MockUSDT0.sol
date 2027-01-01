// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/**
 * @title MockUSDT0
 * @notice LOCAL TEST MOCK ONLY. Mirrors X Layer mainnet USD₮0 (6 decimals) for Hardhat unit tests.
 *         Never deployed to X Layer mainnet (mainnet uses 0x779Ded0c9e1022225f8E0630b35a9b54bE713736).
 */
contract MockUSDT0 is ERC20 {
    constructor() ERC20("USD\u20ae0", "USD\u20ae0") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}
