# Examples

All of them use only the Decisions API: the same code runs on Chrome's native `DecisionModel`. Where the browser does not have one, [`@som-web/core`](../packages/core/) provides one, with the models from its catalog.

| Example | What it shows | How to build |
|---|---|---|
| [`vanilla/`](vanilla/) | the quick start in plain JavaScript, built by **Vite** and by **webpack** | `npm ci && npm run build:vite` (or `build:webpack`) |
| [`react/`](react/) | the same in React, in a **Next** client component (static export) | `npm ci && npm run build` (with `NEXT_TELEMETRY_DISABLED=1` so as not to send telemetry to Next) |
| [`decision-demo/`](decision-demo/) | the demo site (GitHub Pages), with the polyfill and the site's own catalog | `node decision-demo/build.mjs --out _site` |
| [`benchmark-demo/`](benchmark-demo/) | the public **benchmark page** against Google's MediaPipe Decision Maker (same Laya, 311-item public corpus): each engine in its own page, a tab killed while Google's model loads recovered with SOM WebCore's results and *Try Google again*; the source of `frederico-kluser.com/som-webcore-benchmark/`, which also runs as a plain static site | `node examples/benchmark-demo/build.mjs --out _site-benchmark` at the root, then serve `_site-benchmark` and open `som-webcore-benchmark/` |
| [`playground/`](playground/) | the local demo and the **Decisions API playground** (`R-05` to `R-07`): `npm run playground` starts the server on localhost and on the network, with a **QR code**, HTTPS with a local CA and the model from the local cache; on the page, the download animations, the question editor with the API validations, the result with the diagnostics and the schema export/import/link; it is a workspace | `npm run playground` at the root |

**Before the `npm ci` of an example**, run `npm ci` at the repository root: the examples use `@som-web/core` from the `packages/` folder (`file:`).

**The bundlers and the worker.** The library creates its worker with the literal pattern `new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })`. Vite, webpack and Next recognize it and build the worker as its own chunk, with the engine and the tokenizer inside. Without a bundler (an *import map* on the page), the page sends the worker the module URLs, because the worker does not see the page's *import map*. No configuration is needed in the application.

**The test** [`test-bundlers.mjs`](test-bundlers.mjs) builds all three, opens each one in a Chromium with its own profile and checks three things:
- a decision, after the download requested by a click;
- the engine in the library's worker;
- the JavaScript within the budget of [`bundle-budget.json`](bundle-budget.json).

The catalog requests are answered with the models from the local cache, and nothing leaves the machine. CI runs it on the runner's Chrome, over SwiftShader:

```bash
node examples/test-bundlers.mjs --browser canary            # local
node examples/test-bundlers.mjs --browser stable --flags "--headless=new --no-sandbox --enable-unsafe-webgpu --use-webgpu-adapter=swiftshader --enable-features=Vulkan --use-angle=swiftshader"   # CI
```
