// Unit invariants of the browser monitor's pure helpers (no DOM, no network).
// Ported from the website repo, scripts/benchmark-monitor.test.mjs at 54a1e85 (the same suite
// guards the deployed copy of this page); only the import path differs.
import assert from 'node:assert/strict';
import test from 'node:test';

const monitor = await import(new URL('../monitor.js', import.meta.url).href);

test('percentile uses the nearest rank on sorted samples', () => {
  assert.equal(monitor.percentile([], 0.5), null);
  assert.equal(monitor.percentile([10], 0.95), 10);
  assert.equal(monitor.percentile([10, 20, 30, 40], 0.5), 25);
  assert.equal(monitor.percentile([10, 20, 30, 40], 0.95), 38.5);
});

test('frame summaries count jank and long frames without inventing a min FPS', () => {
  const summary = monitor.summarizeFrames([16, 17, 16, 60, 120, 16]);
  assert.equal(summary.frames, 6);
  assert.equal(summary.jankFrames, 2);
  assert.equal(summary.longFrames, 1);
  assert.equal(summary.jankPct, 33.3);
  assert.equal(summary.p95DeltaMs > 100, true);
  assert.equal(summary.fpsMin, null);
});

test('URLs lose their query string and hash before storage', () => {
  assert.equal(monitor.sanitizeUrl('https://cdn.example/model.task?token=secret#frag'), 'https://cdn.example/model.task');
  assert.equal(monitor.sanitizeUrl('/api/benchmark/attempt'), 'https://benchmark.invalid/api/benchmark/attempt');
  assert.equal(monitor.sanitizeUrl('not a url?x=1'), 'not a url');
});

test('the empty bucket carries every metric the page and the database expect', () => {
  const bucket = monitor.createEmptyBucket();
  for (const key of ['longTasks', 'loaf', 'lag', 'frames', 'memory', 'pressure', 'eventTiming', 'network', 'errors']) {
    assert.ok(key in bucket, `missing ${key}`);
  }
  assert.equal(bucket.frames.jankPct, 0);
  assert.equal(bucket.errors.count, 0);
});

function bucket(overrides = {}) {
  const base = monitor.createEmptyBucket();
  for (const [key, value] of Object.entries(overrides)) base[key] = { ...base[key], ...value };
  return base;
}

test('the two pages of one run merge into one snapshot with the same shape', () => {
  const somPage = {
    version: 1, startedAt: '2026-12-05T12:00:00.000Z', endedAt: '2026-12-05T12:00:20.000Z', durationMs: 20000, phase: 'som',
    total: bucket({
      longTasks: { count: 3, totalMs: 300, maxMs: 150, blockingMs: 150 },
      lag: { samples: 30, p50: 2, p95: 9, max: 40 },
      frames: { frames: 100, fpsAvg: 60, fpsMin: 30, jankFrames: 10, longFrames: 1, jankPct: 10, p95DeltaMs: 20 },
      memory: { supported: true, samples: 5, usedHeapStartMb: 10, usedHeapPeakMb: 90, usedHeapEndMb: 40, jsHeapLimitMb: 4096 },
      pressure: { supported: true, samples: 4, nominal: 3, fair: 1, worst: 'fair' },
      network: { requests: 20, failures: 0, bytes: 644e6, cacheHits: 0, duringDecisions: 0 },
      errors: { count: 1 },
    }),
    phases: { load: bucket(), som: bucket({ longTasks: { count: 2 } }) },
    lifecycle: { visibilityChanges: 1, hiddenMs: 0, freezes: 0, resumes: 0, onlineChanges: 0, wasDiscarded: false },
    errors: { count: 1, byName: { TypeError: 1 } },
    navigation: { type: 'navigate' },
    downloads: [{ label: 'som-model', bytes: 644e6, cached: false }],
    supported: { loaf: true, pressure: true, memory: true },
    deviceMemoryGb: 8,
  };
  const googlePage = {
    version: 1, startedAt: '2026-12-05T12:00:21.000Z', endedAt: '2026-12-05T12:00:50.000Z', durationMs: 29000, phase: 'done',
    total: bucket({
      longTasks: { count: 1, totalMs: 400, maxMs: 400, blockingMs: 350 },
      lag: { samples: 10, p50: 6, p95: 30, max: 300 },
      frames: { frames: 100, fpsAvg: 40, fpsMin: 12, jankFrames: 30, longFrames: 4, jankPct: 30, p95DeltaMs: 50 },
      memory: { supported: true, samples: 6, usedHeapStartMb: 8, usedHeapPeakMb: 700, usedHeapEndMb: 690, jsHeapLimitMb: 4096 },
      pressure: { supported: true, samples: 2, serious: 2, worst: 'serious' },
      network: { requests: 3, failures: 1, bytes: 678e6, cacheHits: 1, duringDecisions: 0 },
      errors: { count: 1 },
    }),
    phases: { load: bucket(), google: bucket({ longTasks: { count: 1 } }), done: bucket() },
    lifecycle: { visibilityChanges: 0, hiddenMs: 0, freezes: 0, resumes: 0, onlineChanges: 0, wasDiscarded: false },
    errors: { count: 1, byName: { TypeError: 1 } },
    navigation: { type: 'navigate' },
    downloads: [{ label: 'google-model', bytes: 678e6, cached: true }],
    supported: { loaf: true, pressure: true, memory: true, eventTiming: true },
    deviceMemoryGb: 8,
  };
  const merged = monitor.mergeSnapshots(somPage, googlePage);
  assert.equal(merged.documents, 2);
  assert.deepEqual(Object.keys(merged.phases), ['load', 'som', 'handoff', 'google', 'done'], 'the Google page load is the hand-off cost');
  assert.equal(merged.startedAt, somPage.startedAt);
  assert.equal(merged.endedAt, googlePage.endedAt);
  assert.equal(merged.durationMs, 49000);
  assert.deepEqual(Object.keys(merged.total), Object.keys(monitor.createEmptyBucket()), 'the database shape is kept');
  assert.deepEqual(merged.total.longTasks, { count: 4, totalMs: 700, maxMs: 400, blockingMs: 500 });
  assert.equal(merged.total.lag.samples, 40);
  assert.equal(merged.total.lag.p50, 3, 'p50 is weighted by samples');
  assert.equal(merged.total.lag.p95, 30, 'p95 takes the worse page');
  assert.equal(merged.total.frames.fpsAvg, 50);
  assert.equal(merged.total.frames.fpsMin, 12);
  assert.equal(merged.total.frames.jankPct, 20);
  assert.equal(merged.total.memory.usedHeapStartMb, 10);
  assert.equal(merged.total.memory.usedHeapPeakMb, 700);
  assert.equal(merged.total.memory.usedHeapEndMb, 690);
  assert.equal(merged.total.pressure.worst, 'serious');
  assert.equal(merged.total.network.bytes, 644e6 + 678e6);
  assert.equal(merged.errors.count, 2);
  assert.equal(merged.errors.byName.TypeError, 2);
  assert.equal(merged.supported.eventTiming, true);
  assert.equal(merged.downloads.length, 2);
  assert.equal(merged.navigation.type, 'navigate');
  assert.equal(merged.handoffNavigation.type, 'navigate');
  assert.ok(JSON.stringify(merged).length < 12000, 'the merged snapshot stays within the metrics bound');
});

test('a single page passes through, and unmeasured values stay null after a merge', () => {
  const only = { version: 1, total: monitor.createEmptyBucket(), phases: {} };
  assert.equal(monitor.mergeSnapshots(null, only), only);
  assert.equal(monitor.mergeSnapshots(only, null), only);
  assert.deepEqual(monitor.mergeBuckets(monitor.createEmptyBucket(), monitor.createEmptyBucket()), monitor.createEmptyBucket());
});
