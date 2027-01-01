// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {IPQKeyRegistry} from "./interfaces/IPQKeyRegistry.sol";
import {IAjoCreditSBT} from "./interfaces/IAjoCreditSBT.sol";

/**
 * @title AjoCreditSBT
 * @notice Soulbound ERC-721 Credit Passport backed by SLH-DSA-SHA2-128s post-quantum
 *         attestations verified directly on X Layer's SLH-DSA precompile (0x786C...0101).
 *         - Non-transferable: transferFrom, safeTransferFrom, approve, setApprovalForAll revert.
 *         - Mint/upgrade requires a valid SLH-DSA-SHA2-128s attestation from the AI Treasurer.
 *         - Maintains an onchain consecutive on-time round streak counter fed by AjoSafeCore.
 */
contract AjoCreditSBT is ERC721, IAjoCreditSBT {
    using Strings for uint256;
    using Strings for uint32;
    using Strings for uint16;
    using Strings for uint8;

    IPQKeyRegistry public immutable pqRegistry;
    address public immutable deployer;
    address public ajoCore;

    uint256 public nextTokenId = 1;

    mapping(address => uint256) public tokenIdOf;
    mapping(uint256 => address) public holderOf;
    mapping(address => CreditPassport) internal _passports;

    event CoreBound(address indexed ajoCore);
    event StreakUpdated(address indexed member, uint32 currentStreak, uint32 bestStreak);
    event StreakReset(address indexed member, uint32 previousStreak);
    event CycleCompletionRecorded(
        uint256 indexed circleId,
        address indexed member,
        uint256 memberSettledVolume,
        uint8 onTimeRounds,
        uint8 totalRounds,
        uint8 defaults
    );
    event CreditPassportMinted(
        address indexed member,
        uint256 indexed tokenId,
        uint256 indexed circleId,
        uint8 tier,
        uint32 cyclesCompleted,
        uint256 totalUsdtSettled,
        uint16 onTimeRatioBps,
        bytes32 attestationHash
    );
    event CreditPassportUpgraded(
        address indexed member,
        uint256 indexed tokenId,
        uint256 indexed circleId,
        uint8 tier,
        uint32 cyclesCompleted,
        uint256 totalUsdtSettled,
        uint16 onTimeRatioBps,
        bytes32 attestationHash
    );

    error ZeroAddress();
    error CoreAlreadyBound();
    error UnauthorizedCoreCaller(address caller);
    error UnauthorizedDeployer(address caller);
    error SoulboundNonTransferable();
    error InvalidTier(uint8 tier);
    error InvalidOnTimeRatio(uint16 ratioBps);
    error TokenDoesNotExist(uint256 tokenId);

    modifier onlyAjoCore() {
        if (msg.sender != ajoCore) revert UnauthorizedCoreCaller(msg.sender);
        _;
    }

    constructor(address _pqRegistry) ERC721("AjoSafe Credit Passport", "AJOCREDIT") {
        if (_pqRegistry == address(0)) revert ZeroAddress();
        pqRegistry = IPQKeyRegistry(_pqRegistry);
        deployer = msg.sender;
    }

    /**
     * @notice One-time immutable binding to AjoSafeCore immediately after deployment.
     *         Cannot be called again once bound.
     */
    function bindCore(address _ajoCore) external {
        if (msg.sender != deployer) revert UnauthorizedDeployer(msg.sender);
        if (ajoCore != address(0)) revert CoreAlreadyBound();
        if (_ajoCore == address(0)) revert ZeroAddress();
        ajoCore = _ajoCore;
        emit CoreBound(_ajoCore);
    }

    /**
     * @notice Mints or upgrades a member's soulbound Credit Passport using a verified
     *         SLH-DSA-SHA2-128s attestation signed by the AI Treasurer.
     */
    function mintOrUpgradePassport(
        address member,
        uint256 circleId,
        uint32 cyclesCompleted,
        uint256 totalUsdtSettled,
        uint16 onTimeRatioBps,
        uint8 tier,
        bytes calldata slhPublicKey,
        bytes calldata slhSignature,
        uint256 nonce,
        uint256 expiry
    ) external returns (uint256 tokenId) {
        if (member == address(0)) revert ZeroAddress();
        if (tier < 1 || tier > 5) revert InvalidTier(tier);
        if (onTimeRatioBps > 10_000) revert InvalidOnTimeRatio(onTimeRatioBps);

        bytes32 extraDataHash = keccak256(
            abi.encode(cyclesCompleted, totalUsdtSettled, onTimeRatioBps, tier)
        );
        IPQKeyRegistry.PQPayload memory payload = IPQKeyRegistry.PQPayload({
            chainId: pqRegistry.EXPECTED_CHAIN_ID(),
            targetContract: address(this),
            circleId: circleId,
            actionType: pqRegistry.ACTION_MINT_CREDIT_SBT(),
            amount: totalUsdtSettled,
            recipient: member,
            extraDataHash: extraDataHash,
            nonce: nonce,
            expiry: expiry
        });

        // Verifies SLH-DSA-SHA2-128s signature directly via X Layer precompile 0x786C...0101
        // and consumes nonce onchain.
        pqRegistry.verifyAndConsumeAITreasurerSLHDSA(payload, slhPublicKey, slhSignature);

        bytes32 attestationHash = pqRegistry.hashPayload(payload);
        CreditPassport storage p = _passports[member];
        p.cyclesCompleted = cyclesCompleted;
        p.totalUsdtSettled = totalUsdtSettled;
        p.onTimeRatioBps = onTimeRatioBps;
        p.tier = tier;
        p.updatedAt = uint64(block.timestamp);
        p.lastAttestationHash = attestationHash;

        tokenId = tokenIdOf[member];
        if (tokenId == 0) {
            tokenId = nextTokenId++;
            tokenIdOf[member] = tokenId;
            holderOf[tokenId] = member;
            _safeMint(member, tokenId);
            emit CreditPassportMinted(
                member,
                tokenId,
                circleId,
                tier,
                cyclesCompleted,
                totalUsdtSettled,
                onTimeRatioBps,
                attestationHash
            );
        } else {
            emit CreditPassportUpgraded(
                member,
                tokenId,
                circleId,
                tier,
                cyclesCompleted,
                totalUsdtSettled,
                onTimeRatioBps,
                attestationHash
            );
        }
    }

    /**
     * @notice Increments a member's consecutive on-time contribution streak (called by AjoSafeCore).
     */
    function recordOnTimeRound(address member) external override onlyAjoCore {
        CreditPassport storage p = _passports[member];
        p.currentStreak += 1;
        if (p.currentStreak > p.bestStreak) {
            p.bestStreak = p.currentStreak;
        }
        emit StreakUpdated(member, p.currentStreak, p.bestStreak);
    }

    /**
     * @notice Resets a member's active streak to 0 upon default resolution (called by AjoSafeCore).
     */
    function recordDefault(address member) external override onlyAjoCore {
        CreditPassport storage p = _passports[member];
        uint32 prev = p.currentStreak;
        p.currentStreak = 0;
        emit StreakReset(member, prev);
    }

    /**
     * @notice Emits an immutable cycle-completion record for SLH-DSA passport attestation.
     */
    function recordCycleCompletion(
        uint256 circleId,
        address member,
        uint256 memberSettledVolume,
        uint8 onTimeRounds,
        uint8 totalRounds,
        uint8 defaults
    ) external override onlyAjoCore {
        emit CycleCompletionRecorded(
            circleId,
            member,
            memberSettledVolume,
            onTimeRounds,
            totalRounds,
            defaults
        );
    }

    /**
     * @notice Public credit tier view for external lenders and DeFi protocols (0 = none, 1–5 = Bronze..Diamond).
     */
    function getCreditTier(address member) external view override returns (uint8) {
        return _passports[member].tier;
    }

    function getCreditPassport(
        address member
    ) external view override returns (CreditPassport memory) {
        return _passports[member];
    }

    function getOnTimeStreak(
        address member
    ) external view override returns (uint32 currentStreak, uint32 bestStreak) {
        CreditPassport storage p = _passports[member];
        return (p.currentStreak, p.bestStreak);
    }

    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        address member = holderOf[tokenId];
        if (member == address(0)) revert TokenDoesNotExist(tokenId);
        CreditPassport memory p = _passports[member];

        string memory tierLabel = _tierName(p.tier);
        string memory json = string(
            abi.encodePacked(
                '{"name":"AjoSafe Credit Passport #',
                tokenId.toString(),
                '","description":"Post-quantum soulbound credit passport attested with SLH-DSA-SHA2-128s on X Layer.",',
                '"attributes":[',
                '{"trait_type":"Tier","value":"',
                tierLabel,
                '"},',
                '{"trait_type":"Tier Level","value":',
                p.tier.toString(),
                '},',
                '{"trait_type":"Cycles Completed","value":',
                p.cyclesCompleted.toString(),
                '},',
                '{"trait_type":"Total USDT0 Settled (micro)","value":',
                p.totalUsdtSettled.toString(),
                '},',
                '{"trait_type":"On-Time Ratio (bps)","value":',
                p.onTimeRatioBps.toString(),
                '},',
                '{"trait_type":"Current Streak","value":',
                p.currentStreak.toString(),
                '},',
                '{"trait_type":"Best Streak","value":',
                p.bestStreak.toString(),
                '},',
                '{"trait_type":"PQ Signature Scheme","value":"SLH-DSA-SHA2-128s"}',
                ']}'
            )
        );
        return string(abi.encodePacked("data:application/json;base64,", Base64.encode(bytes(json))));
    }

    // -------------------------------------------------------------------------
    // Soulbound enforcement: non-transferable and non-approvable
    // -------------------------------------------------------------------------

    function approve(address, uint256) public pure override {
        revert SoulboundNonTransferable();
    }

    function setApprovalForAll(address, bool) public pure override {
        revert SoulboundNonTransferable();
    }

    function _update(
        address to,
        uint256 tokenId,
        address auth
    ) internal override returns (address) {
        address from = _ownerOf(tokenId);
        if (from != address(0)) {
            revert SoulboundNonTransferable();
        }
        return super._update(to, tokenId, auth);
    }

    function _tierName(uint8 tier) internal pure returns (string memory) {
        if (tier == 1) return "Bronze";
        if (tier == 2) return "Silver";
        if (tier == 3) return "Gold";
        if (tier == 4) return "Platinum";
        if (tier == 5) return "Diamond";
        return "Unrated";
    }
}
