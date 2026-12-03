# Google MediaPipe Decision Maker vs SOM WebCore — Laya, browser, same corpus

**Date:** 2026-12-03. **Status:** preliminary — one run per environment, self-measured, without independent replication (see §8). **Model:** multilingual Laya, decision only (`boolean`/`choice`/`score`), no LLM.
**Kit compared:** `@mediapipe/tasks-decision` 1.2.3 + `laya_s256.task` (678,477,844 B, SHA-256 `8cb730b8…64c24e`).
**Project engine:** `@som-web/core` + `@som-web/engine` over the multilingual Laya F16 (643,835,514 B + tokenizer), revision `44240c3`.
**Question:** run Google's kit on the same corpus and compare it with the project engine; decide whether it is worth stopping the project and collaborating with the kit.

> All numbers are **[MEASURED]** in this session, on this machine and on the Mac mini, unless noted. The measurements are self-measurement (the project measures its own engine); there is no third-party replication.

## 1. Summary

- **Same model, equivalent results.** In the corpus's 156 question decisions, the kit and SOM WebCore agree on the label **98.72%** of the time (154/156). The two disagreements are mathematical ties: `is_spam` with P(true) 0.498 vs 0.517 and a `score` question with a practically uniform distribution (score 1.995 vs 2.003). There is no evidence of a quality difference between them in this sample.
- **SOM WebCore is faster at p50 in all four measured combinations:** 2.1× on Chrome/RTX 4070, 6.7× on Chrome/Mac M1, 1.95× on Safari/M1 and 2.05× on the Android emulator's Chromium. At p95, SOM wins in three (1.3× to 1.8×) and **loses on Safari** (757 ms vs 392 ms): the kit has a better tail on the Mac's WebKit.
- **The kit uses more memory:** on Android, peak PSS **1,614.9 MiB vs 698.5 MiB** (2.3×); on Windows, renderer RSS **1,685 MiB vs 788 MiB** and dedicated GPU **665 MiB vs 602 MiB**; on macOS, renderer footprint **1,568 MiB vs 341 MiB** and GPU footprint **957 MiB vs 337 MiB**.
- **The kit is slower to start:** first decision (navigation → first result) 21.7 s vs 9.0 s on Windows; 25.2 s vs 8.2 s on Chrome/Mac; 6.5 s vs 3.9 s on Safari; 57.5 s vs 27.0 s on the Android emulator. Part of that is the first `evaluate()` compiling the schema; in production, `setSchema`/`classify` may shorten the start-up.
- **The kit is the official, multiplatform route; SOM is the standard-API route and independent measurement.** The kit runs on Web, Android, iOS, Python and Flutter and has its own API (multimodal, Jev/JSON Schema, batch, `predictionSet`, `prewarm`). SOM implements Chrome's `DecisionModel` surface and measures parity between engines, with OPFS and no telemetry. The kit's weak point in the browser: WebGPU required, WebKit only with Laya, GLiNER not in the browser, a 256-token context in the `s256` bundle (the corpus has long items) and no shared download between sites.
- **Simulated iPhone: no WebGPU.** `navigator.gpu` exists, but `requestAdapter()` returns `null` (Safari 27.0, iOS 27.0, Xcode 27.1). The SOM engine **does not run** there; the kit only has the CPU path (see §7). The useful WebKit/Apple comparison is the Mac's Safari 27.2 with WebGPU.
- **Recommendation:** **do not shut the project down; freeze the engine's expansion and turn it into a conformance/benchmark layer + polyfill, collaborating with the kit.** If the goal is only "having decisions in the browser", the kit already solves it and the engine is dispensable; if the goal is the standard API, independent evidence and mobile, the project still has value — but it should not compete with the kit on distribution. Details in §9.

## 2. Method

- **Corpus:** the T-milestone fixed corpus (`bench/spike-mobile/corpus.json`): 66 entries, 13 schemas, 34 in English and 32 in Portuguese, `boolean`, `choice` with 2 to 8 options and `score` with 4 to 5 levels; four long items (≈300–500 tokens).
- **Protocol:** one decision per item; all items once (first pass); 3 warm-ups; **100 warm decisions** in rotation; p50/p95/p99 statistics by linear interpolation; the JSON keeps the answers for the comparison.
- **SOM:** `bench/harness/` harness with `engine=core-som`, `model=laya-multilingual`, `preference=capability`, `languages=pt,en`; the model is served locally and stored in OPFS, verified block by block by SHA-256. No network during `decide()`.
- **Kit:** `bench/spike-mobile/kit/` page with `DecisionMaker.evaluate(input, schema)` per item, `delegate: GPU` (confirmed in the report), `maxNumTokens: 256`, the same corpus and the same rotation; the model is served locally and the page report says which delegate was used.
- **Machines:**
  - Acer Windows 11, Chrome 158.0.8127.91, RTX 4070 Laptop;
  - Mac mini M1 (16 GB), macOS 27.2, Chrome 158.0.8127.107 and Safari 27.2;
  - Chromium 160.0.8195.0 on the Android emulator `jev_playstore_36` (Android 16/API 36, host GPU over Vulkan; not a real phone).
  - iPhone 18 Pro simulator (iOS 27.0), Safari 27.0 — no WebGPU (see §7).
- **Memory:** on Windows, process RSS/private and `GPU Process Memory` counters (`desktop-memory.mjs`); on macOS, RSS + `phys_footprint`; on Android, PSS of each Chrome process (`dumpsys meminfo`); in the harness, the engine's live GPU bytes; the kit has no GPU memory API, so the kit's memory is that of the browser processes.
- **Answer comparison:** winning label per question, MAE of the label-aligned probabilities and the absolute difference between the harness `score` (Chrome 160, `Σ i·pᵢ`) and the kit's `expectedScore`. `confidence` is **not** compared: the two APIs define it differently.

## 3. Latency

Values in ms; "first decision" = from navigation to the first answer. `p50/p95` = 100 warm decisions.

| Environment | SOM p50 / p95 | Kit p50 / p95 | p50 SOM÷kit | p95 SOM÷kit | 1st decision SOM / kit |
|---|---:|---:|---:|---:|---:|
| Acer, Chrome 158, RTX 4070 | **38.4 / 67.2** | 80.9 / 86.5 | 0.47 | 0.78 | **9.0 s** / 21.7 s |
| Mac mini, Chrome 158, M1/Metal | **118.0 / 438.8** | 789.7 / 797.8 | 0.15 | 0.55 | **8.2 s** / 25.2 s |
| Mac mini, Safari 27.2, M1/WebGPU | **199.0** / 757.0 | 387.0 / **392.1** | 0.51 | 1.93 | **3.9 s** / 6.5 s |
| Acer, Chromium 160 on the Android emulator (host GPU) | **45.4 / 91.3** | 93.3 / 140.0 | 0.49 | 0.65 | **27.0 s** / 57.5 s |
| Simulated iPhone (iOS 27.0, no WebGPU) | does not run (no adapter) | see §7 | — | — | — |

- **Acer:** SOM first pass 38.5/69.3; kit 79.3/85.0. The kit is more stable (p95 86.5) than SOM (p95 67.2 is already good; SOM has spikes up to 304 ms in the first pass).
- **Mac Chrome:** the kit is ~6.7× slower at p50 (790 ms). Safari on the same Mac gives 387 ms, which makes the Chrome/Mac result the worst case for the kit in this matrix; it was not possible to confirm in the console whether there was an internal fallback to CPU.
- **Safari:** SOM is ~2× faster at p50, but the kit is ~1.9× better at p95. The kit has a bimodal distribution (min. 128 ms) and a short tail; SOM has a long tail (p95 757 ms).
- **Android:** the kit is ~2× slower at p50 and ~1.5× at p95; the kit's create (32.5 s) includes downloading the 678 MB bundle over `adb reverse`; SOM (23.5 s) includes 644 MB.
- **First `evaluate`:** in the kit, the first decision includes compiling the schema (15.6 s on the Acer; 15.7 s on the Mac; 2.1 s on Safari; 25.0 s on Android); in SOM, the first decision includes the engine's first pass. An integration that fixes the schema (`setSchema` + `classify`) should shorten the kit's start-up; it was not measured.

## 4. Memory

| Environment | SOM | Kit | Note |
|---|---:|---:|---|
| Acer / Chrome | live GPU **269.5 MB**; renderer RSS **788 MiB**; dedicated GPU **602 MiB** | renderer RSS **1,685 MiB**; dedicated GPU **665 MiB** | The kit keeps the `.task` (678 MB) and the runtime in the renderer; SOM keeps the embedding table off the GPU. |
| Mac / Chrome | live GPU **269.5 MB**; GPU footprint 337 MiB; renderer footprint **341 MiB** | GPU footprint **957 MiB**; renderer footprint **1,568 MiB** | `phys_footprint`; the kit asks for ~4.6× more in the renderer. |
| Android / Chromium 160 | peak PSS **698.5 MiB** (median 614.6) | peak PSS **1,614.9 MiB** (median 1,465.6) | PSS of all Chrome processes; the kit takes ~2.3× more. |
| Mac / Safari | live GPU **269.5 MB**; small JS heap | no process sampling | For the kit on Safari there is only the JS heap; GPU memory is not exposed. |

- **SOM:** 269.5 MB of live GPU is the engine's value in every environment (table off the GPU), and `destroy()` gives everything back (0 at the end).
- **Kit:** does not expose GPU memory; the numbers are from the process. On Android, peak PSS occurs during the model load and the first pass; the median shows that the footprint stays high (1.4–1.5 GiB) during use.

## 5. Quality (same model, same question)

156 question decisions (66 entries × 1–3 questions), identical in all four environments:

| Type | n | Label agreement | Probability MAE | \|Δ score\| |
|---|---:|---:|---:|---:|
| Overall | **156** | **98.72%** (154/156) | **0.0739** | **0.2705** |
| `choice` | 72 | **100%** | 0.0203 | — |
| `boolean` | 41 | 97.56% | 0.1425 | — |
| `score` | 43 | 97.67% | 0.0981 | 0.2705 |

- **The two disagreements are ties, not quality errors:**
  - `en-33 / is_spam`: SOM `false` with P(true) = **0.4975**; kit `true` with P(true) = **0.5165**. 2.7 percentage points from the threshold.
  - `pt-06 / urgencia`: SOM label `1`, kit label `5`, but the distributions are practically uniform (≈0.20 at each level) and the score is **1.995 vs 2.003** — the `argmax` changes because of rounding noise, not a difference in judgment.
- **Agreement is identical on all four machines** (same corpus, same labels, same probabilities), which confirms that both run the same model family and that the comparison is deterministic.
- **What was not measured:** quality against a human ground truth (the project's `C-09`/`R-08` measures Laya's provisional accuracy: 65.3% in pt-BR and 64.0% in English). This round measures **equivalence between implementations**, not accuracy. The kit was not compared with the project's PyTorch oracle; SOM already has measured parity with that oracle (Δp ≤ 1.73e-5, top-1 156/156).
- **Context:** the kit bundle is `s256` (256 tokens); four corpus items have 300–500 tokens and are truncated by the kit. SOM uses the catalog's 8192-token window. The high agreement despite that suggests truncation did not change the labels in this sample, but it is a real contract difference: for long texts, the `s256` kit is not equivalent to SOM. There is `laya_s512` (679 MB) for 512 tokens.

## 6. Everything else that separates the two proposals

| Dimension | SOM WebCore | MediaPipe Decision Maker |
|---|---|---|
| **API** | Chrome's `DecisionModel`: `availability/create/decide/destroy`, `boolean`/`choice`/`score`, the same validations and messages; RFC-0006 progress extensions | Its own API: `DecisionMaker.evaluateBoolean/Choice/Score`, `evaluate/evaluateBatch/classify`, `setSchema`, `prewarm`, `predictionSet`, Jev and JSON Schema; it is **not** Chrome's surface |
| **Platforms** | Browsers with WebGPU (Chromium, WebKit, Gecko measured); real iPhone working; no fallback without a GPU (`unavailable`) | Web, Android, iOS, Python and Flutter; in the browser it requires WebGPU; WebKit only runs Laya; `.litertlm` (EmbeddingGemma 2, Gemma 4) requires WebGPU; GLiNER does not run in the browser |
| **Native mobile** | Not the target (it is a Web library) | Yes: native MediaPipe on Android/iOS |
| **Context** | 8192 tokens (Laya catalog) | 256 tokens in the `s256` bundle; 512 in `s512` |
| **Storage** | OPFS with block-by-block SHA-256 verification; experimental shared download between sites (Cross-Origin Storage) | Each site downloads the model; no sharing between sites; the bundle card publishes SHA-256 and the runtime verifies the file |
| **Telemetry** | None (the project declares zero telemetry) | The package README says MediaPipe sends API performance/usage metrics to Google |
| **License** | Apache-2.0 (code and docs); Laya weights Apache-2.0 | Package Apache-2.0; bundle and models Apache-2.0 (mmBERT-base MIT) |
| **Distribution** | npm alpha ready, publication postponed by the owner (`R-13`); public demo on GitHub Pages | Public npm (`@mediapipe/tasks-decision` 1.2.3), installable today |
| **Maintenance** | Own engine, project governance | Google AI Edge/MediaPipe team; updates and new models in the same package |
| **Known risk** | Self-measurement, no external replication; npm postponed | Public issue #97: the Laya S256 gave wrong answers in Google's demos on 2026-11-12 (not reproduced in this sample); the Web runtime ignores `normalizePrior`/`scoringMode` |

## 7. Simulated iPhone (Mac mini) and what it actually measures

- **Probe (2026-12-03):** Safari 27.0 / iOS 27.0, `navigator.gpu` exists, `requestAdapter()` returns **`null`** for both `powerPreference` values (high-performance and low-power). WebAssembly: SIMD yes, threads no, relaxed SIMD no, JSPI yes. It is the same result as 2026-11-21: **the simulator has no WebGPU** ([MACMINI.md §5](../../bench/spike-mobile/MACMINI.md)).
- **SOM:** the engine requires a WebGPU adapter; the simulator has none. The harness answered `availability() = "unavailable"` and all 13 sessions failed in `create()` with `NotSupportedError: The model is not available on this device.` (66 answers, `status: failed` in `bench/results/2026-12-03-som-ios-sim.json`). There is no latency number to compare.
- **Kit:** the `delegate: CPU` path was tried in the simulator with the `.task` bundle (the Laya `.task` accepts CPU on the Web, unlike `.litertlm`). `create()` completed in **5.2 s**, but the first `evaluate()` **did not finish within 300 s**; the run was recorded as a timeout with the last stage `create-done` (`bench/results/2026-12-03-kit-ios-sim.json`). The kit's CPU path in the simulator is not usable for this comparison.
- **Conclusion:** the iPhone simulator **is not useful** for comparing WebGPU; it is useful to prove that the simulated WebKit route has no adapter. The valid Apple/WebKit comparison is the **Mac's Safari 27.2 with WebGPU** (the "Mac mini / Safari" row above), which measures Apple's WebKit engine over Metal, not an iPhone's hardware. For the real iPhone, SOM already has the working run of 2026-12-02 (678.21 MB served and a decision on the device); the kit has not yet been measured on a real iPhone.
- **Causes and reproduction:** the dedicated study in [`ios-simulator-webgpu-2026-12-03.md`](ios-simulator-webgpu-2026-12-03.md) shows why there is no WebGPU in the simulator, why the SOM engine does not run there and why the kit's original timeout (300 s) was not reproduced (the same full configuration on 2 items + 1 warm-up in a controlled repetition).

## 8. Threats to validity

- **Self-measurement:** SOM measures its own engine and the harness is not audited by third parties; the kit is measured by the project's page. There is no standardized public benchmark of decisions in the browser.
- **Emulators are not phones:** Android is x86_64 with an RTX 4070 over Vulkan; the simulated iPhone has no GPU. No real smartphone latency was measured in this round.
- **One run per environment:** there is no repetition/confidence interval in this matrix; the CV of the p50 of the same engine in the same environment has already been measured between 0.1% and 21% depending on the environment ([harness-de-benchmark.md](harness-de-benchmark.md)).
- **The kit's protocol is not the kit's optimum:** `evaluate(input, schema)` per item recompiles the schema; an integration with `setSchema`/`classify` may start up better. Warm latency (p50/p95) is already stabilized and should not change much.
- **The kit on Chrome/Mac (790 ms) was not explained:** it may be an inefficiency of the WebGPU delegate on Metal/D3D, or an unreported internal fallback; Safari on the same Mac gives 387 ms. It remains an open question.
- **Context:** the `s256` kit truncates long items; SOM sees 8192 tokens. The measured quality is that of texts ≤256 tokens in the kit's practice.
- **Memory:** different methods per platform (RSS/private, footprint, PSS); comparisons only within the same platform.
- **Kit and native Chrome:** the kit is not the Decisions API; the conclusion "the kit can replace the project" is about the function (decisions in the browser), not about API compatibility.

## 9. Decision: stop the project and collaborate?

**Short answer: do not shut the project down; change its role.** The kit wins on distribution and platform coverage; SOM wins on p50, memory, the standard API and independent evidence. The overlap is large, but not total.

**What the kit already solves better (and the project should not try to duplicate):**
1. **Distribution:** public npm package, Google team, native Android/iOS, Flutter, Python.
2. **Models and modalities:** EmbeddingGemma 1/2, Laya, GLiNER2.5-Decide, Gemma 4; image and audio; Jev/JSON Schema; batch and `predictionSet`.
3. **Maintenance:** updates and new models arrive without work from the project.

**What SOM still has that the kit does not:**
1. **Chrome's Decisions API surface**, line by line, with parity and identical messages — it is what allows application code to run on the native API and on the library without changes.
2. **Performance and memory:** 2.1× (Windows), 2.05× (Android), 1.95× (Safari) and 6.7× (Chrome/Mac) faster at p50; 2.3× less PSS on Android; less memory on the desktop. On Safari, the kit has a better p95.
3. **Independent and reproducible measurement** (parity 7.2e-6–1.7e-5, Chromium/WebKit/Gecko matrix, real iPhone, OPFS/SHA-256, no telemetry).

**Recommendation (the decision I make alone, as asked):**
1. **Freeze the engine's expansion** for 30 days: do not add new models, backends or optimizations; keep fixes and security.
2. **Make the kit the recommended production route** in the examples/documentation where distribution and native mobile matter; keep SOM as the **polyfill/reference implementation of Chrome's API** and as an **independent benchmark**.
3. **Publish this comparison and the raw data**, and send it to Jason Mayes and the Chrome Built-in AI/MediaPipe team, with three objective questions: (a) is the kit the recommended route until the Decisions API leaves the flag? (b) are mobile/Safari support and `s512` on the roadmap? (c) will Chrome's API converge with the kit's schema?
4. **Contribute what the project has that is unique:** issue #97 (Laya S256 reproduction/parity), mobile/WebKit evidence, OPFS/SHA-256 and the comparable corpus; apply to Web AI Monthly and to the Web AI Summit 2027 RFP.
5. **Decide in 30 days with data:** if Google answers and there is collaboration, keep SOM as a conformance/polyfill layer (and eventually use the kit as a backend). If there is no answer and the cost of maintaining the engine weighs, **archive the engine and keep the harness/polyfill** — in that scenario, "stopping the engine" is rational; "stopping the whole project" is not, because the evidence and standard-API value would still exist.

**If the only question is "which one to choose to produce decisions in the browser today?":** for platform coverage and maintenance, **kit**; for performance/memory and Chrome API compatibility, **SOM WebCore**. For the project's mission (standard API, mobile first, evidence), **both, with different roles**.

## 10. How to repeat

```bash
# 1. kit (Acer, Chrome): model + package once
mkdir -p "$LOCALAPPDATA/som-webcore/models/kit"
curl -L -o "$LOCALAPPDATA/som-webcore/models/kit/laya_s256.task" \
  https://huggingface.co/litert-community/MediaPipe-DecisionMaker-Laya/resolve/main/laya_s256.task
npm install --no-save --prefix bench/spike-mobile @mediapipe/tasks-decision@1.2.3

# 2. server (Acer: 8381; Mac: 8481 with SOM_MODEL_CACHE from the external HD)
SOM_MODEL_CACHE="$LOCALAPPDATA/som-webcore/models" node bench/spike-mobile/serve.mjs --port 8381

# 3. kit and SOM, same corpus
node bench/spike-mobile/run-desktop.mjs --browser stable --no-api --fresh --timeout 900 \
  --result 2026-12-03-kit-acer \
  --url "http://localhost:8381/kit/index.html?coi=1&warm=100&warmup=3&name=2026-12-03-kit-acer"
node bench/spike-mobile/run-desktop.mjs --browser stable --no-api --fresh --timeout 900 --click "#go" \
  --result 2026-12-03-som-acer \
  --url "http://localhost:8381/harness/?engine=core-som&model=laya-multilingual&preference=capability&languages=pt,en&warm=100&warmup=3&sessions=5&sessionDecisions=2&frames=0&name=2026-12-03-som-acer"

# 4. comparison
python3 bench/spike-mobile/kit/compare.py \
  bench/results/2026-12-03-som-acer.json bench/results/2026-12-03-kit-acer-full.json
```

- Android: see `bench/spike-mobile/kit/README.md` (§ Android).
- Safari/Mac: see `bench/spike-mobile/kit/README.md` (§ Mac) and `MACMINI.md`; the harness uses `lab=no-gesture`.
- Simulated iOS: `probe.html` (probe) and `?delegate=CPU&limit=2` in the kit; SOM does not run without WebGPU.

## 11. Artifacts

- Raw results: `bench/results/2026-12-03-kit-*.json`, `bench/results/2026-12-03-som-*.json`, `bench/results/2026-12-03-ios-sim-probe.json`, `bench/results/2026-12-03-kit-ios-sim.json` and `bench/results/2026-12-03-som-ios-sim.json`.
- Consolidated summary: `bench/results/2026-12-03-kit-vs-som-summary.json`.
- Answer comparison: `bench/results/2026-12-03-kit-vs-som-quality.json` (and `2026-12-03-kit-vs-som-comparison.json`).
- Kit harness: `bench/spike-mobile/kit/` (`index.html`, `kit.js`, `compare.py`, `README.md`).
- Simulator probe report: `bench/results/2026-12-03-ios-sim-probe.json`.
- Study of the causes of the iOS discrepancy: [`ios-simulator-webgpu-2026-12-03.md`](ios-simulator-webgpu-2026-12-03.md).
