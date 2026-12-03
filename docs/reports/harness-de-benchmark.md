# Benchmark harness (`P-11`)

Activity `P-11` of the [roadmap](../../ROADMAP.md#m1): a protocol, a measurement page and a report schema for any engine behind the Decisions API, with memory and safeguards. Measured between 2026-11-30 and 2026-12-01 on this machine ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Labels as in the [methodology](../METHODOLOGY.md#rotulos). How to run it: [`bench/harness/README.md`](../../bench/harness/README.md).

## 1. What was done

| Piece | Where | What it does |
|---|---|---|
| measurement page | [`bench/harness/`](../../bench/harness/) | only the Decisions API; cold start, first pass, warm latency (N = 200), worst frame and long tasks, bytes of the page **and of the engine worker**, memory, consecutive sessions until the first failure (with a time limit per session: a hang becomes a failure, with the step where it stopped) and consecutive pages in the same tab |
| schema and validation | [`bench/schema/report.schema.json`](../../bench/schema/report.schema.json), [`convert.mjs`](../../bench/schema/convert.mjs), [`scripts/validate-reports.mjs`](../../scripts/validate-reports.mjs) | `npm run validate:reports` (also in CI) checks the harness reports and, through the converter, the 128 of the milestone T test page |
| emulated iPhone profile | [`bench/harness/profiles/iphone.json`](../../bench/harness/profiles/iphone.json), made by [`make-iphone.mjs`](../../bench/harness/profiles/make-iphone.mjs) from the lab measurements | the versioned data that [ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md) asked for: resources and limits of the iPhone adapter, the engine's device request (defaults only) and the tab's GPU cap (the smallest of the ramps: 1,664 MiB out of 1,728, 1,728, 1,792 and 1,664); `?profile=iphone` in the harness and in the `K-03`/`K-04` memory bench (`engine-bench.js`) |
| runners | `run-desktop.mjs`, `run-android.mjs`, [`lab/run-lab-android.mjs`](../../bench/spike-mobile/lab/run-lab-android.mjs) | on Windows, memory of each browser process: *working set*, private bytes and dedicated and shared GPU memory (*GPU Process Memory* counters); on Android, PSS also after the click, the click on the right tab (a kept profile restores old tabs) and the notification permission granted beforehand (the first-use screen covered the page); the whole lab in the emulator |
| lab | `lab/lab.js` (profile `harness`), `lab/analyze.py` | the same page as a lab stage; the analysis counts the harness reports in the criteria |
| library diagnostics | `packages/core` | outside the Decisions API: where the engine runs, the band loaded, live GPU bytes, what the worker fetched, reads resumed from storage; *User Timing* marks at each load stage (`som:load:*`) |

## 2. The criteria

| Criterion | Result | Evidence |
|---|---|---|
| cold start | first visit (22.35 MB download with a gesture) to the first decision: **2.6 s** (Intel UHD and RTX 4070) and **3.2 to 3.4 s** (emulator); with the model saved: **0.75 to 0.80 s** (Intel), **0.67 to 0.69 s** (RTX), **1.9 to 2.3 s** (emulator) — the first `create()` takes 89 to 122 ms on the computer | section 3 **[MEASURED]** |
| warm latency, N ≥ 200 | p50 / p95 / p99 of **15.3–16.2 / 58.8–60.0 / 78.4–82.2 ms** (Intel UHD) and **6.8–7.0 / 9.0–9.7 / 10.0–11.0 ms** (RTX 4070) | section 3 **[MEASURED]** |
| bundle size | **79.0 kB** of code over the network (brotli: library, engine, tokenizer and adapter); whole first visit **22.35 MB** | Resource Timing of the page and of the worker **[MEASURED]** |
| worst frame | **4.4 to 12.2 ms** with the library on the computer (the engine in the worker; 240 Hz screen) and 33.4 to 50.0 ms in the emulator, no long tasks; with ONNX Runtime Wasm on the page itself, **2,033 ms** and 200 long tasks in the emulator | section 3 **[MEASURED]** |
| memory | JS heap up to **2.7 MB**; engine GPU **28.0 MB** after `create()`, **33.6 MB** after the decisions (the arena grew), **0** after `destroy()`; Chrome GPU process with 140–159 MiB dedicated (RTX) or 155–174 MiB shared (Intel); summed PSS of the Chromium processes in the emulator of **473 to 490 MiB** (515 MiB in the lab stage, 660 MiB with ONNX Runtime Wasm) | section 3 **[MEASURED]** |
| consecutive sessions until the first failure | **20 out of 20** in all final runs (`create()` → 5 decisions → `destroy()`, reloading the model from storage): 118–122 ms each (RTX), 322–804 ms (Intel), ~0.72 s (emulator) | section 3 **[MEASURED]**; section 4 tells of the failure this measurement found |
| p50 CV ≤ 10% across runs | **meets it** on the computer: **1.0%** (RTX, 4 runs), **1.9%** (Intel, the 5 after the first one of a new profile; with it, 9.5% in 7). **Does not meet it in the emulator** (21% in the 4 final ones; from 11% to 26% in all the day's series): the latency there is not good for comparing p50 (section 5) | section 3 **[MEASURED]** |
| reports validate against the schema | all of `bench/results/` (the harness ones and the converted ones) | `npm run validate:reports`, also in CI **[MEASURED]** |
| runs through the lab unchanged | the harness page, unchanged, as stages of the lab's `harness` profile, in the emulator, with the library and with ONNX Runtime Wasm; the lab analysis counts both | section 3, session `2026-11-30-emulador-2130` **[MEASURED]** |

## 3. The numbers on this machine

Chrome Canary 160 on Windows, own profile, without the API flag; the engine in the worker; 66 items from the milestone T corpus in rotation; the bench server with brotli. Columns: availability at the start; navigation to the first decision; first `create()`; warm latency p50 / p95 / p99; worst frame · long tasks; consecutive sessions · time of each one; engine GPU after `create()` → after the decisions → at the end; max JS heap; code · first visit over the network; process memory.

**Intel UHD (Xe, `gen-12lp`), D3D12** **[MEASURED]**:

| Run | Start | 1st decision | 1st `create()` | Warm | Frame | Sessions | Engine GPU | Heap | Network | Processes |
|---|---|---|---|---|---|---|---|---|---|---|
| [`primeira-visita`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-primeira-visita.json) | downloadable | 2568 ms | 248 ms | 15.3 / 58.8 / 78.4 ms | 5.1 ms · 0 | 20/20 · 322 ms | 28.0 → 33.6 → 0.0 MB | 2.7 MB | 79.0 kB · 22.35 MB | GPU proc. private 311 MiB, GPU shared 155 MiB; renderer private 375 MiB |
| [`1`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-1.json) | available | 1516 ms | 121 ms | 20.0 / 67.0 / 88.5 ms | 8.4 ms · 0 | 20/20 · 804 ms | 28.0 → 33.6 → 0.0 MB | 2.5 MB | 79.0 kB | GPU proc. private 352 MiB, GPU shared 174 MiB; renderer private 242 MiB |
| [`2`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-2.json) | available | 802 ms | 121 ms | 15.3 / 59.6 / 80.5 ms | 6.6 ms · 0 | 20/20 · 436 ms | 28.0 → 33.6 → 0.0 MB | 2.5 MB | 79.0 kB | GPU proc. private 338 MiB, GPU shared 169 MiB; renderer private 180 MiB |
| [`3`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-3.json) | available | 769 ms | 122 ms | 15.9 / 60.0 / 79.3 ms | 4.6 ms · 0 | 20/20 · 414 ms | 28.0 → 33.6 → 0.0 MB | 2.5 MB | 79.0 kB | GPU proc. private 359 MiB, GPU shared 170 MiB; renderer private 262 MiB |
| [`4`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-4.json) | available | 794 ms | 122 ms | 15.9 / 59.7 / 82.2 ms | 4.5 ms · 0 | 20/20 · 340 ms | 28.0 → 33.6 → 0.0 MB | 2.5 MB | 79.0 kB | GPU proc. private 345 MiB, GPU shared 170 MiB; renderer private 247 MiB |
| [`5`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-5.json) | available | 748 ms | 117 ms | 16.1 / 59.3 / 80.5 ms | 6.6 ms · 0 | 20/20 · 380 ms | 28.0 → 33.6 → 0.0 MB | 2.5 MB | 79.0 kB | GPU proc. private 337 MiB, GPU shared 170 MiB; renderer private 226 MiB |
| [`6`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-6.json) | available | 771 ms | 119 ms | 15.5 / 58.8 / 79.1 ms | 12.2 ms · 0 | 20/20 · 405 ms | 28.0 → 33.6 → 0.0 MB | 2.5 MB | 79.0 kB | GPU proc. private 357 MiB, GPU shared 173 MiB; renderer private 210 MiB |

Run `1`, the first after the profile was created, came out 30% slower and with sessions twice as slow: the browser was still doing the background work of a new profile. The next five came out between 15.3 and 16.2 ms (CV of 1.9%). Under the emulated iPhone profile (`profile=iphone`), the engine's GPU peak was 33.6 MB against the 1,664 MiB cap ([`…-perfil-iphone`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-perfil-iphone.json)).

**NVIDIA RTX 4070 Laptop (`lovelace`), D3D12** — Chrome uses the GPU that Windows gives the executable; for Canary, the per-app GPU preference in Windows was set to "high performance" during these measurements **[MEASURED]**:

| Run | Start | 1st decision | 1st `create()` | Warm | Frame | Sessions | Engine GPU | Heap | Network | Processes |
|---|---|---|---|---|---|---|---|---|---|---|
| [`primeira-visita`](../../bench/results/2026-11-30-harness-chrome-canary-rtx4070-core-som-primeira-visita.json) | downloadable | 2652 ms | 226 ms | 6.9 / 9.3 / 10.5 ms | 4.4 ms · 0 | 20/20 · 120 ms | 28.0 → 33.6 → 0.0 MB | 2.2 MB | 79.0 kB · 22.35 MB | GPU proc. private 629 MiB, dedicated 142 MiB, shared 90 MiB; renderer private 361 MiB |
| [`1`](../../bench/results/2026-11-30-harness-chrome-canary-rtx4070-core-som-1.json) | available | 1236 ms | 92 ms | 7.0 / 9.0 / 10.1 ms | 4.7 ms · 0 | 20/20 · 120 ms | 28.0 → 33.6 → 0.0 MB | 2.5 MB | 79.0 kB | GPU proc. private 700 MiB, dedicated 159 MiB, shared 90 MiB; renderer private 318 MiB |
| [`2`](../../bench/results/2026-11-30-harness-chrome-canary-rtx4070-core-som-2.json) | available | 672 ms | 89 ms | 6.9 / 9.1 / 10.0 ms | 7.0 ms · 0 | 20/20 · 118 ms | 28.0 → 33.6 → 0.0 MB | 2.5 MB | 79.0 kB | GPU proc. private 634 MiB, dedicated 140 MiB, shared 89 MiB; renderer private 271 MiB |
| [`3`](../../bench/results/2026-11-30-harness-chrome-canary-rtx4070-core-som-3.json) | available | 692 ms | 99 ms | 6.8 / 9.7 / 11.0 ms | 5.8 ms · 0 | 20/20 · 119 ms | 28.0 → 33.6 → 0.0 MB | 2.5 MB | 79.0 kB | GPU proc. private 609 MiB, dedicated 146 MiB, shared 90 MiB; renderer private 215 MiB |

**Chromium 160 in the Android emulator (Vulkan through the RTX 4070)** **[MEASURED]**:

| Run | Start | 1st decision | 1st `create()` | Warm | Frame | Sessions | Engine GPU | Heap | Network | Processes |
|---|---|---|---|---|---|---|---|---|---|---|
| [`primeira-visita`](../../bench/results/2026-11-30-harness-emulador-chromium160-core-som-primeira-visita.json) | downloadable | 3389 ms | 1755 ms | 33.6 / 54.9 / 64.7 ms | 50.0 ms · 0 | 20/20 · 719 ms | 28.0 → 33.6 → 0.0 MB | 2.5 MB | 79.0 kB · 22.35 MB | Chromium PSS 484 MiB |
| [`1`](../../bench/results/2026-11-30-harness-emulador-chromium160-core-som-1.json) | available | 2020 ms | 807 ms | 18.5 / 46.9 / 50.8 ms | 33.4 ms · 0 | 20/20 · 748 ms | 28.0 → 33.6 → 0.0 MB | 2.5 MB | 79.0 kB | PSS 478 MiB |
| [`2`](../../bench/results/2026-11-30-harness-emulador-chromium160-core-som-2.json) | available | 1999 ms | 660 ms | 28.4 / 48.6 / 53.1 ms | 33.4 ms · 0 | 20/20 · 700 ms | 28.0 → 33.6 → 0.0 MB | 2.4 MB | 79.0 kB | PSS 490 MiB |
| [`3`](../../bench/results/2026-11-30-harness-emulador-chromium160-core-som-3.json) | available | 2266 ms | 602 ms | 23.1 / 46.9 / 49.4 ms | 33.4 ms · 0 | 20/20 · 664 ms | 28.0 → 33.6 → 0.0 MB | 2.4 MB | 79.0 kB | PSS 473 MiB |
| [`4`](../../bench/results/2026-11-30-harness-emulador-chromium160-core-som-4.json) | available | 1905 ms | 667 ms | 16.0 / 38.0 / 46.5 ms | 33.4 ms · 0 | 20/20 · 656 ms | 28.0 → 33.6 → 0.0 MB | 2.4 MB | 79.0 kB | PSS 473 MiB |

The p50 of the four runs with the kept profile ranges from 16.0 to 28.4 ms (CV of 21%); the p95 from 38.0 to 48.6 ms. The worst frame of 33.4 ms is two 60 Hz frames of the emulator.

**Device lab in the emulator** (session `2026-11-30-emulador-2130`, profile `harness`, browser data cleared beforehand, the gesture given by the runner) **[MEASURED]** — the harness page with no change at all, as a lab stage, with the ledgers and markers of `lab/hook.js`; [session report](../../bench/results/2026-11-30-emulador-2130-relatorio.md), made by `analyze.py`:

| Stage | Against the reference | First visit | Warm p50 / p95 / p99 | Worst frame · long tasks | Sessions | Max PSS at the stage |
|---|---|---|---|---|---|---|
| [`harness-core-som`](../../bench/results/2026-11-30-emulador-2130-harness-core-som.json) | Δp 5.2e-3, top-1 155/156 — meets the 8-bit tolerance | 22.35 MB | 42.4 / 52.6 / 65.2 ms | 50.0 ms · 0 | 20/20 | 515 MiB |
| [`harness-ort-wasm-q8emb32-f16-17m`](../../bench/results/2026-11-30-emulador-2130-harness-ort-wasm-q8emb32-f16-17m.json) | Δp 8.9e-3, top-1 155/156 — passes | 26.35 MB | 140.7 / 1,108.2 / 1,834.8 ms | 2,033 ms · 200 | 20/20 | 660 MiB |

The PSS per stage comes from [`…-2130-android.json`](../../bench/results/2026-11-30-emulador-2130-android.json).

## 4. A failure the harness found: the storage read that stopped

In the emulator, on the first visit, the second of the consecutive sessions would not finish: `create()` waited forever. With each session's stage in the report and the load *User Timing* marks, the place showed up: on the third read of the saved weights, the Cache Storage flow delivered 6 MiB and stopped — the next read, in BYOB mode, never came back. The GPU device was healthy (queue, error scopes and `mapAsync` answered over the debug protocol), and a fresh read of the same entry, opened at that moment, went to the end.

| Configuration (first visit in the emulator) | Result | File |
|---|---|---|
| BYOB read of the stored body (the engine as it was) | session 2 stuck in `create()`, 3 out of 3 times; also with the warm GPU shader cache | [`…-download-cache-gpu-quente`](../../bench/results/2026-11-30-harness-emulador-chromium160-core-som-download-cache-gpu-quente.json), [`…-experimento-byob`](../../bench/results/2026-11-30-harness-emulador-experimento-byob.json) |
| ordinary read (not BYOB), with resumption | 20 out of 20, **0** stalls, 2 out of 2 times | [`…-experimento-sem-cancelar`](../../bench/results/2026-11-30-harness-emulador-experimento-sem-cancelar.json), [`…-primeira-visita`](../../bench/results/2026-11-30-harness-emulador-chromium160-core-som-primeira-visita.json) |
| the model already saved before the page (BYOB) | 20 out of 20 | [`…-diag`](../../bench/results/2026-11-30-harness-emulador-chromium160-core-som-diag.json) |

The measured trigger is the BYOB read of a Cache Storage body in a context that has just written the entry, in Chromium 160 for Android **[MEASURED]**; in Chrome on Windows the first visit passed before and after the fix (the earlier file was rewritten by the final run); the cause inside the browser was not isolated **[HYPOTHESIS: the link between the BYOB reader and the blob's *data pipe*]**. The fix, in the library ([`store.js`](../../packages/core/src/store.js)): stored files are read with an ordinary reader, through `resumableBody`, which, if no byte arrives within 10 s, opens the entry again and continues from the same byte (up to 3 times; after that, `TimeoutError` — never an endless wait); the body that `has()` does not read is canceled right away. Five tests cover the resumption ([`store.test.js`](../../packages/core/test/store.test.js)); one of them found an ordering bug in the first version. Reporting to Chromium is up to the owner (talking outside the repository, [ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)).

## 5. What the protocol pins down

- **One decision per task.** The loop returns to the event loop between two decisions (`scheduler.yield()`), like an application that decides in response to events. Without that, an engine whose `decide()` ends in microtasks (ONNX Runtime Wasm on the page) ran the whole loop as a single task, no frame was drawn, and the worst frame came out 0.
- **The worst frame** is the longest interval without a `requestAnimationFrame` *callback* while deciding — from the start to the first frame, between frames, and from the last one to the end; pending long tasks are read before the observer is turned off.
- **Profile already used.** The warm numbers come from a profile that has already done the first visit; the first run after creating the profile appears in the report and stays out of the CV (Intel: 20.0 ms against 15.3–16.2 ms for the next five).
- **The emulator does not compare p50.** In the emulator, the latency per decision ranges from 5 to more than 50 ms and p50 varies from 16 to 42 ms across runs, with and without the frame loop (CV of 11% to 26% in the day's series), while the same engine on the same RTX 4070, through Chrome on Windows, varies 1% — the variation comes from the virtualized GPU path **[HYPOTHESIS: strong]**. In the emulator what counts is working, the safeguards, the bytes, the memory and the order of magnitude (the library and ONNX Runtime Wasm, on the same protocol, are 3 and 21 times apart in the lab's p50 and p95); latency only with many runs and the median.
- **Gesture.** With the model still downloading, the page posts a partial report and waits for the click on `#go`; the runners click through the debug protocol, and in the lab the owner taps.

## 6. What is left for later

- The ONNX Runtime Web baseline on this protocol and the comparison: `P-12` and `P-14`.
- A real iPhone and Android with a phone GPU: **not measured** ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)); the emulated profile counts as a cap, not as a measurement.
- The Canary GPU preference on Windows returns to the default when the `P-14` measurements are over.
