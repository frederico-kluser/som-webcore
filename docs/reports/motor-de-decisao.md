# The decision engine (`K-02`)

Activity `K-02` of the [roadmap](../../ROADMAP.md#m1): the lean engine for decision models, the weight format and parity with the reference. The architecture and the why are in [ADR 0008](../adr/0008-k-02-motor-de-decisao.md); the code, in [`packages/engine`](../../packages/engine).

**Environment** (2026-11-30, [ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)): Windows 11 (10.0.26200), Node 22.23.1, Dawn from the `webgpu` 0.6.2 package over D3D12 — NVIDIA GeForce RTX 4070 Laptop (driver 32.0.16.2101) and Intel UHD Graphics (driver 32.0.101.5542). Model `typestrict/TS-Ettin-17M`, revision `026af312e41d24a1126f8d927bb6314fc2d5f592`. Oracle and corpus: `tests/fixtures/ts-ettin-17m/` (`P-04`, 340 requests; removed with [ADR 0015](../adr/0015-sem-modelos-pequenos.md)). Labels as in the [methodology](../METHODOLOGY.md#rotulos).

## 1. The weight format

`tools/convert/convert.py` generates, from the pinned `model.safetensors`, three deterministic safetensors artifacts (two runs give the same bytes) **[MEASURED]**:

| Variant | What it stores | Bytes | Brotli 11 | Weights on the GPU |
|---|---|---:|---:|---:|
| `f32` | everything in F32, as published | 67,465,364 | — | 67,190,784 |
| `f16` | matrices and embeddings in F16; norms and head in F32 | 33,877,620 | — | 33,603,072 |
| `q8f16` (standard) | embeddings in 8 bits with an F16 scale per block of 32; matrices in F16; norms and head in F32 | 21,789,172 | 20,123,899 | 21,514,512 |

The confidence head (`confidence.*`) is left out: the Decisions API defines `confidence` as the largest probability ([RFC-0001, section 3.1](../rfcs/0001-decision-contract.md)). Next to each artifact, a manifest with the SHA-256 of the file and of each 4 MiB block.

## 2. Parity with the reference

The whole path — Tokenizers.js → the sequence → the encoder → the decision head → calibrated probabilities —, over the 344 requests, against `dinah.py` in PyTorch FP32 **[MEASURED: `bench/results/2026-11-30-k02-paridade-*.json`]**. The token IDs were identical to the oracle's in 344 of 344.

| Weights | Adapter | max. \|Δp\| | top-1 | top-1 with margin ≥ 0.01 | max. Δ `expectedScore` | max. Δ `confidence` | G1 tolerance |
|---|---|---:|---:|---:|---:|---:|---|
| `f32` | RTX 4070 | 1.53e-6 | 100% | 300/300 | 2.8e-6 | 1.5e-6 | Δp ≤ 1e-3 |
| `f32` | Intel UHD | 3.74e-6 | 100% | 300/300 | 4.0e-6 | 3.7e-6 | Δp ≤ 1e-3 |
| `f16` | RTX 4070 | 7.63e-4 | 100% | 300/300 | 1.8e-3 | 7.6e-4 | Δp ≤ 1e-3; Δ score ≤ 0.01; Δ confidence ≤ 1e-3 |
| `f16` | Intel UHD | 7.63e-4 | 100% | 300/300 | 1.8e-3 | 7.6e-4 | same |
| `q8f16` | RTX 4070 | 9.06e-3 | 99.42% | 300/300 | 2.9e-2 | 9.1e-3 | Δp ≤ 0.03; top-1 ≥ 99% |
| `q8f16` | Intel UHD | 9.06e-3 | 99.42% | 300/300 | 2.9e-2 | 9.1e-3 | same |

The two top-1 failures of the standard artifact (2 in 344) are on requests with a margin below 0.01 in the reference — near-ties, which the methodology excludes from the top-1 criterion. **Reading of the G1 criteria:** the `expectedScore` (≤ 0.01) and `confidence` (≤ 1e-3) limits accompany the Δp ≤ 1e-3 budget of the FP32 and FP16 weights; for the standard artifact, whose budget is Δp ≤ 0.03, the confidence (one of the probabilities) cannot stay within 1e-3 by construction. G1 decides with this reading, recorded here.

**The CPU link** (`src/cpu.js`, f64, over the same weights of each artifact), against the same oracle **[MEASURED: `packages/engine/test/parity-cpu.test.js`, on this machine]**:

| Weights | Requests | max. \|Δp\| | top-1 | Error per layer (`P-04` probes) | Tolerance |
|---|---:|---:|---:|---:|---|
| `f32` | 310 (≤ 256 tokens and the probes up to 512) | 2.89e-6 | 100% | 7.85e-5 | Δp ≤ 1e-5; layer ≤ 1e-4 |
| `f16` | 288 (≤ 128 tokens) | 7.63e-4 | 100% | — | Δp ≤ 1e-3 |
| `q8f16` | 288 (≤ 128 tokens) | 8.16e-3 | 99.31% | — | Δp ≤ 0.03; top-1 ≥ 99% |

**The kernels against the CPU**, on a small random model (two heads of 64, window of 4, two RoPE bases, sequences from 1 to 200 tokens), in each weight format: maximum absolute error of 2.2e-6 (`f32`), 2.1e-6 (`f16`) and 1.8e-6 (`q8`), against the 1e-4 tolerance **[MEASURED: `packages/engine/test/encoder.webgpu.js`, on both GPUs]**.

**One observation:** in one of the six complete runs of `parity.webgpu.js` on the RTX 4070, the `f32` variant failed with an error whose message the command-line filter did not keep; five consecutive repetitions, under the same conditions, passed. It is recorded as unexplained; CI and the next measurements will tell whether it comes back.

## 3. First visit

What a page downloads to decide with the standard artifact: the runtime (`packages/core/src`, `packages/engine/src` and the minified Tokenizers.js), the tokenizer, the `config.json` and the weights — raw and as a static server sends them **[MEASURED: `bench/results/2026-11-30-k02-primeira-visita-q8f16.json`]**:

| Part | Raw | Brotli 11 | gzip 9 |
|---|---:|---:|---:|
| runtime | 115,282 | 34,333 | 38,447 |
| tokenizer (`tokenizer.json`, `tokenizer_config.json`) | 3,583,867 | 483,496 | 636,968 |
| `config.json` | 2,648 | 774 | 876 |
| weights `q8f16` | 21,789,172 | 20,123,899 | 20,578,484 |
| **total** | **25,490,969** | **20,642,502** | **21,254,775** |

The `K-02` and `GT` criterion — runtime, weights and tokenizer up to 25 MB on the first visit — is about downloaded bytes: it **meets** it, with 20.6 MB (brotli) or 21.3 MB (gzip). The raw bytes exceed 25 MB by 0.49 MB, almost all of it the tokenizer, which compresses 7.4 times. With the `f16` variant, it is 33.7 MB with brotli: it does not meet it, and that is why the standard one is `q8f16`.

## 4. The kernels: the per-kernel profile and what changed

The first attention kernel (one workgroup per query and head, full dot product per thread, keys read from global memory) grew with L² without reusing anything. The per-kernel profile (`packages/engine/scripts/profile.mjs`, *timestamp queries*) showed the cost: on the Intel UHD, with 512 tokens, attention was 64 of the 81 ms of the pass **[MEASURED]**. Attention became the upstream `sdpaFastKernel`'s, adapted (tiles in registers, `vec4`, parallel incremental softmax; 16 queries and 64 threads to fit in the standard 16 KiB — [ORIGIN.md](../../packages/engine/ORIGIN.md)), and the GEMM began reading transposed tiles in `vec4`. One pass (`packages/engine/scripts/scaling.mjs`, median of 7) **[MEASURED]**:

| Tokens | Intel UHD before | Intel UHD after | RTX 4070 before | RTX 4070 after |
|---:|---:|---:|---:|---:|
| 64 | 7.4 ms | 4.4 ms | 1.9 ms | 1.4 ms |
| 512 | 130.3 ms | 26.1 ms | 7.9 ms | 3.2 ms |
| 1,024 | 438.5 ms | 62.7 ms | 17.4 ms | 7.9 ms |

With 512 tokens, on the Intel, the global attention fell from 48.0 to 6.4 ms and the windowed one from 16.4 to 2.5 ms; the GEMMs (≈ 15 ms) became the largest cost — the next optimization belongs to `B-03`.

## 5. Load

From the local disk to the GPU, in a reused block: 148 to 267 ms for 21.5 to 67.2 MB of weights on the GPU **[MEASURED: `parity.webgpu.js` diagnostic, RTX 4070]**. The JS memory peak during the load, the per-block integrity and the repeated loads belong to `K-03`; the memory per decision and the release, to `K-04`.

## 6. What was not measured here

- Browser: these measurements are from Dawn in Node. The browsers (desktop Chrome and the Android emulator's Chromium) come in with `K-05`, when `DecisionModel` is on top of the engine.
- Latency: the parity test runs one request at a time, without separate warm-up; the latency measurement belongs to `P-11` and `P-14`.
- Real iPhone: not measured (ADR 0007); the emulated iPhone profile comes in `K-03` and `K-04`.
