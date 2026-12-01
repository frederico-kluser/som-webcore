// The library's worker: the engine host behind messages (K-05). Two ways to find its modules (A-08):
//   - unbundled (an import map in the page): the page sends the URLs of the engine, of the tokenizer
//     and of engine-host.js, resolved by import.meta.resolve, because a worker does not see the page's
//     import map;
//   - bundled (Vite, webpack, Next): the page cannot resolve them at run time, and sends none; the
//     worker imports them by name, which the bundler follows into the worker's chunk.
//
// page → worker  { id, op: 'init', urls?: { engine, tokenizers, host } }
//                { id, op: 'probe' | 'isStored' | 'load' | 'compile' | 'score' | 'unload', args: [...] }
// worker → page  { id, ok: true, value } | { id, ok: false, error: { name, message } } | { id, progress }

/** @type {any} */
let host = null;

/** @param {any} value @returns {Transferable[]} */
function transfers(value) {
  if (Array.isArray(value)) return value.flatMap((v) => (ArrayBuffer.isView(v) ? [v.buffer] : []));
  return [];
}

globalThis.addEventListener('message', async (/** @type {MessageEvent} */ event) => {
  const { id, op, args = [], urls } = event.data ?? {};
  const reply = (/** @type {any} */ message, /** @type {Transferable[]} */ list = []) => /** @type {any} */ (globalThis).postMessage({ id, ...message }, list);
  try {
    let value;
    if (op === 'resources') {
      // Diagnostics: what this worker fetched (the page's Resource Timing does not see it).
      value = performance.getEntriesByType('resource').map((e) => {
        const r = /** @type {PerformanceResourceTiming} */ (e);
        return { name: r.name, transferSize: r.transferSize, encodedBodySize: r.encodedBodySize, decodedBodySize: r.decodedBodySize, durationMs: r.duration };
      });
    } else if (op === 'init') {
      const [engine, tokenizers, hostModule] = urls
        ? await Promise.all([
          import(/* @vite-ignore */ /* webpackIgnore: true */ urls.engine),
          import(/* @vite-ignore */ /* webpackIgnore: true */ urls.tokenizers),
          import(/* @vite-ignore */ /* webpackIgnore: true */ urls.host),
        ])
        : await Promise.all([import('@som-web/engine'), import('@huggingface/tokenizers'), import('./engine-host.js')]);
      host = hostModule.createEngineHost({ engine, Tokenizer: tokenizers.Tokenizer });
      value = true;
    } else if (!host) {
      throw new Error('the worker was not initialized');
    } else if (op === 'load') {
      value = await host.load(args[0], (/** @type {number} */ progress) => reply({ progress }));
    } else if (op === 'probe' || op === 'isStored' || op === 'compile' || op === 'score' || op === 'unload' || op === 'stats' || op === 'storeStats' || op === 'counters') {
      value = await host[op](...args);
    } else {
      throw new Error(`unknown operation ${op}`);
    }
    reply({ ok: true, value }, op === 'score' ? transfers(value) : []);
  } catch (error) {
    const e = /** @type {any} */ (error);
    reply({ ok: false, error: { name: e?.name ?? 'Error', message: String(e?.message ?? e) } });
  }
});
