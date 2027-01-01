// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IPQKeyRegistry} from "./interfaces/IPQKeyRegistry.sol";

/**
 * @title AjoSafeCore
 * @notice Post-quantum rotating savings (ajo/esusu) engine on X Layer mainnet.
 *         - AI Treasurer signs rotation order, insurance rate (1%–4%), and slot floor with ML-DSA-65.
 *         - Scheduled payouts require a valid ML-DSA-65 signature verified through PQKeyRegistry.
 *           ECDSA alone reverts, protecting the pot against stolen wallet keys.
 *         - Hard bounds enforced onchain: 3% absolute fee cap, payout only to scheduled member,
 *           rotation permanently locked once set, zero admin withdraw path anywhere.
 */
contract AjoSafeCore is ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum CircleStatus {
        Forming,
        Active,
        Completed
    }

    struct Circle {
        uint256 id;
        address creator;
        uint8 memberCount;
        uint256 contributionAmount;
        uint256 roundDuration;
        uint16 minInsuranceBps;
        uint16 maxInsuranceBps;
        uint16 insuranceRateBps;
        uint256 slotAuctionFloor;
        bool demoMode;
        bool rotationLocked;
        CircleStatus status;
        uint8 currentRound;
        uint256 roundStartTime;
        uint256 insurancePool;
        uint256 voucherRebatePool;
        uint256 totalSettledVolume;
        address[] members;
        address[] rotationOrder;
    }

    // Protocol hard bounds
    uint8 public constant MIN_MEMBERS = 3;
    uint8 public constant MAX_MEMBERS = 10;
    uint256 public constant MIN_CONTRIBUTION = 10_000; // 0.01 USDT0 (6 decimals)
    uint256 public constant MAX_CONTRIBUTION = 100_000_000; // 100 USDT0 prototype safety cap
    uint256 public constant MIN_ROUND_DURATION = 600; // 10 minutes (fast demo mode)
    uint256 public constant MAX_ROUND_DURATION = 30 days;

    uint16 public constant MIN_INSURANCE_BPS = 100; // 1%
    uint16 public constant MAX_INSURANCE_BPS = 400; // 4%
    uint16 public constant COORDINATION_FEE_BPS = 100; // 1% of round pot
    uint16 public constant MAX_COORDINATION_FEE_BPS = 300; // 3% hard ceiling
    uint16 public constant VOUCHER_REBATE_SHARE_BPS = 2500; // 25% of coordination fee
    uint16 public constant BPS_DENOMINATOR = 10_000;

    IERC20 public immutable usdt0;
    IPQKeyRegistry public immutable pqRegistry;
    address public immutable protocolTreasury;

    uint256 public nextCircleId = 1;

    mapping(uint256 => Circle) internal _circles;
    mapping(uint256 => mapping(address => bool)) public isMember;
    mapping(uint256 => mapping(uint8 => mapping(address => bool))) public hasContributed;
    mapping(uint256 => mapping(uint8 => uint8)) public roundContributionCount;
    mapping(uint256 => mapping(uint8 => uint256)) public roundPotCollected;
    mapping(uint256 => mapping(uint8 => uint256)) public roundInsuranceCollected;
    mapping(uint256 => mapping(uint8 => bool)) public roundClaimed;
    mapping(uint256 => mapping(address => uint8)) public memberDefaultCount;
    mapping(uint256 => mapping(address => uint8)) public memberOnTimeCount;

    event CircleCreated(
        uint256 indexed circleId,
        address indexed creator,
        uint8 memberCount,
        uint256 contributionAmount,
        uint256 roundDuration,
        uint16 minInsuranceBps,
        uint16 maxInsuranceBps,
        bool demoMode
    );
    event MemberJoined(uint256 indexed circleId, address indexed member, uint256 memberIndex);
    event RotationLocked(
        uint256 indexed circleId,
        address[] rotationOrder,
        uint16 insuranceRateBps,
        uint256 slotAuctionFloor,
        uint256 roundStartTime
    );
    event ContributionMade(
        uint256 indexed circleId,
        uint8 indexed round,
        address indexed member,
        uint256 contributionAmount,
        uint256 potSlice,
        uint256 insuranceSlice
    );
    event PayoutClaimed(
        uint256 indexed circleId,
        uint8 indexed round,
        address indexed recipient,
        uint256 netPayout,
        uint256 coordinationFee,
        uint256 protocolFeeShare,
        uint256 voucherRebateShare
    );
    event CycleFinalized(
        uint256 indexed circleId,
        uint256 totalSettledVolume,
        uint256 memberSurplusTotal,
        uint256 protocolSurplus,
        uint256 voucherRebatesUnallocatedToProtocol,
        uint256 zeroDefaultMemberCount
    );

    error ZeroAddress();
    error InvalidMemberCount(uint8 count);
    error InvalidContributionAmount(uint256 amount);
    error InvalidRoundDuration(uint256 duration);
    error InvalidInsuranceBounds(uint16 minBps, uint16 maxBps);
    error FeeCapExceeded(uint16 feeBps, uint16 maxBps);
    error CircleNotFound(uint256 circleId);
    error InvalidCircleStatus(CircleStatus actual, CircleStatus expected);
    error AlreadyMember(uint256 circleId, address account);
    error NotMember(uint256 circleId, address account);
    error CircleFull(uint256 circleId);
    error CircleNotFull(uint256 circleId, uint256 current, uint8 required);
    error RotationAlreadyLocked(uint256 circleId);
    error InvalidInsuranceRate(uint16 rateBps, uint16 minBps, uint16 maxBps);
    error InvalidSlotAuctionFloor(uint256 floor, uint256 maxAllowed);
    error InvalidRotationOrder();
    error AlreadyContributed(uint256 circleId, uint8 round, address member);
    error InvalidRound(uint8 requested, uint8 current);
    error RoundAlreadyClaimed(uint256 circleId, uint8 round);
    error RoundNotFullyFunded(uint256 circleId, uint8 round, uint8 funded, uint8 required);
    error NotScheduledRecipient(address caller, address scheduledRecipient);
    error PQSignatureRequired();
    error FinalRoundNotClaimed(uint256 circleId);

    constructor(address _usdt0, address _pqRegistry, address _protocolTreasury) {
        if (_usdt0 == address(0) || _pqRegistry == address(0) || _protocolTreasury == address(0)) {
            revert ZeroAddress();
        }
        if (COORDINATION_FEE_BPS > MAX_COORDINATION_FEE_BPS) {
            revert FeeCapExceeded(COORDINATION_FEE_BPS, MAX_COORDINATION_FEE_BPS);
        }

        usdt0 = IERC20(_usdt0);
        pqRegistry = IPQKeyRegistry(_pqRegistry);
        protocolTreasury = _protocolTreasury;
    }

    /**
     * @notice Creates a new ajo circle and enrolls the creator as the first member.
     */
    function createCircle(
        uint8 memberCount,
        uint256 contributionAmount,
        uint256 roundDuration,
        uint16 minInsuranceBps,
        uint16 maxInsuranceBps,
        bool demoMode
    ) external returns (uint256 circleId) {
        if (memberCount < MIN_MEMBERS || memberCount > MAX_MEMBERS) {
            revert InvalidMemberCount(memberCount);
        }
        if (contributionAmount < MIN_CONTRIBUTION || contributionAmount > MAX_CONTRIBUTION) {
            revert InvalidContributionAmount(contributionAmount);
        }
        if (roundDuration < MIN_ROUND_DURATION || roundDuration > MAX_ROUND_DURATION) {
            revert InvalidRoundDuration(roundDuration);
        }
        if (
            minInsuranceBps < MIN_INSURANCE_BPS ||
            maxInsuranceBps > MAX_INSURANCE_BPS ||
            minInsuranceBps > maxInsuranceBps
        ) {
            revert InvalidInsuranceBounds(minInsuranceBps, maxInsuranceBps);
        }

        circleId = nextCircleId++;
        Circle storage c = _circles[circleId];
        c.id = circleId;
        c.creator = msg.sender;
        c.memberCount = memberCount;
        c.contributionAmount = contributionAmount;
        c.roundDuration = roundDuration;
        c.minInsuranceBps = minInsuranceBps;
        c.maxInsuranceBps = maxInsuranceBps;
        c.demoMode = demoMode;
        c.status = CircleStatus.Forming;

        c.members.push(msg.sender);
        isMember[circleId][msg.sender] = true;

        emit CircleCreated(
            circleId,
            msg.sender,
            memberCount,
            contributionAmount,
            roundDuration,
            minInsuranceBps,
            maxInsuranceBps,
            demoMode
        );
        emit MemberJoined(circleId, msg.sender, 0);
    }

    /**
     * @notice Joins a forming circle directly.
     */
    function joinCircle(uint256 circleId) external {
        Circle storage c = _getExistingCircle(circleId);
        if (c.status != CircleStatus.Forming) {
            revert InvalidCircleStatus(c.status, CircleStatus.Forming);
        }
        if (isMember[circleId][msg.sender]) {
            revert AlreadyMember(circleId, msg.sender);
        }
        if (c.members.length >= c.memberCount) {
            revert CircleFull(circleId);
        }

        uint256 idx = c.members.length;
        c.members.push(msg.sender);
        isMember[circleId][msg.sender] = true;

        emit MemberJoined(circleId, msg.sender, idx);
    }

    /**
     * @notice Locks the AI Treasurer's ML-DSA-65 signed rotation proposal and starts round 1.
     *         Once locked, the rotation order and insurance rate can never be altered.
     */
    function lockRotation(
        uint256 circleId,
        address[] calldata rotationOrder,
        uint16 insuranceRateBps,
        uint256 slotAuctionFloor,
        bytes calldata treasurerPublicKey,
        bytes calldata treasurerSignature,
        uint256 nonce,
        uint256 expiry
    ) external {
        Circle storage c = _getExistingCircle(circleId);
        if (c.rotationLocked) revert RotationAlreadyLocked(circleId);
        if (c.status != CircleStatus.Forming) {
            revert InvalidCircleStatus(c.status, CircleStatus.Forming);
        }
        if (c.members.length != c.memberCount) {
            revert CircleNotFull(circleId, c.members.length, c.memberCount);
        }
        if (
            insuranceRateBps < c.minInsuranceBps ||
            insuranceRateBps > c.maxInsuranceBps ||
            insuranceRateBps > MAX_INSURANCE_BPS
        ) {
            revert InvalidInsuranceRate(insuranceRateBps, c.minInsuranceBps, c.maxInsuranceBps);
        }
        if (slotAuctionFloor > c.contributionAmount) {
            revert InvalidSlotAuctionFloor(slotAuctionFloor, c.contributionAmount);
        }
        if (rotationOrder.length != c.memberCount) {
            revert InvalidRotationOrder();
        }

        // Verify rotationOrder is an exact permutation of circle.members (no duplicates, no outsiders)
        for (uint256 i = 0; i < rotationOrder.length; i++) {
            address candidate = rotationOrder[i];
            if (!isMember[circleId][candidate]) revert InvalidRotationOrder();
            for (uint256 j = i + 1; j < rotationOrder.length; j++) {
                if (candidate == rotationOrder[j]) revert InvalidRotationOrder();
            }
        }

        address treasurer = pqRegistry.aiTreasurer();
        IPQKeyRegistry.PQPayload memory payload = IPQKeyRegistry.PQPayload({
            chainId: pqRegistry.EXPECTED_CHAIN_ID(),
            targetContract: address(this),
            circleId: circleId,
            actionType: pqRegistry.ACTION_LOCK_ROTATION(),
            amount: uint256(insuranceRateBps),
            recipient: treasurer,
            extraDataHash: keccak256(abi.encode(rotationOrder, insuranceRateBps, slotAuctionFloor)),
            nonce: nonce,
            expiry: expiry
        });

        pqRegistry.verifyAndConsumeMLDSA(treasurer, payload, treasurerPublicKey, treasurerSignature);

        c.rotationOrder = rotationOrder;
        c.insuranceRateBps = insuranceRateBps;
        c.slotAuctionFloor = slotAuctionFloor;
        c.rotationLocked = true;
        c.status = CircleStatus.Active;
        c.currentRound = 1;
        c.roundStartTime = block.timestamp;

        emit RotationLocked(
            circleId,
            rotationOrder,
            insuranceRateBps,
            slotAuctionFloor,
            c.roundStartTime
        );
    }

    /**
     * @notice Contributes USDT0 for the active round. Splits off the circle's insurance slice.
     */
    function contribute(uint256 circleId) external nonReentrant {
        Circle storage c = _getExistingCircle(circleId);
        if (c.status != CircleStatus.Active) {
            revert InvalidCircleStatus(c.status, CircleStatus.Active);
        }
        if (!isMember[circleId][msg.sender]) {
            revert NotMember(circleId, msg.sender);
        }

        uint8 round = c.currentRound;
        if (hasContributed[circleId][round][msg.sender]) {
            revert AlreadyContributed(circleId, round, msg.sender);
        }

        uint256 amount = c.contributionAmount;
        uint256 insuranceSlice = (amount * c.insuranceRateBps) / BPS_DENOMINATOR;
        uint256 potSlice = amount - insuranceSlice;

        hasContributed[circleId][round][msg.sender] = true;
        roundContributionCount[circleId][round] += 1;
        roundPotCollected[circleId][round] += potSlice;
        roundInsuranceCollected[circleId][round] += insuranceSlice;
        c.insurancePool += insuranceSlice;
        memberOnTimeCount[circleId][msg.sender] += 1;

        usdt0.safeTransferFrom(msg.sender, address(this), amount);

        emit ContributionMade(circleId, round, msg.sender, amount, potSlice, insuranceSlice);
    }

    /**
     * @notice Scheduled member claims the current round's pot.
     *         REQUIRES a valid ML-DSA-65 post-quantum signature verified via PQKeyRegistry.
     *         ECDSA alone always reverts.
     */
    function claimPayout(
        uint256 circleId,
        uint8 round,
        bytes calldata publicKey,
        bytes calldata signature,
        uint256 nonce,
        uint256 expiry
    ) external nonReentrant {
        Circle storage c = _getExistingCircle(circleId);
        if (c.status != CircleStatus.Active) {
            revert InvalidCircleStatus(c.status, CircleStatus.Active);
        }
        if (round == 0 || round != c.currentRound) {
            revert InvalidRound(round, c.currentRound);
        }
        if (roundClaimed[circleId][round]) {
            revert RoundAlreadyClaimed(circleId, round);
        }

        uint8 funded = roundContributionCount[circleId][round];
        if (funded != c.memberCount) {
            revert RoundNotFullyFunded(circleId, round, funded, c.memberCount);
        }

        address recipient = c.rotationOrder[round - 1];
        if (msg.sender != recipient) {
            revert NotScheduledRecipient(msg.sender, recipient);
        }

        // Explicitly reject ECDSA-only attempts with no PQ proof
        if (publicKey.length == 0 || signature.length == 0) {
            revert PQSignatureRequired();
        }

        (
            uint256 netPayout,
            uint256 coordinationFee,
            uint256 protocolFeeShare,
            uint256 voucherRebateShare
        ) = _computeRoundSettlement(c, round);

        IPQKeyRegistry.PQPayload memory payload = IPQKeyRegistry.PQPayload({
            chainId: pqRegistry.EXPECTED_CHAIN_ID(),
            targetContract: address(this),
            circleId: circleId,
            actionType: pqRegistry.ACTION_CLAIM_PAYOUT(),
            amount: netPayout,
            recipient: recipient,
            extraDataHash: keccak256(abi.encode(round)),
            nonce: nonce,
            expiry: expiry
        });

        // Reverts if unregistered, key mismatch, tampered signature, replayed nonce, or expired
        pqRegistry.verifyAndConsumeMLDSA(recipient, payload, publicKey, signature);

        roundClaimed[circleId][round] = true;
        c.voucherRebatePool += voucherRebateShare;
        c.totalSettledVolume += netPayout;

        if (round < c.memberCount) {
            c.currentRound = round + 1;
            c.roundStartTime = block.timestamp;
        }

        usdt0.safeTransfer(recipient, netPayout);
        if (protocolFeeShare > 0) {
            usdt0.safeTransfer(protocolTreasury, protocolFeeShare);
        }

        emit PayoutClaimed(
            circleId,
            round,
            recipient,
            netPayout,
            coordinationFee,
            protocolFeeShare,
            voucherRebateShare
        );
    }

    /**
     * @notice Closes a completed circle, splits insurance surplus 50% to zero-default members
     *         and 50% to protocol treasury, and settles any unallocated voucher rebate balance.
     */
    function finalizeCycle(uint256 circleId) external nonReentrant {
        Circle storage c = _getExistingCircle(circleId);
        if (c.status != CircleStatus.Active) {
            revert InvalidCircleStatus(c.status, CircleStatus.Active);
        }
        if (!roundClaimed[circleId][c.memberCount]) {
            revert FinalRoundNotClaimed(circleId);
        }

        c.status = CircleStatus.Completed;

        uint256 insuranceSurplus = c.insurancePool;
        uint256 unallocatedVoucherPool = c.voucherRebatePool;
        c.insurancePool = 0;
        c.voucherRebatePool = 0;

        uint256 zeroDefaultCount = 0;
        uint256 memberLen = c.members.length;
        for (uint256 i = 0; i < memberLen; i++) {
            if (memberDefaultCount[circleId][c.members[i]] == 0) {
                zeroDefaultCount++;
            }
        }

        uint256 memberSurplusTotal = insuranceSurplus / 2;
        uint256 distributedMemberSurplus = 0;
        if (zeroDefaultCount > 0 && memberSurplusTotal > 0) {
            uint256 perMember = memberSurplusTotal / zeroDefaultCount;
            if (perMember > 0) {
                for (uint256 i = 0; i < memberLen; i++) {
                    address member = c.members[i];
                    if (memberDefaultCount[circleId][member] == 0) {
                        distributedMemberSurplus += perMember;
                        usdt0.safeTransfer(member, perMember);
                    }
                }
            }
        }

        uint256 protocolSurplus = insuranceSurplus - distributedMemberSurplus;
        uint256 totalProtocolTransfer = protocolSurplus + unallocatedVoucherPool;
        if (totalProtocolTransfer > 0) {
            usdt0.safeTransfer(protocolTreasury, totalProtocolTransfer);
        }

        emit CycleFinalized(
            circleId,
            c.totalSettledVolume,
            distributedMemberSurplus,
            protocolSurplus,
            unallocatedVoucherPool,
            zeroDefaultCount
        );
    }

    // -------------------------------------------------------------------------
    // View helpers
    // -------------------------------------------------------------------------

    function getCircle(
        uint256 circleId
    )
        external
        view
        returns (
            uint256 id,
            address creator,
            uint8 memberCount,
            uint256 contributionAmount,
            uint256 roundDuration,
            uint16 minInsuranceBps,
            uint16 maxInsuranceBps,
            uint16 insuranceRateBps,
            uint256 slotAuctionFloor,
            bool demoMode,
            bool rotationLocked,
            CircleStatus status,
            uint8 currentRound,
            uint256 roundStartTime,
            uint256 insurancePool,
            uint256 voucherRebatePool,
            uint256 totalSettledVolume
        )
    {
        Circle storage c = _getExistingCircle(circleId);
        return (
            c.id,
            c.creator,
            c.memberCount,
            c.contributionAmount,
            c.roundDuration,
            c.minInsuranceBps,
            c.maxInsuranceBps,
            c.insuranceRateBps,
            c.slotAuctionFloor,
            c.demoMode,
            c.rotationLocked,
            c.status,
            c.currentRound,
            c.roundStartTime,
            c.insurancePool,
            c.voucherRebatePool,
            c.totalSettledVolume
        );
    }

    function getCircleMembers(uint256 circleId) external view returns (address[] memory) {
        Circle storage c = _getExistingCircle(circleId);
        return c.members;
    }

    function getRotationOrder(uint256 circleId) external view returns (address[] memory) {
        Circle storage c = _getExistingCircle(circleId);
        return c.rotationOrder;
    }

    function getScheduledRecipient(uint256 circleId, uint8 round) external view returns (address) {
        Circle storage c = _getExistingCircle(circleId);
        if (!c.rotationLocked || round == 0 || round > c.memberCount) {
            return address(0);
        }
        return c.rotationOrder[round - 1];
    }

    function previewRoundPayout(
        uint256 circleId
    )
        external
        view
        returns (
            uint256 grossPot,
            uint256 insuranceSliceTotal,
            uint256 coordinationFee,
            uint256 protocolFeeShare,
            uint256 voucherRebateShare,
            uint256 netPayout
        )
    {
        Circle storage c = _getExistingCircle(circleId);
        grossPot = uint256(c.memberCount) * c.contributionAmount;
        uint256 perMemberInsurance = (c.contributionAmount * c.insuranceRateBps) / BPS_DENOMINATOR;
        insuranceSliceTotal = uint256(c.memberCount) * perMemberInsurance;
        coordinationFee = (grossPot * COORDINATION_FEE_BPS) / BPS_DENOMINATOR;
        voucherRebateShare = (coordinationFee * VOUCHER_REBATE_SHARE_BPS) / BPS_DENOMINATOR;
        protocolFeeShare = coordinationFee - voucherRebateShare;
        netPayout = grossPot - insuranceSliceTotal - coordinationFee;
    }

    // -------------------------------------------------------------------------
    // Internal helpers
    // -------------------------------------------------------------------------

    function _getExistingCircle(uint256 circleId) internal view returns (Circle storage c) {
        c = _circles[circleId];
        if (c.id == 0) revert CircleNotFound(circleId);
    }

    function _computeRoundSettlement(
        Circle storage c,
        uint8 round
    )
        internal
        view
        returns (
            uint256 netPayout,
            uint256 coordinationFee,
            uint256 protocolFeeShare,
            uint256 voucherRebateShare
        )
    {
        uint256 grossPot = uint256(c.memberCount) * c.contributionAmount;
        coordinationFee = (grossPot * COORDINATION_FEE_BPS) / BPS_DENOMINATOR;
        if (coordinationFee * BPS_DENOMINATOR > grossPot * MAX_COORDINATION_FEE_BPS) {
            revert FeeCapExceeded(COORDINATION_FEE_BPS, MAX_COORDINATION_FEE_BPS);
        }
        voucherRebateShare = (coordinationFee * VOUCHER_REBATE_SHARE_BPS) / BPS_DENOMINATOR;
        protocolFeeShare = coordinationFee - voucherRebateShare;
        netPayout = roundPotCollected[c.id][round] - coordinationFee;
    }
}
