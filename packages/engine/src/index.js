// @som-web/engine — the decision engine: a ModernBERT encoder and a Qwen3.5 hybrid decoder in WGSL on a
// static plan, the streaming weight reader, and the decision heads of the models the catalog offers:
// Laya (on the GPU), Crivo and GLiDE (activity K-02; ADR 0019). This entry is what the library loads in
// the browser, so it carries only what runs there: the CPU references in f64 (CpuEncoder, CpuDecoder),
// which only the tests and the tools use, are in @som-web/engine/reference (./reference.js), out of the
// bundle (examples/bundle-budget.json).
// Internal: applications use @som-web/core (the Decisions API), never this package directly.

export { decodeTensor, readAllTensors } from './cpu.js';
export { fromBf16Bits, fromHalfBits, packHalfPairs, toBf16Bits, toHalfBits, widenBf16 } from './half.js';
export { IntegrityError, sha256Hex, verifiedBlocks } from './integrity.js';
export { erf, gelu, layerNormInPlace, ropeTables } from './math.js';
export { chunkName, detectPrefix, layerMatrixShapes, MATRIX_DTYPES, MAX_CHUNK, modernBertSpec, normSlots, planWeights } from './modernbert.js';
export { CRIVO_MAX_OPTIONS, CRIVO_QTYPE, CrivoCodec, createCrivoModel, crivoHead, pyRstrip, pyStrip } from './models/crivo.js';
export { createGlideModel, GLIDE_MAX_OPTIONS, GLIDE_PROMPT_FORMATS, GlideCodec, glideReadout } from './models/glide.js';
export { BOOLEAN_DESCRIPTIONS, createLayaModel, LAYA_MAX_OPTIONS, LAYA_QTYPE, LayaCodec, planLayaHead, quotaError } from './models/laya.js';
export { decoderPrefix, decoderResidency, decoderTokenFloats, planDecoderWeights, qwen35Spec } from './qwen35.js';
export { chunksOf, DTYPE_BYTES, parseHeader, readSafetensors } from './safetensors.js';
export { arenaTokenBytes, residency } from './residency.js';
export { loadWebGpuDecoder, WebGpuDecoder } from './webgpu/decoder.js';
export { DRAIN_EVERY, HEAD_ROWS, loadWebGpuEncoder, MAX_IN_FLIGHT, UPLOAD_BLOCK, WebGpuEncoder } from './webgpu/encoder.js';
