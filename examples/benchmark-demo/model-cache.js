/* Explicit Google-model cache.
 *
 * Hugging Face's `resolve/main` response carries `cache-control: no-store` and redirects to a
 * signed CDN URL that changes every request, so the browser HTTP cache never keeps the 678 MB
 * `laya_s256.task`: every run downloads it again. This module stores the response in the Cache
 * Storage API under a stable same-origin key, checks the storage quota first, and falls back to a
 * direct network stream when caching is impossible (quota, private mode, no Cache API).
 *
 * The model is pinned by the benchmark protocol; bump GOOGLE_MODEL_CACHE_VERSION if the upstream
 * model changes. The cache is best-effort: a failed write never fails the run, and a cached model
 * that cannot be loaded is deleted for the next attempt.
 */

export const GOOGLE_MODEL_CACHE_NAME = 'som-webcore-benchmark-google-model-v1';
export const GOOGLE_MODEL_CACHE_VERSION = 1;
export const GOOGLE_MODEL_CACHE_PATH = `./cache/google-laya-s256-v${GOOGLE_MODEL_CACHE_VERSION}.task`;
export const GOOGLE_MODEL_CACHE_META_KEY = `som-webcore-benchmark-google-model-meta-v${GOOGLE_MODEL_CACHE_VERSION}`;
export const GOOGLE_MODEL_HEADER_TIMEOUT_MS = 45_000;
export const GOOGLE_MODEL_IDLE_MS = 45_000;

export function googleModelCacheKey(baseHref) {
  try { return new URL(GOOGLE_MODEL_CACHE_PATH, baseHref).href; } catch { return GOOGLE_MODEL_CACHE_PATH; }
}

/**
 * `navigator.storage.estimate()` is coarse and missing in some private modes. When it cannot tell
 * us anything, try the cache anyway (the write is guarded); only an explicit shortfall skips it.
 */
export function quotaDecision({ usage, quota, size, headroom = 1.1 } = {}) {
  if (!Number.isFinite(size) || size <= 0) return { ok: false, reason: 'size-unknown' };
  if (!Number.isFinite(usage) || !Number.isFinite(quota)) return { ok: true, reason: 'quota-unknown' };
  const available = Math.max(0, quota - usage);
  return available >= size * headroom
    ? { ok: true, reason: 'ok', available }
    : { ok: false, reason: 'quota', available };
}

export function cacheStatusLabel(status, size = 0) {
  const mb = size > 0 ? `${(size / 1e6).toFixed(0)} MB` : 'model';
  switch (status) {
    case 'local': return 'Bundled local model — no download needed';
    case 'hit': return `Cached from a previous run (${mb})`;
    case 'stored': return `Downloaded and saved for next time (${mb})`;
    case 'quota': return 'Not cached — browser storage is full';
    case 'store-failed': return 'Not cached — the save failed';
    case 'no-cache-api': return 'Not cached — no Cache Storage in this browser';
    case 'no-length': return 'Not cached — no content length';
    case 'unknown': return 'Cached model could not be validated';
    default: return 'No cache information';
  }
}

function readMeta(metaKey, storage) {
  try {
    const raw = storage?.getItem(metaKey);
    if (!raw) return null;
    const value = JSON.parse(raw);
    return value && Number.isFinite(value.size) ? value : null;
  } catch {
    return null;
  }
}

function writeMeta(metaKey, value, storage) {
  try { storage?.setItem(metaKey, JSON.stringify(value)); } catch { /* private mode */ }
}

function abortError(reason) {
  const error = new Error(String(reason?.message ?? reason ?? 'Aborted'));
  error.name = 'AbortError';
  return error;
}

async function fetchOnce(fetchImpl, url, { signal, timeoutMs }, _attempt) {
  const controller = new AbortController();
  const forward = () => controller.abort(signal?.reason ?? abortError('Aborted'));
  if (signal?.aborted) throw signal.reason ?? abortError('Aborted');
  signal?.addEventListener('abort', forward, { once: true });
  const timer = setTimeout(() => {
    const error = new Error(`Google model response timed out after ${Math.round(timeoutMs / 1000)} s`);
    error.name = 'TimeoutError';
    controller.abort(error);
  }, timeoutMs);
  try {
    return await fetchImpl(url, { mode: 'cors', signal: controller.signal });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forward);
  }
}

async function fetchWithRetry(fetchImpl, url, { signal, timeoutMs = GOOGLE_MODEL_HEADER_TIMEOUT_MS, attempts = 2 } = {}) {
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetchOnce(fetchImpl, url, { signal, timeoutMs }, attempt);
      if (response.ok || response.status < 500 || attempt === attempts) return response;
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? error;
      lastError = error;
      if (attempt === attempts) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw lastError ?? new Error('Google model fetch failed');
}

/**
 * Opens the Google model response from the explicit cache, or downloads it once and stores it.
 * Returns { response, cached, status, size, cacheKey, savedAt, error }. The caller streams
 * `response.body` into the kit (or uses `modelAssetPath` when `response` is null / has no length).
 */
export async function openGoogleModel({
  url,
  cacheKey,
  cacheName = GOOGLE_MODEL_CACHE_NAME,
  metaKey = GOOGLE_MODEL_CACHE_META_KEY,
  useCache = true,
  local = false,
  signal,
  onProgress = () => {},
  fetchImpl = globalThis.fetch,
  cachesImpl = globalThis.caches,
  storage = globalThis.navigator?.storage,
  localStorageImpl = globalThis.localStorage,
} = {}) {
  const report = (event) => { try { onProgress(event); } catch { /* never break the run */ } };
  // Local demo: the model is served from the same folder. There is nothing to cache from the
  // internet, so skip Cache Storage/quota entirely and stream the bundled file.
  if (local) {
    const response = await fetchWithRetry(fetchImpl, url, { signal });
    if (!response.ok) {
      throw new Error(`Local Google model fetch failed: HTTP ${response.status}`);
    }
    const size = Number(response.headers.get('content-length') || 0);
    report({ phase: 'stage', stage: 'google-local-model', size, local: true });
    return { response, cached: false, status: 'local', size, cacheKey, local: true };
  }
  let cache = null;
  if (useCache && cachesImpl) {
    try {
      cache = await cachesImpl.open(cacheName);
      // Remove older versions of this cache; the model is pinned per version.
      try {
        for (const name of await cachesImpl.keys()) {
          if (name.startsWith('som-webcore-benchmark-google-model-') && name !== cacheName) {
            await cachesImpl.delete(name);
          }
        }
      } catch { /* ignore */ }
    } catch {
      cache = null;
    }
  }

  if (cache) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) {
        const size = Number(cached.headers.get('content-length')) || 0;
        const meta = readMeta(metaKey, localStorageImpl);
        if (size > 0 && (!meta || meta.size === size)) {
          report({ phase: 'stage', stage: 'google-cache-hit', size, cached: true });
          return { response: cached, cached: true, status: 'hit', size, cacheKey, savedAt: meta?.savedAt ?? null };
        }
        await cache.delete(cacheKey);
      }
    } catch { /* treat as a miss */ }
  }

  report({ phase: 'stage', stage: 'google-download' });
  const response = await fetchWithRetry(fetchImpl, url, { signal });
  if (!response.ok) {
    throw new Error(`Google model download failed: HTTP ${response.status}`);
  }
  const total = Number(response.headers.get('content-length') || 0);
  const encoding = String(response.headers.get('content-encoding') || 'identity').toLowerCase();
  if (!response.body || !(total > 0) || (encoding && encoding !== 'identity')) {
    report({ phase: 'stage', stage: 'google-cache-unavailable', reason: 'no-length', size: total });
    return { response, cached: false, status: 'no-length', size: total, cacheKey };
  }

  let available = { ok: true, reason: 'quota-unknown' };
  try {
    const estimate = await storage?.estimate?.();
    available = quotaDecision({ usage: estimate?.usage, quota: estimate?.quota, size: total });
  } catch { /* try anyway */ }
  if (!available.ok) {
    report({ phase: 'stage', stage: 'google-cache-unavailable', reason: available.reason, size: total });
    return { response, cached: false, status: 'quota', size: total, cacheKey, error: available.reason };
  }
  if (!cache) {
    report({ phase: 'stage', stage: 'google-cache-unavailable', reason: 'no-cache-api', size: total });
    return { response, cached: false, status: 'no-cache-api', size: total, cacheKey };
  }

  let loaded = 0;
  const stream = response.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      loaded += chunk.byteLength;
      report({ phase: 'download', loaded, total, caching: true });
      controller.enqueue(chunk);
    },
  }));
  const headers = new Headers(response.headers);
  headers.set('content-length', String(total));
  const synthetic = new Response(stream, { status: 200, headers });
  try {
    await cache.put(cacheKey, synthetic);
  } catch (error) {
    report({ phase: 'stage', stage: 'google-cache-unavailable', reason: 'store-failed', size: total });
    // The network body was consumed by cache.put; fetch it again for this run. The next run will
    // try the cache again (and may succeed).
    const retry = await fetchWithRetry(fetchImpl, url, { signal });
    if (!retry.ok) throw new Error(`Google model re-download failed: HTTP ${retry.status}`, { cause: error });
    return { response: retry, cached: false, status: 'store-failed', size: total, cacheKey, error: String(error?.message ?? error) };
  }
  const meta = { size: total, savedAt: new Date().toISOString(), url };
  writeMeta(metaKey, meta, localStorageImpl);
  report({ phase: 'stage', stage: 'google-cache-saved', size: total, cached: false });
  let stored = null;
  try { stored = await cache.match(cacheKey); } catch { /* fall back to the network response */ }
  return {
    response: stored ?? response,
    cached: false,
    status: 'stored',
    size: total,
    cacheKey,
    savedAt: meta.savedAt,
    error: stored ? null : 'cache-read-after-write-failed',
  };
}

/** Removes the cached model (e.g. after a corrupt load); the next run downloads it again. */
export async function deleteGoogleModelCache({ cacheKey, cacheName = GOOGLE_MODEL_CACHE_NAME, cachesImpl = globalThis.caches } = {}) {
  try {
    const cache = await cachesImpl?.open(cacheName);
    await cache?.delete(cacheKey);
  } catch { /* ignore */ }
}
