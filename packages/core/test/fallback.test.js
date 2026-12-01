// One step down to a smaller model (A-04, src/fallback.js): a load out of GPU memory, a load that
// lost its GPU twice, or a page that died loading a tier in front of the user leaves that tier out,
// and create() takes the next model that covers the languages.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { createDecisionModelClass } from '../src/index.js';
import { createFallback } from '../src/fallback.js';
import { fakeBackend } from './helpers/fake-backend.js';

const schema = { questions: [{ id: 'q', type: /** @type {const} */ ('boolean'), prompt: 'p' }] };
const PREFIX = 'som-webcore:loading:';

/** localStorage in memory. */
function memoryStorage() {
  /** @type {Map<string, string>} */
  const items = new Map();
  return {
    items,
    get length() {
      return items.size;
    },
    key: (/** @type {number} */ i) => [...items.keys()][i] ?? null,
    getItem: (/** @type {string} */ k) => items.get(k) ?? null,
    setItem: (/** @type {string} */ k, /** @type {string} */ v) => void items.set(k, String(v)),
    removeItem: (/** @type {string} */ k) => void items.delete(k),
    clear: () => items.clear(),
  };
}

/** Web Locks in memory: a lock is held while its callback's promise runs. */
function memoryLocks() {
  /** @type {Set<string>} */
  const held = new Set();
  return {
    held,
    async request(/** @type {string} */ name, /** @type {(lock: { name: string }) => Promise<unknown>} */ fn) {
      held.add(name);
      try {
        return await fn({ name });
      } finally {
        held.delete(name);
      }
    },
    async query() {
      return { held: [...held].map((name) => ({ name })), pending: [] };
    },
  };
}

/** The journal of ended loads, in memory. */
function memoryJournal() {
  /** @type {Map<string, number>} */
  const ended = new Map();
  return {
    ended,
    put: async (/** @type {string} */ k) => void ended.set(k, Date.now()),
    has: async (/** @type {string} */ k) => ended.has(k),
    delete: async (/** @type {string} */ k) => void ended.delete(k),
    keys: async () => [...ended.keys()],
  };
}

/** @type {ReturnType<typeof memoryStorage>} */
let storage;
/** @type {ReturnType<typeof memoryLocks>} */
let locks;
/** @type {ReturnType<typeof memoryJournal>} */
let journal;
beforeEach(() => {
  storage = memoryStorage();
  locks = memoryLocks();
  journal = memoryJournal();
});
/** A page: its class over the backend, with the markers on this test's storage, locks and journal. */
const page = (/** @type {any} */ backend, /** @type {{ locks?: boolean }} */ options = {}) => createDecisionModelClass(backend, {
  fallback: createFallback({ storage: () => /** @type {any} */ (storage), locks: () => (options.locks === false ? null : locks), journal, hidden: () => false }),
});
const markers = () => [...storage.items.keys()].filter((k) => k.startsWith(PREFIX));
const demoted = () => JSON.parse(storage.getItem('som-webcore:demoted') ?? '{}');

test('a load out of GPU memory falls back to the next tier, and the next create() goes there at once', async () => {
  const backend = fakeBackend({ availability: 'available', tiers: ['big', 'small'], oomTiers: ['big'] });
  const DecisionModel = page(backend);
  const model = await DecisionModel.create(schema);
  assert.deepEqual(backend.stats.loadedTiers, ['big', 'small'], 'tried the big one, then the small one');
  assert.equal((await model.decide('x')).q.label, 'false');
  model.destroy();
  const again = await DecisionModel.create(schema);
  assert.deepEqual(backend.stats.loadedTiers, ['big', 'small', 'small'], 'the big one is left out now');
  again.destroy();
  assert.ok(demoted().big, 'and for the next pages too');
  assert.deepEqual(markers(), [], 'no marker left after the loads');
  assert.equal(journal.ended.size, 3, 'every end journaled');
  await new Promise((r) => setTimeout(r, 1100)); // a lock is released a second after the end is journaled
  assert.equal(locks.held.size, 0, 'no lock held after the loads');
});

test('without a smaller tier, out of memory leaves the model unavailable', async () => {
  const backend = fakeBackend({ availability: 'available', tiers: ['big'], oomTiers: ['big'] });
  await assert.rejects(page(backend).create(schema), { name: 'NotSupportedError' });
});

test('a load that loses its GPU once is tried again on the same tier', async () => {
  const backend = fakeBackend({ availability: 'available', tiers: ['big', 'small'], lostLoads: { big: 1 } });
  const model = await page(backend).create(schema);
  assert.deepEqual(backend.stats.loadedTiers, ['big', 'big']);
  model.destroy();
  assert.deepEqual(demoted(), {}, 'no demotion');
});

test('a load that loses its GPU twice goes one step down', async () => {
  const backend = fakeBackend({ availability: 'available', tiers: ['big', 'small'], lostLoads: { big: 2 } });
  const model = await page(backend).create(schema);
  assert.deepEqual(backend.stats.loadedTiers, ['big', 'big', 'small']);
  model.destroy();
  assert.ok(demoted().big);
});

test('the marker is written, under its lock, before the load runs', async () => {
  const backend = fakeBackend({ availability: 'available', tiers: ['big'], loadDelayMs: 20 });
  const creating = page(backend).create(schema);
  await new Promise((r) => setTimeout(r, 15));
  const [key] = markers();
  assert.ok(key, 'a marker while loading');
  assert.equal(JSON.parse(storage.getItem(key) ?? '{}').tier, 'big');
  assert.ok(locks.held.has(key), 'its lock is held');
  (await creating).destroy();
  assert.deepEqual(markers(), []);
});

test('a page that died loading a tier in front of the user leaves it out of the next page', async () => {
  storage.setItem(`${PREFIX}dead`, JSON.stringify({ tier: 'big', at: Date.now(), hidden: false })); // no lock: its page is gone
  const backend = fakeBackend({ availability: 'available', tiers: ['big', 'small'] });
  const model = await page(backend).create(schema);
  assert.deepEqual(backend.stats.loadedTiers, ['small'], 'straight to the smaller tier, the big one never tried');
  model.destroy();
  assert.deepEqual(markers(), []);
});

test('another tab still loading (its lock held) demotes nothing', async () => {
  storage.setItem(`${PREFIX}other-tab`, JSON.stringify({ tier: 'big', at: Date.now(), hidden: false }));
  locks.held.add(`${PREFIX}other-tab`);
  const backend = fakeBackend({ availability: 'available', tiers: ['big', 'small'] });
  const model = await page(backend).create(schema);
  assert.deepEqual(backend.stats.loadedTiers, ['big']);
  model.destroy();
  assert.ok(storage.getItem(`${PREFIX}other-tab`), "the other tab's marker stays");
});

test('a page killed while hidden demotes nothing (the system reclaimed a background tab)', async () => {
  storage.setItem(`${PREFIX}background`, JSON.stringify({ tier: 'big', at: Date.now(), hidden: true }));
  const backend = fakeBackend({ availability: 'available', tiers: ['big', 'small'] });
  const model = await page(backend).create(schema);
  assert.deepEqual(backend.stats.loadedTiers, ['big']);
  model.destroy();
  assert.deepEqual(markers(), [], 'the stale marker is removed');
});

test('a marker whose load ended well (the browser killed before it committed the removal) demotes nothing', async () => {
  // The browser wrote the marker to disk, and was killed before the removal got there; the end of
  // the load was journaled in IndexedDB.
  storage.setItem(`${PREFIX}ended`, JSON.stringify({ tier: 'big', at: Date.now(), hidden: false }));
  await journal.put(`${PREFIX}ended`);
  const backend = fakeBackend({ availability: 'available', tiers: ['big', 'small'] });
  const model = await page(backend).create(schema);
  assert.deepEqual(backend.stats.loadedTiers, ['big']);
  model.destroy();
  assert.equal(storage.getItem(`${PREFIX}ended`), null, 'the marker is removed');
  assert.equal(journal.ended.has(`${PREFIX}ended`), false, 'and its journal entry');
});

test('without Web Locks there are no markers, and out of memory still steps down', async () => {
  const backend = fakeBackend({ availability: 'available', tiers: ['big', 'small'], oomTiers: ['big'], loadDelayMs: 5 });
  const model = await page(backend, { locks: false }).create(schema);
  assert.deepEqual(backend.stats.loadedTiers, ['big', 'small']);
  model.destroy();
  assert.deepEqual(markers(), []);
});

test('a demotion lasts a week', async () => {
  storage.setItem('som-webcore:demoted', JSON.stringify({ big: Date.now() - 8 * 24 * 60 * 60 * 1000 }));
  const backend = fakeBackend({ availability: 'available', tiers: ['big', 'small'] });
  const model = await page(backend).create(schema);
  assert.deepEqual(backend.stats.loadedTiers, ['big'], 'eight days later, the big one is tried again');
  model.destroy();
});

test('a backend that does not leave tiers out gives the error back instead of looping', async () => {
  const backend = fakeBackend({ availability: 'available', tiers: ['big'], oomTiers: ['big'] });
  const select = backend.select.bind(backend);
  backend.select = (request) => select({ ...request, exclude: [] }); // ignores the exclusions
  await assert.rejects(page(backend).create(schema), { name: 'GPUOutOfMemoryError' });
  assert.deepEqual(backend.stats.loadedTiers, ['big'], 'tried once');
});
