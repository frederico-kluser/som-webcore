# Public demo (`P-13`)

A static page that decides about a text **on the device itself**: the user writes the text and the questions (yes or no, choice between options, score from 1 to 5) and the answer comes from the GPU, through the [Decisions API](https://github.com/webmachinelearning/decisions-api). Published on GitHub Pages: **<https://frederico-kluser.github.io/som-webcore/>**.

There is one model, as [ADR 0015](../../docs/adr/0015-sem-modelos-pequenos.md) requires: the **multilingual Laya** ([ADR 0014](../../docs/adr/0014-so-o-laya-multilingue.md)), the same one as Chrome's `laya` backend. There is no model selector and no small model.

| File | What it does |
|---|---|
| [`index.html`](index.html) | the page, with the privacy and model-license notices and the library's *import map* |
| [`app.js`](app.js) | the page's code: **only** the Decisions API (`DecisionModel.availability()`, `create()` with the download monitor, `decide()`, `destroy()`); no library name — the same code runs on Chrome's own `DecisionModel` |
| [`decisions.js`](decisions.js) | the *polyfill*: when the browser has no `DecisionModel`, the library (`@som-web/core`) provides one, with this site's models |
| [`build.mjs`](build.mjs) | builds the site: the page, the library and the engine as ES modules (no bundler), the tokenizer and the model from the runtime catalog (`models/catalog.json`), every file verified by SHA-256 |
| [`test/no-network.mjs`](test/no-network.mjs) | the test: no network request during `decide()` |

## How the model arrives

The **multilingual Laya** (Apache-2.0, 644 MB in F16) is downloaded **once**, when the user taps “Download the model” — Chrome requires a user gesture to start a download, and the library follows the same rule. The bar shows the progress of the monitor passed to `create()`.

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
