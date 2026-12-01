import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { IntegrityError, verifiedBlocks } from '../src/integrity.js';

/** @param {Uint8Array} bytes @param {number} blockSize */
function manifestOf(bytes, blockSize) {
  const blocks = [];
  for (let i = 0; i < bytes.length; i += blockSize) blocks.push(createHash('sha256').update(bytes.subarray(i, i + blockSize)).digest('hex'));
  return { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), blockSize, blocks };
}

/** @param {Uint8Array} bytes @param {number} size */
async function* chunks(bytes, size) {
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size);
}

/** @param {AsyncIterable<Uint8Array>} it */
async function collect(it) {
  const parts = [];
  for await (const b of it) parts.push(Uint8Array.from(b));
  return Buffer.concat(parts);
}

const data = Uint8Array.from({ length: 1000 }, (_, i) => (i * 37) % 251);

test('blocks pass through unchanged when every hash matches, whatever the chunking', async () => {
  const manifest = manifestOf(data, 64);
  for (const size of [1, 7, 64, 65, 999, 4096]) {
    const out = await collect(verifiedBlocks(chunks(data, size), manifest));
    assert.deepEqual(new Uint8Array(out), data, `chunk ${size}`);
  }
});

test('one flipped byte, a short file or extra bytes abort with IntegrityError', async () => {
  const manifest = manifestOf(data, 64);
  const flipped = Uint8Array.from(data);
  flipped[700] ^= 1;
  await assert.rejects(collect(verifiedBlocks(chunks(flipped, 100), manifest)), (e) => e instanceof IntegrityError && /block 10/.test(e.message));
  await assert.rejects(collect(verifiedBlocks(chunks(data.subarray(0, 990), 100), manifest)), IntegrityError);
  await assert.rejects(collect(verifiedBlocks(chunks(new Uint8Array([...data, 1, 2, 3, 4]), 100), manifest)), IntegrityError);
  assert.throws(() => verifiedBlocks(chunks(data, 10), { ...manifest, blocks: manifest.blocks.slice(1) }), IntegrityError);
});

test('nothing after a bad block is handed on', async () => {
  const manifest = manifestOf(data, 64);
  const bad = Uint8Array.from(data);
  bad[10] ^= 0xff;
  let seen = 0;
  await assert.rejects(async () => {
    for await (const block of verifiedBlocks(chunks(bad, 32), manifest)) seen += block.length;
  }, IntegrityError);
  assert.equal(seen, 0);
});
