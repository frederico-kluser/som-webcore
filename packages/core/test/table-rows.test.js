// The rows of an embedding table kept off the GPU (C-03, src/engine-host.js tableRows): read from the
// stored file through a cache, in the order of the ids, with the scales of an 8-bit table.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { tableRows } from '../src/engine-host.js';

/** A stored file in memory, counting the reads. @param {Uint8Array} file */
function fileReader(file) {
  const stats = { reads: 0, closed: false };
  return {
    stats,
    async read(/** @type {number} */ offset, /** @type {Uint8Array} */ into) {
      stats.reads += 1;
      into.set(file.subarray(offset, offset + into.length));
    },
    close() {
      stats.closed = true;
    },
  };
}

test('the rows come in the order of the ids, each read once while it stays in the cache', async () => {
  const file = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);
  const reader = fileReader(file);
  const table = { offset: 100, rowBytes: 8, scale: { offset: 900, rowBytes: 2 } };
  const rows = tableRows(reader, table, 3);
  const out = new Uint8Array(4 * 8);
  const scales = new Uint8Array(4 * 2);
  await rows.read([5, 1, 5, 7], out, scales);
  for (const [k, id] of [5, 1, 5, 7].entries()) {
    assert.deepEqual(out.subarray(k * 8, k * 8 + 8), file.subarray(100 + id * 8, 108 + id * 8), `row ${id}`);
    assert.deepEqual(scales.subarray(k * 2, k * 2 + 2), file.subarray(900 + id * 2, 902 + id * 2), `scale ${id}`);
  }
  assert.equal(reader.stats.reads, 6, 'ids 5, 1 and 7, each a row and a scale: the second 5 from the cache');
  await rows.read([1, 7], out.subarray(0, 16), scales.subarray(0, 4));
  assert.equal(reader.stats.reads, 6, 'the next question about the same input reads nothing');
  await rows.read([2, 3], out.subarray(0, 16), null);
  assert.equal(reader.stats.reads, 10, 'new ids are read; the cache keeps the last 3');
  await rows.read([5], out.subarray(0, 8), null);
  assert.equal(reader.stats.reads, 12, 'the oldest left the cache');
  rows.close();
  assert.equal(reader.stats.closed, true);
});
