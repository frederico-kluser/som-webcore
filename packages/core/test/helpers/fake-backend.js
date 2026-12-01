// A decision backend with no model behind it, for the contract tests: it counts loads and unloads
// and answers fixed scores, so only the library's own behaviour is under test.

/**
 * @param {{ availability?: import('../../types/index.js').Availability, scores?: (layout: import('../../types/backend.js').QuestionLayout, input: string) => number[], loadDelayMs?: number, scoreDelayMs?: number, quotaTokens?: number, loseDeviceAt?: number, tiers?: string[], oomTiers?: string[], lostLoads?: Record<string, number> }} [options]
 *   loseDeviceAt: the n-th score (from 1) fails as a lost GPU device does, once; tiers: the tiers, from
 *   the largest (select gives the first one not excluded); oomTiers: tiers whose load runs out of GPU memory;
 *   lostLoads: per tier, how many of its loads lose the GPU device
 */
export function fakeBackend(options = {}) {
  const stats = { selects: 0, loads: 0, unloads: 0, compiles: 0, scores: 0, inFlight: 0, maxInFlight: 0, inputs: /** @type {string[]} */ ([]), progress: /** @type {number[]} */ ([]), loadedTiers: /** @type {string[]} */ ([]) };
  const tiers = options.tiers ?? ['fake-17m'];
  let cached = false;
  const availability = options.availability ?? 'downloadable';
  /** @type {import('../../types/backend.js').DecisionBackend & { stats: typeof stats }} */
  const backend = {
    stats,
    languages: ['en'],
    async select(request) {
      stats.selects += 1;
      const tier = tiers.find((t) => !request?.exclude?.includes(t));
      if (!tier) return { tier: 'none', availability: 'unavailable' };
      return { tier, availability: availability === 'downloadable' && cached ? 'available' : availability };
    },
    async load({ tier, onProgress }) {
      stats.loads += 1;
      stats.loadedTiers.push(tier);
      if (options.oomTiers?.includes(tier)) {
        throw Object.assign(new Error('WebGPU error while loading the weights: Out of memory'), { name: 'GPUOutOfMemoryError' });
      }
      if (options.lostLoads?.[tier]) {
        options.lostLoads[tier] -= 1;
        throw Object.assign(new Error('the GPU device was lost while the model loaded'), { name: 'OperationError' });
      }
      for (const f of [0.25, 0.5, 0.75]) {
        onProgress(f);
        if (options.loadDelayMs) await new Promise((r) => setTimeout(r, options.loadDelayMs));
      }
      cached = true;
      return {
        compile(_question, layout) {
          stats.compiles += 1;
          return layout;
        },
        async score(compiled, input) {
          stats.scores += 1;
          stats.inFlight += 1;
          stats.maxInFlight = Math.max(stats.maxInFlight, stats.inFlight);
          if (stats.inputs.length < 100) stats.inputs.push(input);
          try {
            if (options.scoreDelayMs) await new Promise((r) => setTimeout(r, options.scoreDelayMs));
          } finally {
            stats.inFlight -= 1;
          }
          if (options.loseDeviceAt && stats.scores === options.loseDeviceAt) {
            throw Object.assign(new Error('the GPU device was lost: the driver was reset'), { name: 'OperationError' });
          }
          if (options.quotaTokens && input.length > options.quotaTokens) {
            const error = new Error(`The request needs ${input.length} tokens, above the model limit of ${options.quotaTokens}.`);
            error.name = 'QuotaExceededError';
            throw error;
          }
          return compiled.map((layout) => {
            const l = /** @type {import('../../types/backend.js').QuestionLayout} */ (layout);
            return options.scores ? options.scores(l, input) : l.labels.map((_, i) => i + 1);
          });
        },
        unload() {
          stats.unloads += 1;
        },
      };
    },
  };
  return backend;
}
