# Memory budget per device (`C-01`)

Measured on 2026-11-23 by the device lab (profile `memoria`, [`bench/spike-mobile/lab/memoria.js`](../../bench/spike-mobile/lab/memoria.js)) on a real iPhone and in Chrome on the Mac mini. The experiments are X1 to X5 of the [forensic analysis](forense-iphone-2026-11-22.md), section 7.

**Labels.** **[MEASURED: file]** is in the cited file, in `bench/results/`; **[HYPOTHESIS]** is inference. MiB = 2²⁰ B; MB/s = 10⁶ B/s.

**Sessions.**

| Session | Device and browser | What ran |
|---|---|---|
| `2026-11-23-iphone-2011` | iPhone; *user agent* `… iPhone OS 18_7 … Version/26.7.2 Mobile/15E148 Safari/604.1 Brave` — the **Brave** browser (iOS WebKit), not Safari **[MEASURED: `…-2011-logs.jsonl`]** | old flow, one page per step: `ort` slots, GPU and host ramps. It fell into a **crash loop** (section 8) |
| `2026-11-23-iphone-2124` | the same iPhone; `… Version/26.6.3 Mobile/15E148 Safari/604.1` (Safari) **[MEASURED: `…-2124-logs.jsonl`]** | single page ([`memoria-unica.html`](../../bench/spike-mobile/lab/memoria-unica.html)): remaining slots, OPFS, `writeBuffer`, ramp with Wasm, monolithic path |
| `2026-11-23-desktop-1920`, `-1958` | Mac mini M1 16 GB, Chrome 157/158, dedicated profile | the whole `memoria` profile, with desktop ceilings |
| `2026-11-23-desktop-2057`, `-2059` | same | validation of the loop fix (simulated crash) |

The iPhone model and RAM are not recorded (the browser does not expose them): the numbers hold for **this** device.

## 1. The iPhone tab ceiling: a single budget, from ~1.7 to 2.0 GiB

The page sees no memory measurement at all; the ceiling comes from the last marker recorded **before** the 64 MiB step that killed the tab.

| Ramp | Last confirmed total → step at which it died | Deaths | File |
|---|---|---:|---|
| GPU, `STORAGE` *buffers* of 64 MiB full | 1,664 to 1,792 MiB → died when requesting 1,728 to 1,856 MiB | 4 | **[MEASURED: `2026-11-23-iphone-2011-logs.jsonl`, `gpu-rampa` markers]** |
| GPU after 256 MiB in an `ArrayBuffer` | up to 1,536 MiB of GPU (+ 256 MiB of host) → died when requesting 1,600 MiB | 5 (in one of them, with only 384 MiB confirmed) | **[MEASURED: same, `gpu-rampa-ab256`]** |
| GPU after 256 MiB in a non-shared Wasm memory | 1,472 MiB of GPU (+ 256 MiB of Wasm) → died when requesting 1,536 MiB | 1 | **[MEASURED: `2026-11-23-iphone-2124-gpu-rampa-wasm256.json`]** |
| Host, `ArrayBuffer`s of 64 MiB | 1,856 to 1,984 MiB → died when requesting 1,920 to 2,048 MiB | 160 (the loop) | **[MEASURED: `2026-11-23-iphone-2011-logs.jsonl`, `host-rampa` markers]** |

- **GPU, `ArrayBuffer` and Wasm add up at the same limit.** Alone, the GPU reaches ~1.7–1.8 GiB; with 256 MiB of host before it, the GPU stops ~256 MiB earlier and the total stays at the same ~1.8 GiB; the host alone reaches ~1.9–2.0 GiB **[MEASURED: the rows above]**. It is a single account, that of the tab process, consistent with the "ActiveHard 2048 MB" reported for iOS 26 **[HYPOTHESIS: to be confirmed by the `JetsamEvent`]**.
- No ramp received `GPUOutOfMemoryError`, `RangeError` or `device.lost`: the tab simply died **[MEASURED: no ramp step ended in `erro` on the iPhone]**.
- The death with only 384 MiB in one of the `gpu-rampa-ab256` loads came in a sequence of consecutive crashes; memory not yet returned from the previous process is the probable explanation **[HYPOTHESIS]**.
- The adapter accepts 1 GiB *buffers* (`maxBufferSize` 1,073,741,824) **[MEASURED: `2026-11-23-iphone-2011-sonda.json`]**, but that is only validation: the ceiling is the tab.

## 2. Wasm memory slots: a count of 3, only for shared ones with a large maximum

| Descriptor | Result | File |
|---|---|---|
| `ort` `{initial:256, maximum:65536, shared:true}` | 3 created; the 4th: `RangeError: Out of memory` | **[MEASURED: `2026-11-23-iphone-2011-vagas-ort.json`]** |
| `max1g` `{initial:256, maximum:16384, shared:true}` | 3; the 4th: `RangeError: Out of memory` | **[MEASURED: `2026-11-23-iphone-2124-vagas-max1g.json`]** |
| `shim` `{initial:0, maximum:0, shared:true}` | 16 of 16; with them held, still 3 `ort` | **[MEASURED: `…-2124-vagas-shim.json`]** |
| `minima` `{initial:1, maximum:1}` | 16 of 16 | **[MEASURED: `…-2124-vagas-minima.json`]** |
| `naoCompart` `{initial:256, maximum:65536}` | 16 of 16, even with no `ort` slot free at that moment | **[MEASURED: `…-2124-vagas-naocompart.json`, `ortComEstasPresas`: 0]** |

- **It is a count, not bytes.** The ceiling of 3 holds the same for a maximum of 4 GiB and of 1 GiB **[MEASURED]**; 3 × 1 GiB is far from the 16 GiB Gigacage, so it is not a lack of space **[strong HYPOTHESIS]**.
- **The non-shared ones escape.** `naoCompart` (the ONNX Runtime descriptor without `shared`) created 16 with the slots taken **[MEASURED]**: the engine falls back to another memory mode **[HYPOTHESIS]**. A build without threads, with non-shared memory, would not hit the ceiling of 3.
- **The slots come back with collection.** Once the references are released and the collector is pressed, the count returns to 3 at 1, 10 and 60 s, and the ledger sees the collected memories (3, 6, 9) **[MEASURED: `…-2011-vagas-ort.json`, `liberacao`]**. A Worker also fits 3, and after `terminate()` the page has 3 again; after navigation, 3 **[MEASURED: same and `…-2011-vagas-ort-navegacao.json`]**. On 2026-11-22 the slots did not come back because ONNX Runtime keeps the references **[HYPOTHESIS]**.
- **What cannot be separated:** whether held non-shared memories occupy slots. After `shim`, the 3 test `ort` ones were released but not yet collected, and the next count (`minima`, `naoCompart`) found 0 `ort` free; the data do not separate these two causes **[MEASURED: `ortComEstasPresas` = 0; the cause is a HYPOTHESIS]**.

## 3. OPFS → GPU: the out-of-core run number (`C-07`)

A 1 GiB file in OPFS, read in 4 MiB blocks in a Worker through `FileSystemSyncAccessHandle` (available in iPhone Safari **[MEASURED]**), sent by `writeBuffer` to a ring of 3 slabs of 64 MiB, with a WGSL kernel that sums each slab (sum checked on every pass) and a wait for the queue every 64 MiB:

| | Pass 1 | Pass 2 | Pass 3 | 256 MiB slabs covering 1 GiB (resident) | File |
|---|---:|---:|---:|---:|---|
| iPhone | 2,022 MB/s (531 ms) | 2,926 MB/s (367 ms) | 2,983 MB/s (360 ms) | 2,718 MB/s (395 ms) | **[MEASURED: `2026-11-23-iphone-2124-opfs-streaming.json`]** |
| Mac mini, Chrome | 4,070 MB/s (264 ms) | 4,119 MB/s (261 ms) | 4,249 MB/s (253 ms) | 3,948 MB/s (272 ms) | **[MEASURED: `2026-11-23-desktop-1958-opfs-streaming.json`]** |

- **Per out-of-core pass: ~0.36 s per GiB on the iPhone, ~0.25 s on the desktop**, after the first one (0.53 s on the iPhone) **[MEASURED: times above]**. A 1 GiB model read entirely on every pass would cost ~0.4 s per batch of decisions on the iPhone **[HYPOTHESIS: not counting the computation]**.
- OPFS read alone on the iPhone: 2,260 to 4,130 MB/s; write of the 1 GiB file: 259 MB/s **[MEASURED: same]**.
- 1 GiB resident on the GPU, in 4 slabs, **did not kill the tab** in that process **[MEASURED: same, `placas` phase]**.

## 4. `writeBuffer` and the GPU process

| | With a wait every 64 MiB | Without a wait | File |
|---|---|---|---|
| iPhone, 8 GiB | 4,601 MB/s | 8 GiB queued at 3,452 MB/s, queue drained in 0 ms; **no device loss** | **[MEASURED: `2026-11-23-iphone-2124-gpu-escrita.json`]** |
| Mac mini, 2 GiB | 4,954 MB/s | 6,517 MB/s, drained in 7 ms; no loss | **[MEASURED: `2026-11-23-desktop-1920-gpu-escrita.json`]** |

The iPhone GPU process tolerated 8 GiB of `writeBuffer` without waiting for the queue: it is the calls that take time (the queueing already moves at the GPU's pace) **[MEASURED and HYPOTHESIS about the mechanism]**. 4 MiB blocks with a wait every 64 MiB, as in `K-03`, are safe.

## 5. Today's monolithic load kills the tab from 1 GiB on

Today's path (`engines/fetch.js`: the whole file in chunks and then in a concatenated copy, and then `writeBuffer`):

- **512 MiB: survived**, 954 MB/s end to end **[MEASURED: `2026-11-23-iphone-2124-opfs-monolitico.json`]**;
- **1 GiB: the tab died** when assembling the whole file in a `Uint8Array` (last marker: "the whole 1024 MiB file in a Uint8Array") **[MEASURED: same]**. Chunks + copy add up to ~2 GiB of host, above the ceiling of section 1 **[HYPOTHESIS]**.
- On the desktop, the same path passes with 1 GiB (1,438 MB/s end to end) **[MEASURED: `2026-11-23-desktop-1958-opfs-monolitico.json`]**.

The block streaming (section 3) loads the same 1 GiB resident without killing the tab.

## 6. Bands for `C-08`

Rule of this table **[HYPOTHESIS]**: band of weights + resident activations = **50%** of the device's smallest measured ceiling, because the tab still needs JavaScript heap, *staging*, runtime and headroom for peaks.

| Class | Measured ceiling (smallest, the whole account) | Candidate resident band | Above the band |
|---|---|---|---|
| This iPhone (Safari 26.6.3 / iOS 26.7.2 WebKit) | ~1.66 GiB of GPU alone; ~1.72 GiB GPU + Wasm **[MEASURED: section 1]** | **~800 MiB** | out of core, at ~0.36 s/GiB per pass (`C-07`) |
| Mac mini M1, Chrome 158 | ≥ 3 GiB of GPU and ≥ 2 GiB of host (only a floor: the ramps stopped at the test ceiling) **[MEASURED: `2026-11-23-desktop-1958-*`]** | ≥ 1.5 GiB | — |
| Android | not measured | — | — |

The roadmap's starting band (“up to ~400 MB on any iPhone; ~1 GB only on recent ones”) falls within this measurement; the ~800 MiB hold for this device and for those with equal or larger RAM **[HYPOTHESIS]**.

## 7. Crash times (local time, America/Sao_Paulo) — to match with the `JetsamEvent` files

Time of the last marker; the crash came right after **[MEASURED: `…-logs.jsonl`, converted from UTC to UTC−3]**:

- **2026-11-23, Brave (session 2011):** `gpu-rampa` 4 crashes between **20:13:29 and 20:13:34**; `gpu-rampa-ab256` 5 crashes between **20:18:34 and 20:18:39**; `host-rampa` 160 crashes between **20:23:40 and 20:53:46** (the loop).
- **2026-11-23, Safari (session 2124):** `gpu-rampa-wasm256` at **21:25:41**; `opfs-monolitico` at **21:25:46**.
- **2026-11-22** (the ONNX Runtime WebGPU deaths of the forensic analysis): between **02:46 and 02:48**.

On the iPhone: **Settings → Privacy & Security → Analytics & Improvements → Analytics Data**, files `JetsamEvent-2026-11-23-…`.

## 8. Lab defect found and fixed: the crash loop

In session 2011, after each jetsam death the browser brought the step page back **without** a `reload`-type navigation. The reload detection in `hook.js` saw nothing, and the page ran the ramp again: 160 times `host-rampa` in 30 minutes; `gpu-rampa` and `gpu-rampa-ab256` ended by timeout after several loads **[MEASURED: `2026-11-23-iphone-2011-lab.json`, `-logs.jsonl`]**.

The fix ([`hook.js`](../../bench/spike-mobile/lab/hook.js), [`memoria-unica.js`](../../bench/spike-mobile/lab/memoria-unica.js)): the step page counts its own starts on the server, in a synchronous request before any other script, and in `localStorage`. A second start of the same step is a crash: it returns to the lab and never runs again. The single page records the progress before each experiment, logs what was running as `morreu` and moves on to the next; more than 3 loads in 60 s stop the page. Validated on the desktop with a simulated crash that comes back as an ordinary navigation (`Page.crash` and a new navigation to the same URL): `vagas-ort` stayed `crashed`, without repeating, and the server recorded “started 2 times (navigation navigate)” **[MEASURED: `2026-11-23-desktop-2059-lab.json`]**; on the single page, `opfs-streaming` stayed `morreu` and the 3 following ones ran **[MEASURED: `2026-11-23-desktop-2057-lab.json`]**.

## 9. Desktop, as a reference

In Chrome on the Mac mini **[MEASURED: `2026-11-23-desktop-1920-*`, `-1958-*`]**:

- the ramps reached the test ceilings (3 GiB of GPU, 2 GiB of host), also after 256 MiB of host or of Wasm;
- all the Wasm slot variants gave 16 of 16;
- the ledger now sees the ONNX Runtime device: on WebGPU, `q8emb32-f16` goes from 23.24 to 201.75 MiB of GPU during the first pass and stays stable over the rest of the 189 decisions; the `@johnhenry` `f32` goes from 75.45 to 189 MiB; `dispose()` returns everything **[MEASURED: `2026-11-23-desktop-1920-ort-webgpu-q8emb32-f16-17m.json`, `…-jh-webgpu-f32-17m.json`]**.

## 10. What remains open

- **The cause of the crashes** of 2026-11-22 and today through the `JetsamEvent` (the times are in section 7): the owner still has to read the Analytics Data.
- **Android:** not measured; there is no device.
- **ONNX Runtime WebGPU on the iPhone with the ledger (X4):** not redone; only the desktop exists (section 9).
- **Slots:** whether held non-shared memories occupy slots (section 2).
- **Brave and Safari:** session 2011 ran on Brave; both use iOS WebKit, but the declared version differs (26.7.2 and 26.6.3) **[MEASURED]**. The comparison between the ramps of the two sessions holds with that caveat.
