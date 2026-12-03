# Engine memory: loading without double residency and a session without leaks (`K-03`, `K-04`)

Activities `K-03` and `K-04` of the [roadmap](../../ROADMAP.md#m1), on the engine of [K-02](motor-de-decisao.md) ([ADR 0008](../adr/0008-k-02-motor-de-decisao.md)). Model `TS-Ettin-17M`, standard artifact `q8f16` (21,789,172 B, manifest with SHA-256 per 4 MiB block). Measured on 2026-11-30, on this machine ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Labels as in the [methodology](../METHODOLOGY.md#rotulos).

## 1. What the engine does

- **Load** (`src/blocks.js`, `src/integrity.js`, `src/webgpu/encoder.js`): the file enters a single reused 4 MiB block — through a BYOB reader when the source is a `fetch().body`, so that the browser writes straight into the block and no chunk becomes garbage —; each block is verified by SHA-256 against the manifest **before** reaching the GPU; each tensor chunk goes from the block to its buffer in writes of up to 1 MiB, with a wait for the queue every 64 MiB. A block that does not verify aborts the load and frees all buffers.
- **Session** (`src/webgpu/encoder.js`): static plan — pipelines and bind groups created once; per sequence, one uniform write, the IDs, the positions and one command buffer, with at most two in flight; returns only `K × H` floats; `destroy()` destroys every buffer; internal statistics (`stats`: live bytes, buffers and bind groups created) for the tests.
- The Chrome-style lifecycle — one model per page, shared by the sessions, unloaded on the last session, on idleness and on `pagehide` — belongs to `@som-web/core` ([RFC-0001, §2.3](../rfcs/0001-decision-contract.md)); `K-05` connects it to this engine.

## 2. Load (`K-03`)

| Environment | Loads | Time per load | JS peak above the baseline | GPU live after `destroy()` | Failures | Data |
|---|---:|---:|---:|---:|---|---|
| Node 22, Dawn over D3D12 (RTX 4070), file via `FileHandle.read` | 10 | 159–182 ms | **9.23 MiB** (V8 heap + `ArrayBuffer`) | 0 B in all 10 | none | `bench/results/2026-11-30-k03-k04-memoria-dawn-d3d12-rtx4070.json` |
| Chrome Canary 160 (D3D12, Intel UHD), emulated iPhone profile, `fetch().body` | 30 (10 × 3 pages in the same tab) | 54–132 ms | **≤ 9.69 MiB** (`usedJSHeapSize`, precise memory) | 0 B in all 30 | none | `bench/results/2026-11-30-k03-k04-chrome-canary-d3d12-iphone-emulado-pagina-{1,2,3}.json` |
| Chromium 160 in the Android emulator (Vulkan through the RTX 4070), emulated iPhone profile | 30 (10 × 3 pages) | 499–872 ms | **≤ 9.36 MiB** | 0 B in all 30 | none | `bench/results/2026-11-30-k03-k04-emulador-chromium160-vulkan-iphone-emulado-pagina-{1,2,3}.json` |

All **[MEASURED]**. The `K-03` budget is 2 blocks + 16 MiB = **24 MiB** **[TARGET]**: it meets it in all three. In Node, after 10 loads the settled memory (two collections) ended at **−0.27 MiB** from the start: nothing retained.

**The first measurement failed, and the report keeps it.** With the first version of the loader, Node measured 34.4 MiB peak and **12.7 MiB retained** after 10 loads **[MEASURED]**. Two causes, both fixed: the stream chunks were new objects on every read (garbage that accumulates until collection), and each encoder's `device.lost.then(...)` kept it alive together with the loader scope (the 1 MiB work block and the head tensors, ~1.27 MiB per load). Today: read into a single block, allocator in its own scope and device loss watched once per device.

**Integrity** **[MEASURED: tests]**: one swapped byte at the end of the file aborts the load with `IntegrityError` and leaves 0 B of GPU live; a short file or one with extra bytes does too (`test/integrity.test.js`, `test/encoder.webgpu.js`). **Bit-for-bit identical tensors**: the weight buffers, read back from the GPU, are equal to the file bytes in the three weight variants (`test/encoder.webgpu.js`, small random model).

## 3. Session (`K-04`)

| Environment | Decisions | Settled memory | GPU bytes | Buffers / bind groups created after warm-up | GPU live after `destroy()` | Data |
|---|---:|---:|---:|---:|---:|---|
| Node 22, Dawn D3D12 (RTX 4070) | 1,000 | **±0.021 MiB** (V8 heap + `ArrayBuffer`) | 28,006,544 B, constant | 17 → 17 / 64 → 64 | 0 B | `…-memoria-dawn-d3d12-rtx4070.json` |
| Chrome Canary 160, iPhone profile | 3 pages × 5 cycles × 1,000 | **≤ 0.044 MiB** (`usedJSHeapSize` after `gc()`) | constant | 0 / 0 in all cycles | 0 B in all 15 cycles | `…-chrome-canary-d3d12-iphone-emulado-pagina-*.json` |
| Chromium 160 in the Android emulator, iPhone profile | 3 pages × 5 cycles × 1,000 | **≤ 0.10 MiB** | constant | 0 / 0 | 0 B in all 15 cycles | `…-emulador-chromium160-vulkan-iphone-emulado-pagina-*.json` |

All **[MEASURED]**. `K-04` criterion: 1,000 decisions with the heap within ±1 MiB and constant GPU bytes, zero `GPUBuffer` and bind group per decision, zero live bytes after `destroy()` — it **meets** it in all three. Each cycle is load → 1,000 decisions from the milestone T corpus, over the whole path (tokenizer, encoder, head) → `destroy()`; the 3 pages are navigations in the same tab, in the same renderer process. The time per decision in the browser (~16 ms on the Intel UHD and ~17 ms in the emulator, one question per decision, with the `mapAsync` round trip) is **indicative**; latency belongs to `P-11` and `P-14`.

## 4. The emulated iPhone profile

As [ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md) defined (decision 4): a device requested without the optional feature (the iPhone has no `subgroups`) and with the WebGPU standard limits — all within those of the iPhone adapter **[MEASURED: `bench/results/2026-11-23-iphone-2011-sonda.json`]** —, and a ledger over `createBuffer`/`destroy` with the **1,664 MiB** GPU ceiling that `C-01` measured: going past it fails the run, just as the iPhone would kill the tab. Ledger peak: **33.6 MB** (two overlapping loads at the end of a cycle, never more than that); no failures, no `device.lost`.

## 5. What was not measured

- **Real iPhone: not measured** (ADR 0007). The criteria “10 loads in a row in the same iPhone tab” and “5 cycles and 3 pages in the same Safari process” remain **met in the emulated profile** and **not measured on the device**, as an external pending item.
- The `ArrayBuffer` does not appear in Chrome's `usedJSHeapSize`; in the browser, the load peak is that of the V8 heap. Node measures both and gives the same result (9.23 MiB).
- GPU process peaks (the *staging* of `writeBuffer`, which in Safari stays outside the tab's account) are not visible from here.
