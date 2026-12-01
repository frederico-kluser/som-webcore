// Block-by-block integrity for the weight stream (activity K-03). The artifact's manifest
// (tools/convert/convert.py) lists the SHA-256 of every block of `blockSize` bytes; this module
// regroups an incoming stream into those blocks, hashes each one with WebCrypto and hands it on
// only when it matches — so no unverified byte reaches the GPU. The manifest itself is pinned by
// its own SHA-256 (the catalog), which makes the chain file → blocks → manifest → catalog.
//
// Memory: one block (4 MiB) plus the chunk in flight — the "2 blocks + 16 MiB" budget of K-03.

import { blocksOf } from './blocks.js';

/** A weights file that does not match its manifest. */
export class IntegrityError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'IntegrityError';
  }
}

/** @param {ArrayBuffer} digest */
function hex(digest) {
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * SHA-256 of bytes, hex.
 * @param {BufferSource} bytes
 */
export async function sha256Hex(bytes) {
  return hex(await globalThis.crypto.subtle.digest('SHA-256', bytes));
}

/**
 * @typedef {object} WeightsManifest
 * @property {number} size file size in bytes
 * @property {string} sha256 file SHA-256 (recorded; the blocks are what is checked as data arrives)
 * @property {number} blockSize
 * @property {string[]} blocks SHA-256 of each block, in order
 */

/** The largest block a manifest may ask for (the engine writes 4 MiB). */
export const MAX_BLOCK = 64 * 1024 * 1024;

/**
 * Regroups a source into the manifest's blocks (one reused buffer, see blocks.js) and yields each
 * block once its SHA-256 matches. Each yielded view is valid until the consumer asks for the next.
 * @param {import('./blocks.js').ByteSource} source
 * @param {WeightsManifest} manifest
 * @param {{ onBlock?: (index: number, bytes: number) => void }} [options]
 * @returns {AsyncIterable<Uint8Array>}
 */
export function verifiedBlocks(source, manifest, options = {}) {
  const { blockSize, blocks, size } = manifest;
  // A block is held whole while its hash is checked: at most 64 MiB, a multiple of 4 (docs/spec/weights-format.md, 3).
  if (!Number.isSafeInteger(blockSize) || blockSize <= 0 || blockSize % 4 !== 0 || blockSize > MAX_BLOCK) throw new IntegrityError('manifest: invalid blockSize');
  if (!Array.isArray(blocks) || !Number.isSafeInteger(size) || size < 0) throw new IntegrityError('manifest: invalid blocks or size');
  if (Math.ceil(size / blockSize) !== blocks.length) throw new IntegrityError(`manifest: ${blocks.length} block hashes for ${size} bytes`);
  return {
    async *[Symbol.asyncIterator]() {
      let index = 0;
      let total = 0;
      for await (const block of blocksOf(source, blockSize)) {
        total += block.length;
        if (index >= blocks.length || total > size) throw new IntegrityError(`more data than the manifest's ${size} bytes`);
        const got = await sha256Hex(/** @type {Uint8Array<ArrayBuffer>} */ (block));
        if (got !== blocks[index]) throw new IntegrityError(`block ${index} (${block.length} bytes at ${index * blockSize}) has SHA-256 ${got}, the manifest says ${blocks[index]}`);
        options.onBlock?.(index, block.length);
        yield block;
        index += 1;
      }
      if (total !== size || index !== blocks.length) throw new IntegrityError(`the stream ended at ${total} of ${size} bytes`);
    },
  };
}
