# Milestone T test page

Measures, with the API identical to Chrome's (`DecisionModel`), the engines that already exist — in desktop Chrome and in the Android emulator's Chrome. Context and criteria: [roadmap milestone T](../../ROADMAP.md#mt).

```bash
python bench/spike-mobile/fetch-models.py                      # pinned models, verified by SHA-256
cd bench/spike-mobile && npm ci --ignore-scripts && node serve.mjs
# another terminal:
node bench/spike-mobile/run-desktop.mjs --browser stable --no-api --result <name> \
     --url "http://localhost:8377/index.html?engine=ort-wasm&variant=8bit&name=<name>"
node bench/spike-mobile/run-android.mjs --result <name> --path "/index.html?engine=ort-wasm&variant=8bit&name=<name>"
```

## The page (`index.html`, `app.js`)

It asks every question in [`corpus.json`](corpus.json) — 66 entries (34 in English, 32 in Portuguese), 13 schemas, `boolean`, `choice` with 2 to 8 options and `score` with and without numeric labels — **only through the Decisions API**: `DecisionModel.availability()`, `DecisionModel.create()`, `model.decide()` and `model.destroy()`. The engine behind `DecisionModel` comes from the URL ([`engines/registry.js`](engines/registry.js)); changing engines changes no call on the page.

| Parameter | Values |
|---|---|
| `engine` | `native` (the browser's `DecisionModel`) · `ort-wasm` · `ort-webgpu` (ONNX Runtime's native WebGPU provider) · `ort-webgpu-jsep` (WebGPU provider in JavaScript) · `jh-cpu` · `jh-webgpu` |
| `model` | `ts-ettin-17m` (default) · `ts-ettin-32m` |
| `variant` | ONNX Runtime: `int8` · `8bit` · `fp32` (exported by `reference/export_onnx.py`, local cache only). `@johnhenry`: `f32` · `f16` (WebGPU only) |
| `threads` | ONNX Runtime Wasm threads (default 1; more than 1 requires `coi=1`) |
| `warm` · `warmup` · `endurance` | timed decisions (default 120), discarded before (default 3) and followed by endurance (default 0) |
| `lang` | `all` · `pt` · `en` |
| `coi=1` · `uamem=1` · `debug=1` · `trace=1` | origin isolation · `measureUserAgentSpecificMemory` · token ids in the JSON · steps in the server log |
| `name` | result file in `bench/results/` |

**What is measured**, in one JSON per run: environment (browser, system, WebGPU, WebAssembly); time to the first answer (from navigation; includes downloading and starting the engine); first-pass latency and warm latency (p50, p95 and p99, linear interpolation between ranks, after 3 discarded decisions); bytes per category through Resource Timing (`encodedBodySize` = bytes on the network, with `serve.mjs`'s brotli for JS, Wasm and JSON, and uncompressed weights, as on the Hugging Face CDN); memory (JS heap; on Android `run-android.mjs` adds the PSS of each Chrome process); and **all** the answers. What fails stays in the JSON with the error message; if the page hangs, the runner records the failure with the last step the page reported.

## Translation to TS-Ettin

The same in [`engines/ts-ettin.js`](engines/ts-ettin.js) and in [`reference/run_reference.py`](reference/run_reference.py). Each question becomes a sequence `[CLS] prompt [SEP] entrada [SEP] [OPT] opção₁ [OPT] opção₂ …`:

| Question | Model type | Option text | Labels in the result |
|---|---|---|---|
| `boolean` | `noul` (0) | `"The statement above is false."` and the `prompt` itself (the `dinah.py` default) | `"true"`, `"false"` |
| `choice` | `choice` (1) | `description`, or the `label` when there is no description | the `label`s |
| `score` | `score` (2) | `description` or `label`; without options, `"1"`–`"5"` | the `label`s |

Probabilities: `softmax(logits / temperatura)`, with the checkpoint's `config.json` temperature. Result with Chrome's semantics: `label` = most likely option (the first on a tie), `confidence` = its probability, `expectedScore` = Σ value × p (numeric labels, or position 1…N), members in lexicographic order and numbers rounded to float32. The model's confidence head is not used: Chrome defines `confidence` as the highest probability.

**Conscious difference from Chrome:** the page's polyfill does not require user activation before downloading the model, for the automated runs.

## Reference and comparison (`reference/`)

| File | Purpose |
|---|---|
| [`run_reference.py`](reference/run_reference.py) | reference answers with the model's `dinah.py` (PyTorch FP32, CPU, one thread): `reference/ts-ettin-17m.json` and `ts-ettin-32m.json`, identical across runs. With `--onnx`, runs a published ONNX on native ONNX Runtime (diagnostic) |
| [`export_onnx.py`](reference/export_onnx.py) | exports the checkpoint's FP32 ONNX (to measure the engine without quantization error) |
| [`compare.py`](reference/compare.py) | token identity, largest \|Δp\|, winner agreement, \|Δ expectedScore\| and \|Δ confidence\| |
| [`check_shape.py`](reference/check_shape.py) | shape of each answer against the [specification](../../docs/spec/decisions-api-surface.md) |
| [`summarize.py`](reference/summarize.py) | table of the runs: status, times, bytes, memory and parity, straight from the JSON |
| [`repeatability.py`](reference/repeatability.py) | warm p50 of each repetition of a configuration and the largest difference between them (10% limit of `T-08`) |
| [`web_vs_native.py`](reference/web_vs_native.py) | ONNX Runtime Web against native ONNX Runtime with the same weights file: separates artifact error from browser engine error |

```bash
.venv/Scripts/python.exe -I bench/spike-mobile/reference/run_reference.py ts-ettin-17m
python bench/spike-mobile/reference/compare.py bench/spike-mobile/reference/ts-ettin-17m.json bench/results/<run>.json
python bench/spike-mobile/reference/check_shape.py bench/results/<run>.json
```

## Other files

| File | Purpose |
|---|---|
| [`decision-model.d.ts`](decision-model.d.ts) | declarations of the surface ([specification](../../docs/spec/decisions-api-surface.md)); `npx tsc -p tsconfig.json` compiles the roadmap example and the explainer ones (`types-check/`) against them |
| [`models.json`](models.json) · [`fetch-models.py`](fetch-models.py) | models pinned by revision and SHA-256; the script downloads to a local cache, outside git |
| [`serve.mjs`](serve.mjs) | local server on `http://localhost:8377`: files, cached models, `POST /api/results` writes to `bench/results/` |
| [`surface.html`](surface.html) | capture of the native surface (members, validation, `availability()`, result shape) |
| [`probe.html`](probe.html) · [`env.js`](env.js) | environment probe: WebGPU, WebAssembly, origin isolation |
| [`run-desktop.mjs`](run-desktop.mjs) · [`matrix-desktop.sh`](matrix-desktop.sh) | opens a page in desktop Chrome (Windows or macOS) with its own profile (`<tmpdir>/som-decisions-<browser>`) and waits for the result |
| [`matrix-r09.sh`](matrix-r09.sh) | the `R-09` matrix with the multilingual Laya: stable Chrome, Edge, Canary, Firefox and the emulator's Chromium, two runs per browser, each with parity against the oracle; commands in the [report](../../docs/reports/compat-matrix.md#6-how-to-repeat) |
| [`run-android.mjs`](run-android.mjs) · [`matrix-emulador.sh`](matrix-emulador.sh) · [`EMULADOR.md`](EMULADOR.md) | the same in the Android emulator's Chrome, with memory samples |
| [`run-ios.mjs`](run-ios.mjs) · [`matrix-ios.sh`](matrix-ios.sh) · [`ready.html`](ready.html) | the same in the iOS simulator's Safari (macOS), with the device wiped before each run |
| [`lab/`](lab/) | real device lab: the lab page (`lab.html`, `lab.js`), the log collector (`hook.js`), the QR code launcher (`start-lab.sh`, `stop-lab.sh`) and the automatic report (`analyze.py`); procedure in the [`som-webcore-device-lab`](../../.agents/som-webcore-device-lab/SKILL.md) skill |
| [`MACMINI.md`](MACMINI.md) | plan and procedure on the Mac mini: iPhone simulator Safari, macOS Android emulator Chrome and the real device lab |
