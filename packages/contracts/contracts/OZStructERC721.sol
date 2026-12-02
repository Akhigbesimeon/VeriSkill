// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC721/ERC721.sol";

/**
 * @title OZStructERC721
 * @notice Benchmark baseline. Plain OpenZeppelin ERC721 with the same six
 *   logical metadata fields as VeriSkillCredential, held in ONE struct per
 *   token, but using full-width types (uint256 / bytes32) — i.e. no packing
 *   at all. Shows what a "just put it in a struct" approach actually costs
 *   when the author does not think about slot layout.
 *
 *   NOT used in production. Local benchmark only.
 *
 * @dev Storage per token (6 metadata slots used, vs. PackedERC721's 3):
 *   Slot 0: layer       (uint256, 32 bytes)
 *   Slot 1: status      (uint256, 32 bytes)
 *   Slot 2: issuedAt    (uint256, 32 bytes)
 *   Slot 3: updatedAt   (uint256, 32 bytes)
 *   Slot 4: skillId     (bytes32)
 *   Slot 5: commitHash  (bytes32)
 */
contract OZStructERC721 is ERC721 {

    struct Credential {
        uint256 layer;
        uint256 status;
        uint256 issuedAt;
        uint256 updatedAt;
        bytes32 skillId;
        bytes32 commitHash;
    }

    uint256 private _nextTokenId;
    mapping(uint256 => Credential) private _credentials;

    constructor() ERC721("OZ Struct ERC721", "OZS") {
        _nextTokenId = 1;
    }

    function mint(
        address to,
        bytes32 skillId,
        bytes32 commitHash,
        uint8 layer
    ) external returns (uint256) {
        uint256 tokenId = _nextTokenId++;

        _credentials[tokenId] = Credential({
            layer:      layer,
            status:     0,
            issuedAt:   block.timestamp,
            updatedAt:  block.timestamp,
            skillId:    skillId,
            commitHash: commitHash
        });

        _mint(to, tokenId); // ERC721 base: writes _owners[tokenId]

        return tokenId;
    }
}
