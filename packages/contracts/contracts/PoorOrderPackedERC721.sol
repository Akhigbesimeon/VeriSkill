// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC721/ERC721.sol";

/**
 * @title PoorOrderPackedERC721
 * @notice Benchmark baseline. Same narrow types as PackedERC721
 *   (uint8/uint8/uint40/uint40/bytes32/bytes32) but declared in an order
 *   that defeats Solidity's slot packer: each small field is immediately
 *   followed by a 32-byte field, so it cannot share a slot with its
 *   neighbour. Illustrates that narrow types alone do not save gas —
 *   declaration order does.
 *
 *   NOT used in production. Local benchmark only.
 *
 * @dev Storage per token (5 metadata slots used, vs. PackedERC721's 3):
 *   Slot 0: layer       (uint8, 31 bytes padding — next field is bytes32)
 *   Slot 1: skillId     (bytes32)
 *   Slot 2: status      (uint8, 31 bytes padding — next field is bytes32)
 *   Slot 3: commitHash  (bytes32)
 *   Slot 4: issuedAt + updatedAt (uint40 + uint40, trailing padding)
 */
contract PoorOrderPackedERC721 is ERC721 {

    struct Credential {
        uint8   layer;
        bytes32 skillId;
        uint8   status;
        bytes32 commitHash;
        uint40  issuedAt;
        uint40  updatedAt;
    }

    uint256 private _nextTokenId;
    mapping(uint256 => Credential) private _credentials;

    constructor() ERC721("Poor Order Packed ERC721", "POOR") {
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
            skillId:    skillId,
            status:     0,
            commitHash: commitHash,
            issuedAt:   uint40(block.timestamp),
            updatedAt:  uint40(block.timestamp)
        });

        _mint(to, tokenId); // ERC721 base: writes _owners[tokenId]

        return tokenId;
    }
}
