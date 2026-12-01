// A streaming safetensors reader: the header first, then each tensor's bytes in file order,
// handed to a sink as they arrive. The file is never held whole (ROADMAP §6.2, decision 4;
// activity K-03): the caller decides where each piece goes — a GPU buffer, or a host array in tests.
//
// Format (huggingface/safetensors): u64 little-endian header length N, N bytes of JSON
// { "__metadata__": {…}, name: { dtype, shape, data_offsets: [begin, end] } }, then the data.
// The reader checks what a writer can get wrong: offsets inside the data, tensors back to back
// with no gap or overlap (the format's rule), byte sizes that match dtype × shape, and a stream
// that ends exactly at the last tensor.

/** Bytes per element of the dtypes the engine reads. */
export const DTYPE_BYTES = Object.freeze({ F32: 4, F16: 2, BF16: 2, I8: 1, U8: 1, I32: 4 });

/**
 * @typedef {object} TensorInfo
 * @property {string} name
 * @property {string} dtype
 * @property {number[]} shape
 * @property {number} begin byte offset in the data section
 * @property {number} end
 * @property {number} bytes
 */

/**
 * @typedef {object} SafetensorsHeader
 * @property {number} headerBytes the JSON length N
 * @property {number} dataOffset 8 + N: where the data starts in the file
 * @property {number} dataBytes sum of the tensor sizes
 * @property {Record<string, string>} metadata
 * @property {TensorInfo[]} tensors in file order
 * @property {Map<string, TensorInfo>} byName
 */

/**
 * Parses and validates a header.
 * @param {Uint8Array} json the N bytes after the length
 * @param {number} headerBytes
 * @returns {SafetensorsHeader}
 */
export function parseHeader(json, headerBytes) {
  let parsed;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json));
  } catch (error) {
    throw new TypeError(`safetensors: invalid header JSON (${error instanceof Error ? error.message : String(error)})`, { cause: error });
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new TypeError('safetensors: the header is not an object');
  // __metadata__, when there, is an object of strings (docs/spec/weights-format.md, 2.2).
  const meta = Object.hasOwn(parsed, '__metadata__') ? parsed.__metadata__ : {};
  if (meta === null || typeof meta !== 'object' || Array.isArray(meta) || !Object.values(meta).every((v) => typeof v === 'string')) {
    throw new TypeError('safetensors: __metadata__ must be an object of strings');
  }
  const metadata = /** @type {Record<string, string>} */ (meta);
  /** @type {TensorInfo[]} */
  const tensors = [];
  for (const [name, info] of Object.entries(parsed)) {
    if (name === '__metadata__') continue;
    if (info === null || typeof info !== 'object' || Array.isArray(info)) throw new TypeError(`safetensors: ${name} is not described by an object`);
    const { dtype, shape, data_offsets: offsets } = /** @type {any} */ (info);
    // Only the table's own names: "constructor" or "__proto__" are not types.
    const size = typeof dtype === 'string' && Object.hasOwn(DTYPE_BYTES, dtype) ? DTYPE_BYTES[/** @type {keyof typeof DTYPE_BYTES} */ (dtype)] : 0;
    if (!size) throw new TypeError(`safetensors: ${name} has an unsupported dtype ${dtype}`);
    if (!Array.isArray(shape) || shape.some((d) => !Number.isSafeInteger(d) || d < 0)) throw new TypeError(`safetensors: ${name} has an invalid shape`);
    if (!Array.isArray(offsets) || offsets.length !== 2 || !offsets.every((o) => Number.isSafeInteger(o) && o >= 0) || offsets[1] < offsets[0]) {
      throw new TypeError(`safetensors: ${name} has invalid data_offsets`);
    }
    const bytes = shape.reduce((a, b) => a * b, 1) * size;
    if (offsets[1] - offsets[0] !== bytes) throw new TypeError(`safetensors: ${name} holds ${offsets[1] - offsets[0]} bytes, ${dtype} [${shape}] needs ${bytes}`);
    tensors.push({ name, dtype, shape, begin: offsets[0], end: offsets[1], bytes });
  }
  tensors.sort((a, b) => a.begin - b.begin || a.end - b.end);
  let cursor = 0;
  for (const t of tensors) {
    if (t.begin !== cursor) throw new TypeError(`safetensors: ${t.name} starts at ${t.begin}, expected ${cursor} (gap or overlap)`);
    cursor = t.end;
  }
  return { headerBytes, dataOffset: 8 + headerBytes, dataBytes: cursor, metadata, tensors, byName: new Map(tensors.map((t) => [t.name, t])) };
}

/**
 * @typedef {object} SafetensorsSink
 * @property {(header: SafetensorsHeader) => void | Promise<void>} header called once, before any data
 * @property {(tensor: TensorInfo, bytes: Uint8Array, offset: number) => void | Promise<void>} data
 *   a piece of one tensor: `bytes` (a view, valid only during the call) goes at byte `offset` of the tensor
 */

/**
 * Turns a ReadableStream or an async iterable of byte chunks into an async iterable.
 * @param {AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>} source
 * @returns {AsyncIterable<Uint8Array>}
 */
export function chunksOf(source) {
  if (typeof (/** @type {any} */ (source).getReader) === 'function') {
    const stream = /** @type {ReadableStream<Uint8Array>} */ (source);
    return {
      async *[Symbol.asyncIterator]() {
        const reader = stream.getReader();
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) return;
            yield value;
          }
        } finally {
          reader.releaseLock();
        }
      },
    };
  }
  return /** @type {AsyncIterable<Uint8Array>} */ (source);
}

/**
 * Reads a safetensors stream into a sink. Resolves to the header when every byte was delivered.
 * @param {AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>} source
 * @param {SafetensorsSink} sink
 * @param {{ maxHeaderBytes?: number }} [options]
 * @returns {Promise<SafetensorsHeader>}
 */
export async function readSafetensors(source, sink, options = {}) {
  const maxHeaderBytes = options.maxHeaderBytes ?? 1 << 20;
  /** @type {Uint8Array} */
  let pending = new Uint8Array(0); // bytes of the length and the header, until they are complete
  /** @type {SafetensorsHeader | null} */
  let header = null;
  let index = 0; // current tensor
  let within = 0; // bytes of the current tensor already delivered
  let position = 0; // bytes of the data section already delivered

  /** @param {Uint8Array} chunk */
  async function deliver(chunk) {
    let at = 0;
    const h = /** @type {SafetensorsHeader} */ (header);
    while (at < chunk.length) {
      const tensor = h.tensors[index];
      if (!tensor) throw new RangeError(`safetensors: ${chunk.length - at} bytes after the last tensor`);
      const take = Math.min(tensor.bytes - within, chunk.length - at);
      if (take > 0) await sink.data(tensor, chunk.subarray(at, at + take), within);
      at += take;
      within += take;
      position += take;
      if (within === tensor.bytes) {
        index += 1;
        within = 0;
      }
    }
  }

  for await (const chunk of chunksOf(source)) {
    if (header) {
      await deliver(chunk);
      continue;
    }
    const joined = new Uint8Array(pending.length + chunk.length);
    joined.set(pending);
    joined.set(chunk, pending.length);
    pending = joined;
    if (pending.length < 8) continue;
    const length = Number(new DataView(pending.buffer, pending.byteOffset, 8).getBigUint64(0, true));
    if (length > maxHeaderBytes) throw new RangeError(`safetensors: header of ${length} bytes, above the limit of ${maxHeaderBytes}`);
    if (pending.length < 8 + length) continue;
    header = parseHeader(pending.subarray(8, 8 + length), length);
    await sink.header(header);
    // Skip tensors of zero bytes at the start.
    while (header.tensors[index] && header.tensors[index].bytes === 0) index += 1;
    const rest = pending.subarray(8 + length);
    pending = new Uint8Array(0);
    if (rest.length) await deliver(rest);
  }
  if (!header) throw new RangeError('safetensors: the stream ended before the header');
  if (position !== header.dataBytes) throw new RangeError(`safetensors: the stream ended at ${position} of ${header.dataBytes} data bytes`);
  return header;
}
