// Fixed-size blocks from a byte source, in ONE reused buffer (activity K-03): the weights never sit
// whole in JavaScript memory, and reading them leaves no garbage behind.
//
// Sources, from the best to the most general:
//   - a ReadableStream of bytes (fetch().body): read with a BYOB reader into the block itself, so
//     the browser writes straight into our buffer — no chunk objects at all;
//   - an object with read(view) → bytes read (Node's FileHandle.read, or a test double): the same;
//   - any ReadableStream or async iterable of Uint8Array: each chunk is copied into the block (the
//     chunks themselves are the source's garbage, not ours).
// Each yielded view stays valid until the consumer asks for the next block.

import { chunksOf } from './safetensors.js';

/**
 * @typedef {{ read(view: Uint8Array): Promise<number> }} ViewSource
 * @typedef {AsyncIterable<Uint8Array> | ReadableStream<Uint8Array> | ViewSource} ByteSource
 */

/**
 * @param {ByteSource} source
 * @param {number} blockSize
 * @returns {AsyncIterable<Uint8Array>}
 */
export function blocksOf(source, blockSize) {
  if (!Number.isSafeInteger(blockSize) || blockSize <= 0) throw new RangeError(`invalid block size ${blockSize}`);
  // A plain read(view) source only when it is neither a web stream nor iterable: Node's Readable
  // also has a read() method, with another meaning, and must go through the generic path.
  const viewSource = /** @type {ViewSource} */ (source);
  const any = /** @type {any} */ (source);
  if (typeof viewSource.read === 'function' && typeof any.getReader !== 'function' && typeof any[Symbol.asyncIterator] !== 'function') return fromViews(viewSource, blockSize);
  const stream = /** @type {ReadableStream<Uint8Array>} */ (source);
  if (typeof stream.getReader === 'function') {
    /** @type {ReadableStreamBYOBReader | null} */
    let byob;
    try {
      byob = stream.getReader({ mode: 'byob' });
    } catch {
      byob = null; // not a byte stream: the generic path below
    }
    if (byob) return fromByob(byob, blockSize);
  }
  return fromChunks(/** @type {AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>} */ (source), blockSize);
}

/** @param {ReadableStreamBYOBReader} reader @param {number} blockSize */
function fromByob(reader, blockSize) {
  return {
    async *[Symbol.asyncIterator]() {
      let buffer = new ArrayBuffer(blockSize);
      try {
        for (;;) {
          let filled = 0;
          let done = false;
          while (filled < blockSize) {
            const r = await reader.read(new Uint8Array(buffer, filled, blockSize - filled));
            if (r.value) buffer = r.value.buffer; // the read transfers the buffer back to us
            if (r.done) {
              done = true;
              break;
            }
            filled += /** @type {Uint8Array} */ (r.value).byteLength;
          }
          if (filled > 0) yield new Uint8Array(buffer, 0, filled);
          if (done) return;
        }
      } finally {
        reader.releaseLock();
      }
    },
  };
}

/** @param {ViewSource} source @param {number} blockSize */
function fromViews(source, blockSize) {
  return {
    async *[Symbol.asyncIterator]() {
      const block = new Uint8Array(blockSize);
      for (;;) {
        let filled = 0;
        while (filled < blockSize) {
          const n = await source.read(block.subarray(filled));
          if (!n) break;
          filled += n;
        }
        if (filled > 0) yield block.subarray(0, filled);
        if (filled < blockSize) return;
      }
    },
  };
}

/** @param {AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>} source @param {number} blockSize */
function fromChunks(source, blockSize) {
  return {
    async *[Symbol.asyncIterator]() {
      const block = new Uint8Array(blockSize);
      let filled = 0;
      for await (const chunk of chunksOf(source)) {
        let at = 0;
        while (at < chunk.length) {
          const take = Math.min(blockSize - filled, chunk.length - at);
          block.set(chunk.subarray(at, at + take), filled);
          filled += take;
          at += take;
          if (filled === blockSize) {
            yield block.subarray(0, filled);
            filled = 0;
          }
        }
      }
      if (filled > 0) yield block.subarray(0, filled);
    },
  };
}
