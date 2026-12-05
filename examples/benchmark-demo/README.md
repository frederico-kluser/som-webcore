# Public benchmark page — SOM WebCore vs Google MediaPipe Decision Maker

A second public demo, designed for community data collection: it runs **the same multilingual Laya model** through two implementations — Google's MediaPipe Decision Maker (`@mediapipe/tasks-decision`, `laya_s256.task`) and SOM WebCore's own WebGPU engine (`@som-web/core`) — on the same **311-item public corpus**, and can submit the measured result to a Postgres database behind the personal site.

The page is English and lives at `https://frederico-kluser.com/som-webcore-benchmark/`. The deployed copy is vendored in the private `website` repo under `public/som-webcore-benchmark/`, next to the shared sheet `public/som-webcore-shared/apple.css`; that repo also holds the Vercel API functions, the database schema and the page's design and diagnostics notes (`docs/benchmark-demo.md`, `docs/ux-benchmark-page.md` §9, `docs/benchmark-diagnostics.md`).

**This folder carries the page as deployed on 2026-12-05** (website `main` at `54a1e85`): the two-page run with the killed-tab recovery and the Apple-style redesign. The page files are the website's files, byte for byte, except for the few lines listed in [Differences from the website copy](#differences-from-the-website-copy).

## How a run works

- **One card, one primary action.** The budget (a segmented control: 1, 3, 5 or 10 minutes per engine) and Start; the instructions, the public questions and answer key, the privacy notice and the automation contract sit in collapsed disclosures. The first Start opens a 30-second tour with advice based on the device memory the browser reports.
- **The run and its results live in a modal `<dialog>`**: the stage, a progress card per engine, Cancel while running; then a verdict, one tile per engine with the median decision time, the full table, *System impact*, Download JSON and, when the site has a result database, the consent and Send results. Escape cannot dismiss a running dialog.
- **One engine per page.** SOM WebCore runs first. Its sessions are destroyed and the run is saved by `run-flow.js` (in `sessionStorage`, or IndexedDB when the record is too large for it). The tab then continues at **`?run=<id>&phase=google`** with `location.replace`: a fresh page that loads only Google's kit and never imports `@som-web/core`. When Google finishes, the URL becomes `?run=<id>`, and a reload shows the same results without loading any engine.
  - **Why.** In one page, SOM's 644 MB model, its worker, its WebGPU buffers and a Wasm heap that never shrinks were all still alive while Google's kit grew its own Wasm heap to stream its 678 MB model. On iPhone/iPad Safari that crossed the tab's memory limit: iOS killed the tab and Safari reloaded it, and the run and SOM's results were gone.
- **A tab killed while Google loads is recovered, never restarted.** Before the Google page touches the kit, it writes a phase marker (`som-webcore-benchmark-phase-v1`, in `sessionStorage` and `localStorage`). An inline script in the page's `<head>` claims it (pending → running) before any module loads. If the tab dies, the next load finds a running phase that nobody finished. It then shows:
  - SOM WebCore's results;
  - a Google tile marked *Tab closed*;
  - the notice "The browser closed the tab while loading Google's 678 MB model (out of memory on this device).";
  - one action, **Try Google again**. It retries only the Google half, in a fresh page, as a new diagnostics attempt.

  Google never starts again on its own, so a device that cannot hold the model cannot enter a reload loop.
- **`?crash=<stage>`** (for example `?crash=google-create`) simulates that kill at a stage, on any device, so the recovery can be tested without running out of memory.
- **A second tab never recovers or races a live run.** The browser-local run lock (`som-webcore-benchmark-run-v1`) travels with the hand-off, and the Google page adopts it before awaiting anything. A lock that does not answer the `BroadcastChannel` liveness ping is kept (a page busy in MediaPipe's setup cannot answer) unless it belongs to this tab's own run; any lock expires 2 minutes after its last heartbeat.
- **Every stage is bounded.** The kit import, the Wasm runtime, the Google model download (with an idle timeout on the byte stream), `createFromOptions` and each `evaluate()` have a timeout, and a watchdog aborts a run that reports no progress for 60 s.
- **The Google model is cached explicitly.** Hugging Face answers its URL with `cache-control: no-store`, so `model-cache.js` keeps the 678 MB file in Cache Storage under a stable same-origin key, after a quota check, with a network fallback.
- **Progress is corpus coverage, not the clock.** 311 items, 308 measured after 3 warm-ups; the budget is a ceiling, and a fast device finishes the corpus long before it.
- **Every device attempts Google**, iPhone and iPad included, with a plain warning beforehand that Safari may close the tab and that SOM's results are kept.
- **Reload for another run.** After a run, Start becomes *Reload for another run*. The models stay cached, and a fresh page avoids reinitializing an engine in the same tab.
- **Apple-style design.** `som-webcore-shared/apple.css` holds the tokens and components that the website shares with its model playground: the system font stack, one blue accent, pill buttons, the segmented control, cards, tiles, dialogs, disclosures, tables, and light and dark modes. `style.css` holds the page layout. Targets are at least 44 px, focus is visible, and motion respects `prefers-reduced-motion`.

## Files

| File | What |
|---|---|
| `index.html` | the page: the hero, the setup card, the disclosures, the run dialog, the tour dialog, the import map, and the inline boot script that claims a pending Google phase before any module loads |
| `benchmark.js` | the controller: device check, run lock, both engines, results, JSON download and submission (only with a signed session) |
| `run-flow.js` | the two-page run contract, with no DOM: run URLs, the run record, the phase marker that survives a killed tab, and the startup decision table (`continue-google`, `recover`, `show-run`, `busy`, `fresh`) |
| `telemetry.js` | the fail-open diagnostics stream: one attempt per run across both pages; an `abandoned` event is recovered on the next load |
| `monitor.js` | the system-impact monitor: errors, long tasks and LoAF, event-loop lag, frames and jank, JS heap, CPU pressure, network, lifecycle; the two pages merge into one snapshot (`documents: 2`) |
| `tutorial.js` | the copy helpers of the first-run tour: memory advice, the device line, the budget label, the iPhone/iPad warning |
| `model-cache.js` | the explicit Cache Storage cache for Google's model |
| `style.css` | the page layout over the shared sheet |
| `som-webcore-shared/apple.css` | the shared Apple-style sheet, a copy of the website's `public/som-webcore-shared/apple.css` |
| `corpus.json` | 311 items × 14 questions, expected labels, Apache-2.0 provenance (the fallback for the website's `/api/benchmark/corpus`) |
| `build-corpus.mjs` | builds `corpus.json` from the reviewed English evaluation set (`tools/eval-en`), with the public answer key and the canonical hash |
| `build.mjs` | builds the static site (below) |
| `test/` | `node --test` suites: the website's page, run-flow, telemetry, monitor, cache and tutorial suites, plus this example's build and static-site checks |

## Build and run locally

```bash
npm ci                                                        # at the repository root: the build copies @huggingface/tokenizers
node examples/benchmark-demo/build.mjs --out _site-benchmark
python3 -m http.server 8398 --directory _site-benchmark       # any static server
# open http://localhost:8398/som-webcore-benchmark/
```

The built folder mirrors the website's `public/` folder, so the page files are copied unchanged:

```text
_site-benchmark/
├── .nojekyll
├── som-webcore-shared/apple.css         linked by the page as ../som-webcore-shared/apple.css
└── som-webcore-benchmark/               the page: open this folder
    ├── index.html, benchmark.js, run-flow.js, telemetry.js, monitor.js, tutorial.js,
    │   model-cache.js, style.css, corpus.json, LICENSE, NOTICE
    ├── vendor/core, vendor/engine       @som-web/core and @som-web/engine from packages/, as ES modules
    ├── vendor/tokenizers                @huggingface/tokenizers (the import map points at all three)
    └── models/catalog.json              the runtime catalog: the multilingual Laya only, its block
        models/laya-multilingual/…       manifest served here, the weights fetched from Hugging Face
```

The page folder has to sit next to `som-webcore-shared/` because the page links its shared sheet as `../som-webcore-shared/apple.css`, as on the website. Serve `_site-benchmark` as a whole (at the root of a server, or under a subpath such as a GitHub Pages project site) and open `som-webcore-benchmark/` in it. `--synthetic DIR` uses the CI's synthetic Laya (`python3 tools/synthetic/generate.py --out DIR`) instead of the real catalog. The real weights (644 MB for SOM WebCore, 678 MB for Google) are downloaded by the browser on the first run, from Hugging Face; Google's kit comes from the pinned jsDelivr URL.

### As a plain static site (no `/api`)

The website's `/api/benchmark/*` functions are not part of this repository. Without them, the page still measures both engines and keeps everything the user can see:

- **Corpus.** `GET /api/benchmark/corpus` fails, so the page loads `./corpus.json`, the same public questions and answer key with the same hash.
- **Health.** `GET /api/benchmark/health` fails; the check returns `{ ok: false }` instead of throwing. The status pill says **Submission off**, and its tooltip explains that you can still measure and download the JSON. No signed session is requested.
- **Diagnostics.** The stream is fail-open, and nothing it does reaches the run:
  - The first queued `POST /api/benchmark/attempt` is refused (`python3 -m http.server` answers 501; other hosts answer 404 or 405), and the stream then stops queuing progress events.
  - Error and terminal events still go out as one beacon each. That includes the page errors the monitor records for the two refused `/api` GETs, so a fresh page load sends three refused POSTs.
  - The browser logs each refused request in the console as a network error ("Failed to load resource"); none of them is a script error.
  - `?diag=off` sends nothing.
- **Submission.** *Send results* stays hidden, as on the website when no result database is configured. At the end of the run, the dialog's last line says that submission is off for this run and nothing is sent, and suggests downloading the JSON.
- **Website-only links.** These links point at pages that only `frederico-kluser.com` serves, and lead nowhere on a static copy:
  - the model playground link (`../som-webcore-playground/`);
  - the raw `/api/benchmark/corpus` and `/api/benchmark/health` links;

The page's links to the metric definitions and to the run diagnostics point at this README ([Metrics](#metrics) and [Privacy](#privacy)), which is public, so they resolve on the deployed page and on a static copy.

With the API and the database, run the page from the website repo instead (`vercel dev`; see its `docs/benchmark-demo.md`).

## Measurement contract

- **Budget:** 60, 180, 300 or 600 s per engine, chosen by the user. The run stops at the budget or when the corpus ends. The model load and the first 3 decisions (warm-up) are outside the budget.
- **Latency:** `performance.now()` around each `decide()`/`evaluate()`; p50, p95 and mean over the warm samples.
- **Quality:** the public answer key; accuracy per engine, and label agreement on the items both engines measured.
- **Order:** SOM WebCore first, in the page where the user pressed Start (its first download needs that gesture); then Google, in a fresh page of the same tab. Device, browser and WebGPU adapter are recorded.
- **Device gate:** the page checks HTTPS, the WebGPU API and adapter, WebAssembly, CPU cores and (when exposed) memory before enabling Start.
- **One SOM model, one session per question:** all 14 question sessions are created once and kept open. The core shares the 644 MB weights, so the model is loaded once while every timed decision still answers one question.
- **Submission (website only):** only with a server-issued signed session; the API recomputes the metrics from the raw samples and enforces corpus, ID, time and label invariants. A browser measurement is still a client claim.
- **This library's engine:** the SOM WebCore column always runs this library's own engine (`LibraryDecisionModel`). In a browser that ships the Decisions API, `DecisionModel` is the browser's built-in one, and the column would otherwise measure the browser's engine.

## Metrics

The results table answers which engine decides faster and better. The system-impact table answers what the run cost the browser and the machine. All times are milliseconds from `performance.now()` in the page. A run is one self-reported measurement, not a replication.

| Metric | Definition |
|---|---|
| Latency | p50, p95 and mean of the warm decisions; the model load and the first 3 decisions are outside the budget |
| Accuracy and agreement | accuracy against the public answer key; agreement is the share of identical labels on the items both engines measured |
| Long tasks and blocking time | main-thread tasks over 50 ms, and the sum of their time beyond 50 ms; Chrome and Edge only, and a missing value means not measurable, never zero |
| Long animation frames | frames whose rendering was delayed by more than 50 ms (Chrome and Edge 123+) |
| Event-loop lag | how late a 250 ms timer fires: p50, p95 and max; it also works in Safari |
| Frames and jank | the gap between `requestAnimationFrame` callbacks: 50 ms or more is a jank frame, 100 ms or more a long frame |
| JS heap peak | the largest `performance.memory.usedJSHeapSize`, sampled every 2 s; Chromium only, without workers or GPU memory |
| CPU pressure | the worst `PressureObserver` state of the CPU during the run (Chrome desktop 125+) |
| Network during decisions | `fetch` requests started while a decision runs, telemetry excluded; 0 is what an on-device model must show |
| Download and cache | `transferSize`, `encodedBodySize` and `deliveryType` of each resource; a resource with a body and a `transferSize` of 0 came from the cache |
| Load time | the engine load, cold (first visit: download and compile) or warm (cached), plus the page's navigation timing |
| Errors | captured errors, deduplicated, with a cap per minute and per session; an `AbortError` is control flow and is dropped |

## Privacy

No input text is collected: the corpus is public and fixed. A submission sends the measurements, the engine versions, the browser, device and WebGPU information and anonymous diagnostics. No IP address or IP hash is stored; the IP is used only in memory for rate limiting. Diagnostics record the stage of every run, so a run that dies is reported as `abandoned` with its last stage and a reason (`TabKilled`, `TabDiscarded` or `PageClosed`). `?diag=off`, Do Not Track and Global Privacy Control turn remote diagnostics off. The page carries the full privacy notice; results are kept for 12 months and can be deleted on request through the issue tracker.

## Automation

The page has stable IDs and `data-testid` attributes, HTML5 landmarks and accessible tables, and `window.__somBenchmark`, which exposes:

- `start()`, `cancel()`, `retryGoogle()`;
- `getState()`, `getDeviceSupport()`, `getResults()`, `getDiagnostics()`;
- `download()`, `downloadDiagnostics()`, `submit()`, `closeResults()`, `clearModelCache()`;
- `openTutorial()`, `closeTutorial()`, `hasSeenTutorial()`;
- `corpus()` and `selectors`.

To drive a run:

- **Start with a real user gesture.** Click `#start-benchmark`, then `#tutorial-primary` on the first run (the tour is the user gesture), or set the `som-webcore-benchmark-tutorial-v1` key in `localStorage` first.
- **Follow the navigation.** A run navigates once, to `?run=<id>&phase=google`: keep polling `getState()` across that navigation until `phase === 'finished'`.
- **Read the run.** `getState().run` describes the two-page run: `id`, `flow`, `document`, the saved `record` phase, `storedIn`, `googleAttempts`, `interruption` and `canRetryGoogle`.
- **Recovery.** `#recovery-notice` and `#retry-google` appear only after an interrupted Google phase.

## Tests

```bash
npm run test:benchmark-demo        # also part of npm test at the root (the CI's code job)
```

- **Ported from the website repo** at `54a1e85`, unchanged except for the import paths: `run-flow`, `client-telemetry`, `monitor`, `model-cache` and `tutorial`.
- **`page.test.mjs`**, the website's page invariants. The two documentation checks read this README instead of the website's notes.
- **`build.test.mjs`** builds the site into a temporary folder. It checks that every link, stylesheet, script, import-map target and relative module import resolves inside it, and that the catalog holds only the multilingual Laya with its checked manifest.
- **`static-site.test.mjs`** checks the static-site behaviour above.

These are static and unit checks. The page itself was checked in Chrome Canary over CDP; see the pull request that brought this copy in.

## Differences from the website copy

The page files match the website's `public/som-webcore-benchmark/` and `public/som-webcore-shared/apple.css` as of 2026-12-05, when both copies gained the engine pin, the public links and the final line on submission, except:

| File | Difference | Why |
|---|---|---|
| `model-cache.js` | The unused `attempt` parameter of `fetchOnce` is renamed `_attempt`; the re-download error keeps the cache error as its `cause`. | This repository's ESLint (`no-unused-vars`, `preserve-caught-error`); no change in behaviour. |
| `monitor.js` | An event-timing counter that was written but never read is removed. | ESLint `no-unused-vars`; no change in behaviour. |

The built site also differs in content the page does not own:

- **`vendor/`** is built from this repository's current `packages/`. The website deploys an older snapshot of the library; this one also carries the code of the newer models (Crivo, GLiDE) that the page does not load.
- **`models/catalog.json`** is this repository's runtime catalog, filtered to the multilingual Laya: the model of Google's `laya_s256.task`, and the only model in the website's catalog. Its files are the website's: the same URLs, sizes and SHA-256, and the same block manifest. The entry also carries the display name and attribution that this repository's catalog has since gained.

## Deploy to `frederico-kluser.com`

```bash
node examples/benchmark-demo/build.mjs --out _site-benchmark
rm -rf ../website/public/som-webcore-benchmark
cp -r _site-benchmark/som-webcore-benchmark ../website/public/
cp _site-benchmark/som-webcore-shared/apple.css ../website/public/som-webcore-shared/apple.css
```

The website's copy is the deployed source of truth: run its test suite (`node --test scripts/benchmark-*.test.mjs`) before pushing, and backport any change made there to this folder. Vercel deploys the website on `main`. The database and the diagnostics export are configured on the website, as described in its `docs/benchmark-demo.md` and `docs/benchmark-diagnostics.md`.
