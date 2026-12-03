# The `DecisionModel` on top of the engine (`K-05`)

Activity `K-05` of the [roadmap](../../ROADMAP.md#m1): the Decisions API surface, with Chrome's behavior ([RFC-0001](../rfcs/0001-decision-contract.md)), on top of the decision engine ([K-02](motor-de-decisao.md), [K-03 and K-04](memoria-do-motor.md)). Measured on 2026-11-30, on this machine ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Labels as in the [methodology](../METHODOLOGY.md#rotulos).

## 1. What was done

| Piece | Where | What it does |
|---|---|---|
| engine backend | [`packages/core/src/engine-backend.js`](../../packages/core/src/engine-backend.js) | the RFC-0001 `DecisionBackend` (§2.6): `availability()` in four states, load with progress to the `monitor`, one host per page |
| engine host | [`packages/core/src/engine-host.js`](../../packages/core/src/engine-host.js) | one GPU device and at most one model per band; it compiles the questions in `create()` (plain data, which the session keeps and which survive an idle unload) and decides |
| worker | [`packages/core/src/worker.js`](../../packages/core/src/worker.js) | the host behind messages, in a *module worker*, where the browser exposes WebGPU to workers; it receives the modules by URL (*import maps* do not apply in workers); without WebGPU in the worker, the engine runs on the page |
| runtime catalog | [`packages/core/src/catalog.js`](../../packages/core/src/catalog.js), [`scripts/runtime-catalog.mjs`](../../scripts/runtime-catalog.mjs) | URL, size, and SHA-256 of each file, license, and languages; `preference` chooses the band within the license policy and the download budget (RFC-0001 §2.4) |
| local storage | [`packages/core/src/store.js`](../../packages/core/src/store.js) | Cache Storage: the download goes straight to disk, with progress; small files are verified by SHA-256 when read and the weights block by block against the manifest (K-03); a file that does not match is discarded. OPFS, resume, and quota are left for `A-02` |

The exported `DecisionModel` is still **the native one when it exists** (`getNativeDecisionModel`, `native.test.js` test); only without it does the library's come in.

## 2. The same API, the same behavior

The conformance page (`bench/spike-mobile/surface.html`), **unchanged**, over the whole library (`?engine=core-som`: `@som-web/core` on top of the engine, with the local catalog), compared by `compare_surface.py` with the native capture from Chrome Canary 160 **[MEASURED]**:

| Browser | Validation | Session with gesture | Data |
|---|---|---|---|
| Chrome Canary 160.0.8174.2, Windows (D3D12, Intel UHD), new profile, without the API flag | 72 compared, **0 differences** | `create()`, `decide()`, empty input, aborted signal, `destroy()`, and `decide()` after `destroy()` equal to the native session; same order and same member types; `monitor` from 0 to 1 | [`2026-11-30-surface-acer-core-som-canary-160.json`](../../bench/results/2026-11-30-surface-acer-core-som-canary-160.json) |
| Chromium 160.0.8195.0 on the Android emulator (Vulkan through the RTX 4070) | 72 compared, **0 differences** | equal to the native one | [`2026-11-30-surface-emulador-chromium160-core-som.json`](../../bench/results/2026-11-30-surface-emulador-chromium160-core-som.json) |

On Android, Chrome always answers `"unavailable"` to the native Decisions API **[REPORTED: the specification, §5]**; the library gives the same code the `DecisionModel` that the phone does not have.

## 3. The milestone T test page, over the library

The test page (`index.html?engine=core-som`), without changing a single call, on the 66 questions of the milestone T corpus, with the model already in local storage (`availability()` → `"available"`, `create()` without a gesture, as in Chrome after the download) **[MEASURED]**:

| Browser | Where the engine ran | First `create()` | Warm latency (200 decisions) | Data |
|---|---|---:|---|---|
| Chrome Canary 160, Windows, Intel UHD | **worker** | 113 ms | p50 15.1 ms · p95 59.1 ms · p99 80.9 ms | [`2026-11-30-acer-chrome-canary-core-som-q8f16.json`](../../bench/results/2026-11-30-acer-chrome-canary-core-som-q8f16.json) |
| Chromium 160 on the Android emulator | **worker** | 681 ms | p50 16.1 ms · p95 37.7 ms · p99 47.9 ms | [`2026-11-30-emulador-chromium160-core-som-q8f16.json`](../../bench/results/2026-11-30-emulador-chromium160-core-som-q8f16.json) |

The latency is **indicative**: computer GPUs (the emulator uses the RTX 4070) and one decision of up to three questions at a time; the measurement that counts for `G1` is the one from `P-14`, against the baseline. The first version of this page showed a p95 of 214 ms on Chrome: the 320 to 520-token items weighed on attention, which led to the kernel rewrite recorded in the [K-02 report, section 4](motor-de-decisao.md#4-the-kernels-the-per-kernel-profile-and-what-changed).

## 4. Memory: one model for all sessions

The whole flow in Node, with Dawn and a ledger over the GPU buffers of the device that the library creates (`packages/core/test/library.webgpu.js`, `q8f16` artifact served by a fake network from the local cache) **[MEASURED]**:

- **50 `create()` of the same schema: 28,006,544 B of live GPU — the same as after the first one.** Memory does not grow with the number of sessions.
- 120 decisions through the `DecisionModel`, one golden-corpus question per session (`create()` → `decide()` → `destroy()`): max. |Δp| of **5.2e-3** against the oracle (budget of the standard artifact: 0.03), and the GPU bytes stayed the same.
- After the last `destroy()`: **0 B** of live GPU; a following `create()` loads the model again.

## 5. A defect that integrity caught

On the first run in Chrome, `create()` failed with `IntegrityError`: block 0 of the weights had 105 bytes. The storage's "complete model" marker used a URL fragment (`…safetensors#complete-…`), and Cache Storage **ignores the fragment** when comparing URLs: the marker overwrote the weights. The SHA-256 check refused the data before any byte reached the GPU. The marker became a query parameter.

## 6. What is left for later

- OPFS, resumable download by `Range`, quota, and removal by Safari after 7 days without interaction: `A-02`.
- Queue, cancellation during the decision, and recovery from `device.lost` with cache reload: `A-01` and `A-04`.
- The surface exposed to workers of the application itself (Chrome has it behind another flag): with no capture of ours, it stays as in the specification.
- Real iPhone: not measured (ADR 0007).
