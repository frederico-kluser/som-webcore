// @som-web/engine — the decision engine: a ModernBERT encoder in WGSL on a static plan, its CPU
// reference, the streaming weight reader and the TS-Ettin decision checkpoints (activity K-02).
// Internal: applications use @som-web/core (the Decisions API), never this package directly.

export { CpuEncoder, decodeTensor, readAllTensors } from './cpu.js';
export { fromHalfBits, packHalfPairs, toHalfBits } from './half.js';
export { IntegrityError, sha256Hex, verifiedBlocks } from './integrity.js';
export { erf, gelu, layerNormInPlace, ropeTables } from './math.js';
export { chunkName, detectPrefix, layerMatrixShapes, MAX_CHUNK, modernBertSpec, normSlots, planWeights } from './modernbert.js';
export { BOOLEAN_DESCRIPTIONS, createLayaModel, LAYA_MAX_OPTIONS, LAYA_QTYPE, LayaCodec, planLayaHead } from './models/laya.js';
export { createTsEttinModel, NOUL_FALSE_DEFAULT, quotaError, TsEttinCodec, TsEttinHead } from './models/ts-ettin.js';
export { chunksOf, DTYPE_BYTES, parseHeader, readSafetensors } from './safetensors.js';
export { arenaTokenBytes, residency } from './residency.js';
export { DRAIN_EVERY, HEAD_ROWS, loadWebGpuEncoder, MAX_IN_FLIGHT, UPLOAD_BLOCK, WebGpuEncoder } from './webgpu/encoder.js';
