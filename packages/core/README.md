# `@som-web/core`

The `DecisionModel` of the [Decisions API](https://github.com/webmachinelearning/decisions-api) in the browser, with Chrome's behavior ([RFC-0001](../../docs/rfcs/0001-decision-contract.md)), on the project's own decision engine in WebGPU ([`@som-web/engine`](../engine/)). Where the browser already has the native `DecisionModel`, the library returns it and loads nothing.

```js
import { DecisionModel } from '@som-web/core';

const options = {
  expectedInputs: [{ type: 'text', languages: ['en'] }],
  questions: [
    { id: 'refund', type: 'boolean', prompt: 'Does the customer ask for a refund?' },
    { id: 'topic', type: 'choice', prompt: 'What is the message about?', options: [{ label: 'billing' }, { label: 'delivery' }, { label: 'other' }] },
    { id: 'urgency', type: 'score', prompt: 'From 1 (low) to 5 (high), how urgent is it?', options: [{ label: '1' }, { label: '2' }, { label: '3' }, { label: '4' }, { label: '5' }] },
  ],
};

if ((await DecisionModel.availability(options)) !== 'unavailable') {
  // With the model still to download, create() needs a user gesture (as in Chrome).
  const model = await DecisionModel.create({ ...options, monitor: (m) => m.addEventListener('downloadprogress', (e) => console.log(e.loaded)) });
  const result = await model.decide('I was charged twice for my order.');
  console.log(result.refund.label, result.topic.probabilities, result.urgency.score);
  model.destroy();
}
```

The application code uses only the Decisions API: the same code runs on Chrome's `DecisionModel`. Examples: [`examples/vanilla`](../../examples/vanilla/) (Vite and webpack), [`examples/react`](../../examples/react/) (Next) and the demo site, [`examples/decision-demo`](../../examples/decision-demo/).

```bash
npm install @som-web/core@alpha
```

**With a bundler** (Vite, webpack, Next), nothing to configure: the engine worker becomes its own chunk of the build ([examples](../../examples/README.md)). **Without a bundler**, an *import map* on the page resolves `@som-web/core`, `@som-web/engine` and `@huggingface/tokenizers`.

## Requirements

- **WebGPU.** Without WebGPU, `availability()` responds `"unavailable"` and `create()` rejects with `NotSupportedError`, as Chrome responds where its model does not run — there is no alternative path ([ADR 0010](../../docs/adr/0010-da-01-sem-webgpu.md)). The application must treat `"unavailable"` as “decide another way” (on the server, with a fixed rule or by asking the user).
- Only WebGPU's default features: no optional feature and no limit above the default.
- The engine runs in a *module worker* when the browser exposes WebGPU to workers; otherwise, on the page.

## Models

The catalog has six System One models ([ADR 0019](../../docs/adr/0019-laya-crivo-e-glide.md)). Without a choice, the library uses the **multilingual Laya**, the only one whose licence is permissive. `configure({ model: '<id>' })` names another one; the licence policy still applies, so the application also admits its licence category in `licenses`.

| Model (`id`) | Download | Languages (declared) | Licence (category) | When it is chosen |
|---|---|---|---|---|
| Multilingual Laya (`laya-multilingual`) | ≈ 678 MB | 100+, including Portuguese | Apache-2.0 (`permissive`) | by default |
| Crivo-17M (`crivo-17m`) | ≈ 71 MB | English | CC BY-NC 4.0 (`non-commercial`) | `configure({ model: 'crivo-17m', licenses: ['permissive', 'non-commercial'] })` |
| Crivo-68M (`crivo-68m`) | ≈ 277 MB | English | CC BY-NC 4.0 (`non-commercial`) | the same, with `crivo-68m` |
| GLiDE-0.4B (`glide-0.4b`) | ≈ 792 MB | English | Fastino Community License (`custom`) | `configure({ model: 'glide-0.4b', licenses: ['permissive', 'custom'] })` |
| GLiDE-0.8B (`glide-0.8b`) | ≈ 1.5 GB | English | Fastino Community License (`custom`) | the same, with `glide-0.8b` |
| GLiDE-2B (`glide-2b`) | ≈ 3.8 GB | English | Fastino Community License (`custom`) | the same, with `glide-2b` |

Each model is framed as its own code frames it, and the engine's answers are checked against each one's PyTorch reference ([report](../../docs/reports/crivo-glide-in-the-browser.md)).

**Crivo's yes/no checks a statement.** Crivo answers a `boolean` question with the probability that its prompt, read as a statement, is true (the `noul` type of its model card), and the library passes the prompt unchanged. So write it as a claim, such as `'The customer is asking for their money back.'`, rather than as a question. On the English evaluation set, the statements take Crivo-68M from 74 to 86 right answers of 105, and Crivo-17M from 50 to 58 ([measurement](../../bench/results/2026-12-05-crivo-noul-statements.json)). Laya and GLiDE frame the prompt as a question.

GLiDE's licence asks any commercial use to display "Built with Fastino GLiDE", and commercial use in production by an entity above US$10M of annual revenue needs an agreement with Fastino. Crivo allows no commercial use. Each catalog entry carries its attribution text (`attribution`) for the page to show.

The download includes the tokenizer and, for GLiDE, the decision readout. GLiDE-0.8B and GLiDE-2B read their embedding rows from the stored weights, so they need the OPFS.

- The `preference` option (`"auto"`, `"speed"` or `"capability"`) does not choose between models: it decides **how** the chosen model runs in the device's memory band ([RFC-0004](../../docs/rfcs/0004-faixa-do-aparelho.md)):
  - `"capability"` accepts running it **out of core** — one layer at a time, read from OPFS — when it does not fit entirely in the GPU, and it is the only one that does that;
  - `"speed"` and `"auto"` only run the whole model on the GPU;
  - where it does not fit even out of core, `availability()` responds `"unavailable"` — never a tab that dies.
- The model covers all requested languages (the multilingual one covers any); if none were covered, `availability()` would respond `"unavailable"`.
- Laya is the decision model that Chrome uses in the `laya` backend of the Decisions API; the library frames it as Chrome does ([report](../../docs/reports/laya-no-navegador.md)). The files come from Hugging Face, at the revision pinned in the catalog, and are verified by SHA-256 — the weights, block by block, before the GPU. Large files are stored in parts.
- With the model stored in OPFS, Laya's embedding table stays out of the GPU: only the rows of each question go up, and the multilingual one uses ~270 MB of GPU memory instead of ~660 MB ([report](../../docs/reports/laya-no-navegador.md)).
- A Laya decision takes from tens of milliseconds (dedicated GPU) to a few seconds (integrated GPU, long texts): latency is measured and published, it does not limit the model ([ADR 0011](../../docs/adr/0011-regra-maxima-laya-e-lfm3.md)).
- **One download serves all sites, when the browser allows it** ([ADR 0012](../../docs/adr/0012-modelo-compartilhado-entre-sites.md), [report](../../docs/reports/armazenamento-compartilhado.md)). The order is this:
  1. this site's storage;
  2. if the weights are not here yet, the storage shared between sites (`navigator.crossOriginStorage`, the Cross-Origin Storage), looked up by the catalog's SHA-256;
  3. the network.

  After downloading from the network and loading the model, the library offers the weights to the shared storage, for the next site. Only the weights are looked up, and only when they are missing: the browser limits the queries between sites. A miss, a refusal or a slow response means the network, as always. The API is still a proposal: today it exists in an extension (*polyfill*), and without it nothing changes.

## Configuration

## Download progress

Two methods beyond the Decisions API ([RFC-0006](../../docs/rfcs/0006-progresso-do-download.md), section 9 of the [normative surface](../../docs/spec/decisions-api-surface.md#9-library-extensions-accepted-by-rfc)): one returns the download snapshot at any time, the other samples it at every interval. They are module exports — nothing enters the global `DecisionModel` — and they also work on a page that uses the native `DecisionModel`, through the `monitor`.

```js
import { downloadProgress, watchDownloadProgress, observeDownload } from '@som-web/core';

// The snapshot: state, fraction, bytes, speed and time remaining while downloading.
const status = await downloadProgress({ expectedInputs: [{ type: 'text', languages: ['pt'] }] });
if (status.state === 'complete') console.log('modelo pronto');
else if (status.state === 'none') console.log('o modelo baixa no primeiro clique');
else console.log(`${Math.round(status.fraction * 100)}% — ${status.bytes.loaded} of ${status.bytes.total} bytes`);

// The observation at every interval (default 250 ms; minimum 100 ms); the returned function stops it.
const stop = watchDownloadProgress((p) => console.log(p.fraction), { intervalMs: 250 });
stop();

// On a page with the native DecisionModel, the browser's monitor feeds both:
const model = await DecisionModel.create({ questions, monitor: observeDownload });
```

| Field | What it is |
|---|---|
| `state` | `"none"` (no download), `"downloading"`, `"complete"` or `"error"` |
| `fraction` | bytes written ÷ catalog total; 1 when complete; on the native path, the `monitor`'s fraction |
| `bytes` | `{ loaded, total }`; `null` with the native API, whose `monitor` does not report bytes |
| `model` | id of the catalog model; `null` with no download and no stored model |
| `bytesPerSecond`, `remainingMs` | only while downloading with known bytes |
| `error` | only in the `"error"` state: the error's name, never the message |

Looking up never downloads anything, never asks for a user gesture and never spends the query budget of the shared storage; `watchDownloadProgress` leaves no *timer* alive after stopping (end, error, `signal`, `pagehide` or the returned function).

## Configuration

`configure()` (outside the Decisions API, once, before the first `create()`):

| Key | Default | What it does |
|---|---|---|
| `catalog` | `https://frederico-kluser.github.io/som-webcore/models/catalog.json` | URL (or object) of the model catalog: files, sizes, SHA-256, license and languages |
| `licenses` | `['permissive']` | the accepted model license categories |
| `downloadBudgetBytes` | no limit | the largest accepted model download |
| `memoryBudgetBytes` | the device band: 400 MiB on iOS; ¼ of `navigator.deviceMemory` on Android; ½ on the computer (1.5 GiB without it) | the GPU bytes a model may occupy; the band decides whether the chosen model runs entirely, out of core (`"capability"`) or does not run, and a sequence is limited to the remaining space ([RFC-0004](../../docs/rfcs/0004-faixa-do-aparelho.md)) |
| `idleUnloadMs` | `60000` | after how long without decisions the model leaves the GPU (it comes back from local storage on the next decision) |

A loaded model stays on the GPU while at least one of its sessions is open, until `idleUnloadMs` passes without decisions. `destroy()` on its last session unloads it at once. To ask new questions of the same model without loading it again, create the new session before destroying the old one: the model stays loaded and nothing is downloaded.

## Privacy and integrity

The text and the questions do not leave the device; the only request is the model download, once, stored in the site's file storage (OPFS; without it, the Cache Storage), in parts that resume if the download stops ([report](../../docs/reports/armazenamento-local.md)). No network request during `decide()` (automated test in [`examples/decision-demo/test/no-network.mjs`](../../examples/decision-demo/test/no-network.mjs)). The model files are verified by SHA-256 — the weights, block by block, before reaching the GPU. With the shared storage, the library only queries and offers the public hash of the weights of a catalog model: no new identifier passes between sites, and the browser counts and limits the queries. The weights that come from there go through the same block-by-block verification as those from the network.

## License

Apache-2.0. The engine includes code adapted from `@johnhenry/backend-webgpu` (MIT; see [`NOTICE`](../../NOTICE)). The model has the catalog's license (Laya: Apache-2.0).
