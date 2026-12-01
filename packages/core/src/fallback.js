// One step down when the model does not fit (A-04). The product has one model, the multilingual Laya
// (ADR 0014): a tier whose load ran out of GPU memory, or that was loading when its page died in front
// of the user, is left out of the choice for a week, and the next create() — in this page, or in the
// next one — answers "unavailable" instead of risking a second dead tab. (A model that still fits out
// of core was chosen that way before the load: the preference and the band decide it, see fitOf.)
//
// Why a marker: the iPhone kills a tab that asks for too much memory, with no event, and Safari reloads
// it. Without the marker, the reload loads the same model and dies again.
//
// How the marker works:
//   - It is written to localStorage before a load and removed after it, or on a normal pagehide.
//     localStorage, because only its synchronous writes are sure to land from pagehide and
//     visibilitychange.
//   - Each load holds a Web Lock of the same name while it runs. The browser releases the lock when
//     the page dies, so a marker without its lock is a dead page's. A marker whose lock is held is
//     another tab's, still loading.
//   - It says whether the page was hidden. A page killed in the background (the system reclaiming
//     memory from a tab the user left) says nothing about the model, and demotes nothing.
//   - The end of each load is also journaled in IndexedDB, which is on disk once its transaction
//     completes. A browser commits localStorage later (Chrome waits seconds to minutes), so when the
//     whole browser is killed soon after a load ended well, the marker can come back from disk without
//     its removal. The journal says that load ended: its marker is cleaned up, with no demotion.
//
// Without localStorage or Web Locks (a worker, a sandboxed frame), there are no markers, and only the
// out-of-memory demotions of this page count. Without IndexedDB, the journal is empty.

const PREFIX = 'som-webcore:loading:';
const DEMOTED = 'som-webcore:demoted';
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * @typedef {object} Journal the loads that ended, by marker key (durable)
 * @property {(key: string) => Promise<void>} put
 * @property {(key: string) => Promise<boolean>} has
 * @property {(key: string) => Promise<void>} delete
 * @property {() => Promise<string[]>} keys
 */

/**
 * The journal in IndexedDB (database "som-webcore", store "loads-ended"); empty without IndexedDB.
 * @returns {Journal}
 */
export function indexedDbJournal() {
  /** @type {Promise<IDBDatabase | null> | null} */
  let opened = null;
  const open = () => (opened ??= new Promise((resolve) => {
    try {
      const request = /** @type {IDBFactory} */ (globalThis.indexedDB).open('som-webcore', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('loads-ended');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null); // no IndexedDB here
    }
  }));
  /**
   * One transaction; its request's result once the transaction is complete (undefined on failure).
   * @param {IDBTransactionMode} mode
   * @param {(store: IDBObjectStore) => IDBRequest} fn
   * @returns {Promise<any>}
   */
  const run = async (mode, fn) => {
    const db = await open();
    if (!db) return undefined;
    return new Promise((resolve) => {
      try {
        const t = db.transaction('loads-ended', mode);
        const request = fn(t.objectStore('loads-ended'));
        t.oncomplete = () => resolve(request.result);
        t.onerror = () => resolve(undefined);
        t.onabort = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
  };
  return {
    put: async (key) => void (await run('readwrite', (s) => s.put(Date.now(), key))),
    has: async (key) => ((await run('readonly', (s) => s.count(key))) ?? 0) > 0,
    delete: async (key) => void (await run('readwrite', (s) => s.delete(key))),
    keys: async () => /** @type {string[]} */ ((await run('readonly', (s) => s.getAllKeys())) ?? []),
  };
}

/**
 * @typedef {object} FallbackOptions what the markers live on (tests replace them)
 * @property {() => Storage | null} [storage] default: localStorage
 * @property {() => any} [locks] default: navigator.locks
 * @property {Journal} [journal] default: IndexedDB
 * @property {() => boolean} [hidden] default: document.visibilityState === "hidden"
 */

/**
 * The step-down state of one page.
 * @param {FallbackOptions} [options]
 */
export function createFallback(options = {}) {
  const storage = options.storage ?? (() => {
    try {
      return globalThis.localStorage ?? null;
    } catch {
      return null;
    }
  });
  const locks = options.locks ?? (() => /** @type {any} */ (globalThis.navigator)?.locks ?? null);
  const journal = options.journal ?? indexedDbJournal();
  const pageHidden = options.hidden ?? (() => /** @type {any} */ (globalThis).document?.visibilityState === 'hidden');
  /** This page's markers: key → record. @type {Map<string, { tier: string, at: number, hidden: boolean }>} */
  const mine = new Map();
  /** The lock releases of this page's markers. @type {Map<string, () => void>} */
  const releases = new Map();
  let listening = false;

  /** @returns {Record<string, number>} */
  const readDemoted = () => {
    try {
      const value = JSON.parse(storage()?.getItem(DEMOTED) ?? '{}');
      return value && typeof value === 'object' ? value : {};
    } catch {
      return {};
    }
  };
  /** @param {Record<string, number>} demoted */
  const writeDemoted = (demoted) => {
    try {
      storage()?.setItem(DEMOTED, JSON.stringify(demoted));
    } catch {
      /* no storage: this page remembers */
    }
  };

  /**
   * Ends a marker: removed, its end journaled, and its lock released a second after the journal
   * entry is written. Another tab that finds the lock free also finds the marker gone, or the end
   * journaled.
   * @param {string} key
   */
  const end = (key) => {
    mine.delete(key);
    try {
      storage()?.removeItem(key);
    } catch {
      /* no storage */
    }
    const release = releases.get(key);
    releases.delete(key);
    journal.put(key).catch(() => {}).finally(() => {
      if (release) setTimeout(release, 1000);
    });
  };

  /** The page shows or hides: the markers say so (a page killed while hidden demotes nothing). */
  const onVisibility = () => {
    const hidden = pageHidden();
    for (const [key, record] of mine) {
      record.hidden = hidden;
      try {
        storage()?.setItem(key, JSON.stringify(record));
      } catch {
        /* no storage */
      }
    }
  };

  return {
    /**
     * The tiers left out now: those demoted in the last week, and those whose last load died with its
     * page in front of the user (their markers are turned into demotions).
     * @param {number} [now]
     * @returns {Promise<Set<string>>}
     */
    async demotedTiers(now = Date.now()) {
      const demoted = readDemoted();
      let changed = false;
      const s = storage();
      const l = locks();
      if (s && typeof l?.query === 'function') {
        try {
          // The markers first, then the locks: a marker written after the first look is not judged,
          // and one whose load ended meanwhile is gone when read again (its lock is released after).
          /** @type {string[]} */
          const keys = [];
          for (let i = 0; i < s.length; i += 1) {
            const key = s.key(i);
            if (key?.startsWith(PREFIX)) keys.push(key);
          }
          const state = keys.length ? await l.query() : {};
          const live = new Set([...(state.held ?? []), ...(state.pending ?? [])].map((/** @type {{ name: string }} */ lock) => lock.name));
          for (const key of keys) {
            if (mine.has(key) || live.has(key)) continue; // this page, or another tab still loading
            const raw = s.getItem(key);
            if (raw === null) continue; // its load ended
            const ended = await journal.has(key).catch(() => false);
            let left = null;
            try {
              left = JSON.parse(raw);
            } catch {
              /* a broken marker: removed */
            }
            s.removeItem(key);
            // Died loading, in front of the user: not a load that ended well (whose removal a killed
            // browser lost), nor a page killed in the background.
            if (!ended && left && typeof left.tier === 'string' && !left.hidden) {
              demoted[left.tier] = now;
              changed = true;
            }
          }
          // The journal keeps only the ends of markers still around.
          for (const key of await journal.keys().catch(() => /** @type {string[]} */ ([]))) {
            if (!mine.has(key) && s.getItem(key) === null) await journal.delete(key).catch(() => {});
          }
        } catch {
          /* no locks to tell a dead page from a live one: the markers stay */
        }
      }
      for (const [tier, at] of Object.entries(demoted)) {
        if (!(now - at < KEEP_MS)) {
          delete demoted[tier];
          changed = true;
        }
      }
      if (changed) writeDemoted(demoted);
      return new Set(Object.keys(demoted));
    },

    /** Leaves a tier out for a week. @param {string} tier @param {number} [now] */
    demote(tier, now = Date.now()) {
      const demoted = readDemoted();
      demoted[tier] = now;
      writeDemoted(demoted);
    },

    /**
     * Marks a load in progress. The marker is written only after its lock is held, so that no other
     * tab can see it without the lock. Returns what ends the marker (the load ended, well or not).
     * @param {string} tier
     * @returns {Promise<() => void>}
     */
    async markLoading(tier) {
      const s = storage();
      const l = locks();
      if (!s || typeof l?.request !== 'function') return () => {};
      const key = `${PREFIX}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      try {
        await new Promise((granted, failed) => {
          l.request(key, () => {
            granted(undefined);
            return new Promise((release) => releases.set(key, () => release(undefined)));
          }).catch(failed);
        });
        const record = { tier, at: Date.now(), hidden: pageHidden() };
        s.setItem(key, JSON.stringify(record));
        mine.set(key, record);
      } catch {
        mine.delete(key);
        releases.get(key)?.();
        releases.delete(key);
        return () => {};
      }
      if (!listening && typeof globalThis.addEventListener === 'function') {
        listening = true;
        /** @type {any} */ (globalThis).document?.addEventListener?.('visibilitychange', onVisibility);
        // Leaving the page normally is not dying while loading.
        globalThis.addEventListener('pagehide', () => [...mine.keys()].forEach(end));
      }
      return () => end(key);
    },
  };
}

/** @type {ReturnType<typeof createFallback> | null} */
let shared = null;
/** The page's step-down state (one per page, over localStorage, Web Locks and IndexedDB). */
export const pageFallback = () => (shared ??= createFallback());
