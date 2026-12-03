# Benchmark harness (`P-11`)

One page and one protocol to measure **any engine behind the Decisions API** the same way: the library (`engine=core-som`), the ONNX Runtime Web baseline (`ort-wasm`, `ort-webgpu`, from `P-12`), the milestone T engines and the browser's own `DecisionModel` (`native`). The page only calls the API (`availability()`, `create()`, `decide()`, `destroy()`); the engine comes from [`bench/spike-mobile/engines/registry.js`](../spike-mobile/engines/registry.js), and without `?engine=` it runs nothing.

The report follows the [`bench/schema/report.schema.json`](../schema/report.schema.json) schema; `npm run validate:reports` checks every report in `bench/results/` against it (those from the milestone T test page go through the [`bench/schema/convert.mjs`](../schema/convert.mjs) converter).

## What it measures

| Measure | How | Field |
|---|---|---|
| cold start | from navigation to the first decision; each `create()` | `timings.firstDecisionMs`, `timings.createMs` |
| first pass | each corpus item once (the answers are kept for `compare.py`) | `latency.firstPass`, `answers` |
| warm latency | p50, p95 and p99 of N decisions (default 200), round-robin, after 3 warm-up | `latency.warm` (with the samples) |
| worst frame and long tasks | intervals of `requestAnimationFrame` and `PerformanceObserver("longtask")` while deciding | `frames` |
| bytes | Resource Timing of the page **and of the engine worker** (the page timeline does not see what the worker fetches): code (`bundleEncoded`), weights, tokenizer | `bytes` |
| memory | JS heap (`performance.memory`, with `--enable-precise-memory-info`); live GPU bytes of the engine (0 with no model loaded); in the lab, the GPU and Wasm ledgers from `lab/hook.js`; PSS on Android (`run-android.mjs`), RSS, private bytes and per-process GPU memory on Windows and RSS and *footprint* on macOS (`run-desktop.mjs`) | `memory`, `androidMemory`, `desktopMemory` |
| limits | `sessions` sessions in a row in the same tab (`create()` → decisions → `destroy()`) until the first failure; `rounds` pages in a row in the same tab (one rendering process) | `sessions`, files `-pagina-N` |

## How to run

```bash
cd bench/spike-mobile && node serve.mjs --port 8381     # the bench server serves /harness/

# Chrome on the computer (model already in local storage)
node bench/spike-mobile/run-desktop.mjs --browser canary --no-api --flags "--enable-precise-memory-info" \
  --result <name> --url "http://localhost:8381/harness/?engine=core-som&warm=200&sessions=20&name=<name>"

# first visit: clean profile and the click the download requires (user gesture, as in Chrome)
node bench/spike-mobile/run-desktop.mjs ... --fresh --profile <folder> --click "#go"

# Android emulator (browser data cleared first: first visit)
node bench/spike-mobile/run-android.mjs --package org.chromium.chrome \
  --flags "--enable-unsafe-webgpu --enable-features=Vulkan --ignore-gpu-blocklist" --port 8381 --click "#go" \
  --result <name> --path "/harness/?engine=core-som&warm=200&sessions=20&name=<name>"

# with an extension loaded before the page (the Cross-Origin Storage polyfill, A-11). Branded Chrome
# has ignored --load-extension since 137: the runner loads it over the debugging pipe (Extensions.loadUnpacked)
node bench/spike-mobile/run-desktop.mjs ... --extension <folder> --extension-storage '{"workerPatchEnabled":true}'

# Firefox, through WebDriver BiDi (Firefox does not have the Chrome protocol)
node bench/spike-mobile/run-firefox.mjs --fresh --profile <folder> --click "#go" --result <name> --url "http://localhost:8381/harness/?engine=core-som&name=<name>"

# the R-09 browser matrix with the multilingual Laya: stable Chrome, Edge, Canary, Firefox and,
# with --browsers android, the emulator's Chromium; two runs per browser and the parity of each
# one (matrix-r09.sh; the bench serve.mjs on 8392, the same one as the report measurements)
bash bench/spike-mobile/matrix-r09.sh --port 8392

# the parity of one run against the oracle of its models
python3 bench/harness/parity.py bench/results/<name>.json ts-ettin-17m laya-multilingual

# device lab, harness profile, on the emulator (ADR 0007)
node bench/spike-mobile/lab/run-lab-android.mjs --perfil harness --package org.chromium.chrome --flags "..."
```

When the model still needs to be downloaded, the page posts a partial report (`"waiting": "gesture"`) and shows the `#go` button: the runners click it over the debugging protocol after the first *post* (`--click "#go"`), and in the lab the owner taps it. With the model already stored, do not pass `--click`: there is no second *post*.

Parameters: `engine`, `model`, `variant`, `warm` (default 200), `warmup` (3), `sessions` (20), `sessionDecisions` (5), `rounds` (1; outside the lab), `opt` (ONNX Runtime graph optimization level), `frames=0` (without the frame loop), `sessionTimeout` (120 s), `profile` and `name` (result file).

**Emulated device profile** (`profile=iphone`, [ADR 0007](../../docs/adr/0007-ambiente-de-teste-no-acer.md)): before any engine code, the page applies the limits measured on the iPhone ([`profiles/iphone.json`](profiles/iphone.json)) — the Wasm memory slots (up to 3 live shared memories with a large maximum; the 4th gives `RangeError: Out of memory`; the slot comes back through collection) and a GPU ledger against the tab ceiling —, records every Wasm memory descriptor and the GPU peak, and fails the run that goes over the ceiling. The download gesture is only expected with the library (`core-*`) and with the native API; the milestone T polyfill does not ask for it.

The coefficient of variation of the p50 across runs and the summary of each report come out of the files; the numbers for this machine are in the [P-11 report](../../docs/reports/harness-de-benchmark.md).
