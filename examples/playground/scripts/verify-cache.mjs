// The verification cache of the local demo server: the SHA-256 of every model file it checked, by
// path, size and modification time, kept in the model cache's derived/ folder. With six models the
// cache holds about 7 GB, and hashing all of it on every start takes long; an unchanged file (same
// path, size and mtime) is not hashed again, and a file whose size or mtime changed is.
//
// The server still compares every digest with the catalog, and the browser checks every file and
// every block of the weights again before they reach the GPU (packages/core/src/store.js): a stale
// entry here can never put an unchecked byte on the GPU. `--rehash` ignores the cache for one start.

import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** The file name of the cache, in <model cache>/derived/. */
export const VERIFY_FILE = 'playground-sha256.json';

/** @param {string} path @returns {Promise<string>} */
export async function sha256File(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

/**
 * @typedef {{ size: number, mtimeMs: number, sha256: string }} VerifiedEntry
 */

/**
 * Opens the verification cache at `file`. Nothing is written until `save()`.
 * @param {string} file
 * @param {{ rehash?: boolean, hash?: (path: string) => Promise<string> }} [options]
 *   rehash: hash every file again (the entries are rewritten); hash: replaces sha256File (tests)
 */
export function openVerifier(file, { rehash = false, hash = sha256File } = {}) {
  /** @type {Record<string, VerifiedEntry>} */
  let entries = {};
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    if (data && data.schemaVersion === 1 && data.files && typeof data.files === 'object') entries = data.files;
  } catch {
    // The first start, or a cache that cannot be read: every file is hashed and the cache rewritten.
  }
  let changed = false;
  const counts = { hashed: 0, cached: 0 };
  return {
    counts,
    /**
     * The SHA-256 of a file: the cached one when its size and mtime did not change, else a new hash.
     * @param {string} path absolute path
     * @param {{ size: number, mtimeMs: number }} stat
     */
    async sha256(path, stat) {
      const known = entries[path];
      if (!rehash && known && known.size === stat.size && known.mtimeMs === stat.mtimeMs && /^[0-9a-f]{64}$/.test(String(known.sha256))) {
        counts.cached += 1;
        return known.sha256;
      }
      const digest = await hash(path);
      counts.hashed += 1;
      entries[path] = { size: stat.size, mtimeMs: stat.mtimeMs, sha256: digest };
      changed = true;
      return digest;
    },
    /**
     * Writes the cache when something changed, dropping the entries of files that are gone. A cache
     * that cannot be written only costs a full hash on the next start.
     * @returns {{ written: boolean, error?: string }}
     */
    save() {
      for (const path of Object.keys(entries)) {
        try {
          statSync(path);
        } catch {
          delete entries[path];
          changed = true;
        }
      }
      if (!changed) return { written: false };
      try {
        mkdirSync(dirname(file), { recursive: true });
        const temporary = `${file}.${process.pid}.tmp`;
        const body = {
          schemaVersion: 1,
          note: 'SHA-256 of the model files the playground server checked (examples/playground/scripts/verify-cache.mjs); safe to delete.',
          files: entries,
        };
        writeFileSync(temporary, `${JSON.stringify(body, null, 1)}\n`);
        renameSync(temporary, file);
        changed = false;
        return { written: true };
      } catch (error) {
        return { written: false, error: String(/** @type {Error} */ (error)?.message ?? error) };
      }
    },
  };
}
