// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IPQKeyRegistry} from "./interfaces/IPQKeyRegistry.sol";
import {IAjoCreditSBT} from "./interfaces/IAjoCreditSBT.sol";

/**
 * @title AjoSafeCore
 * @notice Post-quantum rotating savings (ajo/esusu) engine on X Layer mainnet.
 *         - AI Treasurer signs rotation order, insurance rate (1%–4%), and slot floor with ML-DSA-65.
 *         - Scheduled payouts require a valid ML-DSA-65 signature verified through PQKeyRegistry.
 *           ECDSA alone reverts, protecting the pot against stolen wallet keys.
 *         - Social vouching: vouchers pledge 15%–20% of their payout as first-loss cover and earn
 *           25% of coordination fees from invitees who finish with zero defaults.
 *         - Pre-lock slot auction: members bid a USDT0 premium for earlier slots; winning premiums
 *           split 10% protocol / 90% pro-rata to members accepting later slots.
 *         - Default resolution: voucher pledged stake absorbs first loss, then insurance pool
 *           completes the pot, and the defaulter's future payout is docked automatically.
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

    struct VouchInvite {
        uint16 pledgeBps;
        uint8 remainingUses;
        bool active;
    }

    struct VouchRecord {
        address voucher;
        uint16 pledgeBps;
        uint256 slashedAmount;
        bool active;
    }

    struct SlotBid {
        uint8 targetSlot; // 1-indexed earlier slot (1..memberCount-1)
        uint256 amount;
        bool active;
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
    uint16 public constant MIN_VOUCH_PLEDGE_BPS = 1500; // 15%
    uint16 public constant MAX_VOUCH_PLEDGE_BPS = 2000; // 20%
    uint16 public constant MAX_TOTAL_VOUCH_PLEDGE_BPS = 6000; // cap total pledges per voucher at 60%
    uint16 public constant SLOT_AUCTION_PROTOCOL_FEE_BPS = 1000; // 10% of winning slot bid
    uint16 public constant BPS_DENOMINATOR = 10_000;

    IERC20 public immutable usdt0;
    IPQKeyRegistry public immutable pqRegistry;
    IAjoCreditSBT public immutable creditSBT;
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

    // Vouching state
    // circleId => voucher => invitee (or address(0) for open link) => VouchInvite
    mapping(uint256 => mapping(address => mapping(address => VouchInvite))) public vouchInvites;
    // circleId => invitee => VouchRecord
    mapping(uint256 => mapping(address => VouchRecord)) public vouches;
    // circleId => voucher => total active pledged bps across all invitees
    mapping(uint256 => mapping(address => uint16)) public voucherTotalPledgedBps;
    // circleId => voucher => escrowed USDT0 held from their claimed payout until cycle finalize
    mapping(uint256 => mapping(address => uint256)) public voucherEscrow;
    // circleId => member => USDT0 to dock from future payout (defaulter or pre-payout voucher slash)
    mapping(uint256 => mapping(address => uint256)) public memberPayoutDock;
    // circleId => member => whether member has already claimed their scheduled payout
    mapping(uint256 => mapping(address => bool)) public memberClaimedPayout;

    // Pre-lock slot auction bids: circleId => bidder => SlotBid
    mapping(uint256 => mapping(address => SlotBid)) public slotBids;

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
    event VouchInviteCreated(
        uint256 indexed circleId,
        address indexed voucher,
        address indexed invitee,
        uint16 pledgeBps,
        uint8 maxUses
    );
    event MemberJoinedWithVouch(
        uint256 indexed circleId,
        address indexed invitee,
        address indexed voucher,
        uint16 pledgeBps,
        uint256 memberIndex
    );
    event SlotBidPlaced(
        uint256 indexed circleId,
        address indexed bidder,
        uint8 targetSlot,
        uint256 premiumAmount
    );
    event SlotAuctionSettled(
        uint256 indexed circleId,
        address indexed winner,
        uint8 assignedSlot,
        uint256 premiumAmount,
        uint256 protocolFee,
        uint256 distributedToLaterSlots
    );
    event SlotBidRefunded(uint256 indexed circleId, address indexed bidder, uint256 amount);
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
        uint256 netPayoutTransferred,
        uint256 voucherEscrowHeld,
        uint256 dockedToInsurance,
        uint256 coordinationFee,
        uint256 protocolFeeShare,
        uint256 voucherRebateShare
    );
    event DefaultResolved(
        uint256 indexed circleId,
        uint8 indexed round,
        address indexed defaulter,
        address voucher,
        uint256 voucherLiquidCovered,
        uint256 voucherDeferredSlash,
        uint256 insuranceCovered,
        uint256 defaulterDocked
    );
    event VoucherRebatePaid(
        uint256 indexed circleId,
        address indexed voucher,
        address indexed invitee,
        uint256 rebateAmount
    );
    event VoucherEscrowReleased(uint256 indexed circleId, address indexed voucher, uint256 amount);
    event CycleFinalized(
        uint256 indexed circleId,
        uint256 totalSettledVolume,
        uint256 memberSurplusTotal,
        uint256 protocolSurplus,
        uint256 voucherRebatesPaid,
        uint256 voucherRebatesToProtocol,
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
    error InvalidVouchPledge(uint16 pledgeBps);
    error VoucherCapacityExceeded(uint16 currentBps, uint16 requestedBps);
    error VouchInviteNotFound(uint256 circleId, address voucher, address invitee);
    error SelfVouchNotAllowed();
    error InvalidTargetSlot(uint8 targetSlot, uint8 memberCount);
    error InvalidBidAmount();
    error RoundDeadlineNotPassed(uint256 currentTime, uint256 deadline);

    constructor(
        address _usdt0,
        address _pqRegistry,
        address _creditSBT,
        address _protocolTreasury
    ) {
        if (
            _usdt0 == address(0) ||
            _pqRegistry == address(0) ||
            _creditSBT == address(0) ||
            _protocolTreasury == address(0)
        ) {
            revert ZeroAddress();
        }
        if (COORDINATION_FEE_BPS > MAX_COORDINATION_FEE_BPS) {
            revert FeeCapExceeded(COORDINATION_FEE_BPS, MAX_COORDINATION_FEE_BPS);
        }

        usdt0 = IERC20(_usdt0);
        pqRegistry = IPQKeyRegistry(_pqRegistry);
        creditSBT = IAjoCreditSBT(_creditSBT);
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
     * @notice Joins a forming circle directly without a voucher.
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
     * @notice Existing circle member creates a vouch invite pledging 15%–20% of their future
     *         payout as first-loss cover for `invitee` (or `address(0)` for an open invite link).
     */
    function createVouchInvite(
        uint256 circleId,
        address invitee,
        uint16 pledgeBps,
        uint8 maxUses
    ) external {
        Circle storage c = _getExistingCircle(circleId);
        if (c.status != CircleStatus.Forming) {
            revert InvalidCircleStatus(c.status, CircleStatus.Forming);
        }
        if (!isMember[circleId][msg.sender]) {
            revert NotMember(circleId, msg.sender);
        }
        if (invitee == msg.sender) {
            revert SelfVouchNotAllowed();
        }
        if (pledgeBps < MIN_VOUCH_PLEDGE_BPS || pledgeBps > MAX_VOUCH_PLEDGE_BPS) {
            revert InvalidVouchPledge(pledgeBps);
        }
        if (maxUses == 0) {
            maxUses = 1;
        }
        uint256 totalProjected = uint256(voucherTotalPledgedBps[circleId][msg.sender]) +
            uint256(pledgeBps) * uint256(maxUses);
        if (totalProjected > MAX_TOTAL_VOUCH_PLEDGE_BPS) {
            revert VoucherCapacityExceeded(
                voucherTotalPledgedBps[circleId][msg.sender],
                uint16(pledgeBps * maxUses)
            );
        }

        vouchInvites[circleId][msg.sender][invitee] = VouchInvite({
            pledgeBps: pledgeBps,
            remainingUses: maxUses,
            active: true
        });

        emit VouchInviteCreated(circleId, msg.sender, invitee, pledgeBps, maxUses);
    }

    /**
     * @notice Joins a forming circle using a voucher's invite link. Binds the voucher's
     *         15%–20% first-loss pledge onchain.
     */
    function joinCircleWithVouch(uint256 circleId, address voucher) external {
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
        if (!isMember[circleId][voucher]) {
            revert NotMember(circleId, voucher);
        }
        if (voucher == msg.sender) {
            revert SelfVouchNotAllowed();
        }

        // Check direct invite first, then open invite link (invitee == address(0))
        VouchInvite storage directInvite = vouchInvites[circleId][voucher][msg.sender];
        VouchInvite storage openInvite = vouchInvites[circleId][voucher][address(0)];

        uint16 pledgeBps;
        if (directInvite.active && directInvite.remainingUses > 0) {
            pledgeBps = directInvite.pledgeBps;
            directInvite.remainingUses -= 1;
            if (directInvite.remainingUses == 0) {
                directInvite.active = false;
            }
        } else if (openInvite.active && openInvite.remainingUses > 0) {
            pledgeBps = openInvite.pledgeBps;
            openInvite.remainingUses -= 1;
            if (openInvite.remainingUses == 0) {
                openInvite.active = false;
            }
        } else {
            revert VouchInviteNotFound(circleId, voucher, msg.sender);
        }

        uint16 currentBps = voucherTotalPledgedBps[circleId][voucher];
        if (currentBps + pledgeBps > MAX_TOTAL_VOUCH_PLEDGE_BPS) {
            revert VoucherCapacityExceeded(currentBps, pledgeBps);
        }

        uint256 idx = c.members.length;
        c.members.push(msg.sender);
        isMember[circleId][msg.sender] = true;
        voucherTotalPledgedBps[circleId][voucher] = currentBps + pledgeBps;
        vouches[circleId][msg.sender] = VouchRecord({
            voucher: voucher,
            pledgeBps: pledgeBps,
            slashedAmount: 0,
            active: true
        });

        emit MemberJoined(circleId, msg.sender, idx);
        emit MemberJoinedWithVouch(circleId, msg.sender, voucher, pledgeBps, idx);
    }

    /**
     * @notice Before round 1 locks, a member bids a USDT0 premium for an earlier payout slot.
     *         If their bid wins when lockRotation runs, 10% goes to protocol and 90% is shared
     *         pro-rata among members who accept later slots. Losing bids are refunded in full.
     */
    function bidSlot(
        uint256 circleId,
        uint8 targetSlot,
        uint256 premiumAmount
    ) external nonReentrant {
        Circle storage c = _getExistingCircle(circleId);
        if (c.rotationLocked) revert RotationAlreadyLocked(circleId);
        if (c.status != CircleStatus.Forming) {
            revert InvalidCircleStatus(c.status, CircleStatus.Forming);
        }
        if (!isMember[circleId][msg.sender]) {
            revert NotMember(circleId, msg.sender);
        }
        if (targetSlot == 0 || targetSlot >= c.memberCount) {
            revert InvalidTargetSlot(targetSlot, c.memberCount);
        }
        if (premiumAmount == 0 || premiumAmount > c.contributionAmount) {
            revert InvalidBidAmount();
        }

        SlotBid storage existing = slotBids[circleId][msg.sender];
        uint256 prevAmount = existing.active ? existing.amount : 0;

        existing.targetSlot = targetSlot;
        existing.amount = premiumAmount;
        existing.active = true;

        if (prevAmount > 0) {
            usdt0.safeTransfer(msg.sender, prevAmount);
        }
        usdt0.safeTransferFrom(msg.sender, address(this), premiumAmount);

        emit SlotBidPlaced(circleId, msg.sender, targetSlot, premiumAmount);
    }

    /**
     * @notice Locks the AI Treasurer's ML-DSA-65 signed rotation proposal, settles any pre-lock
     *         slot auction bids, and starts round 1. Rotation can never be altered once locked.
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
    ) external nonReentrant {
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

        // Verify exact permutation of circle members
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

        // Settle pre-lock slot auction bids against the locked rotationOrder & slotAuctionFloor
        _settleSlotBids(circleId, rotationOrder, slotAuctionFloor);

        emit RotationLocked(
            circleId,
            rotationOrder,
            insuranceRateBps,
            slotAuctionFloor,
            c.roundStartTime
        );
    }

    /**
     * @notice Contributes USDT0 for the active round. Splits off the circle's insurance slice
     *         and increments the member's onchain streak in AjoCreditSBT.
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
        creditSBT.recordOnTimeRound(msg.sender);

        emit ContributionMade(circleId, round, msg.sender, amount, potSlice, insuranceSlice);
    }

    /**
     * @notice Resolves a missed contribution after the current round's deadline passes.
     *         Order of loss absorption:
     *         1. Voucher's pledged stake (15%–20% of voucher payout) absorbs first loss.
     *         2. Circle insurance pool completes the remaining pot shortfall.
     *         3. Defaulter's future payout is docked automatically and their streak resets.
     */
    function resolveDefault(uint256 circleId, address defaulter) external nonReentrant {
        Circle storage c = _getExistingCircle(circleId);
        if (c.status != CircleStatus.Active) {
            revert InvalidCircleStatus(c.status, CircleStatus.Active);
        }
        if (!isMember[circleId][defaulter]) {
            revert NotMember(circleId, defaulter);
        }

        uint256 deadline = c.roundStartTime + c.roundDuration;
        if (block.timestamp < deadline) {
            revert RoundDeadlineNotPassed(block.timestamp, deadline);
        }

        uint8 round = c.currentRound;
        if (hasContributed[circleId][round][defaulter]) {
            revert AlreadyContributed(circleId, round, defaulter);
        }

        uint256 amount = c.contributionAmount;
        uint256 insuranceSlice = (amount * c.insuranceRateBps) / BPS_DENOMINATOR;
        uint256 neededPotSlice = amount - insuranceSlice;

        address voucherAddr = address(0);
        uint256 voucherLiquidCovered = 0;
        uint256 voucherDeferredSlash = 0;

        VouchRecord storage vRec = vouches[circleId][defaulter];
        if (vRec.active) {
            voucherAddr = vRec.voucher;
            (, , , , , uint256 expectedNetPayout) = _previewRoundPayout(c);
            uint256 maxPledge = (expectedNetPayout * vRec.pledgeBps) / BPS_DENOMINATOR;
            uint256 remainingCapacity = maxPledge > vRec.slashedAmount
                ? maxPledge - vRec.slashedAmount
                : 0;

            if (remainingCapacity > 0) {
                // 1a. Pull liquid USDT0 first from voucherEscrow (if voucher already claimed earlier)
                uint256 availableEscrow = voucherEscrow[circleId][voucherAddr];
                voucherLiquidCovered = _min3(neededPotSlice, remainingCapacity, availableEscrow);
                if (voucherLiquidCovered > 0) {
                    voucherEscrow[circleId][voucherAddr] -= voucherLiquidCovered;
                    vRec.slashedAmount += voucherLiquidCovered;
                    roundPotCollected[circleId][round] += voucherLiquidCovered;
                }

                // 1b. If voucher has NOT claimed their future payout yet, dock their future payout
                //     for the remaining pledge capacity (insurance pool advances liquidity now).
                uint256 remNeed = neededPotSlice - voucherLiquidCovered;
                uint256 remCap = remainingCapacity - voucherLiquidCovered;
                if (remNeed > 0 && remCap > 0 && !memberClaimedPayout[circleId][voucherAddr]) {
                    voucherDeferredSlash = remNeed < remCap ? remNeed : remCap;
                    vRec.slashedAmount += voucherDeferredSlash;
                    memberPayoutDock[circleId][voucherAddr] += voucherDeferredSlash;
                }
            }
        }

        // 2. Circle insurance pool completes the remaining pot shortfall
        uint256 remainingShortfall = neededPotSlice - voucherLiquidCovered;
        uint256 insuranceCovered = remainingShortfall < c.insurancePool
            ? remainingShortfall
            : c.insurancePool;
        if (insuranceCovered > 0) {
            c.insurancePool -= insuranceCovered;
            roundPotCollected[circleId][round] += insuranceCovered;
        }

        // 3. Dock defaulter's future payout automatically and reset their onchain streak
        memberDefaultCount[circleId][defaulter] += 1;
        memberPayoutDock[circleId][defaulter] += amount;
        hasContributed[circleId][round][defaulter] = true;
        roundContributionCount[circleId][round] += 1;

        creditSBT.recordDefault(defaulter);

        emit DefaultResolved(
            circleId,
            round,
            defaulter,
            voucherAddr,
            voucherLiquidCovered,
            voucherDeferredSlash,
            insuranceCovered,
            amount
        );
    }

    /**
     * @notice Scheduled member claims the current round's pot.
     *         REQUIRES a valid ML-DSA-65 post-quantum signature verified via PQKeyRegistry.
     *         ECDSA alone always reverts.
     *         Automatically applies any payout dock (from defaults/voucher slashes) and holds
     *         active voucher pledge escrow until cycle finalization.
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
        memberClaimedPayout[circleId][recipient] = true;
        c.voucherRebatePool += voucherRebateShare;
        c.totalSettledVolume += netPayout;

        if (round < c.memberCount) {
            c.currentRound = round + 1;
            c.roundStartTime = block.timestamp;
        }

        // 1. Apply any pending payout dock (from member defaults or pre-payout voucher slash)
        uint256 pendingDock = memberPayoutDock[circleId][recipient];
        uint256 dockedToInsurance = pendingDock < netPayout ? pendingDock : netPayout;
        if (dockedToInsurance > 0) {
            memberPayoutDock[circleId][recipient] -= dockedToInsurance;
            c.insurancePool += dockedToInsurance;
        }

        uint256 afterDock = netPayout - dockedToInsurance;

        // 2. If recipient vouched for other members and rounds remain, escrow their pledged stake
        //    so liquid first-loss cover is guaranteed through the end of the cycle.
        uint256 escrowHold = 0;
        uint16 pledgedBps = voucherTotalPledgedBps[circleId][recipient];
        if (pledgedBps > 0 && round < c.memberCount && afterDock > 0) {
            uint256 targetEscrow = (netPayout * pledgedBps) / BPS_DENOMINATOR;
            escrowHold = targetEscrow < afterDock ? targetEscrow : afterDock;
            voucherEscrow[circleId][recipient] += escrowHold;
        }

        uint256 transferable = afterDock - escrowHold;
        if (transferable > 0) {
            usdt0.safeTransfer(recipient, transferable);
        }
        if (protocolFeeShare > 0) {
            usdt0.safeTransfer(protocolTreasury, protocolFeeShare);
        }

        emit PayoutClaimed(
            circleId,
            round,
            recipient,
            transferable,
            escrowHold,
            dockedToInsurance,
            coordinationFee,
            protocolFeeShare,
            voucherRebateShare
        );
    }

    /**
     * @notice Closes a completed circle:
     *         1. Releases any unslashed voucher escrow back to vouchers.
     *         2. Pays voucher fee rebates (25% of invitee coordination fees) for clean invitees.
     *         3. Splits insurance surplus 50% to zero-default members and 50% to protocol treasury.
     *         4. Records cycle completion on AjoCreditSBT for SLH-DSA Credit Passport minting.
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

        uint256 memberLen = c.members.length;

        // 1. Release remaining unslashed voucher escrow back to each voucher
        for (uint256 i = 0; i < memberLen; i++) {
            address member = c.members[i];
            uint256 escrowed = voucherEscrow[circleId][member];
            if (escrowed > 0) {
                voucherEscrow[circleId][member] = 0;
                usdt0.safeTransfer(member, escrowed);
                emit VoucherEscrowReleased(circleId, member, escrowed);
            }
        }

        // 2. Pay voucher fee rebates for vouched invitees who finished with zero defaults
        uint256 totalVoucherPool = c.voucherRebatePool;
        c.voucherRebatePool = 0;
        uint256 perMemberVoucherRebate = totalVoucherPool / memberLen;
        uint256 voucherRebatesPaid = 0;

        for (uint256 i = 0; i < memberLen; i++) {
            address member = c.members[i];
            VouchRecord storage vRec = vouches[circleId][member];
            if (
                vRec.active &&
                memberDefaultCount[circleId][member] == 0 &&
                perMemberVoucherRebate > 0
            ) {
                voucherRebatesPaid += perMemberVoucherRebate;
                usdt0.safeTransfer(vRec.voucher, perMemberVoucherRebate);
                emit VoucherRebatePaid(circleId, vRec.voucher, member, perMemberVoucherRebate);
            }
        }
        uint256 voucherRebatesToProtocol = totalVoucherPool - voucherRebatesPaid;

        // 3. Split insurance surplus 50% to zero-default members and 50% to protocol treasury
        uint256 insuranceSurplus = c.insurancePool;
        c.insurancePool = 0;

        uint256 zeroDefaultCount = 0;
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
        uint256 totalProtocolTransfer = protocolSurplus + voucherRebatesToProtocol;
        if (totalProtocolTransfer > 0) {
            usdt0.safeTransfer(protocolTreasury, totalProtocolTransfer);
        }

        // 4. Trigger Credit Passport eligibility records on AjoCreditSBT
        uint256 memberVolume = uint256(c.memberCount) * c.contributionAmount;
        for (uint256 i = 0; i < memberLen; i++) {
            address member = c.members[i];
            creditSBT.recordCycleCompletion(
                circleId,
                member,
                memberVolume,
                memberOnTimeCount[circleId][member],
                c.memberCount,
                memberDefaultCount[circleId][member]
            );
        }

        emit CycleFinalized(
            circleId,
            c.totalSettledVolume,
            distributedMemberSurplus,
            protocolSurplus,
            voucherRebatesPaid,
            voucherRebatesToProtocol,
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
        return _previewRoundPayout(c);
    }

    // -------------------------------------------------------------------------
    // Internal helpers
    // -------------------------------------------------------------------------

    function _getExistingCircle(uint256 circleId) internal view returns (Circle storage c) {
        c = _circles[circleId];
        if (c.id == 0) revert CircleNotFound(circleId);
    }

    function _previewRoundPayout(
        Circle storage c
    )
        internal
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
        grossPot = uint256(c.memberCount) * c.contributionAmount;
        uint256 perMemberInsurance = (c.contributionAmount * c.insuranceRateBps) / BPS_DENOMINATOR;
        insuranceSliceTotal = uint256(c.memberCount) * perMemberInsurance;
        coordinationFee = (grossPot * COORDINATION_FEE_BPS) / BPS_DENOMINATOR;
        voucherRebateShare = (coordinationFee * VOUCHER_REBATE_SHARE_BPS) / BPS_DENOMINATOR;
        protocolFeeShare = coordinationFee - voucherRebateShare;
        netPayout = grossPot - insuranceSliceTotal - coordinationFee;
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
        uint256 collectedPot = roundPotCollected[c.id][round];
        coordinationFee = (grossPot * COORDINATION_FEE_BPS) / BPS_DENOMINATOR;
        if (coordinationFee * BPS_DENOMINATOR > grossPot * MAX_COORDINATION_FEE_BPS) {
            revert FeeCapExceeded(COORDINATION_FEE_BPS, MAX_COORDINATION_FEE_BPS);
        }
        if (coordinationFee > collectedPot) {
            coordinationFee = collectedPot;
        }
        voucherRebateShare = (coordinationFee * VOUCHER_REBATE_SHARE_BPS) / BPS_DENOMINATOR;
        protocolFeeShare = coordinationFee - voucherRebateShare;
        netPayout = collectedPot - coordinationFee;
    }

    function _settleSlotBids(
        uint256 circleId,
        address[] calldata rotationOrder,
        uint256 slotAuctionFloor
    ) internal {
        uint256 len = rotationOrder.length;
        for (uint256 i = 0; i < len; i++) {
            address member = rotationOrder[i];
            SlotBid storage bid = slotBids[circleId][member];
            if (!bid.active) continue;

            uint8 assignedSlot = uint8(i + 1);
            uint256 bidAmount = bid.amount;
            uint8 targetSlot = bid.targetSlot;
            bid.active = false;
            bid.amount = 0;

            bool won = bidAmount >= slotAuctionFloor &&
                assignedSlot <= targetSlot &&
                assignedSlot < len;

            if (won) {
                uint256 protocolFee = (bidAmount * SLOT_AUCTION_PROTOCOL_FEE_BPS) / BPS_DENOMINATOR;
                uint256 laterPool = bidAmount - protocolFee;
                uint256 laterCount = len - assignedSlot;
                uint256 perLaterMember = laterPool / laterCount;
                uint256 distributed = 0;

                for (uint256 j = assignedSlot; j < len; j++) {
                    if (perLaterMember > 0) {
                        distributed += perLaterMember;
                        usdt0.safeTransfer(rotationOrder[j], perLaterMember);
                    }
                }
                // Send 10% protocol cut + any integer division dust to protocolTreasury
                uint256 totalProtocol = bidAmount - distributed;
                if (totalProtocol > 0) {
                    usdt0.safeTransfer(protocolTreasury, totalProtocol);
                }

                emit SlotAuctionSettled(
                    circleId,
                    member,
                    assignedSlot,
                    bidAmount,
                    totalProtocol,
                    distributed
                );
            } else {
                usdt0.safeTransfer(member, bidAmount);
                emit SlotBidRefunded(circleId, member, bidAmount);
            }
        }
    }

    function _min3(uint256 a, uint256 b, uint256 c) internal pure returns (uint256) {
        uint256 m = a < b ? a : b;
        return m < c ? m : c;
    }
}
