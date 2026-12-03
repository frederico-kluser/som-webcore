# Google MediaPipe Decision Maker vs SOM WebCore — same corpus

A page that runs Google's `@mediapipe/tasks-decision` 1.2.3 with the official
`laya_s256.task` bundle over the same 66-item / 13-schema corpus used by the SOM WebCore
benchmark harness (`bench/spike-mobile/corpus.json`), with the same protocol: one
decision per corpus item, 100 warm decisions, per-decision latency, JS/Wasm/GPU memory,
and the answers kept item by item for the quality comparison.

The page posts a `kit-bench-report` to `serve.mjs` (`POST /api/results?name=…`), the same
server the harness uses. Compare the two reports with `compare.py`.

## Files

| File | What |
|---|---|
| `index.html` | the page |
| `kit.js` | loads the bundle, evaluates `boolean`/`choice`/`score`, times it, posts the report |
| `compare.py` | takes a SOM harness report and a kit report, prints latency/quality and the answer agreement |
| `README.md` | this file |

The model (`laya_s256.task`, 678 477 844 B, SHA-256 `8cb730b8…64c24e`) and the npm package
are not in the repository. The server serves the model from the model cache at
`/models/kit/laya_s256.task` and the package from `bench/spike-mobile/node_modules`.

## Run — Acer, Chrome

```bash
# 1. cache (once): model + package
mkdir -p "$LOCALAPPDATA/som-webcore/models/kit"
curl -L -o "$LOCALAPPDATA/som-webcore/models/kit/laya_s256.task" \
  https://huggingface.co/litert-community/MediaPipe-DecisionMaker-Laya/resolve/main/laya_s256.task
npm install --no-save --prefix bench/spike-mobile @mediapipe/tasks-decision@1.2.3

# 2. server
SOM_MODEL_CACHE="$LOCALAPPDATA/som-webcore/models" node bench/spike-mobile/serve.mjs --port 8381

# 3. kit
node bench/spike-mobile/run-desktop.mjs --browser stable --no-api --fresh --timeout 900 \
  --result 2026-12-03-kit-acer \
  --url "http://localhost:8381/kit/index.html?coi=1&warm=100&warmup=3&name=2026-12-03-kit-acer"

# 4. SOM WebCore (same corpus; model download needs the click)
node bench/spike-mobile/run-desktop.mjs --browser stable --no-api --fresh --timeout 900 --click "#go" \
  --result 2026-12-03-som-acer \
  --url "http://localhost:8381/harness/?engine=core-som&model=laya-multilingual&preference=capability&languages=pt,en&warm=100&warmup=3&sessions=5&sessionDecisions=2&frames=0&name=2026-12-03-som-acer"

# 5. compare
python3 bench/spike-mobile/kit/compare.py \
  bench/results/2026-12-03-som-acer.json bench/results/2026-12-03-kit-acer.json
```

## Run — Mac mini

Same commands from `ssh macmini`, with the project at
`/Volumes/Ext2TB/Projects/som-webcore`, the server on `--port 8481`, and
`SOM_MODEL_CACHE=/Volumes/Ext2TB/Caches/som-webcore/models`. For Safari (WebKit), the
harness takes `lab=no-gesture` (no WebDriver on this Mac); open it with
`open -a Safari "http://localhost:8481/kit/index.html?warm=100&warmup=3&name=…"`.

## Run — Android emulator

```bash
adb -s emulator-5554 reverse tcp:8381 tcp:8381
node bench/spike-mobile/run-android.mjs --serial emulator-5554 --package org.chromium.chrome \
  --port 8381 --flags "--enable-unsafe-webgpu --enable-features=Vulkan --ignore-gpu-blocklist" \
  --timeout 1200 --result 2026-12-03-kit-android \
  --path "/kit/index.html?coi=1&warm=100&warmup=3&name=2026-12-03-kit-android"
```

## Run — iOS simulator

The iOS simulator has no WebGPU adapter (verified with `probe.html`: `navigator.gpu`
exists, `requestAdapter()` returns `null`), so the kit only has the CPU path there and the
SOM WebCore engine cannot run at all. Use `?delegate=CPU&limit=2&warm=1` with `run-ios.mjs`
if the CPU path is being probed; Safari on the Mac (WebKit + WebGPU) is the useful Apple
comparison.

## Notes

- The kit's request for a model does **not** need a user gesture (unlike Chrome's native
  Decisions API); the page needs no click.
- `?coi=1` gives the page COOP/COEP and enables `performance.measureUserAgentSpecificMemory`
  (JS memory only; the kit's GPU/Wasm memory is not exposed by an API, so the runner's
  process memory is the useful number).
- `?delegate=CPU` is only valid for `.task` models (Laya); `.litertlm` (EmbeddingGemma 2,
  Gemma 4) requires WebGPU.
- `limit=N` evaluates only the first N corpus items (useful for a slow CPU simulator).
- `maxNumTokens=256` matches the `s256` bundle; the corpus has long items that the kit
  truncates to its 256-token window (the SOM engine's catalog context is 8192).
