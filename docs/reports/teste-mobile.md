# Test of the existing engine on Android — milestone T report

> Activities `T-01`, `T-08`, `T-09`, `T-03`, `T-10` and `T-04` of the [roadmap](../../ROADMAP.md#mt). Everything was measured on 2026-11-21, on the development computer and, from section 5 on, on the Mac mini ([MACMINI.md](../../bench/spike-mobile/MACMINI.md)); the raw data are in `bench/results/` and each table below is generated from them by the scripts in `bench/spike-mobile/reference/` (`summarize.py`, `compare.py`, `repeatability.py`, `web_vs_native.py`).
> The emulator and the simulator run on a computer's processor and have no WebGPU: **no latency here is phone latency** ([EMULADOR.md](../../bench/spike-mobile/EMULADOR.md)).

## 1. How each GT gate criterion is verified

Fixed on 2026-11-21, **before** the final measurements, from the text of the [GT](../../ROADMAP.md#gt) gate and the tolerances of the [methodology](../METHODOLOGY.md#paridade). No threshold was created here.

| GT criterion | How it is verified |
|---|---|
| **Gets it right the same way?** — same answers as the reference, within the variant's tolerance | Reference: the model's own `dinah.py`, PyTorch FP32 on CPU (`reference/run_reference.py`). Per-variant tolerance, from the methodology: **FP32 or FP16** weights → `Δp` ≤ 1e-3 and identical winner when the reference margin is ≥ 0.01 ("engine against the oracle" row); variants with **8-bit** weights (`int8` and `8bit` published; the `q8emb*` derivatives, which keep the embeddings in 8 bits) → `Δp` ≤ 0.03 and same winner in ≥ 99% of the questions ("8-bit quantized variant" row). `Δp` = largest absolute probability difference of an option, over the 156 questions in the corpus |
| **Is the first visit light?** — runtime, weights and tokenizer add up to 25 MB | Network bytes measured by the page (Resource Timing, `encodedBodySize`) of runtime, adapter, weights, tokenizer and `config.json`, with MB = 10⁶ bytes (as in the roadmap sizes: 17,180,077 B = “17.2 MB”). The local server compresses JS and Wasm with maximum-quality brotli — the case of those hosting their own files; the weights go uncompressed, as on the Hugging Face CDN. As a reference, the total is also given with the runtime in the bytes jsDelivr transfers ([motores-existentes.md](motores-existentes.md)) |
| **Does it hold up?** — 200 decisions in a row without the tab reloading or freezing | Page with `endurance=200`: the 200 decisions finish without failure and the page posts the result (without freezing or reloading). Memory recorded at the start and at the end: JS heap and, on Android, the PSS of each Chrome process; for `T-09`, “no growth” = JS heap at the end ≤ start + 1 MiB (the G1 gate tolerance) |
| **Is the decision fast?** — p95 ≤ 150 ms (mid-range Android and iPhone), ≤ 300 ms (entry-level Android) | Only valid on a real device. On the emulator the p95 is recorded as **indicative**, and the criterion stays “not measured” |

## 2. The test page (`T-01`)

[`bench/spike-mobile/`](../../bench/spike-mobile/README.md): a static page that makes the 66 entries of [`corpus.json`](../../bench/spike-mobile/corpus.json) (34 in English, 32 in Portuguese; 13 schemas; `boolean`, `choice` with 2 to 8 options and `score` with and without numeric labels; 4 long entries, from 346 to 523 tokens) **only through the Decisions API**. The engine behind `DecisionModel` comes from the URL, through a single wiring point ([`engines/registry.js`](../../bench/spike-mobile/engines/registry.js)); the page does not change any call between engines. Enabled engines:

| `engine` | Engine | Weight variants |
|---|---|---|
| `native` | the browser's `DecisionModel` | — |
| `ort-wasm` · `ort-webgpu` · `ort-webgpu-jsep` | ONNX Runtime Web 1.31.1: Wasm; WebGPU with the native provider; WebGPU with the JavaScript provider | `int8` and `8bit` (published), `fp32`, `q8emb-f16` and `q8emb32-f16` (derived locally from the pinned weights) |
| `jh-cpu` · `jh-webgpu` | `@johnhenry` engine (ModernBERT in JavaScript and WGSL), with the decision head on the host | `f32` (published weights); `f16` on WebGPU |

The translation of an API question into the TS-Ettin format is in the [page README](../../bench/spike-mobile/README.md#translation-to-ts-ettin); the Python reference script applies the same rule. The shape of each answer is checked against the [specification](../spec/decisions-api-surface.md) by `reference/check_shape.py`.

**Validation on desktop Chrome.** On 2026-11-21, on the Mac mini: Chrome 157.0.8103.79 on macOS 27.2 (Apple M1), with a window, its own profile and `--enable-precise-memory-info` ([MACMINI.md, section 8](../../bench/spike-mobile/MACMINI.md#8-desktop-chrome-on-the-mac-t-01)); the [probe](../../bench/results/2026-11-21-desktop-macmini-chrome157-probe.json) shows WebGPU over Metal, with `shader-f16`. The same page, without changing any call, ran the 15 engine × variant pairs of the 17M; whatever did not run stayed in the JSON as a failure, with the engine's message **[MEASURED; desktop latency, outside the GT gate]**:

| Run | Engine | Variant | Model | Status | 1st answer (ms) | 1st pass p50 (ms) | Warm p50 / p95 / p99 (ms) | Warm p50 / p95: ≤ 128 tokens · > 128 (ms) | 1st visit (MB) | Max. JS heap (MB) | Max. memory (MB; PSS on Android, RSS on the iOS simulator) | max. \|Δp\| · top-1 | Failure |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| `2026-11-21-desktop-macmini-chrome157-jh-cpu-f32-ts-ettin-17m` | jh-cpu | f32 | ts-ettin-17m | ok | 1,107 | 475.6 | 474.5 / 3,430.6 / 5,091.3 | 474.1 / 982.6 · 3,535.7 / 5,708.6 | 68.06 | 183.4 | — | 1.1e-06 · 156/156 | — |
| `2026-11-21-desktop-macmini-chrome157-jh-webgpu-f16-ts-ettin-17m` | jh-webgpu | f16 | ts-ettin-17m | ok | 715 | 6.2 | 6.2 / 24.5 / 41.7 | 6.1 / 11.8 · 33.3 / 46.7 | 68.11 | 132.2 | — | 1.7e-03 · 156/156 | — |
| `2026-11-21-desktop-macmini-chrome157-jh-webgpu-f32-ts-ettin-17m` | jh-webgpu | f32 | ts-ettin-17m | ok | 750 | 6.6 | 6.7 / 26.9 / 40.3 | 6.5 / 11.7 · 35.7 / 45.8 | 68.11 | 131.8 | — | 1.9e-06 · 156/156 | — |
| `2026-11-21-desktop-macmini-chrome157-ort-wasm-8bit-ts-ettin-17m` | ort-wasm | 8bit | ts-ettin-17m | ok | 794 | 53.1 | 52.8 / 321.6 / 445.5 | 52.7 / 102.5 · 324.4 / 489.8 | 20.63 | 21.7 | — | 4.5e-02 · 151/156 | — |
| `2026-11-21-desktop-macmini-chrome157-ort-wasm-fp32-ts-ettin-17m` | ort-wasm | fp32 | ts-ettin-17m | ok | 944 | 46.5 | 45.2 / 348.3 / 511.3 | 45.1 / 96.3 · 367.3 / 574.6 | 71.36 | 83.5 | — | 1.6e-06 · 156/156 | — |
| `2026-11-21-desktop-macmini-chrome157-ort-wasm-int8-ts-ettin-17m` | ort-wasm | int8 | ts-ettin-17m | ok | 859 | 50.0 | 49.6 / 322.9 / 446.8 | 49.5 / 101.0 · 326.2 / 493.2 | 20.16 | 32.5 | — | 4.1e-01 · 93/156 | — |
| `2026-11-21-desktop-macmini-chrome157-ort-wasm-q8emb-f16-ts-ettin-17m` | ort-wasm | q8emb-f16 | ts-ettin-17m | ok | 686 | 45.4 | 45.1 / 347.9 / 507.5 | 45.0 / 95.8 · 348.4 / 569.7 | 24.93 | 16.7 | — | 2.0e-02 · 153/156 | — |
| `2026-11-21-desktop-macmini-chrome157-ort-wasm-q8emb32-f16-ts-ettin-17m` | ort-wasm | q8emb32-f16 | ts-ettin-17m | ok | 691 | 45.5 | 45.2 / 348.1 / 508.3 | 45.1 / 95.4 · 352.8 / 569.9 | 26.34 | 38.9 | — | 8.9e-03 · 155/156 | — |
| `2026-11-21-desktop-macmini-chrome157-ort-webgpu-8bit-ts-ettin-17m` | ort-webgpu | 8bit | ts-ettin-17m | failed | — | — | — / — / — | — | — | — | — | — | the page did not post a result within 300 s; last stage: first-pass en-02 |
| `2026-11-21-desktop-macmini-chrome157-ort-webgpu-fp32-ts-ettin-17m` | ort-webgpu | fp32 | ts-ettin-17m | ok | 1,774 | 19.6 | 18.9 / 73.8 / 119.2 | 18.2 / 31.1 · 84.8 / 137.9 | 73.24 | 89.2 | — | 4.8e-02 · 154/156 | — |
| `2026-11-21-desktop-macmini-chrome157-ort-webgpu-int8-ts-ettin-17m` | ort-webgpu | int8 | ts-ettin-17m | failed | — | — | — / — / — | — | — | — | — | — | the page did not post a result within 300 s; last stage: first-pass en-02 |
| `2026-11-21-desktop-macmini-chrome157-ort-webgpu-jsep-8bit-ts-ettin-17m` | ort-webgpu-jsep | 8bit | ts-ettin-17m | failed | — | — | — / — / — | — | 22.37 | 32.2 | — | — | Can't create a session. ERROR_CODE: 1, ERROR_MESSAGE: /mnt/azure_nvme_temp/_work/1/s/onnxruntime/contrib_ops/js/quantization/matmul_nbits.h: |
| `2026-11-21-desktop-macmini-chrome157-ort-webgpu-jsep-fp32-ts-ettin-17m` | ort-webgpu-jsep | fp32 | ts-ettin-17m | failed | — | — | — / — / — | — | 73.09 | 41.7 | — | — | [WebGPU] Kernel "[SkipLayerNormalization] SkipLayerNormalization" failed. Error: Beta must be 1D |
| `2026-11-21-desktop-macmini-chrome157-ort-webgpu-jsep-int8-ts-ettin-17m` | ort-webgpu-jsep | int8 | ts-ettin-17m | failed | — | — | — / — / — | — | 21.89 | 39.6 | — | — | [WebGPU] Kernel "[MultiHeadAttention] /bert/layers.0/attn/MultiHeadAttention" failed. Error: Mask not supported |
| `2026-11-21-desktop-macmini-chrome157-ort-webgpu-q8emb32-f16-ts-ettin-17m` | ort-webgpu | q8emb32-f16 | ts-ettin-17m | ok | 1,205 | 23.3 | 18.0 / 77.5 / 121.9 | 17.7 / 28.8 · 89.4 / 133.9 | 28.22 | 43.8 | — | 4.8e-02 · 153/156 | — |

- **They run:** ONNX Runtime in Wasm (the five variants) and in WebGPU with `fp32` and `q8emb32-f16`; `@johnhenry` on CPU and on WebGPU (`f32` and `f16`). The shape of all answers checks out (`check_shape.py`).
- **They do not run:** ONNX Runtime in WebGPU with `8bit` and `int8` — the page freezes on the second decision (`first-pass en-02`) and only exits via the timeout, after ONNX Runtime warns that part of the nodes was not assigned to WebGPU; and the JavaScript WebGPU provider (JSEP), in all three variants, which fails to create or run the session: `8bit` — “Only 2b and 4b quantization is supported for MatMulNBits op”; `fp32` — `SkipLayerNormalization`: “Beta must be 1D”; `int8` — `MultiHeadAttention`: “Mask not supported”.
- The `T-01` validation is met: the page runs on desktop Chrome and produces the JSON; switching engines does not change any call (the engine comes from the URL, through `engines/registry.js`); whatever does not run appears in the JSON as a failure, with the error message.

## 3. Measurement on the emulator (`T-08`)

> **On the Mac mini's Android emulator** (arm64), not the Acer's: the Acer round was interrupted by the computer running out of memory ([log](execucao-autonoma.md#measurement-incidents)), and the owner asked to continue testing on the Mac. Environment **[MEASURED]**: Android Emulator 37.2.12, virtual device `som-webcore-android36` (Pixel 6, Android 16 / API 36, `google_apis` arm64-v8a, 4 GB), software GPU (`swiftshader_indirect`, as on the Acer) and **Chrome 133.0.6943.137**, the same version as the Acer emulator ([MACMINI.md, section 7](../../bench/spike-mobile/MACMINI.md#7-android-emulator-on-the-mac-t-08)). Chrome is reset before each run. **Every latency here is emulator latency: indicative, not phone latency.**

**Whether it works or not.**

- **They run**, in both runs (three in those that varied more than 10%), with the 66 entries answered, the shape of all answers checked (`check_shape.py`: no problem) and the tokens identical to the reference (156/156 in the runs with `debug=1`): ONNX Runtime Web in Wasm, in the `int8`, `8bit`, `fp32`, `q8emb-f16` and `q8emb32-f16` variants of the 17M and `int8` and `8bit` of the 32M; the `@johnhenry` engine on CPU, on the 17M and on the 32M.
- **The WebGPU paths do not run** (`ort-webgpu` and `jh-webgpu`): the emulator's Chrome does not provide an adapter. With the unsafe flags (`--enable-unsafe-webgpu --enable-features=Vulkan`) it provides one — a fallback one with the software GPU, Apple's with `-gpu host` —, but no device (“A valid external Instance reference no longer exists.”); with `-gpu host` and the flags, both engines also failed, twice each (`…-gpuhost-flags-webgpu-r*.json`). The failure stays in the JSON with each engine's message.
- **The native `DecisionModel` does not exist** in Android Chrome: the implementation always answers “unavailable” on Android (a finding of `T-05`).

**How much it downloads, how much it occupies and how long it takes** (`summarize.py`). Bytes with maximum-quality brotli for JS and Wasm and uncompressed weights; memory: PSS of all Chrome processes. The JS heap appears as 10.0 MB in all of them because, without `--enable-precise-memory-info`, Chrome rounds `performance.memory`; the 200 decisions in a row (section 4) use the precise value. Latency **[MEASURED on the emulator; indicative]**:

| Run | Engine | Variant | Model | Status | 1st answer (ms) | 1st pass p50 (ms) | Warm p50 / p95 / p99 (ms) | Warm p50 / p95: ≤ 128 tokens · > 128 (ms) | 1st visit (MB) | Max. JS heap (MB) | Max. memory (MB; PSS on Android, RSS on the iOS simulator) | max. \|Δp\| · top-1 | Failure |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| `2026-11-21-emulador-macmini-chrome133-jh-cpu-f32-ts-ettin-17m-r1` | jh-cpu | f32 | ts-ettin-17m | ok | 3,658 | 410.0 | 408.2 / 2,860.2 / 4,275.1 | 405.4 / 879.1 · 3,230.8 / 4,635.0 | 0.58 ⚠ without the weights record | 10.0 | 415 | 1.1e-06 · 156/156 | — |
| `2026-11-21-emulador-macmini-chrome133-jh-cpu-f32-ts-ettin-17m-r2` | jh-cpu | f32 | ts-ettin-17m | ok | 2,067 | 366.0 | 366.7 / 2,623.6 / 3,859.4 | 365.5 / 770.9 · 2,821.2 / 4,289.4 | 0.58 ⚠ without the weights record | 10.0 | 442 | 1.1e-06 · 156/156 | — |
| `2026-11-21-emulador-macmini-chrome133-jh-cpu-f32-ts-ettin-17m-r3` | jh-cpu | f32 | ts-ettin-17m | ok | 3,143 | 398.4 | 399.0 / 2,826.6 / 4,128.0 | 394.6 / 830.2 · 2,905.9 / 4,561.8 | 68.06 | 10.0 | 415 | 1.1e-06 · 156/156 | — |
| `2026-11-21-emulador-macmini-chrome133-jh-cpu-f32-ts-ettin-32m-r1` | jh-cpu | f32 | ts-ettin-32m | ok | 4,400 | 1,146.7 | 1,121.3 / 7,549.9 / 10,860.0 | 1,112.1 / 2,324.7 · 7,710.9 / 12,154.7 | 0.58 ⚠ without the weights record | 10.0 | 527 | 1.7e-06 · 156/156 | — |
| `2026-11-21-emulador-macmini-chrome133-jh-cpu-f32-ts-ettin-32m-r2` | jh-cpu | f32 | ts-ettin-32m | ok | 3,390 | 1,065.1 | 1,118.9 / 7,444.7 / 11,253.5 | 1,108.9 / 2,302.9 · 7,835.2 / 12,538.8 | 0.58 ⚠ without the weights record | 10.0 | 502 | 1.7e-06 · 156/156 | — |
| `2026-11-21-emulador-macmini-chrome133-jh-webgpu-f32-ts-ettin-17m-r1` | jh-webgpu | f32 | ts-ettin-17m | failed | — | — | — / — / — | — | 0.62 | 10.0 | — | — | webgpu: no GPU adapter available |
| `2026-11-21-emulador-macmini-chrome133-jh-webgpu-f32-ts-ettin-17m-r2` | jh-webgpu | f32 | ts-ettin-17m | failed | — | — | — / — / — | — | 0.62 | 10.0 | 280 | — | webgpu: no GPU adapter available |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-8bit-ts-ettin-17m-r1` | ort-wasm | 8bit | ts-ettin-17m | ok | 4,250 | 101.7 | 94.9 / 577.1 / 796.3 | 94.3 / 188.5 · 586.4 / 926.2 | 20.63 | 10.0 | 482 | 4.5e-02 · 151/156 | — |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-8bit-ts-ettin-17m-r2` | ort-wasm | 8bit | ts-ettin-17m | ok | 3,546 | 109.4 | 95.7 / 568.9 / 793.1 | 95.2 / 188.0 · 683.9 / 880.5 | 20.63 | 10.0 | 480 | 4.5e-02 · 151/156 | — |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-8bit-ts-ettin-32m-r1` | ort-wasm | 8bit | ts-ettin-32m | ok | 4,982 | 334.7 | 288.8 / 1,665.2 / 2,499.2 | 286.2 / 577.6 · 1,862.4 / 2,599.1 | 37.02 | 10.0 | 598 | 4.5e-02 · 155/156 | — |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-8bit-ts-ettin-32m-r2` | ort-wasm | 8bit | ts-ettin-32m | ok | 2,631 | 259.0 | 264.8 / 1,527.1 / 2,226.8 | 257.5 / 544.3 · 1,809.1 / 2,355.6 | 37.02 | 10.0 | 598 | 4.5e-02 · 155/156 | — |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-fp32-ts-ettin-17m-r1` | ort-wasm | fp32 | ts-ettin-17m | ok | 4,169 | 85.1 | 78.8 / 606.1 / 894.5 | 78.5 / 168.4 · 651.3 / 1,022.9 | 71.36 | 10.0 | 678 | 1.6e-06 · 156/156 | — |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-fp32-ts-ettin-17m-r2` | ort-wasm | fp32 | ts-ettin-17m | ok | 3,707 | 85.9 | 96.5 / 698.7 / 1,130.6 | 94.0 / 228.2 · 747.5 / 1,210.3 | 71.36 | 10.0 | 675 | 1.6e-06 · 156/156 | — |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-fp32-ts-ettin-17m-r3` | ort-wasm | fp32 | ts-ettin-17m | ok | 3,943 | 86.2 | 79.5 / 611.5 / 890.6 | 79.2 / 167.3 · 670.3 / 1,022.8 | 71.36 | 10.0 | 677 | 1.6e-06 · 156/156 | — |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-int8-ts-ettin-17m-r1` | ort-wasm | int8 | ts-ettin-17m | ok | 6,922 | 105.2 | 69.1 / 449.4 / 653.3 | 68.5 / 142.7 · 461.8 / 734.8 | 20.16 | 10.0 | 467 | 4.1e-01 · 93/156 | — |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-int8-ts-ettin-17m-r2` | ort-wasm | int8 | ts-ettin-17m | ok | 3,364 | 72.9 | 67.9 / 433.9 / 648.5 | 67.1 / 143.3 · 499.4 / 720.2 | 20.16 | 10.0 | 472 | 4.1e-01 · 93/156 | — |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-int8-ts-ettin-32m-r1` | ort-wasm | int8 | ts-ettin-32m | ok | 4,353 | 202.2 | 206.3 / 1,292.7 / 2,046.2 | 203.0 / 567.1 · 1,339.6 / 2,143.7 | 35.47 | 10.0 | 594 | 7.1e-01 · 103/156 | — |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-int8-ts-ettin-32m-r2` | ort-wasm | int8 | ts-ettin-32m | ok | 2,641 | 180.7 | 179.3 / 1,178.5 / 1,634.0 | 178.3 / 395.7 · 1,300.6 / 1,803.0 | 35.47 | 10.0 | 598 | 7.1e-01 · 103/156 | — |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-int8-ts-ettin-32m-r3` | ort-wasm | int8 | ts-ettin-32m | ok | 3,409 | 198.7 | 193.9 / 1,277.6 / 1,784.1 | 193.6 / 409.7 · 1,286.8 / 1,952.7 | 35.47 | 10.0 | 565 | 7.1e-01 · 103/156 | — |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-q8emb-f16-ts-ettin-17m-r1` | ort-wasm | q8emb-f16 | ts-ettin-17m | ok | 6,342 | 85.4 | 79.3 / 609.6 / 887.0 | 79.1 / 167.7 · 625.8 / 998.8 | 24.93 | 10.0 | 517 | 2.0e-02 · 153/156 | — |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-q8emb-f16-ts-ettin-17m-r2` | ort-wasm | q8emb-f16 | ts-ettin-17m | ok | 3,648 | 100.8 | 79.7 / 615.3 / 904.3 | 79.0 / 170.8 · 646.5 / 1,033.2 | 24.93 | 10.0 | 508 | 2.0e-02 · 153/156 | — |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-q8emb32-f16-ts-ettin-17m-r1` | ort-wasm | q8emb32-f16 | ts-ettin-17m | ok | 3,822 | 85.0 | 79.5 / 618.6 / 896.7 | 79.2 / 169.2 · 638.5 / 1,004.1 | 26.34 | 10.0 | 538 | 8.9e-03 · 155/156 | — |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-q8emb32-f16-ts-ettin-17m-r2` | ort-wasm | q8emb32-f16 | ts-ettin-17m | ok | 3,265 | 89.7 | 78.8 / 595.1 / 909.6 | 78.3 / 179.1 · 737.8 / 1,012.1 | 26.34 | 10.0 | 538 | 8.9e-03 · 155/156 | — |
| `2026-11-21-emulador-macmini-chrome133-ort-webgpu-8bit-ts-ettin-17m-r1` | ort-webgpu | 8bit | ts-ettin-17m | failed | — | — | — / — / — | — | 22.51 | 10.0 | 429 | — | no available backend found. ERR: [webgpu] Error: Failed to get GPU adapter. You may need to enable flag "--enable-unsafe-webgpu" if you are  |
| `2026-11-21-emulador-macmini-chrome133-ort-webgpu-8bit-ts-ettin-17m-r2` | ort-webgpu | 8bit | ts-ettin-17m | failed | — | — | — / — / — | — | 22.51 | 10.0 | 431 | — | no available backend found. ERR: [webgpu] Error: Failed to get GPU adapter. You may need to enable flag "--enable-unsafe-webgpu" if you are  |

In four `@johnhenry` runs (r1 and r2, on the 17M and on the 32M) the engine loaded the 67.48 MB of weights (`engineInfo.modelBytes`), but Chrome did not record the download in Resource Timing, and the table marks the total as incomplete; the correct first visit is the r3 one, **68.06 MB**. The cause was not established: the following runs, with the same procedure, recorded it.

**Repetition** (`repeatability.py`). Three configurations varied more than 10% between the first and the second run and, as `T-08` requires, were measured a third time. In two of them, the third confirms the first and the second was the outlier (`fp32` 17M: 78.8 · 96.5 · 79.5 ms; `@johnhenry` 17M: 408.2 · 366.7 · 399.0 ms); in the 32M `int8` the three spread over 15% (206.3 · 179.3 · 193.9 ms). In the others, the difference stayed between 0.2% and 9.1%.

| Configuration | Repetitions | Status | Warm p50 per repetition (ms) | Largest difference | Above 10%? |
|---|---:|---|---|---:|---|
| `2026-11-21-emulador-macmini-chrome133-jh-cpu-f32-ts-ettin-17m` | 3 | ok · ok · ok | 408.2 / 366.7 / 399.0 | 11.3% | **yes** |
| `2026-11-21-emulador-macmini-chrome133-jh-cpu-f32-ts-ettin-32m` | 2 | ok · ok | 1121.3 / 1118.9 | 0.2% | no |
| `2026-11-21-emulador-macmini-chrome133-jh-webgpu-f32-ts-ettin-17m` | 2 | failed · failed | — | — | — |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-8bit-ts-ettin-17m` | 2 | ok · ok | 94.9 / 95.7 | 0.9% | no |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-8bit-ts-ettin-32m` | 2 | ok · ok | 288.8 / 264.8 | 9.1% | no |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-fp32-ts-ettin-17m` | 3 | ok · ok · ok | 78.8 / 96.5 / 79.5 | 22.4% | **yes** |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-int8-ts-ettin-17m` | 2 | ok · ok | 69.1 / 67.9 | 1.8% | no |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-int8-ts-ettin-32m` | 3 | ok · ok · ok | 206.3 / 179.3 / 193.9 | 15.0% | **yes** |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-q8emb-f16-ts-ettin-17m` | 2 | ok · ok | 79.3 / 79.7 | 0.4% | no |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-q8emb32-f16-ts-ettin-17m` | 2 | ok · ok | 79.5 / 78.8 | 0.8% | no |
| `2026-11-21-emulador-macmini-chrome133-ort-webgpu-8bit-ts-ettin-17m` | 2 | failed · failed | — | — | — |

**The browser engine against the native one, with the same file** (`web_vs_native.py`): the same as the iOS Safari one (section 5). Identical to native in `8bit`, `fp32`, `q8emb-f16` and `q8emb32-f16` (max. |Δp| ≤ 1.6e-6) and the same deviation in `int8` (1.7e-1 on the 17M; 2.8e-1 on the 32M) in both browsers — the deviation is from ONNX Runtime Web's `int8` kernel, not from the browser.

| Run | Variant | Model | Web × native: max. \|Δp\| · same winner | Native × reference | Web × reference |
|---|---|---|---|---|---|
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-8bit-ts-ettin-17m-r1` | 8bit | ts-ettin-17m | 1.2e-06 · 156/156 | 4.5e-02 · 151/156 | 4.5e-02 · 151/156 |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-8bit-ts-ettin-32m-r1` | 8bit | ts-ettin-32m | 1.1e-06 · 156/156 | 4.5e-02 · 155/156 | 4.5e-02 · 155/156 |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-fp32-ts-ettin-17m-r1` | fp32 | ts-ettin-17m | 1.2e-06 · 156/156 | 1.0e-06 · 156/156 | 1.6e-06 · 156/156 |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-int8-ts-ettin-17m-r1` | int8 | ts-ettin-17m | 1.7e-01 · 133/156 | 4.1e-01 · 96/156 | 4.1e-01 · 93/156 |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-int8-ts-ettin-32m-r1` | int8 | ts-ettin-32m | 2.8e-01 · 134/156 | 7.0e-01 · 105/156 | 7.1e-01 · 103/156 |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-q8emb-f16-ts-ettin-17m-r1` | q8emb-f16 | ts-ettin-17m | 1.4e-06 · 156/156 | 2.0e-02 · 153/156 | 2.0e-02 · 153/156 |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-q8emb32-f16-ts-ettin-17m-r1` | q8emb32-f16 | ts-ettin-17m | 1.6e-06 · 156/156 | 8.9e-03 · 155/156 | 8.9e-03 · 155/156 |

**`T-08` summary** **[MEASURED on the emulator]**:

- **It works** in Android Chrome: ONNX Runtime Web in Wasm, in all variants, and `@johnhenry` on CPU. **It does not work:** WebGPU, in no emulator configuration.
- **First visit** (brotli): `int8` 20.16 MB · `8bit` 20.63 MB · `q8emb-f16` 24.93 MB · `q8emb32-f16` 26.34 MB · `fp32` 71.36 MB · `@johnhenry` `f32` 68.06 MB. ONNX Runtime Web's runtime in Wasm is 2,483,259 B (the WebGPU entry point one, 4,362,190 B); `@johnhenry`'s, 86,798 B; the tokenizer, 483,663 B.
- **Memory** (Chrome's maximum PSS): from 415 to 678 MB in the runs that ran.
- **Warm latency on the emulator** (indicative): p50 from 67.9 to 96.5 ms on the ONNX Runtime 17M and from 366.7 to 408.2 ms on the `@johnhenry` 17M. The p95 of the ONNX Runtime 17M (from 433.9 to 698.7 ms) falls on the 4 long entries (346 to 523 tokens; p50 from 461.8 to 747.5 ms among them); with only the entries up to 128 tokens, the p95 stays between 142.7 and 228.2 ms.

## 4. Test of the existing engine (`T-09`)

**Reference.** `.venv/Scripts/python.exe -I bench/spike-mobile/reference/run_reference.py ts-ettin-17m` (and `ts-ettin-32m`) regenerates [`reference/ts-ettin-17m.json`](../../bench/spike-mobile/reference/ts-ettin-17m.json): the model's `dinah.py`, PyTorch FP32 on CPU, one thread; two runs produced byte-for-byte identical files.

**The artifacts, on native ONNX Runtime.** `run_reference.py --onnx <file>` runs each graph on ONNX Runtime 1.32 (Python, CPU, one thread) with the same inputs and writes the result to `bench/results/2026-11-21-nativo-onnxruntime-cpu-*.json`. This is what separates the error of the **artifact** from the error of the **browser engine**; the Web × native comparison, with the same file, is in sections 3 and 5 and just below. Boundary between size and parity, TS-Ettin-17M (in Chrome, first visit = weights + 2,975,831 B of runtime, adapter, tokenizer and configuration, measured in the runs of section 3):

| Variant | Weights (B) | max. \|Δp\| | Same winner | Same winner with margin ≥ 0.01 | Q8 tolerance (Δp ≤ 0.03 and ≥ 99%) |
|---|---:|---:|---:|---:|---|
| `int8 (published)` | 17,180,077 | 4.1e-01 | 96/156 | 90/138 | does not meet it |
| `8bit (published)` | 17,657,261 | 4.5e-02 | 151/156 | 138/138 | does not meet it |
| `fp32 (exported)` | 68,381,159 | 1.0e-06 | 156/156 | 138/138 | — |
| `q8emb-f16` | 21,958,382 | 2.0e-02 | 153/156 | 138/138 | does not meet it |
| `q8emb128-s16` | 21,958,715 | 2.0e-02 | 154/156 | 138/138 | does not meet it |
| `q8emb64-s16` | 22,160,191 | 8.8e-03 | 152/156 | 138/138 | does not meet it |
| `q8emb32-f16` | 23,368,916 | 8.9e-03 | 155/156 | 138/138 | meets it |
| `q8emb32-mm8-s16` | 19,036,424 | 2.7e-02 | 149/156 | 138/138 | does not meet it |

No tested artifact fits in 25 MB **and** meets the Q8 tolerance at the same time: the only one that meets it (`q8emb32-f16`) takes the first visit to 26.34 MB (measured in Android Chrome, section 3). In all the 8-bit-per-weight ones, the swapped winners are near-ties — with a reference margin ≥ 0.01 the agreement is 138/138. The gate criterion has no such exception and was not changed. In the TS-Ettin-32M: `int8` → Δp 7.0e-1 and 105/156; `8bit` → Δp 4.5e-2 and 155/156.

**Web × native, shape and tokens:** in Android Chrome (section 3) and in iOS Safari (section 5), with the same file, the browser engine reproduces the native one in all variants except `int8`; the shape checks out in all runs; the tokens are identical to the reference (156/156 with `debug=1`, in both engines).

**200 decisions in a row** (`endurance.py`), on the Mac emulator, one run per 17M variant, with `--enable-precise-memory-info` **[MEASURED]**:

| Run | Engine | Variant | Status | Decisions ok / requested | Failures | JS heap start → end (MB) | Difference (MiB) | No growth (≤ 1 MiB)? | Precise heap? | Max. PSS (MB) | p50 / p95 (ms) |
|---|---|---|---:|---:|---:|---|---:|---|---|---:|---:|
| `2026-11-21-emulador-macmini-chrome133-jh-cpu-f32-ts-ettin-17m-resistencia-200-r1` | jh-cpu | f32 | ok | 200 / 200 | 0 | 90.27 → 98.53 | +7.88 | **no** | yes | 429 | 398.6 / 2896.4 |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-8bit-ts-ettin-17m-resistencia-200-r1` | ort-wasm | 8bit | ok | 200 / 200 | 0 | 22.25 → 17.17 | -4.85 | yes | yes | 457 | 94.0 / 573.7 |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-fp32-ts-ettin-17m-resistencia-200-r1` | ort-wasm | fp32 | ok | 200 / 200 | 0 | 152.45 → 15.52 | -130.58 | yes | yes | 678 | 80.2 / 612.7 |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-int8-ts-ettin-17m-resistencia-200-r1` | ort-wasm | int8 | ok | 200 / 200 | 0 | 32.99 → 14.91 | -17.24 | yes | yes | 480 | 69.4 / 461.2 |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-q8emb-f16-ts-ettin-17m-resistencia-200-r1` | ort-wasm | q8emb-f16 | ok | 200 / 200 | 0 | 37.61 → 38.41 | +0.76 | yes | yes | 534 | 79.3 / 613.1 |
| `2026-11-21-emulador-macmini-chrome133-ort-wasm-q8emb32-f16-ts-ettin-17m-resistencia-200-r1` | ort-wasm | q8emb32-f16 | ok | 200 / 200 | 0 | 39.16 → 14.92 | -23.11 | yes | yes | 538 | 76.0 / 585.5 |

No failure and no tab reloaded or frozen in the six: the GT gate “holds up” criterion is met by all of them. The `T-09` memory criterion (JS heap at the end ≤ start + 1 MiB, fixed in section 1) is met by ONNX Runtime in all variants (in the worst case, +0.76 MiB in `q8emb-f16`) and **not** by `@johnhenry` (+7.88 MiB: the heap rose from 90.27 to 98.53 MB, going through 89.45, 96.54 and 96.41 MB every 50 decisions). The heap is read without forcing garbage collection — ONNX Runtime's large drops (from 152.45 to 15.52 MB in `fp32`) are collections along the way, and `@johnhenry`'s rise may be a collection not yet done —, but the criterion has no such exception and was not changed.

**The WebGPU paths** only exist on desktop (section 2): on a phone, neither the emulator nor the simulator provides WebGPU. With the same file, against the native one and against the reference (`web_vs_native.py`):

| Run | Variant | Model | Web × native: max. \|Δp\| · same winner | Native × reference | Web × reference |
|---|---|---|---|---|---|
| `2026-11-21-desktop-macmini-chrome157-ort-webgpu-fp32-ts-ettin-17m` | fp32 | ts-ettin-17m | 4.8e-02 · 154/156 | 1.0e-06 · 156/156 | 4.8e-02 · 154/156 |
| `2026-11-21-desktop-macmini-chrome157-ort-webgpu-q8emb32-f16-ts-ettin-17m` | q8emb32-f16 | ts-ettin-17m | 4.9e-02 · 154/156 | 8.9e-03 · 155/156 | 4.8e-02 · 153/156 |

ONNX Runtime's WebGPU provider errs **even with FP32 weights**: max. |Δp| 4.8e-2 against the native one with the same file, which stays 1.0e-6 from the reference — the error is the engine's, not the artifact's. With the published quantized ones it freezes, and JSEP does not create the session. `@johnhenry` on WebGPU gets it right with FP32 weights (1.9e-6) and, in FP16, stays at 1.7e-3, above the FP16 tolerance (1e-3), with the same winner in all 156 questions. **200 decisions in a row on desktop** (`endurance.py`), in the WebGPU paths that run:

| Run | Engine | Variant | Status | Decisions ok / requested | Failures | JS heap start → end (MB) | Difference (MiB) | No growth (≤ 1 MiB)? | Precise heap? | Max. PSS (MB) | p50 / p95 (ms) |
|---|---|---|---:|---:|---:|---|---:|---|---|---:|---:|
| `2026-11-21-desktop-macmini-chrome157-jh-webgpu-f32-ts-ettin-17m-resistencia-200` | jh-webgpu | f32 | ok | 200 / 200 | 0 | 100.70 → 153.22 | +50.09 | **no** | yes | — | 6.8 / 28.5 |
| `2026-11-21-desktop-macmini-chrome157-ort-webgpu-fp32-ts-ettin-17m-resistencia-200` | ort-webgpu | fp32 | ok | 200 / 200 | 0 | 92.36 → 16.52 | -72.32 | yes | yes | — | 17.9 / 80.0 |
| `2026-11-21-desktop-macmini-chrome157-ort-webgpu-q8emb32-f16-ts-ettin-17m-resistencia-200` | ort-webgpu | q8emb32-f16 | ok | 200 / 200 | 0 | 40.52 → 51.40 | +10.38 | **no** | yes | — | 17.8 / 79.8 |

**`T-09` correctness verdict**, per 17M variant — Wasm and CPU on the Android emulator, WebGPU on desktop **[MEASURED]**:

| Engine and variant | Gets it right the same way (variant tolerance)? | Shape | 200 decisions without failure | No memory growth |
|---|---|---|---|---|
| ONNX Runtime Wasm `fp32` | **yes** — max. \|Δp\| 1.6e-6, 156/156 | same as the specification | yes | yes |
| ONNX Runtime Wasm `q8emb32-f16` | **yes** — 8.9e-3 and 155/156 (99.4%) | same | yes | yes |
| ONNX Runtime Wasm `q8emb-f16` | no — 153/156 (98.1% < 99%) | same | yes | yes |
| ONNX Runtime Wasm `8bit` (published) | no — 4.5e-2 > 0.03 | same | yes | yes |
| ONNX Runtime Wasm `int8` (published) | no — 4.1e-1 | same | yes | yes |
| `@johnhenry` CPU `f32` | **yes** — 1.1e-6, 156/156 | same | yes | **no** (+7.88 MiB) |
| ONNX Runtime WebGPU `fp32` (desktop) | **no** — 4.8e-2; the same file gives 1.0e-6 in native | same | yes | yes |
| ONNX Runtime WebGPU `q8emb32-f16` (desktop) | **no** — 4.8e-2 | same | yes | **no** (+10.38 MiB) |
| ONNX Runtime WebGPU `8bit` and `int8` (desktop) | does not run — freezes on the second decision | — | — | — |
| ONNX Runtime WebGPU JSEP, all three (desktop) | does not run — the session fails | — | — | — |
| `@johnhenry` WebGPU `f32` (desktop) | **yes** — 1.9e-6, 156/156 | same | yes | **no** (+50.09 MiB) |
| `@johnhenry` WebGPU `f16` (desktop) | no — 1.7e-3 > 1e-3 (156/156) | same | not measured | not measured |

**In one sentence:** ONNX Runtime Web answers correctly in the browser when the artifact is good — in `fp32` and in `q8emb32-f16`, with identical shape and with no failures or memory growth in 200 decisions —, and the error of the published variants is the artifact's, not the engine's; but the only 8-bit variant that gets it right takes the first visit to 26.34 MB in Android Chrome, above the gate's 25 MB, and the one that fits (`q8emb-f16`, 24.93 MB) misses the winner in 3 of the 156 questions. On WebGPU, which only exists on desktop, ONNX Runtime's provider errs even with FP32 weights and freezes with the quantized ones; `@johnhenry` gets it right in FP32, with 68 MB of weights.

## 5. iOS Safari on the simulator (supplement to `T-08`)

> Measured on 2026-11-21 on the **Mac mini** (Apple M1, 16 GB, macOS 27.2), on the Xcode 27.1 simulator — iOS 27.0 (24A434), Mobile Safari 27.0 (8625.1.29.10.29) —, by [`run-ios.mjs`](../../bench/spike-mobile/run-ios.mjs), which erases and restarts the device before each run ([MACMINI.md](../../bench/spike-mobile/MACMINI.md)). The simulator runs on the Mac's processor and GPU: **no latency here is iPhone latency**. It supplements `T-08` with the iOS WebKit; it does not replace `T-02` (real iPhone). Same ten configurations as the emulator matrix, two runs each: `bench/results/2026-11-21-ios-simulador-safari27-*.json`.

**What ran and what did not run.** They ran, in both runs, with the 66 entries answered and the shape of all answers checked (`check_shape.py`: no problem): ONNX Runtime Web in Wasm in the five variants (`int8`, `8bit`, `fp32` and `q8emb-f16` on the 17M; `int8` and `8bit` on the 32M) and the `@johnhenry` engine on CPU (17M and 32M). **The two WebGPU paths did not run**: the simulator's Safari has `navigator.gpu`, but does not provide an adapter ([probe](../../bench/results/2026-11-21-ios-simulador-probe.json)); the failure stayed in the JSON with each engine's message. The native `DecisionModel` does not exist in Safari.

**How much it downloads, how much it occupies and how long it takes.** Network bytes with **gzip** — Safari only advertises brotli over HTTPS, and the page is served at `http://localhost`. Memory: the RSS, as seen by the Mac, of the device's WebKit processes. Latency **[MEASURED on the simulator; indicative]**:

| Run | Engine | Variant | Model | Status | 1st answer (ms) | 1st pass p50 (ms) | Warm p50 / p95 / p99 (ms) | Warm p50 / p95: ≤ 128 tokens · > 128 (ms) | 1st visit (MB) | Max. JS heap (MB) | Max. memory (MB; PSS on Android, RSS on the iOS simulator) | max. \|Δp\| · top-1 | Failure |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| `2026-11-21-ios-simulador-safari27-jh-cpu-f32-ts-ettin-17m-r1` | jh-cpu | f32 | ts-ettin-17m | ok | 6,990 | 313.5 | 310.5 / 2,210.3 / 3,204.3 | 309.0 / 643.8 · 2,273.0 / 3,552.3 | 68.23 | — | 529 | 1.1e-06 · 156/156 | — |
| `2026-11-21-ios-simulador-safari27-jh-cpu-f32-ts-ettin-17m-r2` | jh-cpu | f32 | ts-ettin-17m | ok | 4,154 | 313.5 | 302.0 / 2,172.5 / 3,181.8 | 302.0 / 627.0 · 2,226.0 / 3,542.5 | 68.23 | — | 873 | 1.1e-06 · 156/156 | — |
| `2026-11-21-ios-simulador-safari27-jh-cpu-f32-ts-ettin-32m-r1` | jh-cpu | f32 | ts-ettin-32m | ok | 2,168 | 819.0 | 809.0 / 5,615.4 / 8,035.6 | 808.0 / 1,650.8 · 5,635.0 / 8,875.5 | 128.91 | — | 1,169 | 1.7e-06 · 156/156 | — |
| `2026-11-21-ios-simulador-safari27-jh-cpu-f32-ts-ettin-32m-r2` | jh-cpu | f32 | ts-ettin-32m | ok | 4,765 | 835.5 | 795.0 / 5,449.3 / 7,938.5 | 784.0 / 1,687.8 · 5,752.0 / 8,650.7 | 128.91 | — | 1,234 | 1.7e-06 · 156/156 | — |
| `2026-11-21-ios-simulador-safari27-jh-webgpu-f32-ts-ettin-17m-r1` | jh-webgpu | f32 | ts-ettin-17m | failed | — | — | — / — / — | — | 0.79 | — | 878 | — | webgpu: no GPU adapter available |
| `2026-11-21-ios-simulador-safari27-jh-webgpu-f32-ts-ettin-17m-r2` | jh-webgpu | f32 | ts-ettin-17m | failed | — | — | — / — / — | — | 0.79 | — | 882 | — | webgpu: no GPU adapter available |
| `2026-11-21-ios-simulador-safari27-ort-wasm-8bit-ts-ettin-17m-r1` | ort-wasm | 8bit | ts-ettin-17m | ok | 4,923 | 59.5 | 59.0 / 350.1 / 504.5 | 58.0 / 119.8 · 361.0 / 563.0 | 22.17 | — | 867 | 4.5e-02 · 151/156 | — |
| `2026-11-21-ios-simulador-safari27-ort-wasm-8bit-ts-ettin-17m-r2` | ort-wasm | 8bit | ts-ettin-17m | ok | 1,579 | 59.5 | 58.0 / 348.1 / 490.9 | 58.0 / 118.0 · 435.0 / 538.5 | 22.17 | — | 1,053 | 4.5e-02 · 151/156 | — |
| `2026-11-21-ios-simulador-safari27-ort-wasm-8bit-ts-ettin-32m-r1` | ort-wasm | 8bit | ts-ettin-32m | ok | 2,760 | 179.0 | 179.0 / 1,050.5 / 1,539.1 | 178.0 / 361.4 · 1,085.0 / 1,679.8 | 38.56 | — | 705 | 4.5e-02 · 155/156 | — |
| `2026-11-21-ios-simulador-safari27-ort-wasm-8bit-ts-ettin-32m-r2` | ort-wasm | 8bit | ts-ettin-32m | ok | 24,512 | 190.5 | 172.5 / 943.3 / 1,434.6 | 171.0 / 335.0 · 1,059.0 / 1,476.2 | 38.56 | — | 1,183 | 4.5e-02 · 155/156 | — |
| `2026-11-21-ios-simulador-safari27-ort-wasm-fp32-ts-ettin-17m-r1` | ort-wasm | fp32 | ts-ettin-17m | ok | 2,532 | 49.5 | 49.0 / 370.2 / 553.8 | 49.0 / 105.0 · 380.0 / 628.2 | 72.89 | — | 1,315 | 1.6e-06 · 156/156 | — |
| `2026-11-21-ios-simulador-safari27-ort-wasm-fp32-ts-ettin-17m-r2` | ort-wasm | fp32 | ts-ettin-17m | ok | 23,344 | 50.0 | 48.0 / 375.0 / 567.8 | 48.0 / 105.8 · 376.0 / 659.9 | 72.89 | — | 1,286 | 1.6e-06 · 156/156 | — |
| `2026-11-21-ios-simulador-safari27-ort-wasm-int8-ts-ettin-17m-r1` | ort-wasm | int8 | ts-ettin-17m | ok | 9,199 | 55.0 | 53.0 / 346.1 / 490.2 | 53.0 / 108.0 · 368.0 / 543.5 | 21.69 | — | 1,235 | 4.1e-01 · 93/156 | — |
| `2026-11-21-ios-simulador-safari27-ort-wasm-int8-ts-ettin-17m-r2` | ort-wasm | int8 | ts-ettin-17m | ok | 2,125 | 53.5 | 52.0 / 342.1 / 479.4 | 52.0 / 106.0 · 348.0 / 531.1 | 21.69 | — | 1,157 | 4.1e-01 · 93/156 | — |
| `2026-11-21-ios-simulador-safari27-ort-wasm-int8-ts-ettin-32m-r1` | ort-wasm | int8 | ts-ettin-32m | ok | 2,767 | 155.0 | 153.0 / 992.8 / 1,403.6 | 153.0 / 322.4 · 1,107.0 / 1,551.0 | 37.01 | — | 1,196 | 7.1e-01 · 103/156 | — |
| `2026-11-21-ios-simulador-safari27-ort-wasm-int8-ts-ettin-32m-r2` | ort-wasm | int8 | ts-ettin-32m | ok | 1,756 | 154.0 | 154.0 / 1,007.3 / 1,520.4 | 153.0 / 337.4 · 1,175.0 / 1,617.2 | 37.01 | — | 1,111 | 7.1e-01 · 103/156 | — |
| `2026-11-21-ios-simulador-safari27-ort-wasm-q8emb-f16-ts-ettin-17m-r1` | ort-wasm | q8emb-f16 | ts-ettin-17m | ok | 6,090 | 51.0 | 48.0 / 371.2 / 557.2 | 48.0 / 103.4 · 379.0 / 616.8 | 26.47 | — | 1,336 | 2.0e-02 · 153/156 | — |
| `2026-11-21-ios-simulador-safari27-ort-wasm-q8emb-f16-ts-ettin-17m-r2` | ort-wasm | q8emb-f16 | ts-ettin-17m | ok | 7,404 | 50.0 | 48.0 / 375.1 / 571.2 | 48.0 / 103.0 · 386.0 / 625.7 | 26.47 | — | 994 | 2.0e-02 · 153/156 | — |
| `2026-11-21-ios-simulador-safari27-ort-webgpu-8bit-ts-ettin-17m-r1` | ort-webgpu | 8bit | ts-ettin-17m | failed | — | — | — / — / — | — | 25.49 | — | 748 | — | no available backend found. ERR: [webgpu] Error: Failed to get GPU adapter. You may need to enable flag "--enable-unsafe-webgpu" if you are  |
| `2026-11-21-ios-simulador-safari27-ort-webgpu-8bit-ts-ettin-17m-r2` | ort-webgpu | 8bit | ts-ettin-17m | failed | — | — | — / — / — | — | 25.49 | — | 827 | — | no available backend found. ERR: [webgpu] Error: Failed to get GPU adapter. You may need to enable flag "--enable-unsafe-webgpu" if you are  |

Safari does not expose `performance.memory`, hence the empty heap column. The RSS of the same configuration varied a lot between the two runs (in `@johnhenry` 17M, 529 and 873 MB): it includes what WebKit keeps from loading and is not useful for comparing engines with each other.

**Repetition** (`repeatability.py`): the warm p50 varied at most 3.8% between the two runs of each configuration — below `T-08`'s 10% limit, so there was no third round.

| Configuration | Repetitions | Status | Warm p50 per repetition (ms) | Largest difference | Above 10%? |
|---|---:|---|---|---:|---|
| `2026-11-21-ios-simulador-safari27-jh-cpu-f32-ts-ettin-17m` | 2 | ok · ok | 310.5 / 302.0 | 2.8% | no |
| `2026-11-21-ios-simulador-safari27-jh-cpu-f32-ts-ettin-32m` | 2 | ok · ok | 809.0 / 795.0 | 1.8% | no |
| `2026-11-21-ios-simulador-safari27-jh-webgpu-f32-ts-ettin-17m` | 2 | failed · failed | — | — | — |
| `2026-11-21-ios-simulador-safari27-ort-wasm-8bit-ts-ettin-17m` | 2 | ok · ok | 59.0 / 58.0 | 1.7% | no |
| `2026-11-21-ios-simulador-safari27-ort-wasm-8bit-ts-ettin-32m` | 2 | ok · ok | 179.0 / 172.5 | 3.8% | no |
| `2026-11-21-ios-simulador-safari27-ort-wasm-fp32-ts-ettin-17m` | 2 | ok · ok | 49.0 / 48.0 | 2.1% | no |
| `2026-11-21-ios-simulador-safari27-ort-wasm-int8-ts-ettin-17m` | 2 | ok · ok | 53.0 / 52.0 | 1.9% | no |
| `2026-11-21-ios-simulador-safari27-ort-wasm-int8-ts-ettin-32m` | 2 | ok · ok | 153.0 / 154.0 | 0.7% | no |
| `2026-11-21-ios-simulador-safari27-ort-wasm-q8emb-f16-ts-ettin-17m` | 2 | ok · ok | 48.0 / 48.0 | 0.0% | no |
| `2026-11-21-ios-simulador-safari27-ort-webgpu-8bit-ts-ettin-17m` | 2 | failed · failed | — | — | — |

**The time to the first answer is not stable on the simulator:** from 1,579 to 24,512 ms in the same battery. The variation is almost all in the loading of the page itself right after restarting the device (`timings.navigationToScriptMs`, from 296 to 23,395 ms in the ONNX Runtime runs), not in the engine: the engine setup on the first question (`timings.create[0].ms`, which includes downloading and compiling runtime and weights) stayed between 628 and 4,535 ms. This number stays out of the conclusions.

**The browser engine against the native one, with the same file** (`web_vs_native.py`) — the comparison that was missing in `T-09`:

| Run | Variant | Model | Web × native: max. \|Δp\| · same winner | Native × reference | Web × reference |
|---|---|---|---|---|---|
| `2026-11-21-ios-simulador-safari27-ort-wasm-8bit-ts-ettin-17m-r1` | 8bit | ts-ettin-17m | 1.2e-06 · 156/156 | 4.5e-02 · 151/156 | 4.5e-02 · 151/156 |
| `2026-11-21-ios-simulador-safari27-ort-wasm-8bit-ts-ettin-17m-r2` | 8bit | ts-ettin-17m | 1.2e-06 · 156/156 | 4.5e-02 · 151/156 | 4.5e-02 · 151/156 |
| `2026-11-21-ios-simulador-safari27-ort-wasm-8bit-ts-ettin-32m-r1` | 8bit | ts-ettin-32m | 1.1e-06 · 156/156 | 4.5e-02 · 155/156 | 4.5e-02 · 155/156 |
| `2026-11-21-ios-simulador-safari27-ort-wasm-8bit-ts-ettin-32m-r2` | 8bit | ts-ettin-32m | 1.1e-06 · 156/156 | 4.5e-02 · 155/156 | 4.5e-02 · 155/156 |
| `2026-11-21-ios-simulador-safari27-ort-wasm-fp32-ts-ettin-17m-r1` | fp32 | ts-ettin-17m | 1.2e-06 · 156/156 | 1.0e-06 · 156/156 | 1.6e-06 · 156/156 |
| `2026-11-21-ios-simulador-safari27-ort-wasm-fp32-ts-ettin-17m-r2` | fp32 | ts-ettin-17m | 1.2e-06 · 156/156 | 1.0e-06 · 156/156 | 1.6e-06 · 156/156 |
| `2026-11-21-ios-simulador-safari27-ort-wasm-int8-ts-ettin-17m-r1` | int8 | ts-ettin-17m | 1.7e-01 · 133/156 | 4.1e-01 · 96/156 | 4.1e-01 · 93/156 |
| `2026-11-21-ios-simulador-safari27-ort-wasm-int8-ts-ettin-17m-r2` | int8 | ts-ettin-17m | 1.7e-01 · 133/156 | 4.1e-01 · 96/156 | 4.1e-01 · 93/156 |
| `2026-11-21-ios-simulador-safari27-ort-wasm-int8-ts-ettin-32m-r1` | int8 | ts-ettin-32m | 2.8e-01 · 134/156 | 7.0e-01 · 105/156 | 7.1e-01 · 103/156 |
| `2026-11-21-ios-simulador-safari27-ort-wasm-int8-ts-ettin-32m-r2` | int8 | ts-ettin-32m | 2.8e-01 · 134/156 | 7.0e-01 · 105/156 | 7.1e-01 · 103/156 |
| `2026-11-21-ios-simulador-safari27-ort-wasm-q8emb-f16-ts-ettin-17m-r1` | q8emb-f16 | ts-ettin-17m | 1.4e-06 · 156/156 | 2.0e-02 · 153/156 | 2.0e-02 · 153/156 |
| `2026-11-21-ios-simulador-safari27-ort-wasm-q8emb-f16-ts-ettin-17m-r2` | q8emb-f16 | ts-ettin-17m | 1.4e-06 · 156/156 | 2.0e-02 · 153/156 | 2.0e-02 · 153/156 |
| `2026-11-21-ios-simulador-safari27-ort-webgpu-8bit-ts-ettin-17m-r1` | 8bit | ts-ettin-17m | — | 4.5e-02 · 151/156 | — |
| `2026-11-21-ios-simulador-safari27-ort-webgpu-8bit-ts-ettin-17m-r2` | 8bit | ts-ettin-17m | — | 4.5e-02 · 151/156 | — |

What these tables show **[MEASURED]**:

- In the `8bit`, `fp32` and `q8emb-f16` variants, ONNX Runtime Web in Safari reproduces native ONNX Runtime with the same file (max. |Δp| ≤ 1.4e-6, same winner in 156/156). **The error against the reference is the quantized artifact's, not the browser engine's**; the size × parity boundary of section 4 also holds in the browser.
- In `int8`, the Wasm drifts from the native one (max. |Δp| 1.7e-1 on the 17M and 2.8e-1 on the 32M): the dynamic quantization of the activations does not give the same result in the two. The artifact is already far from the reference (4.1e-1), so the variant's verdict does not change.
- Only FP32 meets its variant's tolerance: `fp32` in ONNX Runtime (1.6e-6) and `@johnhenry` with the published weights (1.1e-6 on the 17M; 1.7e-6 on the 32M) — but with 72.89 and 68.23 MB on the first visit. With the same FP32 weights, `@johnhenry`'s warm p50 on CPU is about 6 times ONNX Runtime's on the same simulator (310.5 and 302.0 ms against 49.0 and 48.0 ms).
- The runtime weighs differently in the two engines: 3,865,323 B in gzip in ONNX Runtime Web in Wasm (7,184,673 B in the WebGPU entry point) against 98,664 B in `@johnhenry`; the tokenizer, 637,107 B. In the 17M `8bit` variant, ONNX Runtime's runtime is 17% of the first visit.

## 6. Native API (`T-03`)

> Two machines, both in their own profile, in a real window (not headless), with `--enable-features=AIDecisionModelAPI`: Chrome Canary **160.0.8174.2** on Windows (Acer, `T-05`) and Canary **160.0.8176.2** on macOS (Mac mini, installed on the external HD, Google signature checked). The exact version stays in the JSON (`environment.userAgentData.fullVersionList`) and the flags in `browser.flags`.

**`availability()` in a real profile** **[MEASURED]**, the same on both machines:

1. New profile: `"unavailable"`, with the warning “On-device AI is disabled in Chrome settings” — [`…-surface-macmini-chrome-canary-160-perfil-novo.json`](../../bench/results/2026-11-21-surface-macmini-chrome-canary-160-perfil-novo.json).
2. With the “On-device AI” switch turned on in the test profile's `Local State`: `"downloadable"`; `create()` without a gesture → `NotAllowedError`; with a click given by the debugging protocol (a real user activation), `create()` downloaded the model from the default backend — the monitor went from 0 to 1 — and `decide()` answered — [`…-surface-macmini-chrome-canary-160.json`](../../bench/results/2026-11-21-surface-macmini-chrome-canary-160.json). On the Mac, the model occupied about 260 MB in the profile (outside git).
3. After the download: `"available"`, and `create()` works without a gesture — [`…-surface-macmini-chrome-canary-160-apos-download.json`](../../bench/results/2026-11-21-surface-macmini-chrome-canary-160-apos-download.json).

**The test page over the native `DecisionModel`** ran entirely — the 66 entries, in English and in Portuguese, with no failure, with the shape of all answers checked (`check_shape.py`) **[MEASURED; desktop latency]**:

| Run | Engine | Variant | Model | Status | 1st answer (ms) | 1st pass p50 (ms) | Warm p50 / p95 / p99 (ms) | Warm p50 / p95: ≤ 128 tokens · > 128 (ms) | 1st visit (MB) | Max. JS heap (MB) | Max. memory (MB; PSS on Android, RSS on the iOS simulator) | max. \|Δp\| · top-1 | Failure |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| `2026-11-21-desktop-macmini-chrome160-native` | native | — | the browser's | ok | 1,208 | 32.1 | 32.1 / 213.1 / 215.4 | 32.1 / 34.9 · 214.4 / 216.0 | 0.02 | 1.8 | — | — | — |

The native model is another one (EmbeddingGemma, `embedding-gemma-v1` backend), so there is no parity to measure, only agreement: the native one's winner is the TS-Ettin reference's in 67 of the 156 questions (43/80 in English, 24/76 in Portuguese; `compare.py`). The first visit is only the page: the model is already in the browser.

**Shape: our surface against the native one** (`compare_surface.py`). The polyfill ([`…-surface-macmini-polyfill-ort-wasm-8bit.json`](../../bench/results/2026-11-21-surface-macmini-polyfill-ort-wasm-8bit.json), in Chrome 157) against the native one after the download: static and prototype members, `length` 0 and `toStringTag` equal; 72 validation results compared, **2 differences**, both in the `devTrialBackend` option — `"language-model"` gives `"unavailable"` in the native one and the polyfill ignores the option; an invalid value gives `TypeError` in the native one. It is the option that only exists in Canary 160, marked as *Dev Trial Only* and “not slated for the final API shape”, left **out of** the specification and of the purpose statements in `T-05`: the difference is justified, and nothing in the specification needed to change. Between the Windows Canary and the macOS one, 0 differences in 72, before and after the download.

## 7. Window analysis (`T-10`)

**Limitations of the existing engines** — ONNX Runtime Web 1.31.1, the engine that runs on Android, and `@johnhenry`, the lightweight engine of `T-06`. Each one points to a measured datum; the cause is marked **[HYPOTHESIS]** when it was not confirmed:

| # | Limitation **[MEASURED]** | Evidence | Probable cause | Does a fork of the existing lightweight engine (`@johnhenry`) solve it? | Does an engine of our own in WebGPU solve it? |
|---|---|---|---|---|---|
| 1 | **ONNX Runtime Web's runtime weighs 2,483,259 B** (brotli; 4,362,190 B in the WebGPU entry point) and takes the only 8-bit variant that gets it right (`q8emb32-f16`) to **26.34 MB** on the first visit — without the runtime, 23.86 MB, below the gate's 25 MB | `2026-11-21-emulador-macmini-chrome133-ort-wasm-q8emb32-f16-ts-ettin-17m-r1.json` (`bytes.byCategory`) | generic runtime, with the operators and kernels of all of ONNX **[HYPOTHESIS]** | yes: `@johnhenry`'s runtime is 86,798 B (brotli), in `…-jh-cpu-f32-ts-ettin-17m-r3.json` | yes, if the runtime stays in that order of size |
| 2 | **On WebGPU, ONNX Runtime errs even with FP32 weights**: max. \|Δp\| 4.8e-2 against the native one with the same file, outside the FP32 tolerance (1e-3) and the 8-bit one (0.03) | `2026-11-21-desktop-macmini-chrome157-ort-webgpu-fp32-ts-ettin-17m.json` | precision of some WebGPU kernel of the provider **[HYPOTHESIS]** | `@johnhenry` on WebGPU already gets it right with FP32 (1.9e-6), in `…-jh-webgpu-f32-ts-ettin-17m.json` | yes |
| 3 | **On WebGPU, the published quantized ones freeze** the page on the second decision (`8bit`, `int8`), and the **JSEP provider does not create the session** in any variant (“Only 2b and 4b quantization is supported for MatMulNBits op”; `SkipLayerNormalization`: “Beta must be 1D”; `MultiHeadAttention`: “Mask not supported”) | `…-desktop-macmini-chrome157-ort-webgpu-8bit-…`, `…-int8-…` and `…-ort-webgpu-jsep-*` | operators without a WebGPU kernel; ONNX Runtime warns that part of the nodes did not go to WebGPU **[HYPOTHESIS for the freezing]** | yes, by adding to the fork the matrix product with 8-bit weights in WGSL | yes |
| 4 | **Wasm's `int8` does not reproduce the native one**: max. \|Δp\| 1.7e-1 with the same file, in Chrome and in Safari | `…-ort-wasm-int8-…-r1.json` (sections 3 and 5) | dynamic quantization of the activations done another way **[HYPOTHESIS]** | not applicable: the path would not use dynamic `int8` | not applicable |
| 5 | **No WebGPU in the measured mobile environments**: the Android emulator's Chrome does not provide a WebGPU device, and the iOS simulator's Safari does not provide an adapter | `2026-11-21-emulador-macmini-probe-*.json`, `2026-11-21-ios-simulador-probe*.json` | emulated GPU **[HYPOTHESIS]** | **no** | **no** — a WebGPU-only engine does not even run there |
| 6 | `@johnhenry` **only downloads FP32 weights**: 68.06 MB on the first visit, also in the `f16` path | `…-jh-cpu-f32-ts-ettin-17m-r3.json`, `…-jh-webgpu-f16-ts-ettin-17m.json` | the engine reads the published `model.safetensors` and converts it on the device | yes: 8-bit weights like those of `q8emb32-f16` (23,368,916 B) | yes |
| 7 | The **`@johnhenry` heap grows** in the 200 decisions: +7.88 MiB on CPU (emulator) and +50.09 MiB on WebGPU (desktop) | `…-jh-cpu-f32-…-resistencia-200-r1.json`, `…-jh-webgpu-f32-…-resistencia-200.json` | memory not returned between decisions **[HYPOTHESIS]** | yes | yes |
| 8 | **`@johnhenry` on CPU is slow**: warm p50 from 366.7 to 408.2 ms on the emulator, against ONNX Runtime's 67.9 to 96.5 ms | section 3 | kernels in JavaScript **[HYPOTHESIS]** | partly | no: the engine of our own is WebGPU |

**Cost** (roadmap sizes, **[TARGET]**): the fork is `K-01` (S) and `K-02` (L); the engine from scratch is `P-05` to `P-10`. The alternative of shrinking ONNX Runtime itself (a build with only the TS-Ettin operators) runs into a `T-06` finding: the source repository returned 404 on 2026-11-21.

**Model limitations** — these a new engine does not solve:

- **TS-Ettin's published quantizations do not meet the 8-bit tolerance** (`int8`: 4.1e-1; `8bit`: 4.5e-2, in native and in the browser) **[MEASURED]**. The fix is another artifact — `q8emb32-f16`, derived from the pinned weights, meets it —, not another engine.
- **Size:** 76% of the 17M's parameters are the embedding table (section 6.1 of the roadmap); in FP32 the weights are 67,484,624 B and, in the smallest 8-bit artifact that gets it right, 23,368,916 B — little is left, within 25 MB, for runtime and tokenizer (483,663 B in brotli) **[MEASURED]**.
- **Long entries:** above 128 tokens (the local attention window), the warm latency on the emulator goes to 461.8–747.5 ms of p50, against 67.9–96.5 ms in the set **[MEASURED, indicative]** — it is from the architecture, not from the engine.
- **Calibration and quality:** the checkpoint is published without calibration and with an accuracy of 0.529 on held-out decisions **[REPORTED by the author]**; the quality in Portuguese was not measured (there is no ground truth, only parity with the model itself).
- **License:** Apache-2.0, in both sizes — no limitation.

**Conclusion: there is a window.** Two **measured** limitations of the existing engine are solved by an engine of our own: (1) the runtime weight, which is what takes the only configuration that gets it right out of the 25 MB limit, in Android Chrome; and (2) the WebGPU path, in which ONNX Runtime errs even with FP32 and freezes with the quantized ones, while an engine dedicated to ModernBERT (`@johnhenry`) gets it right in FP32 — measured on desktop. The window does **not** cover the mobile environments without WebGPU (limitation 5): in them, a WebGPU-only engine does not run, and ONNX Runtime in Wasm remains the path that works.

## 8. Report and verdict (`T-04`)

It joins sections 2 to 7: the page (`T-01`), the emulator (`T-08`), the engine test (`T-09`), the native API (`T-03`), the iOS simulator (supplement) and the window (`T-10`); `T-02` was discarded by `DT-01` ([ADR 0002](../adr/0002-dt-01-seguir-com-o-emulador.md)). The GT gate criteria, with the 17M model, in the best path each environment offers — in Android Chrome, ONNX Runtime Web in Wasm:

| GT criterion | Answer | Datum **[MEASURED]** |
|---|---|---|
| **Gets it right the same way?** | **meets it** | with the artifacts `q8emb32-f16` (max. \|Δp\| 8.9e-3; same winner in 155/156) and `fp32` (1.6e-6; 156/156); the published `int8` and `8bit` do not meet it (section 4) |
| **Is the first visit light?** (up to 25 MB) | **does not meet it** together with the previous criterion | the configuration that gets it right weighs 26.34 MB (`q8emb32-f16`) or 71.36 MB (`fp32`); those that fit — `int8` 20.16 MB, `8bit` 20.63 MB, `q8emb-f16` 24.93 MB — do not get it right (section 3) |
| **Does it hold up?** (200 decisions without reloading or freezing) | **meets it** | 200/200 decisions, without failure, in the five ONNX Runtime variants in Wasm, on the emulator (section 4) |
| **Is the decision fast?** | **not measured** | only valid on a real device, and `T-02` was discarded; on the emulator, indicative: warm p95 from 433.9 to 698.7 ms on the 17M, pulled by the 4 long entries (section 3) |

**Verdict: no.** The existing engine — ONNX Runtime Web in Wasm — works in Android Chrome, answers correctly with the right artifact and holds up 200 decisions in a row, but **no configuration meets “gets it right the same way” and “first visit up to 25 MB” at the same time**: the one that gets it right weighs 26.34 MB, 2.48 MB of which are the runtime. Phone latency was not measured.

**What remains unanswered:**

- Latency on a real phone (mid-range Android, entry-level Android, iPhone): `T-02` was discarded for lack of devices. For the iPhone, section 9 has a partial answer (one device).
- WebGPU on a real phone (Android with a GPU Chrome accepts; iPhone with Safari 26 or newer). On the iPhone it works: section 9.
- Current Chrome on Android: the emulator has the image's 133, and updating it requires a Google account.
- The quality of the decisions in Portuguese: there is only parity with the model itself.
- Why ONNX Runtime's WebGPU provider errs, and why it freezes with the quantized ones (the causes were not confirmed).
- Whether a reduced ONNX Runtime build would fit in 25 MB with `q8emb32-f16` (the source repository was unavailable).
- Why the emulator's Chrome did not record the weights download in 4 `@johnhenry` runs.

## 9. Real iPhone, through the device lab (supplement, 2026-11-22)

After the `T-04` verdict, the owner opened on his own iPhone the test page served by the Mac mini, through the device lab ([skill `som-webcore-device-lab`](../../.agents/som-webcore-device-lab/SKILL.md), [MACMINI.md, section 9](../../bench/spike-mobile/MACMINI.md#9-real-device-lab-iphone-android)).

- **How it was served:** HTTPS on the home network, with a Mac CA. Each step is a navigation of the tab, and the weights are cached between the steps: the time to the first answer is not that of a first visit.
- **Rounds:** three, all on the same device.
  - `2026-11-22-iphone-0229` and `-0240`: full profile.
  - `-0245`: only the ONNX Runtime steps that were missing.
- **Data:** `bench/results/2026-11-22-iphone-*`, with the automatic report of each round (`…-relatorio.md`, generated by [`analyze.py`](../../bench/spike-mobile/lab/analyze.py)).

It is **one device**: `T-02` remains discarded ([ADR 0002](../adr/0002-dt-01-seguir-com-o-emulador.md)), and no decision was redone. The section answers, for the iPhone, two questions from section 8: latency and WebGPU.

**The device, according to the browser [REPORTED]:** Safari 26.6.3 (the user agent says `iPhone OS 18_7`), 390×844 screen at 3×, `hardwareConcurrency` 4.

**The environment [MEASURED]:**

- **APIs and Wasm:**
  - Secure context. `DecisionModel` does not exist in Safari.
  - Without origin isolation, Wasm has SIMD, but not threads. With isolation (probe `coi`), there are threads and `SharedArrayBuffer`.
- **WebGPU:**
  - `apple` adapter, with `shader-f16`.
  - One real compute pass per round (1 Mi floats, `x·2+1`), with no divergence: 129 ms in round 1 and 8 ms in round 2.

**Latency and parity with the 17M model [MEASURED]:** rounds 1 and 2 for the engines of the full profile; round 3 for the ONNX Runtime variants that were missing. The 150 ms target is the GT gate's **[TARGET]**.

| Engine · variant | Round | Warm p50 / p95 / p99 (ms) | p95 with ≤ 128 tokens · > 128 (ms) | max. \|Δp\| · top-1 against the reference | Tolerance | Against the native one (same file) | p95 ≤ 150 ms? |
|---|---|---:|---:|---|---|---|---|
| `@johnhenry` WebGPU · `f32` | 1 · 2 | 10 / 70.0 / 105.2 · 10 / 71.0 / 106.4 | 22 · 113.0 — 22 · 113.3 | 1.3e-6 · 156/156 | meets it | — | **yes** |
| `@johnhenry` WebGPU · `f16` | 1 · 2 | 5 / 28.0 / 41.0 · 5 / 29.0 / 42.0 | 9 · 45.2 — 9 · 46.2 | 1.5e-3 · 155/156 | does not meet it (FP16: Δp ≤ 1e-3) | — | yes |
| `@johnhenry` CPU · `f32` | 1 · 2 | 217 / 1,534.3 / 2,266.0 · 223 / 1,600.3 / 2,419.9 | 451.4 — 472.0 | 1.1e-6 · 156/156 | meets it | — | no |
| ONNX Runtime Wasm · `int8` | 1 · 2 | 43 / 276.3 / 400.9 · 44 / 282.3 / 410.5 | 89 — 91 | 4.1e-1 · 93/156 | does not meet it | 1.7e-1 · 133/156 | no |
| ONNX Runtime Wasm · `8bit` | 1 · 2 | 50 / 310.1 / 434.6 · 50 / 309.2 / 437.4 | 98.0 — 99.4 | 4.5e-2 · 151/156 | does not meet it | 1.2e-6 · 156/156 | no |
| ONNX Runtime Wasm · `fp32` | 1 · 2 | 45 / 344.1 / 513.3 · 45 / 344.2 / 510.3 | 96 — 96 | 1.6e-6 · 156/156 | meets it | 1.2e-6 · 156/156 | no |
| ONNX Runtime Wasm · `q8emb-f16` | 3 | 41 / 306.5 / 479.6 | 89 · 525.0 | 2.0e-2 · 153/156 | does not meet it (top-1 < 99%) | 1.4e-6 · 156/156 | no |
| ONNX Runtime Wasm · `q8emb32-f16` | 3 | 42 / 321.1 / 487.0 | 90 · 541.1 | 8.9e-3 · 155/156 | **meets it** (8 bits) | 1.6e-6 · 156/156 | no |
| ONNX Runtime WebGPU · `q8emb32-f16` | 3 | the Safari process crashed twice in a row | — | — | — | — | — |

- **Repetition:** between rounds 1 and 2, the p95 of each configuration varied at most 4.3% (`@johnhenry` CPU).
- **200 decisions in a row, without failure:** `@johnhenry` WebGPU `f32` in rounds 1 and 2, and ONNX Runtime Wasm `q8emb32-f16` in round 3.
- **32M model (round 3):** ONNX Runtime Wasm is about 3 times slower than on the 17M.
  - `int8`: 135.5 / 856.8 / 1,217.4 ms, parity 7.1e-1 · 103/156 (against the native one, 2.8e-1).
  - `8bit`: 159.0 / 934.1 / 1,286.8 ms, parity 4.5e-2 · 155/156 (against the native one, 1.1e-6).
- **Not measured on the iPhone:** ONNX Runtime WebGPU with `fp32`, `8bit` and `int8`. In rounds 1 and 2 it stopped at `Out of memory` (see below); in round 3 it was skipped after the crash.

**The GT criteria on this iPhone (17M)**

- **Gets it right the same way:** `@johnhenry` WebGPU `f32`, ONNX Runtime `fp32` and `q8emb32-f16` meet it.
- **Fast (p95 ≤ 150 ms):** only `@johnhenry` WebGPU meets it. ONNX Runtime in Wasm stays between 276 and 344 ms, pulled by the long entries: in those up to 128 tokens, the p95 stays between 89 and 99 ms.
- **Holds up:** it meets it in the two paths that ran 200 decisions.
- **First visit up to 25 MB:** none of the configurations that get it right meets it. `@johnhenry` downloads 67.48 MB of `f32` weights, and `q8emb32-f16` weighs 26.34 MB (section 3).

**Conclusion:** on the iPhone, the only configuration that gets it right and is fast is `@johnhenry`'s WebGPU in `f32`. What it lacks is the size of the weights, which is the work of the fork chosen in [ADR 0004](../adr/0004-dp-01-fork-do-motor-leve.md). It is evidence in favor of ADRs [0003](../adr/0003-gt-motor-nosso-em-webgpu.md) and 0004, which do not change.

**What the lab found about the iPhone's Safari [MEASURED]:**

- **ONNX Runtime's Wasm memory stays stuck in the Safari process.**
  - In each Safari process, the first 3 ONNX Runtime initializations passed and all of them from the 4th on failed as soon as they started, with `RangeError: Out of memory`, in Wasm and in WebGPU (15 of 15 and 26 of 26; fixed on 2026-11-23 — the first version of this report said “2 or 3 sessions” because it did not count a visit to `/`, which runs ONNX Runtime by default). The exception comes from the creation of the shared Wasm memory (16 MiB initial, 4 GiB maximum), before the `.wasm` is fetched: the size of the model does not enter. In that same process, `@johnhenry` (JavaScript and WebGPU, no Wasm) kept running the 67.48 MB `f32`, including 200 decisions. Details in the [forensic analysis of 2026-11-23](forense-iphone-2026-11-22.md).
  - They did not solve it: iframes (round 1), one page per step (round 2), a tab opened by `window.open` with `noopener` (it stays in the same process) and an old tab reopened.
  - Only closing Safari in the app switcher returned the memory: the three steps that had failed ran right after (round 3).
  - For a product, this suggests that a page with ONNX Runtime Web opened 3 or 4 times in the same Safari session may stop **[HYPOTHESIS: measured only in the lab]**.
- **ONNX Runtime in WebGPU crashes the Safari process** on `q8emb32-f16` (23.37 MB). Safari reloaded the page once, it crashed again, until the error screen “a problem occurred repeatedly”. The two crashes came in the middle of the inference, after 40 and after 128 decisions, on different entries; the cause (iOS memory limit or WebKit crash) is not determined, because Safari does not give the page any memory measurement ([forensic analysis](forense-iphone-2026-11-22.md), section 6.1).
- **The Wake Lock is only granted with a touch.** The step pages received `NotAllowedError`, and the owner kept the screen on by hand: no page became hidden during the measurements.

**Transparency:** round 3 did not yet have the PR #24 fixes, and three of its records were made by hand from the logs.

- The crash file (`…-0245-ort-webgpu-q8emb32-f16-17m.json`, with `writtenBy` set by an operator).
- The skipping of the other three ONNX Runtime WebGPU steps.
- The return to pending of the three steps that stopped at `Out of memory`. The previous attempts stay in `previous`, in `…-0245-lab.json`.

Today the lab does this on its own: it repeats the step after asking to reopen Safari, and marks as `crashed` the page that Safari reloads after a crash.
