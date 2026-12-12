# Browser matrix (`A-05` and `R-09`)

Activities `A-05` and `R-09` of the [roadmap](../../ROADMAP.md): the library in each browser and GPU that this machine reaches ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)); macOS Safari was measured on the **Mac mini M1**, with the owner's authorization on 2026-12-02 (the [`macmini` skill](https://github.com/frederico-kluser/macmini) governs the bench, and the previous rule of “do not use the Mac mini” is replaced by the decision recorded in the 2026-12-02 plan). `A-05` measured the TS-Ettin-17M and the English Laya, before ADRs 0014 and 0015; `R-09` repeats the matrix with the **multilingual Laya**, the only model in the catalog and the one the product delivers. The suite in each combination is the harness ([`bench/harness/`](../../bench/harness/)) through `DecisionModel`: the 66 requests of the bench corpus (156 questions, 80 in English and 76 in Portuguese), compared answer by answer with each model's oracle ([`tests/fixtures/`](../../tests/fixtures/)). Labels as in the [methodology](../METHODOLOGY.md#rotulos).

**Environment [MEASURED]** — Acer Predator PHN16-72 (Windows 11 Home 10.0.26200, Intel i9-14900HX, 32 GB), the machine of [ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md). The versions and GPUs come from each run (`environment` of the result): Chrome stable **158.0.8127.91**, Edge stable **158.0.4370.45**, Chrome Canary **160.0.8174.2**, Firefox **160.0.1** and the Chromium **160.0.8195.0** of the Android emulator (Android 16, AVD `jev_playstore_36`, host computer GPU through Vulkan). The GPUs are those of the measured WebGPU adapter: RTX 4070 Laptop (`nvidia`/`lovelace`) in Chrome stable (D3D12) and in the emulator (Vulkan); Intel UHD (`intel`/`gen-12lp`) in Edge and in Canary. Firefox does not expose the adapter vendor (its WebGL says `Intel, Intel(R) HD Graphics`).

**Safari environment [MEASURED]** — Mac mini M1 (`Macmini9,1`), 16 GB, macOS **27.2** (26B123), Safari **27.2** (22625.2.8.11.9), with WebGPU over Metal. The 2026-12-02 probe confirms `navigator.gpu` and `requestAdapter()` with an adapter, 2 GB per buffer limits (`maxBufferSize` 2,147,483,644 B) and the `shader-f16`, `timestamp-query` and `texture-compression-*` features; it is in [`bench/results/2026-12-02-a05-sonda-safari-macmini.json`](../../bench/results/2026-12-02-a05-sonda-safari-macmini.json) **[MEASURED]**.

## 1. The multilingual Laya matrix (`R-09`)

**Parity with the oracle and warm `decide()` per browser** **[MEASURED]**. The model is the `laya-multilingual` of revision `44240c3` (643,835,514 B in F16, pinned by SHA-256 in the [catalog](../../models/catalog.json)); the library chose it in every combination (`tier laya-multilingual/original`, `preference: "capability"`, execution in the *worker*). Each run made 200 warm decisions after 3 discarded, with 2 to 4 questions per decision. In parity, Δp is the largest absolute probability difference per option and top-1 is counted only where the reference margin is ≥ 0.01 (near-ties are not a criterion, [methodology §6](../METHODOLOGY.md#paridade)).

| Browser | WGSL compiler / GPU | Max Δp, top-1 (margin ≥ 0.01) | Warm `decide()`: p50 / p95 | `availability()` | Results |
|---|---|---|---|---|---|
| Chrome stable 158, Windows | Tint (Dawn), D3D12, RTX 4070 | 1.73e-5, 156/156 (153/153) | **38 ms / 67 ms** | `downloadable` → `available` | [`…-chrome-stable-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-chrome-stable-r1.json), [`-r2`](../../bench/results/2026-12-01-r09-laya-multilingue-chrome-stable-r2.json) |
| Edge stable 158, Windows | Tint (Dawn), D3D12, Intel UHD | 1.10e-5, 156/156 (153/153) | **275 ms / 1.13 s** | `downloadable` → `available` | [`…-edge-stable-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-edge-stable-r1.json), [`-r2`](../../bench/results/2026-12-01-r09-laya-multilingue-edge-stable-r2.json), [`-r3`](../../bench/results/2026-12-01-r09-laya-multilingue-edge-stable-r3.json) |
| Chrome Canary 160, Windows | Tint (Dawn), D3D12, Intel UHD | 1.10e-5, 156/156 (153/153) | **293 ms / 1.21 s** | `downloadable` → `available` | [`…-chrome-canary-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-chrome-canary-r1.json), [`-r2`](../../bench/results/2026-12-01-r09-laya-multilingue-chrome-canary-r2.json) |
| Firefox 160, Windows | Naga (wgpu), GPU chosen by Firefox | 1.24e-5, 156/156 (153/153) | **402 ms / 1.41 s** | `downloadable` → `available` | [`…-firefox-160-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-firefox-160-r1.json), [`-r2`](../../bench/results/2026-12-01-r09-laya-multilingue-firefox-160-r2.json) |
| Chromium 160.0.8195, Android emulator | Tint (Dawn), Vulkan, RTX 4070 of the computer | 1.24e-5, 156/156 (153/153) | **27.6 ms / 62.2 ms** | `downloadable` → `available` | [`…-emulador-chromium160-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-emulador-chromium160-r1.json), [`-r2`](../../bench/results/2026-12-01-r09-laya-multilingue-emulador-chromium160-r2.json) |
| **Safari 27.2, Mac mini M1** | **WebKit (Metal), Apple M1** | **7.22e-6, 156/156 (153/153)** | **198 ms / 757 ms** | `available` (probe) | [`…-safari-27.2-r1`](../../bench/results/2026-12-02-r09-laya-multilingue-safari-27.2-r1.json), [`-r2`](../../bench/results/2026-12-02-r09-laya-multilingue-safari-27.2-r2.json) |

- **Every combination meets the tolerance.** The worst Δp is 1.73e-5, against Δp ≤ 1e-3 from the methodology for the engine versus the oracle in F16; top-1 is 156/156 in all of them and 153/153 when only the questions with reference margin ≥ 0.01 are counted. The three questions outside that count have a reference margin below 0.01. **[MEASURED]**
- **By language:** English, 80 questions, maximum Δp from 5.90e-6 to 1.24e-5 and top-1 78/78 in every browser; Portuguese, 76 questions, maximum Δp from 9.76e-6 to 1.73e-5 and top-1 75/75 in all of them. **[MEASURED]**
- **What is compared.** The 156 bench-corpus questions are all in the oracle's 338 requests (`tests/fixtures/laya-multilingual/reference.json`): `parity.py` left none without a reference. Parity for all 338 requests was measured on Dawn in Node in [`C-04`](laya-no-navegador.md): Δp ≤ 1.73e-5 and top-1 326/326 with the same oracle. **[MEASURED]**
- **The maximum Δp depends on the GPU and the compiler,** as in the old matrix: 1.73e-5 on the RTX through Chrome stable's D3D12; 1.10e-5 on the Intel UHD of Edge and Canary; 1.24e-5 on Firefox's Naga and on the emulator's Vulkan. The same WGSL runs on both compilers with parity intact. **[MEASURED]**
- **Repeatability.** Two runs per browser, the second with the weights already in the browser's storage: coefficient of variation of p50 of 0.13% (Chrome stable), 7.3% (Edge, over three runs), 0.50% (Canary), 0% (Firefox) and 0.18% (emulator) — within the 10% of the [methodology](../METHODOLOGY.md#medicao). The table uses the first run of each browser, the first-visit one. **[MEASURED]**
- **First decision:** 11.7 s in Chrome stable, 12.1 s in Edge, 14.3 s in Canary, 24.9 s in Firefox and 19.2 s in the emulator, with the 644 MB coming from the bench's local server (in the emulator, in 128 MiB parts through `adb reverse`); with the weights stored, 3.0 s, 4.6 s, 6.2 s, 22.2 s and 4.9 s. None of the five combinations had a long task or a failure; both back-to-back sessions finished in all of them. **[MEASURED]**
- **Where there is no WebGPU, `availability()` answers `"unavailable"`:** negative control with Firefox 160 and `dom.webgpu.enabled=false` — `navigator.gpu` absent, `availability()` `"unavailable"`, `create()` refusing with `NotSupportedError` and the reason recorded in the result ([`…-firefox-160-sem-webgpu`](../../bench/results/2026-12-01-r09-laya-multilingue-firefox-160-sem-webgpu.json)). **[MEASURED]** It is the answer that [ADR 0010](../adr/0010-da-01-sem-webgpu.md) requires; none of the five combinations in the list went without WebGPU on this machine.
- **Safari 27.2 on the Mac mini:** parity of **7.22e-6** and top-1 **156/156** (153/153 with margin ≥ 0.01), warm `decide()` **198/198 ms** (p50) and **757/769 ms** (p95) in the two repetitions; both back-to-back sessions finished, with no failures, with **269.5 MB** of live GPU memory and the first decision in **1.38–1.41 s**. The repetition uses the weights already in OPFS; the coefficient of variation of p50 is **1.0%**. **[MEASURED]** The results were obtained with the bench mode `lab=no-gesture` (the URL is recorded in the result), because the Mac mini does not have Safari WebDriver automation authorized; the production path with a gesture was not changed — the mode only waives the click the harness requires, and the library still requires activation in normal use. **[MEASURED]**
- **The emulator's Chromium only has WebGPU with the flags** `--enable-unsafe-webgpu --enable-features=Vulkan --ignore-gpu-blocklist` (without them `requestAdapter()` returns `null`; [EMULADOR.md, section 7](../../bench/spike-mobile/EMULADOR.md#7-webgpu-in-the-emulator-chromium-x86-64-and-host-gpu)). The measurements in this table used them. **[MEASURED]**

## 2. The `A-05` matrix (record)

The old matrix, with the TS-Ettin-17M (`q8f16` artifact) and the English Laya (the published F16 file), kept as a record: the English model left the catalog ([ADR 0014](../adr/0014-so-o-laya-multilingue.md)) and the TS-Ettin left with [ADR 0015](../adr/0015-sem-modelos-pequenos.md). Measured on 2026-11-30 and 2026-12-01.

| Browser | WGSL compiler / GPU | TS-Ettin-17M: max Δp, top-1 | TS-Ettin: p50 | Laya: max Δp, top-1 | Laya: p50 | Results |
|---|---|---|---|---|---|---|
| Chrome stable 158, Windows | Tint (Dawn), D3D12, RTX 4070 | 5.19e-3, 155/156 | 6.8 ms | 7.69e-6, 156/156 | 77 ms | [`…-matriz-stable-ts`](../../bench/results/2026-12-01-matriz-stable-ts.json), [`…-matriz-stable-laya`](../../bench/results/2026-12-01-matriz-stable-laya.json) |
| Edge stable 158, Windows | Tint (Dawn), D3D12, Intel UHD | 5.19e-3, 155/156 | 16.5 ms | 1.47e-5, 156/156 | 818 ms | [`…-matriz-edge-ts`](../../bench/results/2026-12-01-matriz-edge-ts.json), [`…-matriz-edge-laya`](../../bench/results/2026-12-01-matriz-edge-laya.json) |
| Chrome Canary 160, Windows | Tint (Dawn), D3D12, RTX 4070 | 5.19e-3, 155/156 | 7.0 ms | 7.69e-6, 156/156 | 77 ms | [`…-canary-rtx4070-core-som-1`](../../bench/results/2026-11-30-harness-chrome-canary-rtx4070-core-som-1.json), [`…-laya-canary-rtx-4070`](../../bench/results/2026-12-01-laya-canary-rtx-4070.json) |
| Chrome Canary 160, Windows | Tint (Dawn), D3D12, Intel UHD | 5.19e-3, 155/156 | 20 ms | 1.47e-5, 156/156 | 746 ms | [`…-canary-intel-core-som-1`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-1.json), [`…-laya-canary-intel-uhd`](../../bench/results/2026-12-01-laya-canary-intel-uhd.json) |
| **Firefox 160, Windows** | **Naga (wgpu), GPU chosen by Firefox** | 5.19e-3, 155/156 | 200 ms | **6.5e-6, 156/156** | 1.0 s | [`…-harness-firefox160-intel-core-som`](../../bench/results/2026-12-01-harness-firefox160-intel-core-som.json), [`…-laya-firefox160`](../../bench/results/2026-12-01-laya-firefox160.json) |
| Chromium 160, Android emulator | Tint (Dawn), Vulkan, RTX 4070 of the computer | 5.19e-3, 155/156 | 18 ms | 1.37e-5, 156/156 | 77 ms | [`…-emulador-chromium160-core-som-1`](../../bench/results/2026-11-30-harness-emulador-chromium160-core-som-1.json), [`…-laya-emulador-chromium160-partes`](../../bench/results/2026-12-01-laya-emulador-chromium160-partes.json) |
| Canary 160 with the emulated iPhone profile | Tint (Dawn), D3D12, Intel UHD | 5.19e-3, 155/156 | 17.5 ms | 1.47e-5, 156/156 | 733 ms | [`…-canary-intel-core-som-perfil-iphone`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-perfil-iphone.json), [`…-laya-perfil-iphone-canary-intel-uhd`](../../bench/results/2026-12-01-laya-perfil-iphone-canary-intel-uhd.json) |

The parity budget is the one from the methodology. For the Laya's F16: Δp ≤ 1e-3 and top-1 equal whenever the reference margin is ≥ 0.01. For the TS-Ettin's 8-bit artifact: Δp ≤ 0.03. **Every combination meets it.** The one TS-Ettin top-1 that differs (155/156) is a near-tie, below the 0.01 margin, and every question above it matches (138/138).

**The answers say which compiler and which GPU ran.** In Chrome, Edge and Canary with Tint, the English Laya's Δp is 7.69e-6 on the RTX and 1.47e-5 on the Intel. In Firefox, which compiles the WGSL with Naga, it is different: 6.5e-6. The same WGSL runs on both compilers, with parity intact.

## 3. Known problems, by browser

- **Firefox 160: ~100 ms per GPU wait** **[MEASURED: probe with a 256 B buffer]**. Every `mapAsync` and every `queue.onSubmittedWorkDone()` takes ~100 ms, against less than 1 ms in Chrome. It looks like a Firefox polling interval. A TS-Ettin decision with 3 or 4 questions waits twice (the queue of more than 2 command buffers and the final readback): hence the 200 ms floor. The engine waits for the queue only every 2 command buffers because WebKit can hang with a long queue (ROADMAP §6.2, decision 9); that does not change because of Firefox without measuring Safari. Correctness and memory are the same as Chrome's.
- **Firefox does not expose the GPU vendor** (`adapter.info` empty). The GPU it chose is not recorded; on this machine Firefox's WebGL says `Intel, Intel(R) HD Graphics`, and the multilingual Laya's latency (402 ms, against 293 ms for Canary on the Intel UHD) is compatible with an integrated GPU **[HYPOTHESIS]**.
- **Firefox before 141: no WebGPU** **[MEASURED: probe on Firefox 137]**. `navigator.gpu` does not exist, and the library answers `"unavailable"`, by decision ([ADR 0010](../adr/0010-da-01-sem-webgpu.md)), not by failure. The negative control in section 1 repeats that answer in Firefox 160 with the `dom.webgpu.enabled=false` preference **[MEASURED]**.
- **Chrome and Edge on Windows** choose the GPU by the Windows preference, not by the page's `powerPreference`: this machine's stable Chrome is configured for the RTX, and Edge and Canary use the Intel.
- **Chromium on Android (emulator):** `Cache.put()` refuses an entry the size of the English Laya, so large files go in 128 MiB parts ([Laya report](laya-no-navegador.md)); the multilingual one, at 644 MB, was also downloaded in parts in this measurement. WebGPU exists only with the emulator flags (`--enable-unsafe-webgpu --enable-features=Vulkan --ignore-gpu-blocklist`), and the GPU is the computer's, through Vulkan.
- **The matrix depends on the shared machine.** The `R-09` runs happened while other agents were running tests on the same machine; Edge, the most sensitive to it, needed three runs to close the CV (7.3%). The results keep the environment of each run; the repetition rules out the browser-drift hypothesis.

## 4. WGSL compilers

| Compiler | Where it runs | Status |
|---|---|---|
| Tint (Dawn) | Chrome, Edge, Canary, Android Chromium and CI (`webgpu` in Node) | all of the engine's WGSL, in every pipeline of the tests **[MEASURED]**; the multilingual Laya gave the parity of section 1 on every GPU **[MEASURED]** |
| Naga (wgpu) | Firefox 160 | the TS-Ettin and Laya kernels (encoder, head, embeddings in parts) compile and give the oracle's answers; the multilingual Laya gave parity of 1.24e-5 and top-1 156/156 **[MEASURED]**. The 8-bit ones in the matrices were not exercised, because no model in the catalog uses them |
| WebKit (Safari and Brave) | Safari 27.2 of the Mac mini M1 (Metal), and Safari 26.6.3 with Brave 26.7.3 on the owner's iPhone | the multilingual Laya compiles and gives the parity and timings of section 1 **[MEASURED]**; on the iPhone, parity 8.47e-6, top-1 156/156 and 205.5/897 ms warm p50/p95 in both browsers ([the iPhone report](iphone-2026-12-11.md)) |

## 5. What was not measured

- **iOS automation:** the iPhone has no remote automation on this bench, so the iOS rows are run by hand, one run per browser, with `lab=no-gesture` on Safari; the functional run of 2026-12-02 is in [`iphone-real-2026-12-02.md`](iphone-real-2026-12-02.md) and the measured rows of 2026-12-11 in [`iphone-2026-12-11.md`](iphone-2026-12-11.md).
- **Mac Chrome (Metal):** not measured; the Mac mini is available for that in a future round.
- **Android with a phone GPU:** by the owner's decision, Android stays in the emulator; there will be no physical device in this cycle.
- **Firefox outside Windows:** not measured.

## 6. How to repeat

The whole `R-09` matrix (two per browser, with the parity of each run) is in [`matrix-r09.sh`](../../bench/spike-mobile/matrix-r09.sh); the bench server serves the model cache at `/models/`:

```bash
# 1. the bench server, in one window (port 8392; no compression, as in these measurements)
cd bench/spike-mobile && node serve.mjs --port 8392 --no-compress

# 2. the matrix: Chrome stable, Edge, Canary and Firefox, two runs each, 200 warm decisions
bash bench/spike-mobile/matrix-r09.sh --port 8392

#    the Android emulator's Chromium 160 (android-agent-skill emulator with the computer's GPU;
#    EMULADOR.md, section 7): boot the device and run only the Android row
bash bench/spike-mobile/matrix-r09.sh --browsers android --port 8392

# 3. the parity of one run (the script already prints it), and a quick smoke test
python3 bench/harness/parity.py bench/results/<run>.json laya-multilingual
bash bench/spike-mobile/matrix-r09.sh --browsers stable --warm 20 --reps 1 --port 8392
```

The negative control with WebGPU disabled:

```bash
node bench/spike-mobile/run-firefox.mjs --fresh --profile "$TEMP/som-r09-firefox-sem-webgpu" \
  --result 2026-12-01-r09-laya-multilingue-firefox-160-sem-webgpu \
  --url "http://localhost:8392/harness/?engine=core-som&preference=capability&warm=200&name=<name>" \
  --prefs '{"dom.webgpu.enabled": false}'
```

For the `A-05` combinations (the record), the runners are the same:

```bash
# Chrome, Edge and Canary (Windows): --browser stable | edge | canary
node bench/spike-mobile/run-desktop.mjs --browser edge --no-api --fresh --profile <folder> --click "#go" \
  --result <name> --url "http://localhost:8392/harness/?engine=core-som&preference=capability&name=<name>"

# Firefox, through WebDriver BiDi (not Chrome's protocol)
node bench/spike-mobile/run-firefox.mjs --fresh --profile <folder> --click "#go" \
  --result <name> --url "http://localhost:8392/harness/?engine=core-som&name=<name>"
```

The parity of one run against the oracle: `python3 bench/harness/parity.py bench/results/<name>.json ts-ettin-17m` (or `laya-en`, `laya-multilingual`).
