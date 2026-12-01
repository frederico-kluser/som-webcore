// The weights format v1 (docs/spec/weights-format.md, section 7): the engine's reader against the
// conformance vectors of tests/fixtures/weights-format/ (tools/weights-format/vectors.py), the same
// ones the independent Python reader passes. Each file is streamed in small pieces, so that blocks,
// the header and the tensors break at awkward places; with its manifest, block by block as the engine
// reads (verifiedBlocks). A format error is a TypeError or a RangeError; an integrity error, an
// IntegrityError; nothing else is accepted.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { IntegrityError, verifiedBlocks } from '../src/integrity.js';
import { readSafetensors } from '../src/safetensors.js';

const DIR = resolve(fileURLToPath(new URL('../../../tests/fixtures/weights-format', import.meta.url)));
const index = JSON.parse(readFileSync(join(DIR, 'vectors.json'), 'utf8'));

/** A file in pieces of `size` bytes. @param {Uint8Array} data @param {number} size */
async function* pieces(data, size) {
  for (let at = 0; at < data.length; at += size) yield data.slice(at, at + size);
}

/**
 * The engine's read of one vector: the tensors delivered, or the error.
 * @param {any} v @param {number} size
 */
export async function readVector(v, size) {
  const data = new Uint8Array(readFileSync(join(DIR, v.file)));
  const source = v.manifest ? verifiedBlocks(pieces(data, size), JSON.parse(readFileSync(join(DIR, v.manifest), 'utf8'))) : pieces(data, size);
  /** @type {Map<string, number>} */
  const got = new Map();
  const header = await readSafetensors(source, {
    header() {},
    data(t, bytes) {
      got.set(t.name, (got.get(t.name) ?? 0) + bytes.length);
    },
  });
  for (const t of header.tensors) assert.equal(got.get(t.name) ?? 0, t.bytes, `${t.name}: every byte delivered`);
  return header;
}

for (const v of index.vectors) {
  test(`${v.file}: ${v.valid ? 'valid' : `invalid (${v.error})`} — ${v.why}`, async () => {
    for (const size of [1, 7, 64, 1 << 20]) {
      if (v.valid) {
        await readVector(v, size);
        continue;
      }
      await assert.rejects(readVector(v, size), (/** @type {any} */ error) => {
        const ok = v.error === 'integrity' ? error instanceof IntegrityError : error instanceof TypeError || error instanceof RangeError;
        assert.ok(ok, `expected a ${v.error} error, got ${error?.name}: ${error?.message}`);
        return true;
      }, `pieces of ${size} bytes`);
    }
  });
}
