# iPhone forensics (2026-11-22): what brought down the tab, and what model size has to do with it

Analysis done on 2026-11-23, only with the repository's data and code. There was no web research, no repository file was changed, and the lab was not run.

## Conventions

- **Paths** are relative to the repository root. Abbreviations:
  - `R/` = `bench/results/`
  - `SM/` = `bench/spike-mobile/`
  - `ORT/` = `bench/spike-mobile/node_modules/onnxruntime-web/dist/` (onnxruntime-web **1.31.1**)
  - `JH/` = `bench/spike-mobile/node_modules/@johnhenry/`
- **Log lines:** `…-logs.jsonl:L430` and `…-requests.jsonl:L36` are line numbers in the file, counting from 1.
- **Times** are in UTC. The device is in `America/Sao_Paulo`, UTC−3 **[MEASURED: `R/2026-11-22-iphone-0229-ambiente.json` → `checks.intl.timeZone`]**.
- **Labels:**
  - **[MEASURED: source]**: it is in the cited file.
  - **[HYPOTHESIS]**: my inference, or a claim from an external source that I did not verify.
  - **[REPORTED]**: the owner's or the operator's account, not recorded by machine.
  - **no data**: it is nowhere.
- **Rounds:**
  - R1 = `0229`, with the steps in iframes (PR #21 hook).
  - R2 = `0240`, with one tab navigation per step (PR #22).
  - R3 = `0245`, profile `onnx` (PR #23, still without the reload detection from PR #24).
  - The merge times (`git log`) were 05:28:50, 05:40:20, 05:45:28 and 06:13:28 UTC.

---

## 0. Short answer

1. **The tab died in only one case.** It was ONNX Runtime Web on the native WebGPU provider (the `asyncify` build), with the `q8emb32-f16` variant, whose ONNX is 23,368,916 B. It brought down the tab process twice in a row, **during inference**, after 40 and after 128 decisions, and not during loading **[MEASURED: `R/2026-11-22-iphone-0245-logs.jsonl:L430–L786`, `R/2026-11-22-iphone-0245-requests.jsonl:L31–L40`]**.
2. **The 67,484,624 B `f32` file never brought down the tab.** `@johnhenry` loaded it 8 times in rounds 1 and 2, including 2 runs of 200 decisions, without failure. It did this **in the same processes in which ONNX Runtime could no longer even start** **[MEASURED: tables in section 3]**.
3. **The `RangeError: Out of memory` is not the tab dying.** It is a JavaScript exception thrown when starting the ONNX Runtime backend, and the tab stays alive.
   - It follows a counting rule with no exception: in each Safari process, the first 3 ONNX Runtime initializations pass and all from the 4th on fail. That is 15 of 15 and 26 of 26, one of which is inferred (section 2).
   - Model size does not come into it: files from 17.2 MB to 68.4 MB both passed and also failed.
   - In the 20 runs that failed, the ONNX Runtime `.wasm` **is never even fetched**. The exception therefore comes from creating `new WebAssembly.Memory({initial:256, maximum:65536, shared:true})`, that is, 16 MiB initial, maximum of 4 GiB and shared. This happens before compiling the Wasm and before the model enters Wasm memory (section 4.1).
4. **Model size explains neither of the two failure modes.** The estimated peak of each engine with the 17M is between ~0.2 and 0.7 GB (section 5), far from 1.5–2 GB. What gets close to a ceiling is the **virtual reservation** of 4 GiB per ONNX Runtime instance: 3 instances add up to ~12 GiB. That runs into the JavaScriptCore allocator, not into jetsam **[HYPOTHESIS]**.
5. **The cause of the death is not determined.**
   - The most likely **[HYPOTHESIS]** is an overflow of the WebContent process memory limit (jetsam), from growth during ONNX Runtime WebGPU inference, with GPU memory counting toward the tab.
   - Two clues support this reading. The process that had already run ONNX Runtime Wasm died earlier (40 versus 128 decisions). And the deaths fell on different inputs, which rules out a deterministic per-input defect.
   - The alternative is a crash of WebKit or of the GPU path.
   - The decisive test is free: read the analysis reports on the iPhone (`JetsamEvent` versus crash report) for 02:47 local time on the 22nd (section 7, X0).

---

## 1. Device and environment (common to all three rounds)

| Item | Value | Source |
|---|---|---|
| User agent | `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6.3 Mobile/15E148 Safari/604.1` | [MEASURED: `R/2026-11-22-iphone-0229-ambiente.json` → `checks.navigator.userAgent`] |
| Screen · cores · RAM | 390×844 @3; `hardwareConcurrency` 4; `deviceMemory` `null`. The iPhone model and the RAM **are not recorded** (no data) | [MEASURED: same file → `checks.screen`, `checks.navigator`] |
| Context | `isSecureContext` true; `crossOriginIsolated` false; `SharedArrayBuffer` missing | [MEASURED: `checks.context`, `checks.apis.SharedArrayBuffer`=false] |
| Wasm (without isolation) | SIMD true; relaxed SIMD false; JSPI false; threads false | [MEASURED: `R/2026-11-22-iphone-0229-sonda.json` → `environment.wasm`] |
| Wasm (with COOP/COEP) | threads true; `sharedArrayBuffer` true | [MEASURED: `R/2026-11-22-iphone-0229-sonda-coi.json` → `environment.wasm`] |
| Memory APIs | `performance.memory` false; `measureUserAgentSpecificMemory` false. **No memory measurement is possible on the page** | [MEASURED: `R/…-0229-ambiente.json` → `checks.apis`] |
| WebGPU adapter | `vendor/architecture/device/description` = `apple`; `isFallbackAdapter` false; the same in `high-performance` and `low-power`. `subgroupMinSize/MaxSize` were not exposed (no data) | [MEASURED: `R/…-0229-sonda.json` → `environment.webgpu["high-performance"].info`] |
| WebGPU features (18) | `bgra8unorm-storage, core-features-and-limits, depth-clip-control, depth32float-stencil8, float16-renderable, float32-blendable, float32-filterable, float32-renderable, indirect-first-instance, rg11b10ufloat-renderable, shader-f16, texture-compression-astc, texture-compression-astc-sliced-3d, texture-compression-bc, texture-compression-bc-sliced-3d, texture-compression-etc2, texture-formats-tier1, timestamp-query`. **Without `subgroups`** | [MEASURED: same file → `.features`] |
| WGSL language features | `packed_4x8_integer_dot_product, pointer_composite_access, readonly_and_readwrite_storage_textures, unrestricted_pointer_parameters` | [MEASURED: same file → `environment.webgpu.wgslLanguageFeatures`] |
| Limits | `maxBufferSize` 1,073,741,824; `maxStorageBufferBindingSize` 1,073,741,824; `maxUniformBufferBindingSize` 1,073,741,824; `maxComputeWorkgroupStorageSize` 32,768; `maxComputeInvocationsPerWorkgroup` 1,024; `maxComputeWorkgroupSizeX/Y/Z` 1,024; `maxComputeWorkgroupsPerDimension` 65,535; `maxStorageBuffersPerShaderStage` 44; `maxBindGroups` 11 | [MEASURED: same file → `.limits`] |
| Real compute test | 1,048,576 floats, 0 divergences, no uncaught error: 129 ms in R1 and 8 ms in R2 | [MEASURED: `R/…-0229-ambiente.json` and `R/…-0240-ambiente.json` → `checks.webgpuCompute`] |
| Storage | `quota` 41,231,686,042 B (41.2 GB); `usage` 0; `persisted` false; OPFS ok (`createWritable`, 4,096 B). In R3 there is no extended check (no data) | [MEASURED: `checks.storage`, `checks.opfs`] |

---

## 2. Timeline per process

The unit that matters is the Safari **WebContent process**, not the tab or the page. The identity of the processes below is **[HYPOTHESIS]**: no data records the PID. Each boundary, however, has its own evidence, indicated in each item.

- **P1 (R1).** The `lab.html` page hosts iframes from the same site, all in the same process.
  - ONNX Runtime initializations: no. 1 `int8`, no. 2 `8bit` and no. 3 `fp32` pass. From no. 4 to no. 13, all fail.
  - The state of the process before R1 was not recorded (no data).
- **P2 (R2).** Navigations of the same site in the same tab: no. 1 to no. 3 pass; no. 4 to no. 13 fail.
  - There is no data to say whether P2 = P1, that is, whether Safari was closed or the tab changed between rounds.
  - Since no. 1 of R2 passed, either the process was new or the reservations had been returned in the ~7.5 min between rounds.
- **P3a (start of R3).** The probe; then `ort-wasm-q8emb32-f16-17m`, no. 1, which passes; then `ort-webgpu-q8emb32-f16-17m`, no. 2, which starts, runs 40 decisions and the process dies.
  - The fact that no. 1 passed also shows a new process or free reservations. There is no data on what happened between 05:43:52 and 05:46:37.
- **P3b.** Safari's automatic reload at 05:47:01.605 brings the same page, no. 1 in the process. It starts, runs 128 decisions and the process dies again. After that there was no automatic reload, and the owner reports the screen “a problem repeatedly occurred” **[REPORTED: `R/2026-11-22-iphone-0245-ort-webgpu-q8emb32-f16-17m.json` → `writtenBy`, `fatal.message`]**.
- **P3c.** At 05:49:18 the owner opens `/` by hand.
  - The server serves `/index.html` for `/` [`SM/serve.mjs:230`]. Without parameters, the test page uses `engine=ort-wasm` [`SM/app.js:10`] in the default variant `int8` [`SM/engines/registry.js:22`].
  - Therefore **that visit was an ONNX Runtime initialization**, no. 1 in the process. Clues:
    - `model_int8.onnx` (17,180,077 B) was downloaded at 05:49:19.372 **[MEASURED: `R/…-0245-requests.jsonl:L47`]**.
    - The page ended with `resources: 18`: `script` 11 and `fetch` 7 **[MEASURED: `R/…-0245-logs.jsonl:L796`]**. A successful ONNX Runtime run has exactly 18 resources outside the API, the `.wasm` among them. A failed run has 17, without the `.wasm` **[MEASURED: `R/…-0245-ort-wasm-q8emb32-f16-17m.json` and `R/…-0229-ort-wasm-q8emb-f16-17m.json` → `bytes.byCategory`]**.
    - The `encodedBodySize` of the 7 fetch (17,672,445 B) is exactly the sum of the six data files, 17,180,077 + 483,304 + 6,872 + 1,059 + 774 + 359. The seventh fetch is the `.wasm` coming from cache, at 0 B.
    - Conclusion: no. 1 passed **[HYPOTHESIS, strong]**.
  - Then come the 200-decision endurance (no. 2, passes) and the `q8emb-f16` (no. 3, passes), the latter in a new tab opened by `window.open` with `noopener`. From no. 4 on everything fails, including in two new tabs opened by the button. In them, **the first ONNX Runtime attempt already failed** **[MEASURED: `R/…-0245-logs.jsonl:L1938–L1954` and `L2212–L2228`; `R/…-0245-lab.json` → `steps[8].previous`]**. Those tabs, therefore, share the exhausted process. This is not circular inference.
- **P3d.** At 06:00:30 a new instance of `lab.html` starts (`seq` 0) **[MEASURED: `R/…-0245-logs.jsonl:L2320`]**: no. 1, no. 2 and no. 3 pass.

**What the log shows about “closing Safari”:**

- The same `lab.html` instance was hidden at 05:57:57.567 (`seq` 5) and **came back visible at 06:00:11.442** (`seq` 6) **[MEASURED: `R/…-0245-logs.jsonl:L2303–L2304`]**. That process, therefore, was not terminated at 05:57:57.
- Between 06:00:22 and 06:00:24, four old `lab.html` instances fire `pagehide` **[MEASURED: `L2305–L2319`]**.
- At 06:00:30 a new instance is born, with the old URL `?continue=1`, and the Wake Lock answered “`NotAllowedError Document is hidden`” **[MEASURED: `L2320–L2322`]**.
- Reading **[HYPOTHESIS]**: Safari may have been reopened between 06:00:24 and 06:00:30, or the process's tabs were closed. The data show that a new process solved it. The closing through the app switcher is **[REPORTED]** and does not appear in the log.

**The counting rule.**

- The 41 ONNX Runtime initializations whose order in the process is known split as follows:
  - **15 at positions 1–3, all successful**: 3 in P1, 3 in P2, 2 in P3a, 1 in P3b, 3 in P3c (one inferred) and 3 in P3d.
  - **26 at position ≥ 4, all with `RangeError`**: 10 in P1, 10 in P2 and 6 in P3c.
- The split is perfect. It is sensitive to the process boundaries above, which are **[HYPOTHESIS]**.
- The current documentation says “2 or 3 sessions” (`docs/reports/teste-mobile.md:400`, `research/03-modelos-maiores-sem-travas-de-memoria.md:61`). The “2” comes from not counting the visit to `/`. Counting per process, it is **always 3**.

---

## 3. All runs (question 1)

### 3.1 What applies to every step page

- **Lifecycle** **[MEASURED: count in `R/2026-11-22-iphone-{0229,0240,0245}-logs.jsonl`, field `kind="lifecycle"`]**:

  | Round | `start` | `pageshow` (`persisted=false`) | `pagehide` (`persisted=false`) | `visibility hidden` | `visibility visible` |
  |---|---:|---:|---:|---:|---:|
  | R1 | 21 | 21 | 20 | 20 | — |
  | R2 | 39 | 39 | 39 | 39 | — |
  | R3 | 36 | 36 | 33 | 38 | 3 |

  - **No** `freeze` or `resume`, **no** `persisted=true` (nothing entered the back/forward cache) and no step stayed hidden during a measurement.
  - In R3 there are 36 `start` and 33 `pagehide`. The three instances without `pagehide` are the two ONNX Runtime WebGPU loads (L430 and L521) and the last `lab.html`, which was still open at the end. The `lab.html` tabs left in the background emitted their `pagehide` in the 06:00:22–06:00:24 burst.
- **`device.lost`:** all recorded events have reason `destroyed`, two per page. They come from the probe itself, which calls `device.destroy()` [`SM/env.js:33–37`]. In R1 they appear as `webgpu/error` (38) only because the PR #21 hook classified every loss as an error (`git diff 286675a 238dcf9 -- SM/lab/hook.js`).
  - **No** `device lost: unknown`, **no** `uncaptured …`, **no** `requestDevice failed` in any round **[MEASURED: search in the three `logs.jsonl`]**.
- **Wake Lock:** `wake lock: NotAllowedError` 19× in R2 and 15× in R3; the screen was kept awake by hand **[MEASURED: `kind="lab"` in the logs]**.
- **Memory:** no number.
  - `memory[]` of each run has only `label` and `t`, because `performance.memory` does not exist in Safari [`SM/app.js:58–65`].
  - The “Max JS heap” and “Max memory” columns of the three automatic reports are empty, with “—” **[MEASURED: `R/…-relatorio.md`]**.
  - **There is no iPhone memory data.**

### 3.2 R1 (`0229`, iframes; one process, P1)

The ONNX Runtime order is that of initialization in the process. Bytes, times, status and error are in each `R/2026-11-22-iphone-0229-<step>.json`, under the keys `engineInfo.modelBytes`, `startedAt`/`finishedAt`, `status` and `failures[].error.message`. The latencies are in `latency.warm`/`latency.endurance` **[MEASURED]**.

| # | Step | Engine · backend | Variant · model | File bytes | ORT order | Page (UTC) | Result | Error (literal) | warm p50/p95 (ms) |
|---:|---|---|---|---:|---:|---|---|---|---|
| 1 | `sonda` | — | — | — | — | 05:30:09.938–05:30:09.972 | posted | — | — |
| 2 | `ambiente` | — | — | — | — | 05:30:13.146–05:30:13.364 | ok | — | — |
| 3 | `ort-wasm-int8-17m` | ort-wasm · wasm | int8 · 17m | 17,180,077 | 1 | 05:30:15.513–05:30:29.765 | ok | — | 43.0 / 276.3 |
| 4 | `ort-wasm-8bit-17m` | ort-wasm · wasm | 8bit · 17m | 17,657,261 | 2 | 05:30:32.859–05:30:48.645 | ok | — | 50.0 / 310.1 |
| 5 | `ort-wasm-fp32-17m` | ort-wasm · wasm | fp32 · 17m | 68,381,159 | 3 | 05:30:51.749–05:31:08.567 | ok | — | 45.0 / 344.1 |
| 6 | `ort-wasm-q8emb-f16-17m` | ort-wasm · wasm | q8emb-f16 · 17m | 21,958,382 | 4 | 05:31:11.860–05:31:12.635 | failed | `no available backend found. ERR: [wasm] RangeError: Out of memory` | — |
| 7 | `ort-wasm-q8emb32-f16-17m` | ort-wasm · wasm | q8emb32-f16 · 17m | 23,368,916 | 5 | 05:31:15.911–05:31:16.695 | failed | same | — |
| 8 | `ort-wasm-int8-32m` | ort-wasm · wasm | int8 · 32m | 32,492,842 | 6 | 05:31:19.976–05:31:21.037 | failed | same | — |
| 9 | `ort-wasm-8bit-32m` | ort-wasm · wasm | 8bit · 32m | 34,047,948 | 7 | 05:31:24.032–05:31:25.096 | failed | same | — |
| 10 | `ort-webgpu-fp32-17m` | ort-webgpu · webgpu | fp32 · 17m | 68,381,159 | 8 | 05:31:28.152–05:31:30.423 | failed | `no available backend found. ERR: [webgpu] RangeError: Out of memory` | — |
| 11 | `ort-webgpu-q8emb32-f16-17m` | ort-webgpu · webgpu | q8emb32-f16 · 17m | 23,368,916 | 9 | 05:31:33.703–05:31:33.803 | failed | same `[webgpu]` | — |
| 12 | `jh-webgpu-f32-17m` | jh-webgpu · webgpu | f32 · 17m | 67,484,624 | — | 05:31:36.758–05:31:42.491 | ok | — | 10.0 / 70.0 |
| 13 | `jh-webgpu-f16-17m` | jh-webgpu · webgpu | f16 · 17m | 67,484,624 | — | 05:31:45.353–05:31:49.546 | ok | — | 5.0 / 28.0 |
| 14 | `jh-cpu-f32-17m` | jh-cpu · cpu | f32 · 17m | 67,484,624 | — | 05:31:52.597–05:33:01.733 | ok | — | 217.0 / 1,534.3 |
| 15 | `ort-wasm-8bit-17m-debug` | ort-wasm · wasm | 8bit · 17m | 17,657,261 | 10 | 05:33:04.922–05:33:05.077 | failed | same `[wasm]` | — |
| 16 | `ort-wasm-q8emb32-f16-17m-resistencia-200` | ort-wasm · wasm | q8emb32-f16 · 17m | 23,368,916 | 11 | 05:33:07.982–05:33:08.119 | failed | same `[wasm]` | — |
| 17 | `jh-webgpu-f32-17m-resistencia-200` | jh-webgpu · webgpu | f32 · 17m | 67,484,624 | — | 05:33:11.038–05:33:18.016 | ok | — | 200/200, 0 failures |
| 18 | `ort-webgpu-8bit-17m` | ort-webgpu · webgpu | 8bit · 17m | 17,657,261 | 12 | 05:33:20.800–05:33:20.932 | failed | same `[webgpu]` | — |
| 19 | `ort-webgpu-int8-17m` | ort-webgpu · webgpu | int8 · 17m | 17,180,077 | 13 | 05:33:23.879–05:33:23.998 | failed | same `[webgpu]` | — |
| 20 | `sonda-coi` | — | — | — | — | 05:33:27.082–05:33:27.084 | posted | — | — |

Each failed run has the same error 13 times, one per schema in the corpus, because a load that fails stays failed for the page [`SM/polyfill/decision-model.js:113`].

### 3.3 R2 (`0240`, one navigation per step; one process, P2)

| # | Step | Bytes | ORT order | Page (UTC) | Result | Error (literal) | p50/p95 (ms) |
|---:|---|---:|---:|---|---|---|---|
| 1 | `sonda` | — | — | 05:41:05.554–05:41:05.564 | posted | — | — |
| 2 | `ambiente` | — | — | 05:41:06.699–05:41:06.739 | ok | — | — |
| 3 | `ort-wasm-int8-17m` | 17,180,077 | 1 | 05:41:07.302–05:41:20.961 | ok | — | 44.0 / 282.3 |
| 4 | `ort-wasm-8bit-17m` | 17,657,261 | 2 | 05:41:22.548–05:41:37.861 | ok | — | 50.0 / 309.2 |
| 5 | `ort-wasm-fp32-17m` | 68,381,159 | 3 | 05:41:39.352–05:41:56.521 | ok | — | 45.0 / 344.2 |
| 6 | `ort-wasm-q8emb-f16-17m` | 21,958,382 | 4 | 05:41:57.999–05:41:58.145 | failed | `no available backend found. ERR: [wasm] RangeError: Out of memory` | — |
| 7 | `ort-wasm-q8emb32-f16-17m` | 23,368,916 | 5 | 05:41:59.601–05:41:59.731 | failed | same | — |
| 8 | `ort-wasm-int8-32m` | 32,492,842 | 6 | 05:42:01.058–05:42:02.077 | failed | same | — |
| 9 | `ort-wasm-8bit-32m` | 34,047,948 | 7 | 05:42:03.671–05:42:04.740 | failed | same | — |
| 10 | `ort-webgpu-fp32-17m` | 68,381,159 | 8 | 05:42:06.119–05:42:08.094 | failed | `no available backend found. ERR: [webgpu] RangeError: Out of memory` | — |
| 11 | `ort-webgpu-q8emb32-f16-17m` | 23,368,916 | 9 | 05:42:09.757–05:42:09.861 | failed | same `[webgpu]` | — |
| 12 | `jh-webgpu-f32-17m` | 67,484,624 | — | 05:42:11.340–05:42:16.630 | ok | — | 10.0 / 71.0 |
| 13 | `jh-webgpu-f16-17m` | 67,484,624 | — | 05:42:17.985–05:42:21.579 | ok | — | 5.0 / 29.0 |
| 14 | `jh-cpu-f32-17m` | 67,484,624 | — | 05:42:23.000–05:43:34.689 | ok | — | 223.0 / 1,600.3 |
| 15 | `ort-wasm-8bit-17m-debug` | 17,657,261 | 10 | 05:43:36.210–05:43:36.388 | failed | same `[wasm]` | — |
| 16 | `ort-wasm-q8emb32-f16-17m-resistencia-200` | 23,368,916 | 11 | 05:43:37.657–05:43:37.796 | failed | same `[wasm]` | — |
| 17 | `jh-webgpu-f32-17m-resistencia-200` | 67,484,624 | — | 05:43:39.113–05:43:46.820 | ok | — | 200/200, 0 failures |
| 18 | `ort-webgpu-8bit-17m` | 17,657,261 | 12 | 05:43:48.131–05:43:48.248 | failed | same `[webgpu]` | — |
| 19 | `ort-webgpu-int8-17m` | 17,180,077 | 13 | 05:43:49.646–05:43:49.781 | failed | same `[webgpu]` | — |
| 20 | `sonda-coi` | — | — | 05:43:51.302–05:43:51.306 | posted | — | — |

Engine, backend and variant are the same as in R1. The source is `R/2026-11-22-iphone-0240-<step>.json` and `R/2026-11-22-iphone-0240-lab.json` → `steps[].note` **[MEASURED]**.

### 3.4 R3 (`0245`, profile `onnx`; processes P3a to P3d)

The attempts that failed and were repeated **have no JSON of their own**, because the file was overwritten by the final attempt. Their data comes from `R/2026-11-22-iphone-0245-lab.json` → `steps[].previous` and from the logs.

| # | Step (attempt) | Engine · variant · model | Bytes | Process · ORT order | Page (UTC) | Result | Error / evidence (literal) |
|---:|---|---|---:|---|---|---|---|
| 1 | `sonda` | — | — | P3a · — | 05:46:39.254–05:46:40.190 (L8–L17) | posted | — |
| 2 | `ort-wasm-q8emb32-f16-17m` | ort-wasm · q8emb32-f16 · 17m | 23,368,916 | P3a · 1 | 05:46:40.757–05:46:54.778 | ok, p50/p95 42.0 / 321.1 | — |
| 3 | `ort-webgpu-q8emb32-f16-17m` (load 1) | ort-webgpu (native EP, `asyncify`) · q8emb32-f16 · 17m | 23,368,916 (cache) | P3a · 2 | start 05:46:56.316 (L430) → **last mark 05:47:01.443 (L518)** | **process died** after **40 decisions** (1st pass, `en-01`…`pt-06`) | No JS error and no `pagehide`. Session created at 05:46:56.880, with the ORT warnings (L439–L440, below). `asyncify.wasm` fetched at 05:46:56.534 (requests L35) |
| 4 | same (**Safari reload**) | same | same | P3b · 1 | GET 05:47:01.605 (requests L36); start 05:47:01.662 (L521) → **last mark 05:47:11.238 (L786)** | **process died** after **128 decisions** (66 from the 1st pass + 3 warmup + 59 warm) | Session at 05:47:02.424 (L530–L531). No error and no `pagehide`. **No new reload**: the next request to the server is at 05:49:18.613 (requests L40). Record written by hand: `"writtenBy": "operador (a partir dos registros da sessão e do relato do dono)"` |
| 5 | `/` opened by hand = `index.html` without parameters | ort-wasm · int8 · 17m | 17,180,077 (requests L47) | P3c · 1 | 05:49:18.672–05:49:35.250 (L787–L797) | no result recorded (no `name`); **success inferred** (section 2) | `resources: 18` with `fetch` 7 |
| 6 | `ort-wasm-q8emb32-f16-17m-resistencia-200` | ort-wasm · q8emb32-f16 · 17m | 23,368,916 | P3c · 2 | 05:49:39.110–05:50:00.188 | ok, 200/200 and 0 failures | — |
| — | lab pause | | | | 05:50:01.335 (L1356) | `[lab] new tab needed before ort-wasm-q8emb-f16-17m (3 ONNX Runtime sessions in this tab)` | New tab (`window.open` with `noopener`) at 05:51:28.202 (L1358) |
| 7 | `ort-wasm-q8emb-f16-17m` | ort-wasm · q8emb-f16 · 17m | 21,958,382 | P3c · 3 | 05:51:28.770–05:51:42.351 | ok, 41.0 / 306.5 | — |
| 8 | `ort-wasm-8bit-17m-debug` (1) | ort-wasm · 8bit · 17m | 17,657,261 | P3c · 4 | 05:51:43.855–05:51:44.790 (L1832–L1843) | failed | `no available backend found. ERR: [wasm] RangeError: Out of memory` (`steps[6].previous[0].note`) |
| 9 | `ort-wasm-int8-32m` (1) | ort-wasm · int8 · 32m | 32,492,842 | P3c · 5 | 05:51:45.317–05:51:46.252 | failed | same (`steps[7].previous[0]`) |
| 10 | `ort-wasm-8bit-32m` (1), **1st ORT attempt in a new tab** (05:52:58.843, L1938) | ort-wasm · 8bit · 32m | 34,047,948 | P3c · 6 | 05:52:59.432–05:53:01.989 | failed | same (`steps[8].previous[0]`) |
| 11 | `ort-wasm-8bit-17m-debug` (2), old tab reloaded (05:57:35.402, L2032) | | 17,657,261 | P3c · 7 | 05:57:35.916–05:57:36.978 | failed | same (`previous[1]`) |
| 12 | `ort-wasm-int8-32m` (2) | | 32,492,842 | P3c · 8 | 05:57:37.510–05:57:38.441 | failed | same |
| 13 | `ort-wasm-8bit-32m` (2), **1st ORT attempt in a new tab** (05:57:41.733, L2212) | | 34,047,948 | P3c · 9 | 05:57:42.227–05:57:44.665 | failed | same |
| — | tab hidden → visible → tabs closed → new instance | | | | 05:57:57.567 (L2303) → 06:00:11.442 (L2304) → 06:00:22–06:00:24 (L2305–L2319) → 06:00:30.122 (L2320) | | Section 2 |
| 14 | `ort-wasm-8bit-17m-debug` (3) | ort-wasm · 8bit · 17m | 17,657,261 | P3d · 1 | 06:00:30.776–06:00:36.137 | ok (`warm=0`) | — |
| 15 | `ort-wasm-int8-32m` (3) | ort-wasm · int8 · 32m | 32,492,842 | P3d · 2 | 06:00:40.254–06:01:20.888 | ok, 135.5 / 856.8 | — |
| 16 | `ort-wasm-8bit-32m` (3) | ort-wasm · 8bit · 32m | 34,047,948 | P3d · 3 | 06:01:22.438–06:02:09.981 | ok, 159.0 / 934.1 | — |
| — | `ort-webgpu-fp32-17m`, `-8bit-17m`, `-int8-17m` | | | | | `skipped` | `pulada: o ONNX Runtime WebGPU derrubou o processo do Safari na etapa q8emb32-f16` (`lab.json`) |

Literal ONNX Runtime warnings when creating the WebGPU session, identical in both loads **[MEASURED: `R/…-0245-logs.jsonl:L439–L440`, `L530–L531`]**:

- `[W:onnxruntime:, session_state.cc:1598 VerifyEachNodeIsAssignedToAnEp] Some nodes were not assigned to the preferred execution providers which may or may not have an negative impact on performance. e.g. ORT explicitly assigns shape related ops to CPU to improve perf.`
- `[W:onnxruntime:, session_state.cc:1600 VerifyEachNodeIsAssignedToAnEp] Rerunning with verbose output on a non-minimal build will show node assignments.`

The same two warnings appear in desktop Chrome in `R/2026-11-21-desktop-macmini-chrome157-ort-webgpu-int8-ts-ettin-17m.json` → `browserConsole`.

There is also `Script error. @ :0:0` in `lab.html` twice: at 05:45:23.595, after the end of R2, and at 06:00:24.387, during the closing of tabs **[MEASURED: `R/…-0240-logs.jsonl:L3879`, `R/…-0245-logs.jsonl:L2314`]**. Neither of them falls on a step page.

---

## 4. Classification of each failure (question 2)

### 4.1 `RangeError: Out of memory`: the 26 failures

There are 12 `[wasm]` runs and 8 `[webgpu]` runs in rounds 1 and 2, plus 6 attempts in R3.

**Class: a JavaScript exception at ONNX Runtime backend initialization, before any GPU and before the model enters Wasm. It is not the tab dying, nor a WebGPU error, nor a process crash.**

1. **Where the message is assembled.**
   - `tryResolveAndInitializeBackend` captures the exception from `backend.init()` and keeps it as text (`` backendInfo.error = `${e}` `` [`ORT/ort.wasm.mjs:97–98`]).
   - `resolveBackendAndExecutionProviders` throws `` `no available backend found. ERR: ${errors.map((e) => `[${e.name}] ${e.err}`)…}` `` [`ORT/ort.wasm.mjs:128`].
   - So, `[wasm] RangeError: Out of memory` is a `RangeError` coming out of `init("wasm")`, and `[webgpu] …` out of `init("webgpu")`.
   - `init` is `initializeWebAssemblyAndOrtRuntime()` followed by `initializeOrtEp()` [`ORT/ort.webgpu.mjs:4641–4645`].
2. **Which call threw.**
   - The Emscripten factory, in the same synchronous flow, runs in this order:
     - (a) `new WebAssembly.Memory({initial:0,maximum:0,shared:!0})` to obtain the `SharedArrayBuffer` constructor when it does not exist, which is the case on the iPhone without isolation [`ORT/ort-wasm-simd-threaded.mjs:2`; `.asyncify.mjs:2`];
     - (b) `new WebAssembly.Memory({initial:256,maximum:65536,shared:!0})` [`ORT/ort-wasm-simd-threaded.mjs:46`; `.asyncify.mjs:103`];
     - (c) only afterwards, `await wa()` / `await Ea()`, which fetches and compiles the `.wasm` [`ORT/ort-wasm-simd-threaded.mjs:59`; `.asyncify.mjs:118`].
   - **In the 20 runs that failed in rounds 1 and 2, Resource Timing lists the ORT bundle and the `.mjs` glue, but not the `.wasm`. In all successful runs, the `.wasm` appears** **[MEASURED: each `R/2026-11-22-iphone-{0229,0240}-ort-*.json` → `bytes.byCategory.runtime.files`]**.
   - So the exception came from (a) or (b) and not from compilation **[HYPOTHESIS, strong]**. Path (b) is the natural candidate, the 4 GiB reservation; (a), with maximum 0, reserves nothing **[HYPOTHESIS]**.
   - This rules out, among others, the hypothesis of missing executable memory to compile the Wasm: compilation never started.
3. **The model does not take part.**
   - The whole model was already downloaded and stored in a `Uint8Array` when the failure happened: `engineInfo.modelBytes` is filled in on all failures, because `fetchResource` runs before `InferenceSession.create` [`SM/engines/ort.js:25–27`].
   - The point at which model size would matter has its own message, `Can't create a session. failed to allocate a buffer of size ${model.byteLength}.` [`ORT/ort.wasm.mjs:2690–2697`], and **it never appears** **[MEASURED: search in all `R/2026-11-22-iphone-*`]**. The same holds for `failed to allocate`, `bad_alloc` and `GPUOutOfMemoryError`.
   - The sizes that passed and those that failed overlap completely, from 17.2 MB to 68.4 MB. Only the order in the process separates the two groups (section 2).
4. **It is not a lack of physical memory.**
   - In the same process, right after the failures, `@johnhenry` downloaded 67,484,624 B into a `Uint8Array` and sent them to the GPU several times, including over 200 decisions in a row **[MEASURED: R1 lines 12–14 and 17; R2 same]**.
   - A lack of physical memory on iOS usually ends in jetsam, not in `RangeError` **[HYPOTHESIS]**.
5. **The release did not happen while the process lived**, in none of these situations **[MEASURED]**:
   - iframe removal (R1);
   - navigation of the same site, always with `pagehide persisted=false` (R2);
   - new tab via `window.open` with `noopener` (R3, first attempt already fails);
   - reload of the old tab (R3);
   - ~6 minutes in the same process, from 05:51:43 to 05:57:44, with navigations, two new tabs, one reload and ~4.5 min idle between 05:53:02 and 05:57:35;
   - in R1 and R2, ~2 minutes of consecutive steps, including the 70 s of heavy JavaScript from `jh-cpu`.

   Whether it is a JavaScriptCore leak, retention by reference or a collection policy: there is no data.
6. **Most likely mechanism [HYPOTHESIS, source `research/03-modelos-maiores-sem-travas-de-memoria.md:61`, not verified here].**
   - On iOS, JavaScriptCore allows at most 3 Wasm *fast memories* per process, each with 4 GiB + 8 MiB of virtual space.
   - They sit in a 16 GB per-process cage shared with all `ArrayBuffer`s.
   - By the math, 3 × 4.008 GiB = 12.02 GiB. The 4th would require another 4.008 GiB, and at most 3.98 GiB remain in the cage, minus what the other `ArrayBuffer`s occupy.
   - The two readings, “a limit of 3 memories” and “a limit of bytes in the cage”, predict exactly the observed “3 pass, the 4th fails”. **The data do not separate the two** (experiment X1).
   - ONNX Runtime memory is **shared** (`shared:true`) even with 1 thread, because 1.31.1 only ships `*-simd-threaded*` builds **[MEASURED: `ls ORT/`]**. A shared memory cannot move when it grows, so any alternative to *fast memory* would also need to reserve the 4 GiB maximum **[HYPOTHESIS]**.

### 4.2 The two deaths with ONNX Runtime WebGPU (R3)

**Class: death of the entire tab process (WebContent). The cause (memory jetsam, crash of the process itself or an effect of the GPU process) is undetermined.**

Evidence that it was the tab process **[MEASURED]**:

- (a) Both instances stopped emitting in the middle of the work, with no `pagehide` or `visibilitychange` (section 3.1).
- (b) The same URL was requested again 162 ms after the page's last mark, which is the automatic-reload pattern after the web process crash. The new instance starts from `seq` 0 and redoes everything from `0.1s first-pass en-01: session` (requests L36; logs L518–L521).
- (c) The second death had no reload, and the owner reports the screen “a problem repeatedly occurred” **[REPORTED]**.
- (d) Decisions came at a median rate of 39–90 ms per decision, with no slowing trend before the deaths **[MEASURED: differences between `decide` marks in L428–L786]**.
- A correction to `research/03-modelos-maiores-sem-travas-de-memoria.md:59`: here Safari **reloaded once**, not twice. The first load, at 05:46:56.250 (requests L31), was the lab's own navigation.

Evidence that **it was not in loading nor due to size** **[MEASURED]**:

- Both sessions were created: the ORT warnings came at 0.56 s and 0.76 s into the page.
- The first death came after 40 decisions, at `pt-06`. It is the second longest item in the corpus: max. L = 482 tokens, 3 questions, 1,424 tokens in the batch **[MEASURED: `R/…-0245-ort-wasm-8bit-17m-debug.json` → `answers[].tokens`]**.
- The second death came after 128 decisions, at `warm pt-25` (max. L = 112), **after it had already gone through `pt-06` and `pt-27` (523 tokens)**.
- Deaths on different inputs are not a deterministic per-input defect.
- The model was the 23,368,916 B one, a third of the `f32`.

Why the first death came earlier **[HYPOTHESIS]**:

- P3a had already run ONNX Runtime Wasm on the previous page. Since the reservations do not return while the process lives (4.1), the *committed* memory of that instance probably did not return either. With less headroom, the limit arrived at 40 decisions.
- P3b was born clean from the reload and lasted 128.

What **cannot** be stated:

- The lab hook **did not record the adapter or ORT's own device**. In both loads, `seq` goes from 0 to 10, with no gaps, and there are only the probe's two devices (L430–L440 and L521–L531), although ORT calls `navigator.gpu.requestAdapter` [`ORT/ort.webgpu.mjs:3364`] and the glue calls `navigator.gpu.requestAdapter(e)` and `k.requestDevice(a)` [`ORT/ort-wasm-simd-threaded.asyncify.mjs:88`, `:81`].
- Therefore, **the absence of `device.lost` or `uncapturederror` from ORT's device proves nothing: there was no observation** (no data). Why the `navigator.gpu.requestAdapter` wrapper [`SM/lab/hook.js:117`] did not catch those calls was not determined.

Comparison on desktop **[MEASURED]**:

- In Chrome 157 on the Mac mini, the same ORT WebGPU engine did 200 decisions without failure with `fp32` and with `q8emb32-f16` (`R/2026-11-21-desktop-macmini-chrome157-ort-webgpu-{fp32,q8emb32-f16}-ts-ettin-17m-resistencia-200.json`).
- With `int8` and `8bit`, it **hung** on the first pass: `the page did not post a result within 300 s; last stage: first-pass en-02` (`R/2026-11-21-desktop-macmini-chrome157-ort-webgpu-int8-ts-ettin-17m.json` → `fatal.message`).
- ONNX Runtime's WebGPU engine **never completed a run on WebKit in our data**. In the iOS simulator, `requestAdapter` returns `null`: `no available backend found. ERR: [webgpu] Error: Failed to get GPU adapter. …` in `R/2026-11-21-ios-simulador-safari27-ort-webgpu-8bit-ts-ettin-17m-r1.json`.

### 4.3 Benign records

- `device lost: destroyed`: self-inflicted by the probe [`SM/env.js:36`].
- `wake lock: NotAllowedError`: no user touch.
- `Script error. @ :0:0`: outside the steps.

None of them relates to memory **[MEASURED]**.

### 4.4 Gaps that limit every conclusion

1. There is no measurement of iPhone memory (3.1).
2. ORT's WebGPU device was not instrumented (4.2).
3. The iOS jetsam and crash records were not collected (no data). The lab has no access to them.
4. The R3 attempts that failed were overwritten; only `previous` and the logs remain.
5. The crash record was written by hand (operator `writtenBy`).
6. The identity of the processes is inferred.
7. There are other logs outside the repository, `serve.log` and `session.json` in `/Volumes/Ext2TB/tmp/som-webcore/lab/<session>/` on the Mac mini (`.agents/som-webcore-device-lab/SKILL.md`). They were not consulted.

---

## 5. What each engine allocates per session (question 3)

In this bench, **no session is released by the page**:

- `DecisionModel.destroy()` only sets a flag [`SM/polyfill/decision-model.js:196`].
- The engines' `dispose()` (`session.release()` in ORT [`SM/engines/ort.js:57`]; `model.dispose()` and `device.destroy()` in `@johnhenry` [`SM/engines/johnhenry.js:83`]) **is not called by anyone** [`SM/app.js:233`; search for calls to `dispose`].
- Everything lives until the page dies.
- Even with `release()`, ORT offers no API to destroy the Wasm instance. `initialized` never goes back to `false` [`ORT/ort.wasm.mjs:1587–1592`, `1758–1766`]. Only the `env.wasm.proxy` path uses a Worker [`ORT/ort.wasm.mjs:3440`, `3491–3533`], and it is off by default [`ORT/ort.wasm.mjs:3838–3839`].

### 5.1 Allocation table

| Engine | Wasm memories per page | Threads and workers | CPU copies of the weights | GPU | Release |
|---|---|---|---|---|---|
| ORT Wasm (`ORT/ort.wasm.min.mjs` + `ort-wasm-simd-threaded.wasm`, 14,848,852 B; 2,449,236 B in brotli **[MEASURED: `R/…-0229-ort-wasm-int8-17m.json` → `bytes…runtime`]**) | 2: (a) the 0/0 one, shared (without `SharedArrayBuffer`) [`ORT/ort-wasm-simd-threaded.mjs:2`]; (b) initial **256 pages = 16 MiB**, maximum **65,536 pages = 4 GiB**, `shared:true` [`ORT/ort-wasm-simd-threaded.mjs:46`]. It grows by +20% with a cap of +96 MiB beyond the request, up to 4,294,901,760 B. A `grow` failure is caught and becomes a null `malloc` [`ORT/ort-wasm-simd-threaded.mjs:42`] | `numThreads` = 1 [`SM/app.js:13`; `SM/engines/ort.js:23`; **[MEASURED]** `engineInfo.threads`=1]. `hd()` creates `numThreads−1` = 0 workers [`ORT/ort-wasm-simd-threaded.mjs:18`]. Without proxy | (1) `fetch` chunks + (2) concatenated `Uint8Array` [`SM/engines/fetch.js:18–31`] + (3) copy to the Wasm heap [`ORT/ort.wasm.mjs:2690–2697`], released after session creation [`:2856`], but the heap does not shrink + (4) graph initializers inside the Wasm **[HYPOTHESIS]** | none | never, while the page lives; and the reservations do not return while the process lives (4.1) |
| ORT WebGPU (`ort.webgpu.min.mjs` + `ort-wasm-simd-threaded.asyncify.wasm`, 28,747,738 B; 4,315,487 B in brotli **[MEASURED: `R/…-0245-requests.jsonl:L35`]**) | the same 2 [`.asyncify.mjs:2`, `:103`] | the same | (1)+(2)+(3); the nodes that stay on the CPU keep initializers in the heap. The weights go to the GPU via `writeBuffer` from a *subarray* of the Wasm heap [`.asyncify.mjs:103`] | its own device (via `navigator.gpu.requestAdapter` [`ORT/ort.webgpu.mjs:3364`; `.asyncify.mjs:88`]); a read *buffer* created and destroyed on each read [`.asyncify.mjs:120`]. *Buffer* cache size: **no data** | same; the device lives until the page dies |
| `@johnhenry` WebGPU (`JH/backend-webgpu` 0.6.0, `JH/modernbert` 0.3.1) | **0**: no `WebAssembly` in `JH/*` or in `@huggingface/tokenizers` **[MEASURED: `grep -rl WebAssembly` empty]** | 0 workers | (1)+(2) of the whole file [`SM/engines/fetch.js:18–31`]; views without a per-tensor copy [`JH/modernbert/dist/index.js:96`]; all sends in flight at once [`:134`, `:153`, `:376`]; head copies in `Float64Array` [`SM/engines/johnhenry.js:34–42`] | weights via `queue.writeBuffer` [`JH/backend-webgpu/dist/backend.js:250`, `runtime.js:176`] in *buffers* from a per-size-class *pool* [`runtime.js:108–125`]. Idle *pool* of up to **2³⁰ B = 1 GiB** [`backend.js:104`], with a `trim()` [`runtime.js:152`] never called. Device with `requiredLimits` = adapter maximums, that is, 1 GiB here [`device.js:40–60`]; `subgroups` filtered by absence [`device.js:51`; `index.js:46–47`]. On `f16`: sends `f32`, converts on the GPU and returns the `f32` to the *pool* [`modernbert/dist/index.js:112–126`] | only at the end of the page (`destroy()` [`backend.js:238–248`] is not called) |
| `@johnhenry` CPU | 0 | 0 | (1)+(2) + `f32` tensors in JavaScript memory **[HYPOTHESIS]** | none | end of the page |

### 5.2 Estimate of the peak of a page with the 17M

All estimates are **[HYPOTHESIS]**, except the columns marked as measured in other environments.

| Engine · variant | Math (MiB = 2²⁰ B) | Estimate above the browser baseline | Measured in other environments (whole-process peak, with the baseline) |
|---|---|---|---|
| ORT Wasm `fp32` (68,381,159 B ≈ 65.2 MiB) | Transient JS 2 × 65.2 ≈ 130 MiB. Wasm heap ≈ 16 + 65.2 (copy) + ~65 (initializers) + packing and activations → ~150–260 MiB, which **does not shrink**. **Virtual** reservation of 4 GiB | ~0.3–0.45 GB physical, with up to 3 copies of the model at the same time during loading | iOS simulator (Safari 27): **652 and 669 MiB** of WebContent RSS **[MEASURED: `R/2026-11-21-ios-simulador-safari27-ort-wasm-fp32-ts-ettin-17m-r{1,2}.json` → `iosMemory.samples[].rss`]**; Android emulator (Chrome 133): **505 MiB** of PSS **[MEASURED: `R/2026-11-21-emulador-macmini-chrome133-ort-wasm-fp32-ts-ettin-17m-r1.json` → `androidMemory`]** |
| ORT Wasm `int8` / `q8emb32-f16` (17.2 / 23.4 MB) | proportionally smaller | ~0.15–0.3 GB | simulator `int8`: 559 and 530 MiB; emulator `int8` 306 MiB and `q8emb32` 372 MiB **[MEASURED: equivalent files]** |
| ORT WebGPU `q8emb32-f16` (23.4 MB) | JS ≈ 45 MiB; Wasm heap ≈ 16 + 22.3 + initializers of the nodes on the CPU (~60–120 MiB); GPU: weights of 22–60 MiB, depending on how much is dequantized, plus the *buffer* cache | ~0.15–0.3 GB **during loading**; during inference, **no data** | no WebKit completed; on desktop, JS heap +10.38 MiB over 200 decisions **[MEASURED: `R/2026-11-21-desktop-macmini-chrome157-ort-webgpu-q8emb32-f16-ts-ettin-17m-resistencia-200.json` → `memory[]`, 38.64 → 49.02 MiB]** |
| `@johnhenry` WebGPU `f32` (67,484,624 B ≈ 64.4 MiB) | transient JS ≈ 129 MiB; GPU: 64.4 MiB of weights + activations (the dense mask `[3,1,523,523]` in `f32` is ≈ 3.1 MiB) + idle *pool* with what was released (tens of MiB) | ~0.2–0.35 GB | desktop Chrome: JS heap **96.04 → 146.12 MiB, +50.09 MiB over 200 decisions** **[MEASURED: `R/2026-11-21-desktop-macmini-chrome157-jh-webgpu-f32-ts-ettin-17m-resistencia-200.json` → `memory[]`]**; iPhone: 200/200 without failure in both rounds **[MEASURED]** |
| `@johnhenry` CPU `f32` | file + `f32` tensors | ~0.15–0.3 GB | simulator **357 and 464 MiB**; emulator **241 MiB** **[MEASURED: `…jh-cpu-f32-ts-ettin-17m-r*.json`]** |

**Is that close to 1.5–2 GB?** No. No page with the 17M comes close to that by itself.

- The simulator and emulator measurements with the 17M, which include the browser baseline, are between 241 and 710 MiB.
- The 1.5–2 GB come from an external source (`research/03-modelos-maiores-sem-travas-de-memoria.md:59`) **[HYPOTHESIS, not measured here]**. We do not know the model or the RAM of this iPhone, so there is no data on this device's limit.
- The 4 GiB per ORT instance are *virtual*. They exhaust the JavaScriptCore allocator (4.1), but they do not enter jetsam's physical accounting **[HYPOTHESIS]**.
- For jetsam to kill the tab during inference, it would have to grow ~1 GB above those peaks, something like a leak or cache. The weight size of the 17M (23–68 MB) is a small fraction of that.

Caveats: the simulator runs as a macOS process and the emulator is another browser. These are orders of magnitude, not the iPhone measurement. The desktop numbers are only Chrome's JavaScript heap (`performance.memory.usedJSHeapSize` [`SM/app.js:60`]), without the Wasm linear memory or the GPU memory **[HYPOTHESIS about the metric]**.

---

## 6. Conclusion (question 4)

### 6.1 Why the tab died (the two R3 deaths), in order of probability

1. **Overflow of the WebContent process memory limit (jetsam), caused by ONNX Runtime WebGPU during inference [HYPOTHESIS: the most likely, unconfirmed].**
   - In favor:
     - the death came in the middle of the decisions, with no exception and with Safari's pattern (reload, then error screen);
     - the process with leftovers from a previous ORT page died earlier (40 versus 128 decisions);
     - GPU memory counts toward the tab on iOS, per the external source in `research/03-modelos-maiores-sem-travas-de-memoria.md:59`.
   - Missing: any memory measurement and the jetsam record.
2. **Crash not related to memory, in WebKit WebGPU, in the GPU process or in ORT's `asyncify` runtime [HYPOTHESIS].**
   - In favor: ORT's WebGPU engine is unstable with quantized graphs (it hung with `int8` and `8bit` on desktop) and never completed a run on WebKit.
   - Neutral: there is no `device.lost` because ORT's device was not observed.
   - Against a crash of the GPU process alone: the page was reloaded, which is the symptom of a WebContent crash. Whether a GPU crash makes WebKit reload the tab: there is no data.
3. **Wasm virtual reservations [discarded as the cause of the death].**
   - The processes that died had at most 2 ORT instances, below the observed threshold of 3.
   - Processes with 3 exhausted reservations stayed alive for minutes, running `@johnhenry` (R1 and R2) **[MEASURED]**.
   - They explain the `RangeError`, not the deaths.
4. **Model size [discarded as the main cause].**
   - The death came with the 23.37 MB ONNX.
   - The 67.48 MB `f32` ran 8 times, including 2 × 200 decisions, in `@johnhenry`, including in processes with Wasm exhausted **[MEASURED]**.
   - The 17M's weight is ≤ ~5–15% of the cited ceiling **[HYPOTHESIS]**.

### 6.2 Why the `RangeError: Out of memory` came, in order

1. **Per-process limit of 4 GiB Wasm memory reservations in iOS JavaScriptCore.** The reservations do not return while the process lives. It is the only explanation compatible with the 15/26 split (section 2), with the absence of the `.wasm` in the failures and with independence from size **[HYPOTHESIS, strong]**.
2. **Executable memory for the compiled Wasm code [discarded].** Compilation never started.
3. **Physical memory exhausted [unlikely].** Large JS and GPU allocations worked right afterwards, in the same process.

### 6.3 What the data do not decide

- Whether the limit is one of **count** (3 *fast memories*) or of **bytes in the cage** (16 GB).
- Whether a **non-shared** memory or one with a **smaller maximum** would escape the limit.
- Whether the reservations return after collection and after how long (leak or retention).
- Whether the *committed* memory of the old instances stays stuck too, which would weigh on jetsam.
- Jetsam or crash in the two deaths.
- This iPhone's physical limit.
- Whether Safari was closed between rounds.
- What exactly solved it in R3: reopening Safari or closing all the process's tabs.

### 6.4 Corrections suggested to the current narrative (for whoever maintains the documents)

- “**2 or 3 sessions**” (`docs/reports/teste-mobile.md:400`; `.agents/som-webcore-device-lab/SKILL.md`; `research/03-modelos-maiores-sem-travas-de-memoria.md:61`) should become “**the 4th ONNX Runtime initialization in the same process**”. The manual visit to `/` at 05:49:18 ran ONNX Runtime without anyone noticing.
- “**The tab died with a small model (17M, 67.48 MB `f32`)**” is imprecise. The deaths were ONNX Runtime WebGPU with `q8emb32-f16` (23.37 MB). The 67.48 MB `f32`, in `@johnhenry`, never died.
- The comment `Leaving a no-store page frees it.` [`SM/lab/lab.js:144`] is contradicted by R2.
- The heuristic “a new tab every 3 sessions” (PR #23) does not work, because the tab opened by `window.open` with `noopener` shares the process.
- `/` runs ONNX Runtime by default [`SM/serve.mjs:230`; `SM/app.js:10`].
- “Safari reloads the page twice” (`research/03-modelos-maiores-sem-travas-de-memoria.md:59`): here it reloaded **once**.
- “Closing Safari in the app switcher solved it”: the log shows the same instance alive at 06:00:11 and a new instance at 06:00:30. The exact cause of the restart is in section 2.

---

## 7. The cheapest experiments to close each hypothesis (question 5)

Each experiment is a page of a few dozen lines in the current lab, with the hook, the logs and the `requests.jsonl`. Common rules:

- **one new process per variant**: close Safari in the app switcher and check with X1 itself, because a new process gives 3 slots;
- record a **marker before each risky step**, in `localStorage` and with `navigator.sendBeacon('/api/lab/log', …)`;
- on reload, read `performance.getEntriesByType('navigation')[0].type === 'reload'` together with the marker, to know where it died.

### X0. Free and decisive for 6.1: the iPhone's own reports

On the iPhone, open **Settings → Privacy & Security → Analytics & Improvements → Analytics Data** and look for files from **2026-11-22 between 02:46 and 02:48 (local time)**:

- `JetsamEvent-…`: if the largest process is `com.apple.WebKit.WebContent` with a per-process-limit reason, it confirms hypothesis 1. The file also brings the limit in process pages, which is this device's ceiling.
- `com.apple.WebKit.WebContent-…` or `com.apple.WebKit.GPU-…` (`.ips`): crash, hypothesis 2.
- Nothing: the death was not from iOS. Investigate WebKit.

### X1. Wasm memory slot counter: decides 6.2 and “count versus bytes”

```js
// wasm-slots.html?v=ort — one variant per new process
const V = { ort:{initial:256,maximum:65536,shared:true},   // exactly the ORT call
            naoCompart:{initial:256,maximum:65536},        // same, without shared
            max1g:{initial:256,maximum:16384,shared:true}, // maximum of 1 GiB
            minima:{initial:1,maximum:1},                  // 64 KiB
            shim:{initial:0,maximum:0,shared:true} }[v];   // the 0/0 one from the glue
const mem = [];
for (let k = 1; k <= 12; k++) { marcar({v, k}); try { mem.push(new WebAssembly.Memory(V)); log(k, 'ok'); }
                                catch (e) { log(k, String(e)); break; } }
```

- **Reading expected from the hypothesis:**
  - `ort` gives 3 `ok` and, on the 4th, `RangeError: Out of memory`. This reproduces ORT without ORT.
  - If `naoCompart` or `max1g` go past 3, the blockage is in the shared 4 GiB reservation. In that case, a non-shared build (without threads) or one with a smaller maximum would escape.
  - If `minima` also stops at 3, it is **count**. If `max1g` goes past ~12, it is bytes in the cage.
- **Cost:** 1 page and ~1 minute per variant.

### X2. Release and process identity: decides what returns the slots and whether committed memory stays stuck too

- On the same X1 page, after exhausting the slots:
  - release the references and pressure the collector (allocate and discard 64 MiB `ArrayBuffer`s);
  - try again at 1 s, 10 s, 60 s and 300 s;
  - then in each case: navigation on the same site, reload, `window.open` with `noopener`, a new tab with a typed URL, closing all the site's tabs and opening a new one, and killing Safari.
- Use the **count of remaining slots as the process fingerprint**.
- Worker variant: create the memories in a dedicated Worker, terminate it with `terminate()` and try again. It tests whether ORT's `env.wasm.proxy` would be a workaround.
- “Committed” variant: grow each memory to 256 MiB and write to all pages before releasing them; then run X3. If the headroom drops ~768 MiB, the old pages remain in consumption.

### X3. Real tab budget for the GPU, until death, with a marker: decides the device ceiling and whether GPU, Wasm and JS add up in the same limit

```js
const a = await navigator.gpu.requestAdapter();
const d = await a.requestDevice({ requiredLimits: { maxBufferSize: a.limits.maxBufferSize } });
for (let i = 0, total = 0; ; i++) {
  marcar({ passo: i, totalMiB: total >> 20 });        // BEFORE the step
  d.pushErrorScope('out-of-memory');
  const b = d.createBuffer({ size: 64 << 20, usage: GPUBufferUsage.STORAGE, mappedAtCreation: true });
  new Uint8Array(b.getMappedRange()).fill(1); b.unmap(); // commits the pages
  const err = await d.popErrorScope(); if (err) { log('GPUOutOfMemoryError', total); break; }
  total += 64 << 20; await d.queue.onSubmittedWorkDone();
}
```

- The last marker seen after the reload gives the tab's effective budget on this iPhone. It decides between LlamaWeb's 500 MB and the 2,048 MB cited in `research/03-modelos-maiores-sem-travas-de-memoria.md:59`.
- Variants:
  - before the loop, commit 256 MiB in an `ArrayBuffer` and, in another run, 256 MiB in a Wasm memory. If the ceiling drops by the same amount, it is a single accounting;
  - repeat **right after 3 ORT pages**, to measure the headroom they steal.
- It can serve together with X0 (the `JetsamEvent` from that provoked death gives the exact limit).

### X4. GPU ledger and reproduction of ONNX Runtime WebGPU: decides 6.1 without depending on X0

- **Instrumentation:** replace the hook's wrapper with *prototypes*. Wrap `GPU.prototype.requestAdapter`, `GPUAdapter.prototype.requestDevice`, `GPUDevice.prototype.createBuffer` and `GPUBuffer.prototype.destroy`. That way ORT's devices and *buffers* are also seen (today they are not, 4.2), and the live bytes per page can be summed.
- **Per decision:** record `{i, item, L, bytesVivosGPU, criados, destruídos}` in the marker and in the log.
- **Run `ort-webgpu-q8emb32-f16`** under four conditions:
  - (a) new process;
  - (b) right after an ORT Wasm page, to reproduce P3a;
  - (c) with all inputs filled up to L = 512, to remove the shape variation;
  - (d) `fp32`.
- **Reading:** bytes growing until the death point to hypothesis 1, and it is possible to see whether the growth is per shape (cache) or per decision (leak). Stable bytes and death anyway point to hypothesis 2.
- Repeat **`@johnhenry` WebGPU** with the same ledger, as a baseline.

### X5. OPFS *streaming* to the GPU in chunks: decides whether large weights fit without a monolithic copy, and the real throughput

- **Write:** generate a 512 MiB file in OPFS, then a 1 GiB one. In a Worker, with `createSyncAccessHandle`, write in 4 MiB chunks.
  - The availability of `createSyncAccessHandle` in this Safari is no data: the check only tested `createWritable`.
  - The 41.2 GB quota **[MEASURED]** holds the file.
- **Read:** 4 MiB chunks through the synchronous *handle*, transferred to the page with `postMessage(buf, [buf])`, followed by `queue.writeBuffer` in *slabs* of up to 256 MiB or into a *buffer* of up to 1 GiB (`maxBufferSize` **[MEASURED]**), with `await onSubmittedWorkDone()` every 64 MiB and a marker every 64 MiB.
- **Measure:** MB/s of OPFS read, MB/s of `writeBuffer` and end to end, and whether the tab survives.
- **Compare** with the same volume loaded as today: `fetch`, then the whole `Uint8Array` and finally `writeBuffer` [`SM/engines/fetch.js:18–31`]. Per X3, that path should die earlier.
- Variant without a Worker: `file.stream()` on the page.

### X6. Lab hygiene, so the next rounds do not confuse the two failures (cost: hours)

- A neutral page at `/`.
- Count ORT initializations **per process** (with X1 as a probe), not per tab.
- Call `engine.dispose()` at the end of each run.
- Record the X4 ledger on every page.
- Run ONNX Runtime WebGPU **in its own session and first**, in a new process.

| Open hypothesis | Experiment | Cost |
|---|---|---|
| Death by jetsam or by crash | **X0**, then X4 | zero; 1 page |
| Count versus bytes; shared versus non-shared | **X1** | 1 page, ~5 min |
| When and how the slots return; committed pages stuck | **X2** | same page as X1 |
| Physical ceiling of the tab on this iPhone; the GPU counts toward the tab | **X3** (+ X0) | 1 page |
| Whether ORT WebGPU grows during inference | **X4** | hook + 4 runs |
| Feasibility of large weights via *streaming* | **X5** | 1 page + Worker |

---

## 8. How the numbers were extracted (reproducible)

- **Tables 3.2 and 3.3:** a script that walks `R/2026-11-22-iphone-{0229,0240}-lab.json` → `steps[]` and reads each `R/2026-11-22-iphone-<round>-<step>.json`, under the keys `engineInfo`, `config`, `startedAt`, `finishedAt`, `status`, `failures[].error.message` and `latency`.
- **ORT order:** count of the `ort-*` steps in the `lab.json` order. In R3, also the visit to `/`, whose proof is in `R/…-0245-requests.jsonl:L40–L47` and in `R/…-0245-logs.jsonl:L787–L797`.
- **Lifecycle and WebGPU counts:** aggregation of `kind` and `text` in the three `R/…-logs.jsonl`.
- **Decisions before each death:** `kind="trace"` lines ending in `decide` between L428–L518 (40) and L519–L786 (128) of `R/…-0245-logs.jsonl`.
- **Input lengths:** `answers[].tokens[*].ids` in `R/2026-11-22-iphone-0245-ort-wasm-8bit-17m-debug.json`.
- **Simulator and emulator peaks:** maximum of `iosMemory.samples[].rss` (processes `WebContent#*`) and of `androidMemory.samples[].pss` (process `sandboxed_process*`).
- **Code facts:** read in the cited files. The line numbers of the minified ORT glue (`ORT/ort-wasm-simd-threaded*.mjs`) were calculated from the offset of the excerpt in the file.
- **What was not done:** nothing was run on the iPhone or on the Mac, and no repository file was changed.
