// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IAjoCreditSBT {
    struct CreditPassport {
        uint32 cyclesCompleted;
        uint256 totalUsdtSettled;
        uint16 onTimeRatioBps;
        uint8 tier;
        uint32 currentStreak;
        uint32 bestStreak;
        uint64 updatedAt;
        bytes32 lastAttestationHash;
    }

    function getCreditTier(address member) external view returns (uint8);
    function getCreditPassport(address member) external view returns (CreditPassport memory);
    function getOnTimeStreak(address member) external view returns (uint32 currentStreak, uint32 bestStreak);

    function recordOnTimeRound(address member) external;
    function recordDefault(address member) external;
    function recordCycleCompletion(
        uint256 circleId,
        address member,
        uint256 memberSettledVolume,
        uint8 onTimeRounds,
        uint8 totalRounds,
        uint8 defaults
    ) external;
}
