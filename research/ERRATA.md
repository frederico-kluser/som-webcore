# Research errata — audit of 2026-11-21

> The two reports in this folder were produced with AI assistance and extracted from PDF. They are an **untrusted source until verified** (see [methodology](../docs/METHODOLOGY.md#pesquisa)).
> This errata records what was checked against primary sources on **2026-11-21**: what was wrong, what is true, and what that changes. The affected passages are marked in the reports themselves with `[ERRATA E-nn]`, and the README was fixed in the same PR.

**How the audit was done.** (1) Full reading of the two reports and the README. (2) Direct querying of the Hugging Face API and files (`config.json`, cards, reference code, file lists and hashes), of GitHub (cited repositories and issues), of arXiv, of crates.io and of docs.rs. (3) A deep search with adversarial verification: 26 primary sources read, 130 claims extracted, 25 submitted to three independent verifiers — 24 confirmed, 1 refuted. (4) Recalculation of all verifiable arithmetic (parameters, struct sizes, footprints).

**Legend:** ❌ false · ⚠️ imprecise or out of context · ❓ unverifiable · ✅ checked and correct.

---

## 1. Models

| ID | Where | What was written | What is true | Primary source | Impact |
|---|---|---|---|---|---|
| E-01 ❌ | Report 2 (`.sombin` header, p. 29); README §4.1, §4.2.1, §13.A | Local RoPE with θ = 10,000 for ModernBERT, Ettin and Laya | Only `answerdotai/ModernBERT-base` and `-large` use 10,000 in the local layers. **Ettin (all scales) and mmBERT-base use 160,000** in the global and local layers | `config.json` of `jhu-clsp/ettin-encoder-17m`, `-150m`, `jhu-clsp/mmBERT-base`, `answerdotai/ModernBERT-base`, `-large` | With the wrong θ, every local layer produces wrong activations. θ now comes from each checkpoint's manifest |
| E-02 ⚠️ | README §4.1, §4.2.1, §13.A | Ettin with an 8,192-token context | `max_position_embeddings = 7999` in all Ettin encoders; 8,192 is ModernBERT's and mmBERT's. The TS-Ettin heads accept requests of up to 8,192 tokens and refuse larger ones, without truncating | `config.json` of the six encoders; `dinah.py` of TS-Ettin-17M | Per-model limit in the manifest; typed error above it |
| E-03 ❌ | README §4.1, §4.4, §13.A | Ettin under "Apache-2.0 / MIT" | Encoders `jhu-clsp/ettin-encoder-*`: **MIT**. Rerankers `cross-encoder/ettin-reranker-*` and family `typestrict/TS-Ettin-*`: Apache-2.0. ModernBERT: Apache-2.0 | Hugging Face cards and API | Catalog with license per checkpoint |
| E-04 ❌ | Report 1 (§3.4); README §3.1, §3.6, §4.3 | "Ettin-17M" as seed model, "~9.5 MB in 4 bits / ~18 MB in 8 bits" | `jhu-clsp/ettin-encoder-17m` is an MLM encoder **without a decision head**. No published file is 9.5 MB: int8 = 17.0 MB; the smallest 4-bit one = 28.1 MB (the embedding table stays in FP16). The seed is a decision checkpoint: `typestrict/TS-Ettin-17M` (ONNX int8 of 17.2 MB; FP32 safetensors of 67.5 MB) | file lists on Hugging Face | The PoC uses TS-Ettin-17M; 9.5 MB would require 4-bit embeddings, which nobody has published or evaluated |
| E-05 ❌ | README §4.1, §4.2.1 | TS-Ettin: "typed head over pooled/span outputs"; head as a separate artifact (`option_marker.pt`) | Sequence `[CLS] instructions [SEP] state [SEP] [OPT] option₁ [OPT] option₂ …`; token `[OPT]` with id 50368 (vocabulary 50,369); embedding of the question type added to the hidden states; per option, `LayerNorm → Linear → GELU → Linear → logit`; temperature per (type, 2–9 options); confidence by an MLP of 7 features + Platt. All in a single `model.safetensors` | `dinah.py`, `config.json` and `decision_ai.json` of `typestrict/TS-Ettin-17M` | Defines the PoC's numerical contract |
| E-06 ⚠️ | Report 2 (Pillar 3.2); README §2.2, §3.3 | Block-diagonal mask and position reset presented as a property of every SOM | It is the `independent_options` option of **Von**. TS-Ettin and Crivo use joint attention over all options — the choice between the two designs is the subject of the Crivo paper | `dinah.py`; arXiv 2610.30970 | Applying the mask to a model that was not trained with it produces wrong answers. Per-model option, turned off in the PoC |
| E-07 ⚠️ | README §3.4; reports | "Calibrated" probabilities as a property of the system | Calibration belongs to the **model**. TS-Ettin-17M is published with temperature 1.0 and identity Platt, and the card warns: "not calibrated yet". The Ettin reranker emits an unbounded logit. d1-omni applies temperature only on the text path | `config.json` and cards | The runtime faithfully applies what the checkpoint brings; the catalog declares the calibration status |
| E-08 ❌ | Report 1 (table, p. 6 and §1.3) | d1-omni-600M trunk with "18 blocks" | 16 layers: 10 convolution and 6 attention | `config.json` of `LiquidAI/d1-omni-600M` (`layer_types`) | Already fixed in the README in a previous revision; marked in the report |
| E-09 ❌ | Report 2 (p. 5) | `projector_hidden_size = 2560` | 2048 | `config.json` of d1-omni-600M | Already fixed in the README |
| E-10 ❌ | README §13.B | d1-omni temperatures: "1.7465 (2 options) → 1.1751 (3–5) → … → 1.0 (>11)" | `choice:2` 1.7465 · `choice:3-5` 1.3999 · `choice:6-10` 1.1751 · `choice:11+` 1.3725 · `noul:2` 1.6663 · `score:3-5` 1.7301 · `score:6-10` 1.0 | `config.json` of d1-omni-600M | The appendix contradicted section 3.4 of the README itself |
| E-11 ⚠️ | README §4.1, §4.4 | d1-omni "active (multimodal SOTA)", license with "its own commercial restrictions" | 587,161,089 parameters. License **LFM Open License v1.0**: it is not open source; commercial use only for those earning less than US$ 10 million a year (group revenue). The official repository brings a single FP32 safetensors of 2.35 GB; ONNX and GGUF are from third parties or sibling repositories. On Decision Index 0.4 (2026-11-21) it scores 11.75 — the level of 17M models | card, `LICENSE` file, Decision Index board | It stays as a post-1.0 multimodal track (`X-03`), never in the catalog's default filter |
| E-12 ❌ | README §4.4 | Von under "repository license" | Apache-2.0, on GitHub and on Hugging Face. Repository archived ✅ | GitHub and Hugging Face API | License table fixed |
| E-13 ⚠️ | README §4.1, §4.3 | Catalog priority: Ettin-150M, Laya, Von, d1-omni | On Decision Index 0.4 (board of 2026-11-21, "Full" score): Laya 9.21 · Von 1.3 11.65 · d1-omni-600M 11.75 — against Crivo-17M 11.65 and Amber-17M 11.99, with **17M** parameters. In the Ettin family: Crivo-68M 19.51 · Amber-150M 24.67 · Crivo-400M 23.74 · Crivo-1B 29.25. Jev 1.14 reference: 60.24 | board `multimodalart/jev-decision-index` | The v1.0.0 ladder is the Ettin family (17M → 1B, one architecture). Mind the licenses: TS-Ettin is Apache-2.0; Crivo, Amber and Mola are CC BY-NC 4.0 |
| E-14 ⚠️ | README §4.2.5 | DeBERTa-v3 as a "counterexample" | The WGSL implementation cost argument still holds, but the best model up to 0.5B on the board is based on DeBERTa-v3-large (GLiClass v4.1 edge, 32.47) | Decision Index board | Record the cost as a trade-off, not as a quality verdict |
| E-15 ✅ | README §3.4 | TS-Ettin-150M: 0.704 (ONNX int8) against 0.709 (PyTorch FP32) | It checks out. For TS-Ettin-17M: 0.533 and 0.529 | model cards | — |
| E-16 ✅ | README §4 | Ettin geometry (7/10/19/22/28/28 layers; H 256…1792), ModernBERT-large, mmBERT (vocabulary 256,000), d1-omni (16 layers, 16/8 heads, FFN 4608), Laya (421.3M and 321.9M parameters, Apache-2.0), existence of Von, Kev, Bespoke Nimble, TS-Ettin, Mola | It checks out | `config.json` and Hugging Face API | — |

## 2. Web platform

| ID | Where | What was written | What is true | Primary source | Impact |
|---|---|---|---|---|---|
| E-20 ❌ | Report 1 (§2.1); README §5.4 | WebGPU "enabled by default on iOS 18.2 (Dec/2024)" | In Safari, WebGPU only comes enabled by default starting with **Safari 26**, and only on macOS 26, iOS 26, iPadOS 26 and visionOS 26. From 17.4 to 18.x it was behind a flag. Safari 26 on an earlier macOS does not expose `navigator.gpu` | gpuweb implementation status wiki; Safari 26 release notes | Feature detection always; never infer from the version |
| E-21 ⚠️ | Report 1 (§2.1); README §5.4, FAQ 6 | "Chrome 121+ on Android", "Chrome 113+ on desktop" | It depends on the system **and** on the GPU vendor. Android: ARM Mali and Qualcomm Adreno on Android 12+ (Chrome 121), Intel on Android 12+, Imagination on Android 16+ (Chrome 139); Samsung Xclipse and the others, no version. Linux: Intel Gen12+ since Chrome 144; NVIDIA on Wayland since 147; AMD and others, behind a flag | gpuweb wiki; "What's New in WebGPU" notes | The browser matrix (`A-05`) tests hardware, not versions |
| E-22 ✅ | README §3.2, §5.4 | Default limits: storage binding 128 MiB, buffer 256 MiB, workgroup storage 16,384 B, 8 storage buffers per stage, 256 B alignment | It checks out against the Candidate Recommendation draft of 16/11/2026. The 256 B alignment is the worst case | W3C WebGPU specification | — |
| E-23 ✅ | README §3.2 | WebGPU does not expose total or free VRAM | It checks out. `GPUAdapterInfo` has seven attributes and the four textual ones can come empty; browsers cannot reveal more than 32 distinguishable configurations; the request for a coarse memory signal (gpuweb #6957) was closed as "not planned" on 24/09/2026; #5505 remains open | specification; gpuweb issues | Device analysis uses limits, resources, `isFallbackAdapter` and microbenchmark |
| E-24 ✅ | README §5.4 | Firefox: WebGPU by default only on Windows (141) and Macs with Apple Silicon (145/147) | It checks out; on Linux and Intel Macs only in Nightly; on Android, disabled | gpuweb wiki; Mozilla notes | — |
| E-25 ❓ | Report 1 (§1.1); README §3.1, glossary | Cache API with a "silent limit of ~200 MB in Chromium" | The source is a tutorial, not documentation. No primary source was found; production projects store files of hundreds of MiB through the Cache API | — | The choice of OPFS remains for other merits (synchronous access in a Worker, streaming writes); the "limit" leaves the text as a fact |
| E-26 ❓ | Report 1; README §5.4 | Global WebGPU coverage of 88.6–89.46% and feature coverage table (`shader-f16` 94.15%, `subgroups` 69.54%) | It was not possible to confirm it in a primary source in this audit | — | Kept as **[REPORTED]**, without use in acceptance criteria |
| E-27 ⚠️ | README §3.2 | `navigator.deviceMemory` described without the recent changes | Since Chrome 147 (April 2026) the possible values are 2, 4, 8, 16 and 32 on desktop and 1, 2, 4 and 8 on Android. It is still RAM, not VRAM, and it only exists in Chromium | Chrome 147 release notes | Auxiliary probe signal (`B-04`), never decisive |
| E-28 ⚠️ | Report 1 (§3.4); README §3.2 | Relaxed SIMD "enabled by default in Firefox 128+" | According to the WebAssembly features table: Chrome since 114, Firefox since 145; in Safari, only behind a flag | webassembly.org/features | The CPU fallback needs a pure SIMD128 path and runtime detection |

## 3. Structures, code and arithmetic

| ID | Where | What was written | What is true | How it was checked | Impact |
|---|---|---|---|---|---|
| E-30 ❌ | Report 2 (p. 29–30); README §6.3 | `SomBinHeader` header of "exactly 256 bytes", `Pod` | In `repr(C)` the struct has **264 bytes**: 4 of implicit padding before `slab_file_offsets` (a `u64` field at an offset that is not a multiple of 8) and 4 at the end. With `align(256)` it becomes 512. `bytemuck::Pod` refuses structs with padding. It holds for both versions (with `reserved` of 44 and of 20 bytes) | layout calculated with the C rules | The README brings the corrected struct as a draft; format v1 is defined by RFC with explicit offsets (`A-06`) |
| E-31 ⚠️ | Report 2 (header); README §6.3 | Von calibration (`calib_bias`, `calib_w_entropy`, …) embedded in the binary header | Each family calibrates in its own way: temperature table and Platt (TS-Ettin), temperatures per band (d1-omni), dynamic temperature (Von). A fixed header only serves one of them | `config.json` of the models | Model-specific metadata go into a manifest, not into fixed fields |
| E-32 ❌ | README §13.B | "FP16-safe RMSNorm" with `var = mean - mean(x')^2` | RMSNorm does not subtract the mean — that is LayerNorm. The correct one is `ms = sum(x'^2) / H` and `y = x' * rsqrt(ms + eps * escala^2) * weight` | RMSNorm definition | Formula fixed |
| E-33 ⚠️ | README §6.5 (shader 1) | Reduction with `sg_id = tid / sg_size` | WGSL does not guarantee that subgroups are contiguous blocks of `local_invocation_index`; the second-level reduction also fails when there are more subgroups than lanes | WGSL specification (subgroups) | The README shaders are **uncompiled sketches**. Real kernels are born with a parity test (`P-08`) |
| E-34 ⚠️ | README §6.6 | Rust skeleton dispatches attention in blocks of 32 and shaders 4 and 5 in a 2D grid | The README's own shader table defines blocks of 16 and a `(seq_len, 1, 1)` grid | cross-reading | Skeleton aligned with the table |
| E-35 ⚠️ | Report 2 (Pillar 2, native profile); README §3.5, §6.2 | `Features::PUSH_CONSTANTS`, `set_push_constants`, `SPIRV_SHADER_PASSTHROUGH` | wgpu is at version **30.0.2**. `PUSH_CONSTANTS` was replaced by `IMMEDIATES`; the SPIR-V passthrough became a generic shader-passthrough feature. `MAPPABLE_PRIMARY_BUFFERS`, `BUFFER_BINDING_ARRAY`, `SUBGROUP`, `SHADER_F16` and `CooperativeMatrixProperties` exist | docs.rs of wgpu 30.0.2; crates.io | Pin the wgpu version and validate the names against it (`P-03`) |
| E-36 ⚠️ | README §5.1, §5.2 | FLOPs at 1,024 tokens and arithmetic intensities | Already flagged in the README as not reconcilable. The value "~1.2 TFLOPS effective in WGSL on a mobile GPU" is a premise, not a measurement | recalculation | The whole latency model is **[HYPOTHESIS]** until `P-14` |

## 4. Positioning and comparisons

| ID | Where | What was written | What is true | Primary source | Impact |
|---|---|---|---|---|---|
| E-40 ❌ | README §5.6 | "Being the first open runtime whose contract is a typed decision" | The npm package `crivo-web` already runs `choice`, `noul` and `score` in the browser (ONNX Runtime Web, Wasm and WebGPU, six sizes from 17M to 1B). There are also the Flutter package `decision_ai` and d1-omni demos in WebGPU | card of `dizyann/crivo-web` | The differentiator has to be measured against that baseline (`P-12`, `G1`) |
| E-41 ⚠️ | Report 1 (§4); README §5.6, FAQ 10 | ONNX Runtime Web with "~11 s of cold start" | The number comes from an LLM. For decision encoders, `crivo-web` reports session preparation from cache of 0.2 s (17M) to 1.6 s (150M) in WebGPU, and warm latency of 12.6 ms (17M) to 68.4 ms (150M) per request of three questions on an Apple M4 | card of `dizyann/crivo-web` (ORT Web 1.30.0, Chromium 154) | The own engine's "targets" in the comparison are **[TARGET]**; the real baseline is the one from activity `P-12` |
| E-42 ⚠️ | README §5.6 | INT8 in WebGPU treated only as an "ORT bug" | `crivo-web` confirms: in WebGPU only FP32 reached parity; INT8 reduces the download, not the latency, and shifts probabilities by up to 0.03–0.09 | card of `dizyann/crivo-web` | Quantization comes after the PoC, with its own parity budget (`A-07`) |
| E-43 ⚠️ | README §12 | Maczan (arXiv 2608.08730) cited as "Measuring and Reducing WebGPU Dispatch Overhead for LLM Inference" | The current title is "Dispatch Overhead, Not Kernel Quality: The Performance Bottleneck in Single-Stream WebGPU LLM Inference" | arXiv | Reference fixed |
| E-44 ❓ | Report 2 (Pillar 3); README §3.3, §7, §12 | ONNX Runtime issues #34078 (AMD RDNA1 bug in `subgroupMax`), #34087, #26790 and PR #27910 | It was not possible to open them: the repository queries returned 404 on 2026-11-21 | — | The care (reduce to f32 scalar before subgroup operations) is harmless and stays; the citation stays marked as unverified |
| E-45 ✅ | README §12 | arXiv 2604.02344, 2605.20706, 2610.18773, 2610.17321, 2607.25180; issues TVM #19342, PlayCanvas #9297, PixiJS #12163, llama.cpp #19563, wgpu #5555 and #8202, gpuweb #5505; repositories Von, Kev, fusor-ai, webgpu-device-hung-test | They exist, with the cited titles | arXiv and GitHub API | — |
| E-46 ⚠️ | ROADMAP and README, in the revision of this same audit | The project as "the open polyfill" of the Decisions API; "the ready engine solves it" | A polyfill already exists on npm (`built-in-ai-task-apis-polyfills`, v2.1.2, cited by the explainer itself). And the ready-engine measurement is from desktop (Apple M4): there is none on a phone, which is the project's priority | npm registry; card of `dizyann/crivo-web` | Milestone T of the roadmap: measure on real phones before choosing the engine |
| E-47 ✅ | — | Weight of the ready engine's runtime | `onnxruntime-web` 1.31.1: `.wasm` of 14.8 MB (CPU) and 29.5 MB (WebGPU); 3.2 MB and 4.8 MB compressed | files published on npm, 2026-11-21 | Enters the download criterion of the `GT` gate |

<a id="decisions-api"></a>
## 5. What the reports did not see: the Decisions API

The reports and the README treated standardization as something to propose from scratch ("demonstrating to the committees that decision inference needs to become a standard API"). **A proposal already exists**, prior to both reports:

| Fact | Primary source (consulted on 2026-11-21) |
|---|---|
| Explainer "Decisions API", from the Google Chrome Built-in AI team: `window.DecisionModel` API for on-device decisions in a single pass. Repository created on 2026-09-30, last commit on 2026-11-11, CC-BY-4.0 license | `github.com/explainers-by-googlers/decisions-api` |
| Three question types — `boolean`, `choice` and `score` — and, per question, `label`, `probabilities`, `confidence` and `expectedScore`. Methods `DecisionModel.availability()`, `DecisionModel.create()`, `decide()` and `destroy()`. The shape still changes between commits | explainer README |
| "Early design sketch… has not been approved to ship in Chrome." There is a DevTrial prototype in Chromium | explainer README |
| Microsoft Edge documents a developer preview, in Edge Canary, behind a flag, supported by the browser's built-in model | `learn.microsoft.com/en-us/microsoft-edge/web-platform/decisions-api` (ms.date 2026-11-18) |
| Running developer-provided weights is a **non-goal**: it is left to WebNN and WebGPU. The alternative of libraries with their own model is described as an operational obstacle, with download and storage cost duplicated per origin — "potentially mitigated by Cross-Origin Storage" | explainer README |
| No feedback recorded from WebKit, Mozilla, TAG or the WebML Community Group; no specification text | explainer README |
| Cross-Origin Storage is a proposal being incubated at the WICG, without native support; WebNN is a Candidate Recommendation Draft and does not define decision primitives | Chrome blog (2026-11-10); `w3.org/TR/webnn` |
| A polyfill already exists: the explainer points to the npm package `built-in-ai-task-apis-polyfills` (v2.1.2), which covers `DecisionModel` | explainer README; npm registry |
| Neither the explainer nor the Edge documentation mentions Android or iOS | explainer README; Edge documentation |

**Consequence.** The project does not propose a competing standard, and it is not the only one running these decisions in the browser. It covers **what is missing**, with the phone first: **evidence** measured on real phones, **automatic model selection** per device, **conformance tests** and the path for **open and own models**, which the native API does not cover. See [section 1](../ROADMAP.md#valor) and [track S](../ROADMAP.md#trilha-s) of the roadmap.

---

## 6. What remains without verification

It is not the same as false. They stay labeled as **[REPORTED]** and do not support acceptance criteria:

- the WebGPU and optional-feature coverage percentages, and the distribution of limits per device;
- the third-party measurements cited by the reports (dispatch costs, subgroup gains, latencies per device, memory budgets per tab);
- the driver failure modes (device loss with large command buffers; `DXGI_ERROR_DEVICE_HUNG`) — the cited repositories and issues exist, but the numerical thresholds were not reproduced;
- the internal details of Laya, Von, Kev and Bespoke Nimble beyond existence, size and license.

To add or contest an item, open an issue with the "Research erratum" template.

---

## 7. Audit of 2026-11-23: the tab limit

This section checks reports 2 and 3 against the [forensic analysis of the iPhone logs](../docs/reports/forense-iphone-2026-11-22.md) and against [report 4](04-streaming-de-pesos-e-o-limite-da-aba.md), both from 2026-11-23. The affected passages are marked in the reports themselves.

| ID | Where | What was written | What is true | Primary source | Impact |
|---|---|---|---|---|---|
| E-48 ⚠️ | Report 3 (Safari and Wasm); `docs/reports/teste-mobile.md`; ADR 0005 | "After 2 or 3 ONNX Runtime sessions", every new session fails | In each Safari process, the first 3 initializations pass (15 of 15) and all from the 4th on fail (26 of 26). A visit to `/`, which runs ONNX Runtime by default, had not been counted | forensic analysis, sections 2 and 4.1 **[MEASURED]** | Living documents fixed. The "3 per process" rule matches iOS's cap of 3 fast Wasm memories |
| E-49 ⚠️ | Report 3 | Safari "reloads the page twice" before the error screen | In our case, one reload and then the error screen | forensic analysis, section 4.2 **[MEASURED]** | None: the crash marker (`C-08`, `A-04`) does not depend on the number of reloads |
| E-50 ⚠️ | Report 2 (Pillar 2, browser profile) | Wasm linear memory below 16 MiB as tab protection | It only reduces the RAM charged. Each fast Wasm memory reserves 4 GiB + 8 MiB of addresses whatever the declared size, and iOS allows 3 per process | WebKit `BufferMemoryHandle.cpp`, `OptionsList.h` and `Gigacage.h`; commit 5247798c3d0e (report 4) | Report 2's browser profile, in Rust → wasm32, would hit the same lock on the iPhone. The JavaScript fork does not use Wasm |
| E-51 ⚠️ | Report 2 (Pillar 2, browser profile) | OPFS streaming into VRAM *slabs* works around the browser's memory "walls" | It works around the load peak and the per-*buffer* limits. In iOS Safari, every `GPUBuffer` is charged to the tab (cap of ~1.5 to 2 GB, which does not rise by *entitlement*), so the resident model remains limited by the tab | WebKit commit 276332@main; bugs 277848 and 274637 (report 4) | Getting past the cap requires out-of-core execution (`C-07`) |
| E-52 ⚠️ | Report 2 (Pillar 2, WGSL intrinsics) | `enable subgroups;` (`subgroupAdd`, `subgroupMax`) in the browser-profile kernels | The lab iPhone (Safari 26.6.3) does not expose `subgroups`. It exposes `shader-f16` and `packed_4x8_integer_dot_product` | `bench/results/2026-11-22-iphone-0229-sonda.json` **[MEASURED]** | Kernels with reduction in *workgroup* memory by default; `subgroups` only as an optional path |
| E-53 ❓ | Report 2 (table 2) | Per-tab budgets of 3 to 4 GB in macOS Chrome and of ~4 GB in Windows Chrome | Without verification. A claim about Chrome's memory accounting did not hold up in the verification of report 4 | report 4, section 6 | The desktop budgets come out of the measurement (`C-01`) |

---

## 8. Audit of 2026-11-25: the model assembly line

This section checks the model ladder of track C and what ADR 0005 and report 3 said about exports, against the [deep research](../docs/reports/pesquisa-modelos-browser.md) and, through it, against the Hugging Face API read byte by byte (`?blobs=true`). The affected passages are marked in the documents themselves.

| ID | Where | What was written | What is true | Primary source | Impact |
|---|---|---|---|---|---|
| E-54 ❌ | ADR 0005 (context); `ROADMAP.md`, track C; report 3 | "No candidate above 150M has a published browser export" | There **are** exports, and one has measured WebGPU execution: Laya 421M in q4 (466,556,876 B) runs at p50 **361 ms** (fp32 of 1.69 GB at 265 ms), with a live demo; and `julia-1` has an official WebGPU adapter (75.47 ms per decision, 100/100 equal to the reference). What is missing is a **first-party export, with a decision head and calibration** | HF API with `?blobs=true`; cards of the two repositories **[MEASURED]** | ADR and roadmap fixed with a dated note; the justification for the port is no longer "it does not exist" and becomes "it does not exist with a head, calibration and measured memory" |
| E-55 ❌ | `ROADMAP.md`, track C | `laya-multilingual` "in q8 (332.2 MB)", in the ≤ 400 MB band | There **is no q8 artifact.** The official repository has `model.safetensors` fp16 of 643,835,514 B and no ONNX/GGUF; the only browser artifact is the ONNX fp16 of **647,389,759 B (617.4 MiB)**, and it is **only the encoder** (`ModernBertForMaskedLM`) | HF API (`convaiinnovations/laya-multilingual`, `onnx-community/laya-multilingual-ONNX`) **[MEASURED]** | The line moves to ≤ 1 GB; `C-04` now includes the head and calibration; the 326.21 MiB in README §5.2 is arithmetic, not an artifact |
| E-56 ❌ | `ROADMAP.md`, track C; report 3 | `tasksource-decider-nano` "284.2 MiB published"; `vela3-fast` "int8 of ~363 MiB, estimated" | The 284.2 MiB are the `model.safetensors` of 298,044,578 B of the **base** model; the ONNX repository publishes **eight** variants (q4f16 of 139,968,832 B; int8 of 149,775,179 B). The int8 of `vela3-fast` published by third parties has **452,419,048 B (431.5 MiB)** | HF API (`Hyphonical/…-ONNX`, `tasksource/…`, `altertable-ai/vela3-fast-onnx-int8`) **[MEASURED]** | Lines fixed with the concrete variant; `vela3-fast` leaves the ≤ 400 MB band |
| E-57 ⚠️ | `ROADMAP.md`, track C | `jev-ettin-150m-v16` without an identified repository | The repository is **`Elfsong/jev-ettin-150m-v16`** (Apache-2.0 with `LICENSE` and `NOTICE`, 149,610,241 parameters, `usedStorage` of 598,455,652 B) and it **does not publish ONNX** | HF API **[MEASURED]** | Name fixed; the conversion remains ours (`C-02`) |
| E-58 ⚠️ | Report 3; `ROADMAP.md`, track C | No candidate in the ladder with **measured** Portuguese | `julia-1` (144.3M, Apache-2.0, Q8 of 168,166,400 B, **official** ONNX + WebGPU adapter) measures **86.25% on MASSIVE pt-PT** | `SupersonicLabs` card and export **[MEASURED]** | Enters as a candidate of the ≤ 400 MB band; `DC-01` gains an activity to port it |

**What remains without verification in this audit:** the numerical values of Decision Index 0.4.1 were not re-read (the sources used are the cards and the public board); no model was run by us — all times are from third parties; and `Adjudex-0.8B`, `GS1-0.8B` and `Stealth Sheep 2B` remain without a resolved repo id, hence with unverified sizes.
