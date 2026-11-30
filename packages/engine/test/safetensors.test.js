import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseHeader, readSafetensors } from '../src/safetensors.js';

/**
 * A safetensors file from { name: [dtype, shape, bytes] }, tensors in insertion order.
 * @param {Record<string, [string, number[], Uint8Array]>} tensors
 */
function file(tensors, metadata = { format: 'test' }) {
  /** @type {Record<string, any>} */
  const header = { __metadata__: metadata };
  let offset = 0;
  const parts = [];
  for (const [name, [dtype, shape, bytes]] of Object.entries(tensors)) {
    header[name] = { dtype, shape, data_offsets: [offset, offset + bytes.length] };
    offset += bytes.length;
    parts.push(bytes);
  }
  const text = new TextEncoder().encode(JSON.stringify(header));
  const padded = new Uint8Array(Math.ceil(text.length / 8) * 8).fill(32);
  padded.set(text);
  const out = new Uint8Array(8 + padded.length + offset);
  new DataView(out.buffer).setBigUint64(0, BigInt(padded.length), true);
  out.set(padded, 8);
  let at = 8 + padded.length;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** @param {Uint8Array} bytes @param {number} size */
async function* chunks(bytes, size) {
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size);
}

const a = new Uint8Array(new Float32Array([1, 2, 3, 4]).buffer);
const b = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);

test('every chunking delivers every byte to the right tensor and offset', async () => {
  const bytes = file({ a: ['F32', [2, 2], a], b: ['I8', [8], b] });
  for (const size of [1, 3, 7, 8, 13, 64, 4096]) {
    /** @type {Record<string, Uint8Array>} */
    const got = { a: new Uint8Array(16), b: new Uint8Array(8) };
    const header = await readSafetensors(chunks(bytes, size), {
      header() {},
      data(t, piece, within) {
        got[t.name].set(piece, within);
      },
    });
    assert.deepEqual([...got.a], [...a], `chunk ${size}`);
    assert.deepEqual([...got.b], [...b], `chunk ${size}`);
    assert.equal(header.metadata.format, 'test');
    assert.equal(header.dataBytes, 24);
  }
});

test('a ReadableStream works as a source', async () => {
  const bytes = file({ a: ['F32', [4], a] });
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(bytes.subarray(0, 5));
      c.enqueue(bytes.subarray(5));
      c.close();
    },
  });
  let n = 0;
  await readSafetensors(stream, {
    header() {},
    data(_t, piece) {
      n += piece.length;
    },
  });
  assert.equal(n, 16);
});

test('malformed files are rejected', async () => {
  const sink = { header() {}, data() {} };
  const truncated = file({ a: ['F32', [4], a] }).subarray(0, -3);
  await assert.rejects(readSafetensors(chunks(truncated, 8), sink), /ended at 13 of 16/);
  const trailing = new Uint8Array([...file({ a: ['F32', [4], a] }), 0, 0, 0, 0]);
  await assert.rejects(readSafetensors(chunks(trailing, 8), sink), /after the last tensor/);
  await assert.rejects(readSafetensors(chunks(new Uint8Array(5), 8), sink), /ended before the header/);
  const json = (/** @type {object} */ h) => new TextEncoder().encode(JSON.stringify(h));
  assert.throws(() => parseHeader(json({ a: { dtype: 'F32', shape: [4], data_offsets: [4, 20] } }), 1), /gap or overlap/);
  assert.throws(() => parseHeader(json({ a: { dtype: 'F32', shape: [3], data_offsets: [0, 16] } }), 1), /needs 12/);
  assert.throws(() => parseHeader(json({ a: { dtype: 'F64', shape: [1], data_offsets: [0, 8] } }), 1), /unsupported dtype/);
  assert.throws(() => parseHeader(new TextEncoder().encode('{not json'), 1), /invalid header JSON/);
});

export { file as safetensorsFile };
