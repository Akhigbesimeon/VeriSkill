// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC721/ERC721.sol";

/**
 * @title BytesBlobERC721
 * @notice Benchmark baseline. Same six logical fields as VeriSkillCredential,
 *   but shoved into a single abi.encode'd `bytes` blob per token
 *   (mapping(uint256 => bytes)). This is a common "I'll just serialise it"
 *   anti-pattern: it looks compact in source but pays for a length word plus
 *   one SSTORE per 32-byte chunk of the encoded payload.
 *
 *   NOT used in production. Local benchmark only.
 *
 * @dev abi.encode of (uint256, uint256, uint256, uint256, bytes32, bytes32)
 *   is a fixed 192-byte payload. A `bytes` storage mapping writes one slot
 *   for length plus ceil(192/32) = 6 slots for data = 7 slots per token,
 *   excluding the ERC721 _owners slot.
 */
contract BytesBlobERC721 is ERC721 {

    uint256 private _nextTokenId;
    mapping(uint256 => bytes) private _blob;

    constructor() ERC721("Bytes Blob ERC721", "BLOB") {
        _nextTokenId = 1;
    }

    function mint(
        address to,
        bytes32 skillId,
        bytes32 commitHash,
        uint8 layer
    ) external returns (uint256) {
        uint256 tokenId = _nextTokenId++;

        _blob[tokenId] = abi.encode(
            uint256(layer),
            uint256(0),              // status
            block.timestamp,         // issuedAt
            block.timestamp,         // updatedAt
            skillId,
            commitHash
        );

        _mint(to, tokenId); // ERC721 base: writes _owners[tokenId]

        return tokenId;
    }
}
