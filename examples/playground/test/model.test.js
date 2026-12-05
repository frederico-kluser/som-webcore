// The server side of the model picker (scripts/model.mjs, scripts/verify-cache.mjs): every file key
// of a runtime model, the names the demo shows, the models skipped when the cache lacks them, the
// committed block manifest, and the verification cache that spares a full hash on every start.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { catalogFiles, defaultModelId, labelOf, prepareModel, syntheticVariants } from '../scripts/model.mjs';
import { openVerifier, sha256File, VERIFY_FILE } from '../scripts/verify-cache.mjs';

const sha = (/** @type {string | Buffer} */ data) => createHash('sha256').update(data).digest('hex');

/** A temporary folder, removed after the test. @param {import('node:test').TestContext} t */
function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pg-model-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Writes `body` at <dir>/<rel> and returns its catalog entry. @param {string} dir @param {string} rel @param {string} body */
function put(dir, rel, body) {
  const path = join(dir, ...rel.split('/'));
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, body);
  return { url: rel, size: Buffer.byteLength(body), sha256: sha(body) };
}

test('catalogFiles reads every file key of a model, with the block manifest of the weights', () => {
  const file = (/** @type {string} */ name) => ({ url: `m/${name}`, size: 1, sha256: '0'.repeat(64) });
  const glide = {
    id: 'glide-0.8b',
    files: {
      config: file('config.json'),
      decisionConfig: file('decision_config.json'),
      readout: file('readout.safetensors'),
      tokenizer: file('tokenizer.json'),
      tokenizerConfig: file('tokenizer_config.json'),
      weights: { ...file('model.safetensors'), manifest: file('original.manifest.json') },
    },
  };
  assert.deepEqual([...catalogFiles(glide)].map(([name]) => name), ['config', 'decisionConfig', 'readout', 'tokenizer', 'tokenizerConfig', 'weights', 'weights.manifest']);
  const laya = { id: 'laya-multilingual', files: { config: file('c'), agentConfig: file('a'), tokenizer: file('t'), tokenizerConfig: file('tc'), weights: { ...file('w'), manifest: file('wm') } } };
  assert.deepEqual([...catalogFiles(laya)].map(([name]) => name), ['config', 'agentConfig', 'tokenizer', 'tokenizerConfig', 'weights', 'weights.manifest']);
  assert.deepEqual([...catalogFiles({ id: 'empty' })], []);
});

test('labelOf shows the catalog name, a known label or the id', () => {
  assert.equal(labelOf({ id: 'glide-2b', name: 'GLiDE 2B' }), 'GLiDE 2B');
  assert.equal(labelOf({ id: 'laya-synthetic' }), 'Laya synthetic test model');
  assert.equal(labelOf({ id: 'laya-multilingual', name: '' }), 'Laya (multilingual)');
  assert.equal(labelOf({ id: 'something-new' }), 'something-new');
});

test('defaultModelId opens the first permissive model, else the first one', () => {
  assert.equal(defaultModelId([{ id: 'crivo-17m', license: { category: 'non-commercial' } }, { id: 'laya-multilingual', license: { category: 'permissive' } }]), 'laya-multilingual');
  assert.equal(defaultModelId([{ id: 'glide-2b', license: { category: 'custom' } }, { id: 'crivo-17m', license: { category: 'non-commercial' } }]), 'glide-2b');
  assert.equal(defaultModelId([]), null);
});

test('the synthetic variants reuse the synthetic files under other ids, licences, languages and memory', () => {
  const base = { id: 'laya-synthetic', tier: 'laya-synthetic/f16', languages: ['mul'], license: { spdx: 'Apache-2.0', category: 'permissive' }, memory: { weights: 10, table: 1, token: 1, row: 1, fixed: 1 }, files: { config: { url: 'x', size: 1, sha256: 'a' } } };
  const [english, big] = syntheticVariants(base);
  assert.equal(english.id, 'laya-synthetic-en');
  assert.deepEqual(english.languages, ['en']);
  assert.equal(english.license.category, 'non-commercial');
  assert.equal(big.id, 'laya-synthetic-big');
  assert.equal(big.license.category, 'custom');
  assert.equal(big.memory.weights, 64 * 1024 ** 3);
  assert.ok(/^Built with /.test(big.attribution));
  for (const variant of [english, big]) {
    assert.equal(variant.files, base.files, 'the same files, so the browser stores them once');
    assert.notEqual(variant.tier, base.tier);
  }
});

test('the verification cache hashes a file once and again only when its size or mtime change', async (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'weights.bin');
  writeFileSync(file, 'one');
  const cacheFile = join(dir, 'derived', VERIFY_FILE);
  let calls = 0;
  const hash = async (/** @type {string} */ path) => {
    calls += 1;
    return sha256File(path);
  };

  const first = openVerifier(cacheFile, { hash });
  assert.equal(await first.sha256(file, statSync(file)), sha('one'));
  assert.equal(calls, 1);
  assert.deepEqual(first.save(), { written: true });
  assert.equal(JSON.parse(readFileSync(cacheFile, 'utf8')).files[file].sha256, sha('one'));

  // A new start: the unchanged file comes from the cache, nothing is hashed or written.
  const second = openVerifier(cacheFile, { hash });
  assert.equal(await second.sha256(file, statSync(file)), sha('one'));
  assert.equal(calls, 1);
  assert.deepEqual(second.counts, { hashed: 0, cached: 1 });
  assert.deepEqual(second.save(), { written: false });

  // A changed file (new size and mtime) is hashed again.
  writeFileSync(file, 'two, longer');
  const third = openVerifier(cacheFile, { hash });
  assert.equal(await third.sha256(file, statSync(file)), sha('two, longer'));
  assert.equal(calls, 2);
  third.save();

  // The same size with a new mtime is hashed again too.
  const later = new Date(Date.now() + 60_000);
  utimesSync(file, later, later);
  const fourth = openVerifier(cacheFile, { hash });
  await fourth.sha256(file, statSync(file));
  assert.equal(calls, 3);
  fourth.save();

  // --rehash hashes even an unchanged file.
  const fifth = openVerifier(cacheFile, { hash, rehash: true });
  await fifth.sha256(file, statSync(file));
  assert.equal(calls, 4);

  // A file that is gone leaves the cache; an unreadable cache only costs a new hash.
  rmSync(file);
  assert.deepEqual(fifth.save(), { written: true });
  assert.deepEqual(JSON.parse(readFileSync(cacheFile, 'utf8')).files, {});
  writeFileSync(cacheFile, 'not json');
  writeFileSync(file, 'three');
  const sixth = openVerifier(cacheFile, { hash });
  assert.equal(await sixth.sha256(file, statSync(file)), sha('three'));
  assert.equal(calls, 5);
});

test('prepareModel serves the complete models, skips the missing or corrupt ones and uses the committed manifest', async (t) => {
  const cache = tempDir(t);
  const root = tempDir(t);
  const lines = /** @type {string[]} */ ([]);
  // A: complete in the cache, except its block manifest, which only the repository has (committed).
  const manifestBody = '{"blocks":[]}';
  for (const id of ['model-a', 'model-c']) {
    mkdirSync(join(root, 'models', 'manifests', id, 'rev-a'), { recursive: true });
    writeFileSync(join(root, 'models', 'manifests', id, 'rev-a', 'original.manifest.json'), manifestBody);
  }
  writeFileSync(join(root, 'models', 'catalog.json'), JSON.stringify({ models: [{ id: 'model-a', repo: 'org/a', revision: 'rev-a' }, { id: 'model-c', repo: 'org/a', revision: 'rev-a' }] }));
  const modelA = {
    id: 'model-a',
    tier: 'model-a/original',
    format: 'glide-encoder',
    name: 'Model A',
    attribution: 'Built with A.',
    languages: ['en'],
    license: { spdx: 'Apache-2.0', category: 'permissive' },
    maxTokens: 512,
    memory: { weights: 100, table: 0, token: 1, row: 0, fixed: 1 },
    files: {
      config: put(cache, 'org/a/rev-a/config.json', '{"a":1}'),
      decisionConfig: put(cache, 'org/a/rev-a/decision_config.json', '{"d":1}'),
      readout: put(cache, 'org/a/rev-a/readout.safetensors', 'readout'),
      tokenizer: put(cache, 'org/a/rev-a/tokenizer.json', '{}'),
      tokenizerConfig: put(cache, 'org/a/rev-a/tokenizer_config.json', '{}'),
      weights: {
        ...put(cache, 'org/a/rev-a/model.safetensors', 'weights of a'),
        manifest: { url: 'derived/org/a/rev-a/som/model-a/original.manifest.json', size: Buffer.byteLength(manifestBody), sha256: sha(manifestBody) },
      },
    },
  };
  // B: its weights never reached the cache.
  const modelB = {
    ...modelA,
    id: 'model-b',
    tier: 'model-b/original',
    name: 'Model B',
    files: { ...modelA.files, weights: { url: 'org/b/rev-b/model.safetensors', size: 10, sha256: '1'.repeat(64), manifest: modelA.files.weights.manifest } },
  };
  // C: a file of the wrong size.
  const wrong = put(cache, 'org/c/rev-c/config.json', 'short');
  const modelC = { ...modelA, id: 'model-c', tier: 'model-c/original', name: 'Model C', files: { ...modelA.files, config: { ...wrong, size: 999 } } };

  const result = await prepareModel({ cache, root, catalogFile: join(cache, 'unused.json'), catalog: { schemaVersion: 1, models: [modelA, modelB, modelC] }, log: (line) => lines.push(line) });

  assert.deepEqual(result.models.map((m) => m.id), ['model-a']);
  assert.deepEqual(result.catalog.models.map((/** @type {any} */ m) => m.id), ['model-a'], 'the page only sees the models the server can serve');
  assert.equal(result.defaultId, 'model-a');
  const [served] = result.models;
  assert.equal(served.label, 'Model A');
  assert.equal(served.attribution, 'Built with A.');
  assert.equal(served.repo, 'org/a');
  assert.equal(served.files.length, 7);
  assert.ok(served.files.every((f) => f.url.startsWith('/models/')));
  assert.equal(served.bytes, served.files.reduce((n, f) => n + f.size, 0));
  assert.equal(result.files.get('derived/org/a/rev-a/som/model-a/original.manifest.json')?.path, join(root, 'models', 'manifests', 'model-a', 'rev-a', 'original.manifest.json'));

  assert.deepEqual(result.skipped.map((s) => [s.id, s.reason]), [['model-b', 'missing'], ['model-c', 'size']]);
  assert.equal(result.skipped[0].command, 'python3 tools/fetch_model.py model-b');
  assert.equal(result.skipped[0].fix, 'run python3 tools/fetch_model.py model-b');
  assert.ok(lines.includes('Model B (model-b): not in the cache — python3 tools/fetch_model.py model-b'), lines.join('\n'));
  assert.ok(lines.some((line) => line.startsWith('Error: Model C (model-c): org/c/rev-c/config.json has 5 B, the catalog says 999 B — Fix: delete the file and run python3 tools/fetch_model.py model-c')), lines.join('\n'));
  assert.ok(lines.some((line) => line.includes('block manifests from the repository (models/manifests/): model-a')), lines.join('\n'));

  // The verification cache was written, and a second start hashes nothing.
  assert.equal(result.verification.written, true);
  assert.ok(statSync(join(cache, 'derived', VERIFY_FILE)).size > 0);
  const again = await prepareModel({ cache, root, catalogFile: join(cache, 'unused.json'), catalog: { schemaVersion: 1, models: [modelA] } });
  assert.equal(again.verification.hashed, 0);
  assert.equal(again.verification.cached, 7);

  // A corrupt file skips its model with the SHA-256 it has.
  writeFileSync(join(cache, 'org', 'a', 'rev-a', 'readout.safetensors'), 'READOUT');
  await assert.rejects(
    prepareModel({ cache, root, catalogFile: join(cache, 'unused.json'), catalog: { schemaVersion: 1, models: [modelA] } }),
    /no model of the catalog is complete in the local cache .* — Solution: delete the file and run python3 tools\/fetch_model.py model-a$/,
  );
});
