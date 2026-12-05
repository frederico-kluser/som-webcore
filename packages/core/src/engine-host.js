// The engine side of the library: one GPU device and at most one loaded model per tier, in a
// worker when the browser exposes WebGPU to workers, else in the page (engine-backend.js decides).
// No static imports: the engine module and the Tokenizer class are handed in, so the same file runs
// in a module worker (where import maps do not apply) and in the page.
//
// Messages are plain data: questions in, compiled questions back (plain objects the session keeps:
// they stay valid when the model is unloaded and loaded again, and nothing piles up per create()),
// probabilities out.

import { OFF_GPU_TABLE_BYTES } from './catalog.js';
import { createModelStore } from './opfs-store.js';

/** An embedding table at least this large stays off the GPU when its file is in the folder (C-03). */
export { OFF_GPU_TABLE_BYTES };

/**
 * The rows of an embedding table read from a stored file, with a small cache: the questions of one
 * decision share the input, so its rows are read once.
 * @param {{ read(offset: number, into: Uint8Array): Promise<void>, close(): void }} reader
 * @param {{ offset: number, rowBytes: number, scale: { offset: number, rowBytes: number } | null }} table
 * @param {number} [capacity] rows kept (4,096: 6 to 8 MB for Laya)
 */
export function tableRows(reader, table, capacity = 4096) {
  /** @type {Map<number, { row: Uint8Array, scale: Uint8Array | null }>} */
  const cache = new Map();
  return {
    /** @param {ArrayLike<number>} ids @param {Uint8Array} out @param {Uint8Array | null} outScale */
    async read(ids, out, outScale) {
      for (let k = 0; k < ids.length; k += 1) {
        const id = ids[k];
        let hit = cache.get(id);
        if (hit) {
          cache.delete(id);
          cache.set(id, hit);
        } else {
          const row = new Uint8Array(table.rowBytes);
          await reader.read(table.offset + id * table.rowBytes, row);
          let scale = null;
          if (table.scale) {
            scale = new Uint8Array(table.scale.rowBytes);
            await reader.read(table.scale.offset + id * table.scale.rowBytes, scale);
          }
          hit = { row, scale };
          cache.set(id, hit);
          if (cache.size > capacity) cache.delete(/** @type {number} */ (cache.keys().next().value));
        }
        out.set(hit.row, k * table.rowBytes);
        if (outScale && hit.scale && table.scale) outScale.set(hit.scale, k * table.scale.rowBytes);
      }
    },
    close() {
      cache.clear();
      reader.close();
    },
  };
}

// User Timing marks of each load stage (som:load:<stage>:<tier>): profilers show them, and a load
// that stops can be located from outside (the DevTools protocol reads the context's marks).
const mark = (/** @type {string} */ name) => {
  try {
    globalThis.performance?.mark?.(name);
  } catch {
    /* no User Timing */
  }
};

/**
 * A reader of a stored file shared by several users (the embedding rows, the layer window): each
 * use() is a handle whose close() lets go of it once; the load itself holds one reference, given back
 * by release(). The file's handles close with the last one.
 * @param {{ read(offset: number, into: Uint8Array): any, close(): void }} reader
 */
function shared(reader) {
  let users = 1;
  const drop = () => {
    users -= 1;
    if (users === 0) reader.close();
  };
  return {
    use() {
      users += 1;
      let open = true;
      return {
        read: (/** @type {number} */ offset, /** @type {Uint8Array} */ into) => reader.read(offset, into),
        close: () => {
          if (open) {
            open = false;
            drop();
          }
        },
      };
    },
    release: drop,
  };
}

/**
 * @param {{ engine: any, Tokenizer: any, fetcher?: typeof fetch, store?: ReturnType<typeof import('./store.js').createStore>, powerPreference?: GPUPowerPreference }} deps
 */
export function createEngineHost({ engine, Tokenizer, fetcher, store = createModelStore({ fetcher }), powerPreference = 'high-performance' }) {
  /** @type {Promise<GPUDevice> | null} */
  let devicePromise = null;
  /** @type {Map<string, { model: any, device: GPUDevice }>} */
  const models = new Map();
  /** Diagnostics: models loaded, GPU devices lost (A-04). */
  const counters = { loads: 0, deviceLosses: 0 };
  /** The devices lost: a model on one of them is loaded again, on a new device (A-04). @type {WeakSet<GPUDevice>} */
  const gone = new WeakSet();

  async function device() {
    if (!devicePromise) {
      const asked = (async () => {
        const gpu = /** @type {any} */ (globalThis.navigator)?.gpu;
        const adapter = gpu ? await gpu.requestAdapter({ powerPreference }) : null;
        if (!adapter) throw Object.assign(new Error('The model is not available on this device.'), { name: 'NotSupportedError' });
        // Only the WebGPU defaults: no optional feature, no raised limit (ROADMAP §6.2, decision 10).
        const dev = await adapter.requestDevice();
        dev.lost.then(() => {
          counters.deviceLosses += 1;
          gone.add(dev);
          if (devicePromise === asked) devicePromise = null; // the next load asks for a new device
        });
        return dev;
      })();
      devicePromise = asked;
      asked.catch(() => {
        if (devicePromise === asked) devicePromise = null;
      });
    }
    return devicePromise;
  }

  /**
   * The decision model over a loaded network, per catalog format (ADR 0019).
   * @param {string} format
   * @param {{ m: import('./catalog.js').CatalogModel, config: any, spec: { H: number }, tokenizer: any, network: any, extra: any, agentBytes: Uint8Array | null, decisionBytes: Uint8Array | null, readoutBytes: Uint8Array | null, decoder: TextDecoder }} parts
   */
  async function modelOf(format, { m, config, spec, tokenizer, network, extra, agentBytes, decisionBytes, readoutBytes, decoder }) {
    const need = (/** @type {Uint8Array | null} */ bytes, /** @type {string} */ what) => {
      if (!bytes) throw new TypeError(`catalog: ${m.id} (${format}) has no ${what}`);
      return bytes;
    };
    switch (format) {
      case 'laya': {
        // Chrome frames the question within the model's longest sequence (maxSeqLen); the engine runs
        // at most encoder.maxTokens, which WebGPU's default limits may set lower (6,393 for Laya).
        const codec = new engine.LayaCodec(JSON.parse(decoder.decode(need(agentBytes, 'agentConfig'))), tokenizer, { maxSeqLen: m.maxTokens, maxTokens: network.maxTokens });
        return engine.createLayaModel({ codec, encoder: network });
      }
      case 'crivo': {
        const codec = new engine.CrivoCodec(config, tokenizer, { maxTokens: network.maxTokens });
        return engine.createCrivoModel({ codec, encoder: network, head: engine.crivoHead(extra, spec.H), H: spec.H });
      }
      case 'glide-encoder':
      case 'glide-decoder': {
        const codec = new engine.GlideCodec(JSON.parse(decoder.decode(need(decisionBytes, 'decisionConfig'))), tokenizer, { maxTokens: network.maxTokens });
        const readout = await engine.glideReadout(need(readoutBytes, 'readout'), spec.H);
        return engine.createGlideModel({ codec, network, readout, H: spec.H });
      }
      default:
        throw new TypeError(`catalog: ${m.id} has the format ${format}, which this version does not read`);
    }
  }

  return {
    store,

    /** Whether this context has a WebGPU adapter. */
    async probe() {
      try {
        await device();
        return true;
      } catch {
        return false;
      }
    },

    /** @param {import('./catalog.js').CatalogModel} m */
    async isStored(m) {
      return store.has(m);
    },

    /**
     * Downloads (if needed) and loads one model; progress goes from 0 to 1 over download and load.
     * @param {import('./catalog.js').CatalogModel} m
     * @param {(fraction: number) => void} onProgress
     */
    async load(m, onProgress) {
      const present = models.get(m.tier);
      if (present && !gone.has(present.device)) return;
      if (present) {
        // Lost with its device: freed here, then loaded again on a new one (A-04).
        models.delete(m.tier);
        try {
          present.model.unload();
        } catch {
          /* its device is gone */
        }
      }
      mark(`som:load:start:${m.tier}`);
      const stored = await store.has(m);
      const downloadShare = stored ? 0 : 0.9;
      if (!stored) await store.download(m, (f) => onProgress(f * downloadShare));
      // A model an earlier version kept in the Cache Storage moves into the OPFS folder, once, from the
      // local copy: there it can be read at any offset (C-03, C-07).
      if (stored) await /** @type {any} */ (store).migrate?.(m);
      mark(`som:load:stored:${m.tier}`);
      const dev = await device();
      mark(`som:load:device:${m.tier}`);
      const format = m.format ?? 'laya';
      const optional = (/** @type {import('./catalog.js').CatalogFile | undefined} */ f) => (f ? store.bytes(f) : Promise.resolve(null));
      const [configBytes, tokBytes, tokConfigBytes, manifestBytes, agentBytes, decisionBytes, readoutBytes] = await Promise.all([
        store.bytes(m.files.config), store.bytes(m.files.tokenizer), store.bytes(m.files.tokenizerConfig), store.bytes(m.files.weights.manifest),
        optional(m.files.agentConfig), optional(m.files.decisionConfig), optional(m.files.readout),
      ]);
      const decoder = new TextDecoder();
      const config = JSON.parse(decoder.decode(configBytes));
      const manifest = JSON.parse(decoder.decode(manifestBytes));
      if (manifest.sha256 !== m.files.weights.sha256 || manifest.size !== m.files.weights.size) throw Object.assign(new Error('the weights manifest does not match the catalog'), { name: 'IntegrityError' });
      // GLiDE-0.8B and 2B are Qwen3.5 hybrid decoders (engine webgpu/decoder.js); the others ModernBERT
      // encoders (ADR 0019).
      const isDecoder = format === 'glide-decoder';
      const spec = isDecoder ? engine.qwen35Spec(config) : engine.modernBertSpec(config);
      mark(`som:load:files:${m.tier}`);
      let loaded;
      // C-03: with the weights in the folder (OPFS), a large embedding table stays off the GPU; its
      // rows are read from there for each sequence.
      const opened = typeof (/** @type {any} */ (store)).reader === 'function' ? await /** @type {any} */ (store).reader(m.files.weights) : null;
      // One reader of the stored file for the embedding rows (C-03) and the layer window (C-07): it
      // closes when the last of them, and this load, let go of it.
      const reader = opened ? shared(opened) : null;
      const stream = /** @type {{ slots: number } | undefined} */ (/** @type {any} */ (m).stream);
      // Out of core reads the layers from the OPFS. Without it (the browser refused it, or there was no
      // room to move an older copy), the model does not fit this device: one step down (A-04).
      if (stream && !reader) throw Object.assign(new Error("The model does not fit in this device's GPU memory, and running it out of core needs its weights in the OPFS."), { name: 'GPUOutOfMemoryError' });
      // The decoders' embedding table (half a gigabyte and more) never goes to the GPU: its rows are read
      // from the stored weights, so the decoders need the OPFS.
      if (isDecoder && !reader) {
        throw Object.assign(new Error(`${m.name ?? m.id} reads its embedding rows from the stored weights, and this browser gave no random access to them (the OPFS).`), { name: 'NotSupportedError' });
      }
      try {
        const common = {
          device: dev,
          spec,
          source: await store.stream(m.files.weights),
          manifest,
          // The device's band caps one sequence (C-08): the arena never takes the model past it.
          maxTokens: Math.min(m.maxTokens, m.bandTokens ?? Infinity),
          onProgress: (/** @type {number} */ f) => onProgress(downloadShare + f * (1 - downloadShare)),
        };
        if (isDecoder) {
          loaded = await engine.loadWebGpuDecoder({
            ...common,
            embeddingRows: (/** @type {{ offset: number, rowBytes: number, rows: number, scale: null }} */ table) => tableRows(/** @type {NonNullable<typeof reader>} */ (reader).use(), table),
          });
        } else {
          loaded = await engine.loadWebGpuEncoder({
            ...common,
            // Laya's decision head runs on the GPU, after the encoder (engine models/laya.js); Crivo's
            // head and GLiDE's readout run on the CPU over the rows the encoder returns.
            ...(format === 'laya' ? { head: /** @type {const} */ ('laya') } : {}),
            ...(reader ? {
              embeddingRows: (/** @type {{ offset: number, rowBytes: number, rows: number, scale: { offset: number, rowBytes: number } | null }} */ table) => {
                const bytes = table.rows * (table.rowBytes + (table.scale ? table.scale.rowBytes : 0));
                if (bytes < OFF_GPU_TABLE_BYTES) return null;
                return tableRows(/** @type {NonNullable<typeof reader>} */ (reader).use(), table);
              },
            } : {}),
            // Out of core (C-07): the layer matrices read from the stored file at every pass.
            ...(stream && reader ? { layerSource: reader.use(), layerSlots: stream.slots } : {}),
          });
        }
      } catch (error) {
        reader?.release();
        if (/** @type {Error} */ (error)?.name === 'IntegrityError') await store.forget(m); // corrupt: download again next time
        throw error;
      }
      reader?.release();
      mark(`som:load:weights:${m.tier}`);
      const tokenizer = new Tokenizer(JSON.parse(decoder.decode(tokBytes)), JSON.parse(decoder.decode(tokConfigBytes)));
      const network = loaded.decoder ?? loaded.encoder;
      let model;
      try {
        model = await modelOf(format, { m, config, spec, tokenizer, network, extra: loaded.extra, agentBytes, decisionBytes, readoutBytes, decoder });
      } catch (error) {
        network.destroy();
        throw error;
      }
      if (gone.has(dev)) {
        // The device was lost while the model loaded: its buffers are gone with it.
        try {
          model.unload();
        } catch {
          /* its device is gone */
        }
        throw Object.assign(new Error('the GPU device was lost while the model loaded'), { name: 'OperationError' });
      }
      models.set(m.tier, { model, device: dev });
      counters.loads += 1;
      mark(`som:load:done:${m.tier}`);
      onProgress(1);
      // Weights this context downloaded go to the storage shared across sites, in the background
      // (A-11): the next site that needs them finds them there instead of downloading.
      void store.share?.(m).catch(() => false);
    },

    /**
     * Translates one question at create(); the result is plain data the session keeps. A request
     * that can never fit throws an error named QuotaExceededError.
     * @param {string} tier
     * @param {{ id: string, type: 'boolean' | 'choice' | 'score', prompt: string, options?: { label: string, description?: string }[] }} question
     */
    compile(tier, question) {
      const entry = models.get(tier);
      if (!entry) throw new Error(`model ${tier} is not loaded`);
      return entry.model.compile(question);
    },

    /**
     * One decision: calibrated probabilities per question, in each question's label order.
     * @param {string} tier
     * @param {any[]} compiled what compile() returned
     * @param {string} input
     * @returns {Promise<Float64Array[]>}
     */
    async score(tier, compiled, input) {
      const entry = models.get(tier);
      if (!entry) throw new Error(`model ${tier} is not loaded`);
      if (gone.has(entry.device)) throw Object.assign(new Error('the GPU device was lost'), { name: 'OperationError' });
      const { probabilities } = await entry.model.score(compiled, input);
      return probabilities;
    },

    /** Diagnostics, outside the Decisions API: the engine statistics of a loaded tier, or null. @param {string} tier */
    stats(tier) {
      const entry = models.get(tier);
      return entry ? { ...entry.model.stats } : null;
    },

    /** Diagnostics: models loaded and GPU devices lost in this context. */
    counters() {
      return { ...counters };
    },

    /** Diagnostics: the store's counters (reads of a stored file that stopped and were resumed; the shared storage). */
    storeStats() {
      const st = /** @type {any} */ (store.stats ?? {});
      return { stalls: st.stalls ?? 0, ranges: st.ranges ?? 0, opfs: st.opfs ?? false, blocksVerified: st.blocksVerified ?? 0, migrated: st.migrated ?? 0, shared: { ...(st.shared ?? {}) } };
    },

    /** Frees the model's GPU memory; compiled questions stay valid for the next load. @param {string} tier */
    unload(tier) {
      const entry = models.get(tier);
      if (!entry) return;
      models.delete(tier);
      entry.model.unload();
    },
  };
}
