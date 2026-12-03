# Baseline ONNX Runtime Web (`P-12`)

Activity `P-12` of the [roadmap](../../ROADMAP.md#m1): the same checkpoint (TS-Ettin-17M) in ONNX Runtime Web 1.31.1, in Wasm and in WebGPU, through the [P-11 harness](harness-de-benchmark.md), with the same corpus (66 items, 156 milestone T questions) and the milestone T variants (`fp32` and `q8emb32-f16`). Measured on 2026-11-30 and 2026-12-01, on this machine ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Labels as in the [methodology](../METHODOLOGY.md#rotulos). How to run: [`bench/baseline-ort/README.md`](../../bench/baseline-ort/README.md).

## 1. What was pinned

[`bench/baseline-ort/lock.json`](../../bench/baseline-ort/lock.json), made and verified by [`lock.mjs`](../../bench/baseline-ort/lock.mjs) (`--check` before measuring) **[MEASURED]**:

| What | Value |
|---|---|
| package | `onnxruntime-web` **1.31.1**, npm `integrity` `sha512-5GeH+bWQ…` (in `bench/spike-mobile/package-lock.json`) |
| `wasm` backend | `ort.wasm.min.mjs` (53,725 B), `ort-wasm-simd-threaded.mjs` (24,738 B), `ort-wasm-simd-threaded.wasm` (14,848,852 B), each with SHA-256 |
| `webgpu` backend | `ort.webgpu.min.mjs` (70,742 B), `ort-wasm-simd-threaded.asyncify.mjs` (53,457 B), `ort-wasm-simd-threaded.asyncify.wasm` (28,747,738 B) |
| graphs | `model_fp32.onnx` (68,381,159 B, SHA-256 `4436653e…`) and `model_q8emb32_f16.onnx` (23,368,916 B, `05e9c448…`), derived from `typestrict/TS-Ettin-17M@026af312` |

The reports list every downloaded file: the `wasm` backend fetched exactly the three of its batch, and the `webgpu` backend the three of its own.

## 2. Results on the computer

Chrome Canary 160 on Windows, its own profile; the same protocol and the same 66 items from the library as in P-11. Parity against the milestone T reference (PyTorch FP32): max. |Δp| · top-1. Latency columns: p50 / p95 / p99 (min–max of 3 runs) **[MEASURED]**:

| Configuration | Runs | Parity | First decision | Warm | CV p50 | Worst frame · long tasks | Sessions | Code · first visit | JS heap |
|---|---|---|---|---|---|---|---|---|---|
| ORT Wasm `fp32` | [1](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-wasm-fp32-1.json) [2](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-wasm-fp32-2.json) [3](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-wasm-fp32-3.json) | **1.61e-6** · 156/156 | 2649 ms | 35.5–35.9 / 292.4–293.6 / 514.8–524.5 ms | 0.5% | 546 ms · 75 | 20/20 | 2.49 · 71.36 MB | 86.5 MB |
| ORT Wasm `q8emb32-f16` | [1](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-wasm-q8emb32-f16-1.json) [2](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-wasm-q8emb32-f16-2.json) [3](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-wasm-q8emb32-f16-3.json) | 8.95e-3 · 155/156 | 2397 ms | 35.5 / 291.8–294.6 / 513.8–520.4 ms | 0.1% | 533 ms · 75 | 20/20 | 2.49 · 26.35 MB | 38.8 MB |
| ORT WebGPU `fp32`, Intel UHD | [1](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-webgpu-fp32-1.json) [2](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-webgpu-fp32-2.json) [3](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-webgpu-fp32-3.json) | 4.76e-2 · 154/156 | 3096 ms | 43.1–44.8 / 188.7–192.1 / 323.7–327.2 ms | 1.8% | 5 ms · 0 | 20/20 | 4.37 · 73.24 MB | 101.1 MB |
| ORT WebGPU `q8emb32-f16`, Intel UHD | [1](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-webgpu-q8emb32-f16-1.json) [2](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-webgpu-q8emb32-f16-2.json) [3](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-webgpu-q8emb32-f16-3.json) | 4.81e-2 · 153/156 | 2861 ms | 43.4–44.7 / 186.3–189.1 / 321.8–347.3 ms | 1.3% | 12 ms · 0 | 20/20 | 4.37 · 28.22 MB | 56.9 MB |
| ORT WebGPU `fp32`, RTX 4070 | [1](../../bench/results/2026-11-30-baseline-chrome-canary-rtx4070-ort-webgpu-fp32-1.json) [2](../../bench/results/2026-11-30-baseline-chrome-canary-rtx4070-ort-webgpu-fp32-2.json) [3](../../bench/results/2026-11-30-baseline-chrome-canary-rtx4070-ort-webgpu-fp32-3.json) | 4.76e-2 · 154/156 | 1480 ms | 35.7–36.2 / 54.6–61.5 / 181.1–187.4 ms | 0.6% | 18 ms · 0 | 20/20 | 4.37 · 73.24 MB | 84.4 MB |
| ORT WebGPU `q8emb32-f16`, RTX 4070 | [1](../../bench/results/2026-11-30-baseline-chrome-canary-rtx4070-ort-webgpu-q8emb32-f16-1.json) [2](../../bench/results/2026-11-30-baseline-chrome-canary-rtx4070-ort-webgpu-q8emb32-f16-2.json) [3](../../bench/results/2026-11-30-baseline-chrome-canary-rtx4070-ort-webgpu-q8emb32-f16-3.json) | 4.81e-2 · 153/156 | 1224 ms | 36.2–36.7 / 55.3–57.7 / 140.9–190.2 ms | 0.6% | 17 ms · 0 | 20/20 | 4.37 · 28.22 MB | 57.8 MB |

Wasm does not depend on the GPU: the runs are the Intel ones. For context, under the same protocol, the library (P-11): p50 / p95 of 15.3–16.2 / 58.8–60.0 ms on the Intel UHD and 6.8–7.0 / 9.0–9.7 ms on the RTX 4070, 0.08 MB of code, worst frame from 4 to 12 ms; the comparison with the G1 criteria is `P-14`'s.

## 3. The WebGPU parity of ONNX Runtime

On Wasm, `fp32` reproduces the reference with a max. |Δp| of **1.61e-6** — the `P-12` criterion (Δp ≤ 1e-3 in FP32) **is met** **[MEASURED]**. On the WebGPU provider, the same `fp32` graph drifts up to **4.76e-2** (2 of 156 questions change top-1), the same on the Intel UHD and on the RTX 4070 and the same with the `basic` graph optimization or with it disabled ([`…-opt-disabled`](../../bench/results/2026-11-30-baseline-chrome-canary-rtx4070-ort-webgpu-fp32-opt-disabled.json), [`…-opt-basic`](../../bench/results/2026-11-30-baseline-chrome-canary-rtx4070-ort-webgpu-fp32-opt-basic.json)) **[MEASURED]**. The deviation is in almost every item (median of ~1e-3 on the short ones) and grows with the text (4.8e-2 on item `pt-27`, of 1,292 characters): it is the precision of some kernel of the WebGPU provider, not a graph fusion nor a wrong mask **[HYPOTHESIS, strong]**. The graph runs entirely on WebGPU, so the standard-operator ONNX that the prompt foresaw for the case where it would not run does not apply; `P-14` compares ONNX Runtime's WebGPU with that declared deviation.

## 4. The iPhone blockers, in the emulated profile

The real iPhone was not measured ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). The emulated profile ([`iphone.json`](../../bench/harness/profiles/iphone.json)) applies, on the page, the Wasm slot rule that the laboratory measured on the iPhone (up to 3 live shared memories with a maximum of 16,384 pages or more; the 4th gives `RangeError: Out of memory`; the slot returns through collection and after navigation) and the tab's 1,664 MiB GPU ceiling. Five pages in a row in the same tab, 20 sessions in a row in each (`profile=iphone&rounds=5`), Intel UHD **[MEASURED]**:

| Engine | Wasm memories per page | Slots occupied | Page GPU (peak) | Sessions in each of the 5 pages | Files |
|---|---|---|---|---|---|
| ORT Wasm `q8emb32-f16` | `{0, 0, shared}` (the Emscripten glue) and `{256, 65536, shared}` | 1 | 0 | 20/20 | [`…-ort-wasm-q8emb32-f16-perfil-iphone-pagina-1`](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-wasm-q8emb32-f16-perfil-iphone-pagina-1.json) to `-5` |
| ORT WebGPU `q8emb32-f16` | the same two | 1 | 227.5 MB | 20/20 | [`…-ort-webgpu-q8emb32-f16-perfil-iphone-pagina-1`](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-webgpu-q8emb32-f16-perfil-iphone-pagina-1.json) to `-5` |
| library (`core-som`) | **none** | 0 | 33.6 MB (in the worker) | 20/20 | [`…-core-som-perfil-iphone-pagina-1`](../../bench/results/2026-11-30-baseline-chrome-canary-intel-core-som-perfil-iphone-pagina-1.json) to `-5` |

In the harness protocol, ONNX Runtime initializes once per page and the sessions reuse the same module: it occupies 1 of the 3 slots and passes. The failure that the laboratory saw on the iPhone — the 4th initialization in a process whose old memories had not yet been collected ([forensic report](forense-iphone-2026-11-22.md)) — depends on Safari's collection, which Chromium does not reproduce: it remains **not measured** here. The library creates no Wasm memory at all (the engine is WebGPU in a worker and the tokenizer is JavaScript), so that blocker does not reach it; and under the GPU ceiling it uses 33.6 MB against 227.5 MB for ONNX Runtime WebGPU.

## 5. On the Android emulator

Chromium 160 on the Android emulator (Vulkan through the RTX 4070), one run per configuration, clean profile on the first **[MEASURED]**. The emulator's latency does not compare p50 between runs ([P-11, section 5](harness-de-benchmark.md#5-what-the-protocol-pins-down)); the order of magnitude, parity, the blockers, and memory are what count:

| Configuration | Run | Parity | First decision | Warm | Worst frame · long tasks | Sessions | Max. Chromium PSS |
|---|---|---|---|---|---|---|---|
| ORT Wasm `fp32` | [1](../../bench/results/2026-11-30-baseline-emulador-chromium160-ort-wasm-fp32.json) | 1.61e-6 · 156/156 | 6720 ms | 139.2 / 1108.3 / 1951.4 ms | 2017 ms · 200 | 20/20 | 793 MiB |
| ORT Wasm `q8emb32-f16` | [1](../../bench/results/2026-11-30-baseline-emulador-chromium160-ort-wasm-q8emb32-f16.json) | 8.95e-3 · 155/156 | 2926 ms | 140.2 / 1107.0 / 1930.3 ms | 2017 ms · 200 | 20/20 | 627 MiB |
| ORT WebGPU `fp32` | [1](../../bench/results/2026-11-30-baseline-emulador-chromium160-ort-webgpu-fp32.json) | 4.76e-2 · 154/156 | 8702 ms | 241.0 / 765.0 / 1409.0 ms | 83 ms · 0 | 20/20 | 1089 MiB |
| ORT WebGPU `q8emb32-f16` | [1](../../bench/results/2026-11-30-baseline-emulador-chromium160-ort-webgpu-q8emb32-f16.json) | 4.81e-2 · 153/156 | 4554 ms | 230.9 / 777.6 / 1502.2 ms | 83 ms · 0 | 20/20 | 912 MiB |

For context, the library on the same emulator (P-11): p50 from 16.0 to 28.4 ms, p95 from 38.0 to 48.6 ms, worst frame from 33 to 50 ms with no long tasks, PSS from 473 to 490 MiB. ONNX Runtime's WebGPU parity is the same as on the computer: the deviation does not depend on the GPU.

## 6. What is left for later

- The comparison with the G1 criteria, with the library: `P-14`.
- Real iPhone and Android with a phone GPU: **not measured** ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)).
- The deviation of the ONNX Runtime 1.31.1 WebGPU provider: reporting it to the project is speaking outside the repository and is up to the owner.
