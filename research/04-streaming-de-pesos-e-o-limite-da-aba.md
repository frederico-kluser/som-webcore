# Weight streaming and the tab limit

> **Report 4 of the `research/` folder, produced with AI assistance on 2026-11-23.** It is web research with adversarial verification: 26 sources read, 124 claims extracted and 25 verified by three independent votes, of which 20 were confirmed and 5 refuted.
>
> It is an **untrusted source until verified** (see the [methodology](../docs/METHODOLOGY.md#pesquisa)). Labels follow this rule:
> - third-party facts come as **[REPORTED]**, with the primary source that the verifier opened;
> - connections between a mechanism and our symptom come as **[HYPOTHESIS]**;
> - **[MEASURED]** numbers come from the [forensic analysis of the iPhone logs](../docs/reports/forense-iphone-2026-11-22.md), made the same day using only the repository data.
>
> The corrections this report makes to reports 2 and 3 are in the [errata](ERRATA.md), section 7.

**The owner's question (2026-11-23).** The original plan talked about streaming the weights in batches, so as not to exhaust the tab's memory and to process everything on the GPU, so that the model would be limited by the machine and not by the browser. Can we use anything from the architecture document — report 2, `research/02-runtime-bare-metal-wgpu.txt` — to get past the tab limit? In our tests, the tab died with a tiny model.

## Short answer

1. **The tab did not die because of the model size [MEASURED].** The 2026-11-22 logs show two failure modes, and neither depends on the size:
   - **`RangeError: Out of memory`.** In each Safari process, the first 3 ONNX Runtime initializations passed (15 of 15) and all from the 4th on failed (26 of 26), with files from 17 to 68 MB. The exception comes from creating the shared Wasm memory (16 MiB initial, 4 GiB maximum), before the `.wasm` is fetched. The tab stays alive.
   - **Tab death.** It happened only with ONNX Runtime in WebGPU, in the `q8emb32-f16` variant (23.37 MB), in the middle of inference, after 40 and 128 decisions.
   - **Our engine did not fail.** `@johnhenry` (JavaScript + WGSL, no Wasm) ran the 67.48 MB `f32` 8 times, including 2 × 200 decisions, in the same processes.
2. **The WebKit code explains the two modes [REPORTED; the connection with our case is HYPOTHESIS].**
   - Each "fast" Wasm memory reserves 4 GiB + 8 MiB of addresses. iOS allows 3 per process, and they only come back through garbage collection. It is the measured "3 pass, the 4th fails".
   - In Safari 26, the optimizing Wasm compiler (OMG) can make spikes of several GiB that jetsam punishes. WebKit itself connects this to the ONNX Runtime failures on iOS 26. It is a strong candidate for the deaths in the middle of inference, when the hot functions move up a compilation tier.
   - Our engine does not use Wasm.
3. **On the iPhone, GPU memory is the tab's memory [REPORTED].**
   - Since 2024-03, WebKit charges every `GPUBuffer` and every `GPUTexture` to the tab process.
   - The cap for that process is between ~1.5 and 2 GB and does not rise by *entitlement*.
   - So the adapter accepting 1 GiB buffers is only validation. And the 41 GB OPFS quota does not increase what can stay resident.
4. **The batched streaming of report 2 solves the loading peak, not the cap.**
   - Report 2 streams the weights from OPFS into 2 or 3 *slabs*, but leaves **the whole model resident** on the GPU. In Safari, that counts in full against the tab.
   - The technique removes double residence (the whole file in JS plus the `writeBuffer` copies, a peak of ~3 to 4× the weights) and works around per-*buffer* limits.
   - Report 2's "no browser limits" is the native profile, outside the browser.
5. **Getting past the tab cap requires out-of-core execution (`C-07` of the roadmap).**
   - Only a window of the weights stays resident: 2 or 3 slices, a small *staging* and the activations. The rest is re-read from OPFS on every pass.
   - No measurement of OPFS-to-GPU throughput survived verification. The latency per pass is the unknown, and `C-01` measures it.
   - By the estimate **[HYPOTHESIS]**: a 150M encoder fits resident even in f32 (~0.6 GB); a ~1B one only in int4 (~0.5 GB) or, squeezed, in int8 (~1 GB); in f16 (~2 GB), only by streaming.

## 1. What killed the tab in our tests

### 1.1 What the logs show [MEASURED]

Source: [forensic analysis](../docs/reports/forense-iphone-2026-11-22.md), which cites the file and line of every number.

| Failure | Engine | When | What the page saw | Did the tab die? | Does it depend on size? |
|---|---|---|---|---|---|
| `RangeError: Out of memory` | ONNX Runtime Web 1.31.1, Wasm and WebGPU (both run the runtime in Wasm) | from the 4th initialization on, in the same process (26 of 26); the first 3 pass (15 of 15) | exception when starting the backend, before fetching the `.wasm` | no | no: 17 to 68 MB passed and failed the same way |
| Crash of the tab process | ONNX Runtime Web in WebGPU (`asyncify` build, `.wasm` of 28.7 MB), `q8emb32-f16` variant | in the middle of inference, after 40 and 128 decisions, on different inputs | nothing: reload, then the "a problem occurred repeatedly" screen | yes | cause not determined; the model is 23.37 MB |

The logs show three more things:

- **No memory measurement.** Safari does not give the page `performance.memory` or `measureUserAgentSpecificMemory`, so there is no memory measurement of the iPhone.
- **Adapter resources.** The adapter exposes `shader-f16` and `packed_4x8_integer_dot_product`, but not `subgroups`. It accepts buffers and bindings of 1 GiB.
- **ONNX Runtime stayed out of the record.** The lab did not record ONNX Runtime's own WebGPU device: the absence of `device.lost` proves nothing.

### 1.2 WebKit's mechanisms [REPORTED]

**Fast Wasm memories.** In JavaScriptCore, a 32-bit Wasm memory in fast mode (*signaling*) reserves at once 4 GiB of addresses plus 8 MiB of *redzone*. This holds whatever the declared size; only the initial bytes are charged as RAM ([BufferMemoryHandle.cpp](https://github.com/WebKit/WebKit/blob/main/Source/JavaScriptCore/runtime/BufferMemoryHandle.cpp), [WasmMemory.cpp](https://github.com/WebKit/WebKit/blob/main/Source/JavaScriptCore/wasm/WasmMemory.cpp)).

- **The per-process cap.** It is `maxNumWasmFastMemories = hasCapacityToUseLargeGigacage() ? 8 : 3`, that is, 3 on iOS. It came from commit [5247798c3d0e](https://github.com/WebKit/WebKit/commit/5247798c3d0e) (2024-04-05), which enabled fast memories on iOS, and it is in the Safari 26 release branches ([OptionsList.h](https://github.com/WebKit/WebKit/blob/main/Source/JavaScriptCore/runtime/OptionsList.h), [Gigacage.h](https://github.com/WebKit/WebKit/blob/main/Source/bmalloc/bmalloc/Gigacage.h): Gigacage Primitive of 16 GiB on iOS).
- **The count is per process.** It lives in a process *singleton*. A slot only comes back when collection destroys the memory; on hitting the cap, the engine does a single full collection and tries again.
- **The exact trigger of the `RangeError` in 26.6.3 was not established.** It may be the count or the lack of space in the Gigacage. A detailed claim about that path was refuted in verification. The `C-01` slot test decides.
- **The symptom has history.** [bug 222097](https://bugs.webkit.org/show_bug.cgi?id=222097) shows "2 or 3 reloads, until Safari is terminated" from iOS 13 to 17, fixed with the 16 GB Gigacage of iOS 18 (277115@main). There are successors of the same class: [281657](https://bugs.webkit.org/show_bug.cgi?id=281657) and [256023](https://bugs.webkit.org/show_bug.cgi?id=256023), the latter fixed only on 2026-10-30, after 26.6.3.

**Spikes of the optimizing Wasm compiler in Safari 26.** In [bug 304810](https://bugs.webkit.org/show_bug.cgi?id=304810), a module compiled with Asyncify, with 1 to 3 s of work, was killed by *per-process-limit* in 4 of 4 runs on an iPhone 16 Pro with iOS 26.6.2, about 5 s after the work ended.

- **Where the memory is.** On macOS, WebContent reaches ~4 GiB, with the samples in `OMGPlan::work` and `allocateRegistersByGreedy`.
- **What WebKit says.** A WebKit engineer wrote on 2026-02-20 that this bug and the ONNX Runtime one are being addressed with improvements to the register and stack allocators ([306945@main](https://commits.webkit.org/306945@main); [onnxruntime #26827](https://github.com/microsoft/onnxruntime/issues/26827)).
- **It still reproduces.** A duplicate was reported as fixed in the 26.5 beta, but the September case still reproduces on 26.6.x.
- **Why it serves as an explanation [HYPOTHESIS].** The pattern matches our deaths: `asyncify` build, death in the middle of inference and not at loading, and death earlier in the process that had already run the ONNX Runtime Wasm.

**Collection blind to the GPU.** In released Safari, including 26.6.x, the JavaScriptCore collector does not see the GPU memory of WebGPU objects ([bug 283321](https://bugs.webkit.org/show_bug.cgi?id=283321)). The fix, [323447@main](https://github.com/WebKit/WebKit/commit/8184bca87862) of 2026-10-12, is not in the checked release branches. `GPUBuffer.destroy()`, on the other hand, frees without waiting for collection.

**Why this matters [HYPOTHESIS].** Sessions recreated without `destroy()` accumulate memory charged to the tab until jetsam. It is compatible with the ONNX Runtime crash in WebGPU, but does not prove it.

### 1.3 What is missing to close

Three experiments from the forensic analysis went into `C-01`:

- **The cause of the crash.** The iPhone's own Analytics Data, if it brings a `JetsamEvent` or a crash report, says whether the death was memory-related.
- **The type of the limit.** The Wasm slot counter decides between count and bytes.
- **Where the memory grew.** A GPU ledger that wraps the prototypes separates GPU growth from compiler spike: stable GPU bytes with death anyway point to the compiler.

## 2. How iPhone Safari accounts for the tab's memory [REPORTED]

| What | Where it is charged | Source |
|---|---|---|
| `GPUBuffer` and `GPUTexture` (Metal memory) | in the tab process (WebContent), by kernel ownership change, with no double counting | commit [276332@main](https://github.com/WebKit/WebKit/commit/d9844889d42d79dc040865b5928b1da71fbdddf5) (2024-03-19, [bug 254219](https://bugs.webkit.org/show_bug.cgi?id=254219)); [Buffer.mm](https://github.com/WebKit/WebKit/blob/main/Source/WebGPU/WebGPU/Buffer.mm), [Device.mm](https://github.com/WebKit/WebKit/blob/main/Source/WebGPU/WebGPU/Device.mm) |
| internal *staging* of `queue.writeBuffer` and `writeTexture` | in the GPU process, without attribution since 2025-03-18 | [Queue.mm](https://github.com/WebKit/WebKit/blob/main/Source/WebGPU/WebGPU/Queue.mm) (`skipMemoryAttribution`), commit [29155572a7c4](https://github.com/WebKit/WebKit/commit/29155572a7c4) |
| GPU process heap | in the GPU process, which has its own jetsam budget | [bug 303203](https://bugs.webkit.org/show_bug.cgi?id=303203): ~650 MB unattributed led to the death of the GPU process (fixed on 2025-12-05) |
| Wasm address reservation | in the address space (16 GiB Gigacage), not in RAM | section 1.2 |
| OPFS page cache | not verified | — |

**The cap.** The jetsam limit of WebContent on iPhones is between ~1.5 GB and 2,048 MB.

- **In the iOS 17 era**, WebKit engineers speak of a "soft" limit of about 1.5 GB on most iPhones, lower on those with less RAM and higher on the iPad ([bug 277848](https://bugs.webkit.org/show_bug.cgi?id=277848), [bug 268816](https://bugs.webkit.org/show_bug.cgi?id=268816)).
- **On iOS 26**, there are only third-party records of "ActiveHard 2048 MB (fatal)" ([Apple forum, thread 823061](https://developer.apple.com/forums/thread/823061)).
- **Nothing raises this cap.** The *entitlement* that raises the app limit does not apply to WebContent ([bug 274637](https://bugs.webkit.org/show_bug.cgi?id=274637), WONTFIX).

**What this changes for the engine:**

- **Everything disputes the same cap.** Resident weights, activations, JS heap and Wasm memory all enter the tab's account together. The adapter cap (1 GiB per buffer) is only validation.
- **Staging weighs on the GPU process.** Too much `writeBuffer` *staging* in flight pressures the GPU process, whose crash is another failure mode. Hence: small blocks and waiting for the queue (`onSubmittedWorkDone`) at intervals.
- **Explicit `destroy()` and reuse are mandatory**, because the collector does not see the GPU.
- **A custom *staging* made with a mappable `GPUBuffer` counts against the tab**, because it goes through `createBuffer`.

## 3. Batched streaming: what gets past the limit and what does not

They are two different things:

| | Streaming at load (report 2, `K-03`) | Streaming on every pass (out of core, `C-07`) |
|---|---|---|
| What stays resident | the whole model | 2 or 3 slices, the *staging* and the activations |
| What it solves | the peak of ~3 to 4× the weights at load and the per-*binding* limit | the tab cap |
| Model size cap | the tab's budget | the disk quota (41.2 GB on the iPhone origin **[MEASURED]**) |
| Cost | none after loading | re-reading the weights on every pass: bytes ÷ end-to-end throughput |

**Bytes per pass [HYPOTHESIS: parameters × bytes per weight, without activations or embeddings outside the GPU]:**

| Parameters | f32 | f16 | int8 | int4 |
|---:|---:|---:|---:|---:|
| 150M | ~0.6 GB | ~0.3 GB | ~0.15 GB | ~0.08 GB |
| 400M | ~1.6 GB | ~0.8 GB | ~0.4 GB | ~0.2 GB |
| 1B | ~4 GB | ~2 GB | ~1 GB | ~0.5 GB |

What fits resident comes from the band measured in `C-01`. What does not fit only runs out of core, and latency is the sum of the transmitted bytes divided by the end-to-end throughput. Every 1 GB/s of throughput means ~1 s per GB transmitted on every pass. The real throughput is the unknown: no measurement of OPFS reading or GPU upload survived verification.

**Design requirements for `C-07`.** They follow from the accounting rules above **[REPORTED]** or are inference **[HYPOTHESIS]**:

- **Resources created once.** The resident window and the *staging* are created once and released with `destroy()`.
- **Several submits per pass [HYPOTHESIS].** In a single submit, everything the shaders read must already be on the GPU; sending a slice happens between submits.
- **Double buffer [HYPOTHESIS].** Slice `k+1` is sent while `k` computes.
- **Batched decisions.** One read of the weights serves all decisions in the queue, which amortizes the cost.
- **Contained sending.** Small `writeBuffer` blocks, with waiting for the queue, so as not to kill the GPU process.
- **On request only.** The mode only enters with `preference: "capability"`; with `"speed"`, above the band, `availability()` answers `"unavailable"`.

The reference works on out-of-core execution — "LLM in a flash" ([arXiv 2312.11514](https://arxiv.org/abs/2312.11514)), MediaPipe with 7B models in the browser ([Google Research](https://research.google/blog/unlocking-7b-language-models-in-your-browser-a-deep-dive-with-google-ai-edges-mediapipe/)), large models in ONNX Runtime Web ([tutorial](https://onnxruntime.ai/docs/tutorials/web/large-models.html)) and [wllama](https://cdn.jsdelivr.net/npm/@wllama/wllama@3.8.1/README.md) — were read. But none of their claims reached verification, and so none of their numbers enters here.

## 4. Report 2, technique by technique

| Technique from report 2 | What it actually solves | On the lab iPhone | Verdict | In the roadmap |
|---|---|---|---|---|
| OPFS streaming into *slabs*, with reusable 8 MiB *staging* | the load peak, without the whole file in JS; not the resident part | the `writeBuffer` *staging* goes to the GPU process, which has its own budget | **use it**, with blocks of up to 4 MiB and waiting for the queue | `K-03` |
| 2 or 3 *slabs* with dynamic offsets aligned to 256 B | the per-*binding* limit (128 MiB in the standard; 26% of Android) | binding of 1 GiB **[MEASURED]**; every live buffer counts against the tab | **use it** for Android | `C-03` |
| Static arena, *ping-pong* activations, nothing allocated per decision | growth and leaks | the Safari 26.6 collector does not see the GPU: explicit `destroy()` | **use it** | `K-04` |
| Wasm linear memory below 16 MiB | the RAM charged | the reservation remains 4 GiB + 8 MiB, and the cap of 3 per process too | **does not solve it**; not using Wasm does | `K-03`, `K-04`, `DA-01` |
| Engine in Rust → wasm32 + wgpu in the browser | — | each instance occupies a Wasm slot; the Safari 26 OMG compiler spikes | **do not use it**; [ADR 0004](../docs/adr/0004-dp-01-fork-do-motor-leve.md) already chose JS | — |
| Q8_0/Q4_K quantization with `dot4I8Packed` | the resident part and the transmitted bytes, in proportion to the bits | `packed_4x8_integer_dot_product` exposed **[MEASURED]** | **use it**, with a parity budget | `A-07`, `C-02` |
| `enable f16` | half the activation memory | `shader-f16` exposed **[MEASURED]**; pure f16 missed by 1.5e-3 to 1.7e-3 in `@johnhenry` **[MEASURED]** | use with accumulation in f32 | `K-02`, `A-07` |
| `enable subgroups` (`subgroupAdd`, `subgroupMax`) | faster reductions | **not exposed** **[MEASURED]** | only as an optional path; the default is to reduce in *workgroup* memory | `K-02`, `C-03` |
| All layers in a single *compute pass* and a single submit | less synchronization | — | use when the model fits entirely; out of core, several submits **[HYPOTHESIS]** | `K-04`, `C-07` |
| 64-byte read-back | copies and latency | — | **use it**: upstream reads the whole `[B, L, H]` | `K-04` |
| *FlashAttention* block-diagonal with block skipping | attention and mask | — | only for models trained with independent options, like Von ([E-06](ERRATA.md)); the mask computed in the kernel is valid for all | `C-03` |
| Native profile: mappable buffers, *push constants*, *bindless*, cooperative matrices | it is where report 2 becomes "without browser limits" | it does not exist in the browser | outside the browser; native SDKs are `X-04` | `X-04` |
| Cap of ~2 GiB per `ArrayBuffer` in Chrome | — | — | not verified | — |

## 5. What remained without verification

It is not the same as false. It stays **[REPORTED]** or **[HYPOTHESIS]** and does not support acceptance criteria:

- Chrome Android and desktop browsers: how they account for WebGPU buffers and *staging* against the tab;
- the throughput of OPFS (`FileSystemSyncAccessHandle`) and of the upload to the GPU (`writeBuffer`, `mapAsync`, `copyBufferToBuffer`);
- what AirLLM, FlexGen, "LLM in a flash", PowerInfer-2, ZeRO-Inference, llama.cpp's `mmap`, WebLLM, wllama and Transformers.js measure;
- support for `shader-f16`, `subgroups` and `packed_4x8_integer_dot_product` beyond our iPhone;
- the accuracy cost of int8 and int4 quantization in encoders of the ModernBERT family;
- the table of embeddings outside the GPU, the activation memory and the mask in the kernel;
- whether the OPFS page cache counts against the tab;
- how to detect that the limit is near.

Almost all the code cited is from WebKit's `main` in November 2026; Safari 26.6.3 comes from the `safari-7624` line. The cap of 3 fast memories and the attribution of `GPUBuffer`s were checked in the release branches. The following stayed only in `main` and probably outside 26.6.3:

- 323447@main: collection starts to see the GPU;
- 325251@main: Wasm memory retention in AudioWorklet;
- 325766@main: `TextureView` leak in the GPU process.

## 6. Claims refuted in verification

They stayed out of the synthesis:

- that hitting the fast-memory cap does not throw an error by itself, because the memory would fall back to the bounds-checking mode (0-3);
- that the compilation spike grows by about 1 GiB per module instance (0-3);
- that Chrome's instrumentation excludes the GPU process memory from the tab's account (0-3);
- that the iPhone's "soft" cap varies with the device's memory pressure (0-3);
- the detailed metrics of the cause of the leak in bug 303203 (0-3).

## 7. Primary sources

- WebKit, code in `main` of 2026-11-23:
  - [BufferMemoryHandle.cpp](https://github.com/WebKit/WebKit/blob/main/Source/JavaScriptCore/runtime/BufferMemoryHandle.cpp)
  - [WasmMemory.cpp](https://github.com/WebKit/WebKit/blob/main/Source/JavaScriptCore/wasm/WasmMemory.cpp)
  - [OptionsList.h](https://github.com/WebKit/WebKit/blob/main/Source/JavaScriptCore/runtime/OptionsList.h)
  - [Gigacage.h](https://github.com/WebKit/WebKit/blob/main/Source/bmalloc/bmalloc/Gigacage.h)
  - [Buffer.mm](https://github.com/WebKit/WebKit/blob/main/Source/WebGPU/WebGPU/Buffer.mm)
  - [Device.mm](https://github.com/WebKit/WebKit/blob/main/Source/WebGPU/WebGPU/Device.mm)
  - [Queue.mm](https://github.com/WebKit/WebKit/blob/main/Source/WebGPU/WebGPU/Queue.mm)
  - [process-entitlements.sh](https://github.com/WebKit/WebKit/blob/main/Source/WebKit/Scripts/process-entitlements.sh)
- WebKit commits:
  - [5247798c3d0e](https://github.com/WebKit/WebKit/commit/5247798c3d0e) (fast memories on iOS, 2024-04-05)
  - [d9844889d42d](https://github.com/WebKit/WebKit/commit/d9844889d42d79dc040865b5928b1da71fbdddf5) (GPU memory attribution, 2024-03-19)
  - [29155572a7c4](https://github.com/WebKit/WebKit/commit/29155572a7c4) (*staging* without attribution, 2025-03-18)
  - [8184bca87862](https://github.com/WebKit/WebKit/commit/8184bca87862) (collection sees the GPU, 2026-10-12)
  - [306945@main](https://commits.webkit.org/306945@main)
  - [303984@main](https://commits.webkit.org/303984@main)
  - [277115@main](https://commits.webkit.org/277115@main)
- WebKit bugs:
  - [170773](https://bugs.webkit.org/show_bug.cgi?id=170773)
  - [222097](https://bugs.webkit.org/show_bug.cgi?id=222097)
  - [254219](https://bugs.webkit.org/show_bug.cgi?id=254219)
  - [256023](https://bugs.webkit.org/show_bug.cgi?id=256023)
  - [256703](https://bugs.webkit.org/show_bug.cgi?id=256703)
  - [268816](https://bugs.webkit.org/show_bug.cgi?id=268816)
  - [269937](https://bugs.webkit.org/show_bug.cgi?id=269937)
  - [274637](https://bugs.webkit.org/show_bug.cgi?id=274637)
  - [277848](https://bugs.webkit.org/show_bug.cgi?id=277848)
  - [281657](https://bugs.webkit.org/show_bug.cgi?id=281657)
  - [283321](https://bugs.webkit.org/show_bug.cgi?id=283321)
  - [303203](https://bugs.webkit.org/show_bug.cgi?id=303203)
  - [304810](https://bugs.webkit.org/show_bug.cgi?id=304810)
  - [309251](https://bugs.webkit.org/show_bug.cgi?id=309251)
  - [319572](https://bugs.webkit.org/show_bug.cgi?id=319572)
  - [329399](https://bugs.webkit.org/show_bug.cgi?id=329399)
- Others:
  - [Apple developer forums, thread 823061](https://developer.apple.com/forums/thread/823061)
  - Apple, BrowserEngineKit, "Attributing memory to a content extension"
  - [onnxruntime #26827](https://github.com/microsoft/onnxruntime/issues/26827)
  - [repro of bug 304810](https://frankhinek.github.io/webkit-wasm-compiler-memory-repro/)
