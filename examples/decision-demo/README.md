# Public demo (`P-13`)

A static page that decides about a text **on the device itself**: the user writes the text and the questions (yes or no, choice between options, score from 1 to 5) and the answer comes from the GPU, through the [Decisions API](https://github.com/webmachinelearning/decisions-api). Published on GitHub Pages: **<https://frederico-kluser.github.io/som-webcore/>**.

The page runs the library's default model: the **multilingual Laya** (Apache-2.0), the same one as Chrome's `laya` backend and Google's MediaPipe Decision Maker. The default licence policy (`["permissive"]`) picks it. The catalog also has Crivo-17M, Crivo-68M, GLiDE-0.4B, GLiDE-0.8B and GLiDE-2B ([ADR 0019](../../docs/adr/0019-laya-crivo-e-glide.md)). This page keeps one model and no selector; the [playground](../playground/) is where the user chooses among the six.

## What the page does

- **One task, one primary action.** The example, the text, the question cards and a single action block
  (Download **or** Decide); the privacy, model/license and requirement details live behind the
  `About` disclosure so they do not compete with the task.
- **The run and its answers live in a modal dialog.** The dialog shows the stage (checking, downloading
  with a progress bar, loading, deciding), the error or canceled state, and the answer cards with the
  timing. Focus moves into the dialog and returns to the page when it closes.
- **One decision at a time.** Every form control is locked while a decision runs (`aria-busy`); a
  second request is queued, never silently dropped, and the page says it is waiting.
- **The session is rebuilt carefully.** The page keeps one session while the questions do not change.
  When they do, the next decision destroys the old session, yields one task so the worker can release
  the GPU memory, and only then creates the new session. Errors, canceled model loads and `pagehide`
  also free the session. The active stage is visible in the dialog, so the wait is never silent.
- The UX audit, with the before/after principles, is in [`docs/reports/ux-demo.md`](../../docs/reports/ux-demo.md).

| File | What it does |
|---|---|
| [`index.html`](index.html) | the page: the single task card, the `About` disclosure and the run/results `<dialog>` |
| [`app.js`](app.js) | the page's code: **only** the Decisions API (`DecisionModel.availability()`, `create()` with the download monitor, `decide()`, `destroy()`); the one-at-a-time lock/queue and the session lifecycle; no library name — the same code runs on Chrome's own `DecisionModel` |
| [`decisions.js`](decisions.js) | the *polyfill*: when the browser has no `DecisionModel`, the library (`@som-web/core`) provides one, with this site's models |
| [`build.mjs`](build.mjs) | builds the site: the page, the library and the engine as ES modules (no bundler), the tokenizer and the model from the runtime catalog (`models/catalog.json`), every file verified by SHA-256 |
| [`test/no-network.mjs`](test/no-network.mjs) | the test: no network request during `decide()`, and the results dialog opens |

## How the model arrives

The **multilingual Laya** (Apache-2.0, 644 MB in F16) is downloaded **once**, when the user taps “Download the model” — Chrome requires a user gesture to start a download, and the library follows the same rule. The dialog's progress bar shows the progress of the monitor passed to `create()`.

The weights **are not on GitHub Pages**: they are served by Hugging Face, at the pinned revision, which answers with CORS and `Range`; the site publishes only this project's block manifest (`models/manifests/laya-multilingual/<revision>/original.manifest.json`), and every block is verified by SHA-256 before reaching the GPU. The weights never enter git ([`.github/workflows/pages.yml`](../../.github/workflows/pages.yml)).

**For CI and for local tests** the site can be built with the synthetic Laya ([R-01](../../ROADMAP.md#mr)):

```bash
python3 tools/synthetic/generate.py --out "$LOCALAPPDATA/som-webcore/models/synthetic/laya-synthetic/2026-12-01"   # 1.9 MB, deterministic
node examples/decision-demo/build.mjs --out _site --synthetic "$LOCALAPPDATA/som-webcore/models/synthetic/laya-synthetic/2026-12-01"
```

This is how `examples/test-bundlers.mjs` runs: no byte comes from the network, and a CI pull request never downloads the 644 MB.

## From the clone to the local demo

You need Node 22 (`.nvmrc`), Python 3.12, `git` and a Chrome with WebGPU. The commands, at the root of the clone:

```bash
git clone https://github.com/frederico-kluser/som-webcore && cd som-webcore
npm ci
# builds the site and serves it at http://localhost:8395/som-webcore/ (open it in Chrome)
node examples/decision-demo/test/no-network.mjs --serve 8395
```

The Laya weights come from Hugging Face on the page's first visit (644 MB, once per origin); the block manifest is already in the repository. The model cache of whoever runs the tests lives in `%LOCALAPPDATA%/som-webcore/models` (Windows) or `~/.cache/som-webcore/models`; `SOM_MODEL_CACHE` changes the location.

## How to test

```bash
node examples/decision-demo/test/no-network.mjs             # builds, serves at /som-webcore/ and tests in Chrome Canary
node examples/decision-demo/test/no-network.mjs --browser stable
node examples/decision-demo/build.mjs --out _site           # only builds the site
```

The test opens the page in a Chrome with its own profile, records through the DevTools protocol every request **of the page and of the engine worker**, makes the first visit (the download, with a click with user activation) and then 20 decisions with different texts — and, in between, different questions (a new `create()`, with the model already loaded). It passes only with **zero** requests in that part, and only if the download actually brought the weights. Recorded result: [`bench/results/2026-11-30-demo-sem-rede-chrome-canary-rtx4070.json`](../../bench/results/2026-11-30-demo-sem-rede-chrome-canary-rtx4070.json).

The tests drive the page's real UI, so they close the results dialog between decisions, as a user
would, and read the answers from inside it. `test/limits.mjs` checks the 16-option question and the
4,928-character input on a page already served by `test/no-network.mjs --serve 8395`.
