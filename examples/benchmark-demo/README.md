# Public benchmark page — SOM WebCore vs Google MediaPipe Decision Maker

A second public demo, designed for community data collection: it runs **the same multilingual Laya model** through two implementations — Google's MediaPipe Decision Maker (`@mediapipe/tasks-decision`, `laya_s256.task`) and SOM WebCore's own WebGPU engine (`@som-web/core`) — on the same **311-item public corpus**, and submits the measured result to a Postgres database behind the personal site (`frederico-kluser.com/som-webcore-benchmark/`).

The site page is English and lives at `https://frederico-kluser.com/som-webcore-benchmark/`; the production copy is vendored in the private `website` repo under `public/som-webcore-benchmark/` (that repo also holds the Vercel API functions and the database schema).

## Files

| File | What |
|---|---|
| `index.html` | semantic HTML5 page: instructions, budget form, progress, results, public questions + answer key, privacy notice, automation contract |
| `benchmark.js` | measures both engines, groups the corpus by question, records raw samples, renders results, submits only after consent |
| `style.css` | self-contained page style |
| `build-corpus.mjs` | builds `corpus.json` from the reviewed English evaluation set (`tools/eval-en`), public answer key and canonical hash |
| `corpus.json` | 311 items × 14 questions, expected labels, Apache-2.0 provenance |
| `build.mjs` | builds `_site-benchmark/`: page, corpus, the SOM library/engine/tokenizer, runtime catalog and Laya manifest |

## Run locally

```bash
node examples/benchmark-demo/build-corpus.mjs
node examples/benchmark-demo/build.mjs --out _site-benchmark
# any static server; the page falls back to ./corpus.json if /api is absent
python3 -m http.server 8398 --directory _site-benchmark
```

With the full API + database, use the website repo (`vercel dev`); see its `docs/benchmark-demo.md`.

## Measurement contract

- **Budget:** 60 s, 180 s, 300 s or 600 s per engine, selected by the user. The run stops at the budget or when the corpus ends; model load and the first 3 decisions (warm-up) are outside the budget.
- **Latency:** `performance.now()` around each `decide()`/`evaluate()`; p50, p95 and mean over the warm samples.
- **Quality:** the public answer key; accuracy per engine and label agreement on the items both engines measured.
- **Order:** SOM WebCore first (it needs a user gesture for the first download), then Google. Device, browser and WebGPU adapter are recorded.
- **Device gate:** the page checks HTTPS, WebGPU API/adapter, WebAssembly, CPU cores and (when exposed) memory before enabling Start.
- **One at a time:** a browser-local run lock blocks a second tab, and the two engines run sequentially; if SOM fails, Google is not started, avoiding a second model in memory.
- **One SOM model, one session per question:** all 14 question sessions are created once and kept open; the core shares the 644 MB weights, so the model is loaded once while every timed decision still answers one question. Recreating the model per question exhausted the WebKit/iOS tab.
- **Reload between budgets:** models stay cached; using a fresh page for a second budget avoids reinitializing the MediaPipe kit in the same tab.
- **Submission:** only with a server-issued signed session; the API recomputes the metrics from the raw samples and enforces corpus/ID/time/label invariants. See the website repo `docs/benchmark-demo.md` for the security model and residual risk.

## Privacy

No input text is collected: the corpus is public and fixed. Submission sends timings, labels, engine versions, browser/device/WebGPU information and a salted IP hash for rate limiting. The page has the full privacy notice; results are kept for 12 months and can be requested for deletion through the issue tracker.

## Automation

Stable IDs and `data-testid` attributes; HTML5 landmarks and accessible tables; `window.__somBenchmark` with `start()`, `cancel()`, `getState()`, `getResults()`, `download()`, `submit()`, `corpus()` and `selectors`. Click `#start-benchmark` with user activation in automation.

## Deploy to `frederico-kluser.com`

The production page is static and must be copied into the `website` repo:

```bash
node examples/benchmark-demo/build.mjs --out _site-benchmark
rm -rf ../website/public/som-webcore-benchmark
cp -r _site-benchmark ../website/public/som-webcore-benchmark
```

Then commit/push the `website` repo; Vercel deploys on `main`. The Vercel project also has `api/benchmark/*` and the Neon database; the only database step left for the owner is connecting Neon and setting `DATABASE_URL` (see the website `docs/benchmark-demo.md`).
