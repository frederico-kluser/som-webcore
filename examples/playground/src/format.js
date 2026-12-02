// The numbers of the download, as the page shows them (R-06): bytes, rate, remaining time and the
// sample of the progress that goes to the screen reader. The values always come from a
// DownloadProgress snapshot of RFC-0006 (packages/core/src/progress.js) — nothing here invents a
// number, it only formats one. Decimal units, as everywhere in the project: 1 MB = 10^6 bytes.
// The interface of the demo is in English, so the numbers are formatted for English (dot decimals,
// comma thousands) — `en`, not `pt-BR`.

/** Decimal units, biggest first: the project reports sizes in MB (10^6 bytes), as the roadmap does. */
const UNITS = ['MB', 'GB', 'TB'];

/** A number in English: dot for the decimals. @param {number} value @param {number} digits */
function decimal(value, digits) {
  return new Intl.NumberFormat('en', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}

/**
 * Bytes as the demo writes them: `958 B`, `29.9 kB`, `1.9 MB`, `678 MB`.
 * @param {unknown} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
  if (bytes === null || bytes === undefined || bytes === '') return '—';
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1000) return `${Math.round(n)} B`;
  let value = n / 1000;
  let unit = 0; // kB
  while (value >= 1000 && unit < UNITS.length) {
    value /= 1000;
    unit += 1;
  }
  const name = unit === 0 ? 'kB' : UNITS[unit - 1];
  // 29.9 kB / 1.9 MB, but the 678 MB of the product model without a decimal: the third digit would lie.
  return `${decimal(value, value >= 100 ? 0 : 1)} ${name}`;
}

/**
 * The rate of the snapshot: `31.5 MB/s`; `calculating…` while RFC-0006 has no sample yet.
 * @param {unknown} bytesPerSecond
 * @returns {string}
 */
export function formatRate(bytesPerSecond) {
  const n = Number(bytesPerSecond);
  if (!Number.isFinite(n) || n <= 0) return 'calculating…';
  return `${formatBytes(n)}/s`;
}

/**
 * The remaining time of the snapshot: `12 s left`, `1 min 30 s left`; null when unknown.
 * @param {unknown} remainingMs
 * @returns {string | null}
 */
export function formatRemaining(remainingMs) {
  const n = Number(remainingMs);
  if (!Number.isFinite(n) || n < 0) return null;
  const seconds = Math.round(n / 1000);
  if (seconds < 1) return 'less than 1 s left';
  if (seconds < 60) return `${seconds} s left`;
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s left`;
}

/**
 * The whole percentage of the download: the library's fraction rounded down (RFC-0006 §2.4 says the
 * fraction is floored, and the page keeps the same number the screen reader announces).
 * @param {unknown} fraction
 * @returns {number} 0 to 100
 */
export function percentOf(fraction) {
  const n = Number(fraction);
  if (!Number.isFinite(n)) return 0;
  return Math.floor(Math.min(1, Math.max(0, n)) * 100);
}

/**
 * What the progressbar says to a screen reader: the percentage, the bytes, the rate and the remaining
 * time when RFC-0006 has them.
 * @param {{ fraction: number, bytes: { loaded: number, total: number } | null, bytesPerSecond?: number, remainingMs?: number } | null} progress
 * @returns {string}
 */
export function progressValueText(progress) {
  if (!progress) return 'preparing the download';
  const parts = [`${percentOf(progress.fraction)}%`];
  if (progress.bytes) parts.push(`${formatBytes(progress.bytes.loaded)} of ${formatBytes(progress.bytes.total)}`);
  const rate = formatRate(progress.bytesPerSecond);
  if (rate !== 'calculating…') parts.push(rate);
  const remaining = formatRemaining(progress.remainingMs);
  if (remaining) parts.push(remaining);
  return parts.join(' · ');
}

/**
 * A probability of a decision, as the playground writes it: `51.2%`, `0.2%` (one decimal, English).
 * The value is the one the Decisions API returned — nothing here rounds it for a chart.
 * @param {unknown} probability
 * @returns {string}
 */
export function formatProbability(probability) {
  const n = Number(probability);
  if (!Number.isFinite(n)) return '—';
  return `${decimal(Math.min(1, Math.max(0, n)) * 100, 1)}%`;
}

/**
 * The `score` of a score question (RFC-0003): Σ i·pᵢ over the 0-based option positions, `0` to
 * `N − 1`. Two decimals, English. @param {unknown} score
 * @returns {string}
 */
export function formatScore(score) {
  const n = Number(score);
  if (!Number.isFinite(n)) return '—';
  return decimal(n, 2);
}

/**
 * The decision time, as the result card writes it: `1,321 ms` (integer milliseconds, English).
 * @param {unknown} ms
 * @returns {string}
 */
export function formatMs(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 0) return '—';
  return `${decimal(Math.round(n), 0)} ms`;
}

/**
 * The label of an option, as the page shows it: the API's boolean labels are "true"/"false" (as in
 * Chrome), and the interface of the demo is in English — `yes`/`no`; every other label is the API's.
 * @param {unknown} label
 * @returns {string}
 */
export function formatLabel(label) {
  if (label === 'true') return 'yes';
  if (label === 'false') return 'no';
  return String(label);
}

/**
 * The polite announcement for a new snapshot (aria-live), or null when nothing should be said. It
 * speaks on the change of state and once per 10% — a 644 MB download would otherwise flood the
 * screen reader with a message every 250 ms.
 * @param {{ state: string, fraction: number } | null} previous
 * @param {{ state: string, fraction: number } | null} next
 * @returns {string | null}
 */
export function shouldAnnounce(previous, next) {
  if (!next) return null;
  if (!previous) return next.state === 'downloading' ? 'Model download started.' : null;
  if (next.state !== previous.state) {
    if (next.state === 'complete') return 'Model download complete.';
    if (next.state === 'error') return 'Model download failed.';
    if (next.state === 'downloading') return 'Model download started.';
    return null;
  }
  if (next.state !== 'downloading') return null;
  const before = Math.floor(percentOf(previous.fraction) / 10);
  const now = Math.floor(percentOf(next.fraction) / 10);
  if (now > before && now > 0) return `Model download: ${now * 10}% complete.`;
  return null;
}
