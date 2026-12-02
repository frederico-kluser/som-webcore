// The formatting of the download's numbers (R-06) and the rules of the aria-live announcement: the
// page shows exactly what a DownloadProgress snapshot says (RFC-0006) and speaks at most once per
// state change and per 10%, never once per sample. The demo's interface is in English, so the numbers
// use the English format (dot decimals, comma thousands).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatBytes, formatLabel, formatMs, formatProbability, formatRate, formatRemaining, formatScore, percentOf, progressValueText, shouldAnnounce } from '../src/format.js';

test('bytes: decimal units, as everywhere in the project (1 MB = 10^6 B)', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(958), '958 B');
  assert.equal(formatBytes(29925), '29.9 kB');
  assert.equal(formatBytes(1938822), '1.9 MB');
  assert.equal(formatBytes(36078), '36.1 kB');
  assert.equal(formatBytes(678212936), '678 MB');
  assert.equal(formatBytes(null), '—');
  assert.equal(formatBytes(-1), '—');
});

test('rate and remaining time: the RFC-0006 fields, or "calculating…" while there is no sample', () => {
  assert.equal(formatRate(31_500_000), '31.5 MB/s');
  assert.equal(formatRate(undefined), 'calculating…');
  assert.equal(formatRate(0), 'calculating…');
  assert.equal(formatRemaining(400), 'less than 1 s left');
  assert.equal(formatRemaining(11868), '12 s left');
  assert.equal(formatRemaining(90_000), '1 min 30 s left');
  assert.equal(formatRemaining(undefined), null);
});

test('the percentage is the library fraction floored, 0 to 100', () => {
  assert.equal(percentOf(0), 0);
  assert.equal(percentOf(0.4235), 42);
  assert.equal(percentOf(0.999), 99);
  assert.equal(percentOf(1), 100);
  assert.equal(percentOf(-1), 0);
  assert.equal(percentOf(2), 100);
  assert.equal(percentOf(Number.NaN), 0);
});

test('the progressbar text carries the same numbers the screen shows', () => {
  assert.equal(
    progressValueText({ fraction: 0.4235, bytes: { loaded: 287_000_000, total: 678_212_936 }, bytesPerSecond: 31_500_000, remainingMs: 11868 }),
    '42% · 287 MB of 678 MB · 31.5 MB/s · 12 s left',
  );
  assert.equal(progressValueText({ fraction: 0.5, bytes: null }), '50%');
  assert.equal(progressValueText(null), 'preparing the download');
});

test('what the screen reader hears: on the state changes and once per 10%', () => {
  const downloading = (/** @type {number} */ fraction) => ({ state: 'downloading', fraction });
  assert.equal(shouldAnnounce(null, downloading(0)), 'Model download started.');
  assert.equal(shouldAnnounce(downloading(0), downloading(0.05)), null);
  assert.equal(shouldAnnounce(downloading(0.05), downloading(0.12)), 'Model download: 10% complete.');
  assert.equal(shouldAnnounce(downloading(0.12), downloading(0.19)), null);
  assert.equal(shouldAnnounce(downloading(0.19), downloading(0.25)), 'Model download: 20% complete.');
  assert.equal(shouldAnnounce(downloading(0.95), { state: 'complete', fraction: 1 }), 'Model download complete.');
  assert.equal(shouldAnnounce(null, { state: 'none', fraction: 0 }), null);
  assert.equal(shouldAnnounce({ state: 'complete', fraction: 1 }, { state: 'complete', fraction: 1 }), null);
  // A whole download of 644 MB, sampled every 250 ms for 40 s: at most 12 messages, not 160.
  const said = [];
  let previous = downloading(0);
  said.push(shouldAnnounce(null, previous));
  for (let fraction = 0.001; fraction <= 1; fraction += 0.001) {
    const message = shouldAnnounce(previous, downloading(Math.min(1, fraction)));
    if (message) said.push(message);
    previous = downloading(Math.min(1, fraction));
  }
  said.push(shouldAnnounce(previous, { state: 'complete', fraction: 1 }));
  const spoken = said.filter(Boolean);
  assert.ok(spoken.length <= 12, `flooded the screen reader: ${spoken.length} messages`);
  assert.deepEqual(new Set(spoken).size, spoken.length, 'no repeated announcement');
});

test('the result numbers (R-07): the probability, the score of RFC-0003 and the decision time', () => {
  assert.equal(formatProbability(0.5119), '51.2%');
  assert.equal(formatProbability(0.0008), '0.1%');
  assert.equal(formatProbability(1), '100.0%');
  assert.equal(formatProbability(undefined), '—');
  // score = Σ i·pᵢ over 0-based positions: 0·0.2351 + 1·0.6892 + 2·0.0454 + 3·0.0114 + 4·0.0189
  assert.equal(formatScore(0.8898), '0.89');
  assert.equal(formatScore(0), '0.00');
  assert.equal(formatScore(Number.NaN), '—');
  assert.equal(formatMs(1321), '1,321 ms');
  assert.equal(formatMs(0), '0 ms');
  assert.equal(formatMs(undefined), '—');
});

test('the API labels the page shows: yes/no for booleans, the rest as the API returned', () => {
  assert.equal(formatLabel('true'), 'yes');
  assert.equal(formatLabel('false'), 'no');
  assert.equal(formatLabel('billing'), 'billing');
  assert.equal(formatLabel(3), '3');
});
