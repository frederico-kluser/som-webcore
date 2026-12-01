// Converts the T-milestone test-page reports (kind "spike-mobile-run", bench/spike-mobile/app.js)
// into the harness report (bench/schema/report.schema.json): the same measurements under the new
// names; what the old page did not measure (frames, consecutive sessions) stays absent or null.

/**
 * @param {any} old
 * @returns {any}
 */
export function convertSpikeMobileRun(old) {
  if (old?.kind !== 'spike-mobile-run') throw new TypeError(`not a spike-mobile-run report: ${old?.kind}`);
  const stats = (/** @type {any} */ s) => (s && typeof s === 'object' && 'p50' in s ? { n: s.n ?? 0, p50: s.p50 ?? null, p95: s.p95 ?? null, p99: s.p99 ?? null, mean: s.mean ?? null, min: s.min ?? null, max: s.max ?? null } : undefined);
  const latency = {};
  if (stats(old.latency?.firstPass)) Object.assign(latency, { firstPass: stats(old.latency.firstPass) });
  if (stats(old.latency?.warm)) Object.assign(latency, { warm: stats(old.latency.warm) });
  const failures = (old.failures ?? []).map((/** @type {any} */ f) => ({
    stage: String(f.stage ?? 'unknown'),
    item: f.item === undefined || f.item === null ? null : String(f.item),
    error: { name: String(f.error?.name ?? 'Error'), message: String(f.error?.message ?? '') },
  }));
  return {
    kind: 'som-bench-report',
    schemaVersion: 1,
    convertedFrom: 'spike-mobile-run',
    startedAt: old.startedAt,
    finishedAt: old.finishedAt,
    page: String(old.page ?? ''),
    config: { engine: old.config?.engine ?? null, model: old.config?.model, variant: old.config?.variant ?? null, warm: Number.isInteger(old.config?.warm) ? old.config.warm : undefined },
    status: old.status === 'ok' ? 'ok' : old.status === 'running' ? 'running' : 'failed',
    failures,
    environment: old.environment ?? undefined,
    timings: {
      firstDecisionMs: typeof old.timings?.firstDecisionMs === 'number' ? old.timings.firstDecisionMs : undefined,
      createMs: Array.isArray(old.timings?.create) ? old.timings.create.map((/** @type {any} */ c) => ({ schema: c.schema, ms: c.ms })) : undefined,
    },
    latency,
    frames: null,
    memory: (old.memory ?? []).filter((/** @type {any} */ m) => m && m.label).map((/** @type {any} */ m) => ({ label: String(m.label), t: m.t, jsHeapUsed: m.jsHeapUsed ?? null })),
    sessions: null,
    bytes: old.bytes ? { byCategory: old.bytes.byCategory, firstVisitEncoded: old.bytes.firstVisitEncoded } : undefined,
    answers: (old.answers ?? []).filter((/** @type {any} */ a) => a && a.item !== undefined).map((/** @type {any} */ a) => ({
      item: String(a.item),
      lang: a.lang,
      schema: a.schema,
      status: a.status === 'ok' ? 'ok' : a.status === 'skipped' ? 'skipped' : 'failed',
      result: a.result,
      error: a.error ? { name: String(a.error.name ?? 'Error'), message: String(a.error.message ?? '') } : undefined,
    })),
    engineInfo: old.engineInfo ?? null,
    browser: typeof old.browser === 'string' ? { executable: old.browser } : old.browser,
    desktopMemory: old.desktopMemory,
    device: old.device,
    androidMemory: old.androidMemory,
  };
}
