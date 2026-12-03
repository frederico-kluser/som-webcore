# The lifecycle in the worker (`A-01`)

Activity `A-01` of the [roadmap](../../ROADMAP.md#m2): queue, cancellation by `signal`, `destroy()`, and idle unload, as in Chrome, with the engine in the worker. Measured on 2026-12-01 on this machine ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Labels as in the [methodology](../METHODOLOGY.md#rotulos).

## 1. What already existed and what changed

K-05 delivered the RFC-0001 lifecycle (§3) in `packages/core/src/decision-model.js`: one model per page and band, shared by the sessions; one queue per model; `destroy()` that releases the session and, with the last one, the model; idle unload (`idleUnloadMs`) and unload on `pagehide`; the model comes back from local storage on the next decision. `A-01` did not change that code: it proved the missing criteria and added memory snapshots every N decisions to the harness (`snapshotEvery`).

The `AbortSignal` does not cross into the worker; cancellation is decided on the page: a decision cancelled while waiting in the queue never reaches the model, and one cancelled while running is rejected with `AbortError` as soon as it returns — the GPU work in progress (milliseconds) finishes and the result is discarded.

## 2. The criteria

| Criterion | Result | Evidence |
|---|---|---|
| 10,000 decisions without memory growth (JS heap and GPU bytes) | **meets** | Chrome Canary 160, Intel UHD: engine GPU bytes **33,644,688** constant from decision 1,000 to 10,000, 26 buffers and 128 bind groups the whole time; JS heap oscillating between 1.9 and 3.2 MiB with no trend ([`…-chrome-canary-10000-decisoes`](../../bench/results/2026-12-01-a01-chrome-canary-10000-decisoes.json)). On the Android emulator's Chromium: the same bytes, buffers, and bind groups; heap between 2.2 and 3.8 MiB, ending at 2.3 ([`…-emulador-chromium160-10000-decisoes`](../../bench/results/2026-12-01-a01-emulador-chromium160-10000-decisoes.json)). On Node, with forced collection, the library heap grew by less than 1 MiB over 10,000 decisions (`lifecycle.test.js`) **[MEASURED]** |
| cancelling releases the resources | **meets** | tests in `packages/core/test/lifecycle.test.js`: cancelled in the queue, never runs; cancelled while running, rejects and the model remains usable; at the end, unloads = loads and nothing in flight **[MEASURED]** |
| no long task (> 50 ms) on the main thread attributable to the library | **meets** | 0 long tasks across the 10,000 decisions, in both environments (`PerformanceObserver("longtask")`) **[MEASURED]** |
| no name outside the Decisions API on the surface | **meets** | `conformance.test.js`: the interface object and the prototype equal to Chrome's; the diagnostics stay in the backend, outside the `DecisionModel` **[MEASURED]** |

Latency did not drift: on Canary, p50 from 15.0 to 15.1 ms and p95 from 58.1 to 58.6 ms in each block of 2,000 decisions **[MEASURED]**.

## 3. What was seen and is not the library

- **A 664 ms frame** between 41,494 on Canary (p99 of 4.4 ms), with no long task on the page: a hiccup of the compositor or the system, not of the page's JavaScript **[HYPOTHESIS]**.
- **Chromium's PSS on the emulator** rose from 385 to 434 MiB in the first minutes and stayed at 432 to 434 MiB in the last 40 s of decisions; the library's heap, buffers, and GPU bytes stayed constant. It is memory of the browser processes (GPU and code caches, for example) **[HYPOTHESIS]**; `A-04` and `A-05` follow up on real devices.

## 4. What is left for later

- `device.lost` and out of memory during the session: `A-04`.
- Production storage (OPFS, resume, quota): `A-02`.
