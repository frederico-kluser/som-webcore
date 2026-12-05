// Pure helpers of the explicit Google-model cache. The Cache Storage/download path is covered by the
// Mac browser scenario; these tests pin the cache key, the quota decision and the UI labels.
// Ported from the website repo, scripts/benchmark-model-cache.test.mjs at 54a1e85 (the same suite
// guards the deployed copy of this page); only the import path differs.
import assert from 'node:assert/strict';
import test from 'node:test';

const cache = await import(new URL('../model-cache.js', import.meta.url).href);

test('the cache key is a stable same-origin path, not the signed CDN URL', () => {
  assert.equal(
    cache.googleModelCacheKey('https://frederico-kluser.com/som-webcore-benchmark/'),
    'https://frederico-kluser.com/som-webcore-benchmark/cache/google-laya-s256-v1.task',
  );
  assert.equal(cache.GOOGLE_MODEL_CACHE_VERSION, 1);
  assert.match(cache.GOOGLE_MODEL_CACHE_NAME, /google-model-v1/);
});

test('quota decision skips the cache only on an explicit shortfall', () => {
  assert.equal(cache.quotaDecision({ usage: 644e6, quota: 2e9, size: 678e6 }).ok, true);
  assert.equal(cache.quotaDecision({ usage: 1.6e9, quota: 2e9, size: 678e6 }).ok, false);
  assert.equal(cache.quotaDecision({ usage: 1.6e9, quota: 2e9, size: 678e6 }).reason, 'quota');
  assert.equal(cache.quotaDecision({ size: 678e6 }).ok, true, 'unknown estimate must still try');
  assert.equal(cache.quotaDecision({ usage: 0, quota: 2e9, size: 0 }).ok, false);
});

test('cache status labels are honest about what happened', () => {
  assert.match(cache.cacheStatusLabel('local', 678477844), /Bundled local model/);
  assert.match(cache.cacheStatusLabel('hit', 678477844), /Cached from a previous run \(678 MB\)/);
  assert.match(cache.cacheStatusLabel('stored', 678477844), /saved for next time/);
  assert.match(cache.cacheStatusLabel('quota'), /storage is full/);
  assert.match(cache.cacheStatusLabel('store-failed'), /save failed/);
  assert.match(cache.cacheStatusLabel('no-cache-api'), /no Cache Storage/);
});
