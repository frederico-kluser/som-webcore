# Repository structure — SOM WebCore

> The map of where each thing lives and why, in the **fork branch** chosen in `DP-01` ([ADR 0004](adr/0004-dp-01-fork-do-motor-leve.md)): the engine is a fork of the lightweight engine in JavaScript + WGSL, and the API is Chrome's Decisions API. This is the **target** structure: the directories are born together with the [roadmap](../ROADMAP.md) activity that fills them — none is created empty.
> The "Born in" column says which activity creates each path. Today what exists is what is marked with ✅. Revised in `P-03` (2026-11-23): the paths of the from-scratch engine in Rust left, discarded in `DP-01`.

**Shortcuts:** [Tree](#arvore) · [npm packages](#pacotes) · [Dependency rules](#dependencias) · [Toolchains and CI](#toolchains) · [Where to put each thing](#onde) · [Naming conventions](#nomes) · [What does not go into git](#fora-do-git)

---

<a id="arvore"></a>
## 1. Tree

```text
som-webcore/
│
├── README.md                    ✅ whitepaper: vision, target architecture of v1.0.0, catalog, risks
├── ROADMAP.md                   ✅ DAG planning, acceptance criteria, gates
├── CONTRIBUTING.md              ✅ how to contribute
├── GOVERNANCE.md                ✅ roles and decision process
├── CODE_OF_CONDUCT.md           ✅
├── SECURITY.md                  ✅ disclosure policy
├── CHANGELOG.md                 ✅ generated from the commits
├── LICENSE · NOTICE             ✅ Apache-2.0 and attributions
├── CODEOWNERS                   ✅ owners per path
├── AGENTS.md · CLAUDE.md        ✅ operational contract for code agents
│
├── package.json · package-lock.json  ✅ npm workspace (packages/*) and versioned lockfile        P-03
├── .nvmrc                       ✅ pinned Node version (22)                                     P-03
├── eslint.config.js · tsconfig.json  ✅ lint and JavaScript type checking             P-03
│
├── packages/                    ✅ JavaScript code — see section 2
│   ├── core/                    ✅ the public API: DecisionModel identical to Chrome's            P-03 → P-02 → K-05
│   │   ├── src/                 ✅ Chrome conversion and validation, decoder, lifecycle, configuration  P-02
│   │   │                           and the backend over the engine: catalog, local storage, worker        K-05
│   │   ├── types/               ✅ TypeScript types of the surface, the configuration and the backend    P-02
│   │   ├── types-check/         ✅ examples from the explainer and the roadmap, compiled against the types  P-02
│   │   └── schema/              ✅ JSON Schema of the question schema                             P-02
│   └── engine/                  ✅ the engine: the fork of the lightweight engine, JavaScript + WGSL             P-03 → K-02
│
├── models/
│   ├── catalog.json             ✅ model catalog (a single entry: the multilingual Laya)                       P-01 → B-06
│   └── catalog.schema.json      ✅ versioned catalog schema                                 P-01
│
├── tools/                       ✅ offline tools (Python)
│   ├── fetch_model.py           ✅ downloads a pinned model and checks the hashes                     P-01
│   ├── reference/               ✅ runs the upstream reference (PyTorch) and generates fixtures             P-04
│   ├── convert/                 ✅ converts the pinned checkpoint into the engine's weight artifacts     K-02
│   ├── quant/                   ✅ quantizes and measures the analysis variants, against the oracle          R-02
│   ├── eval/                    ✅ shared evaluation core (accuracy, ECE, temperatures)    R-08
│   ├── eval-ptbr/               ✅ pt-BR set and Laya measurements (C-09)                         C-09
│   ├── eval-en/                 ✅ English set and Laya measurements (R-08)                        R-08
│   └── synthetic/               ✅ generates the CI's synthetic test Laya (1.9 MB, fixed seed)          R-01
│
├── tests/
│   ├── tools/                   ✅ tests for the Python tools                                  P-01
│   └── fixtures/                ✅ golden corpus and fixtures per model                           P-04
│
├── conformance/                 public vectors and runner, engine-neutral                    B-09
│
├── bench/
│   ├── decision-table/          ✅ the versioned decision table: items, gold, builder, runner and metrics
│   ├── spike-mobile/            ✅ milestone T test page, API types and lab         T-05
│   ├── harness/                 ✅ measurement page and emulated device profiles (iphone.json)  P-11
│   ├── baseline-ort/            ✅ the pinned ONNX Runtime Web 1.31.1 (lock.json) on the same protocol P-12
│   ├── schema/                  ✅ report.schema.json and the converter for the milestone T reports    P-11
│   └── results/                 ✅ JSON reports per device and date                         T-07
│
├── examples/
│   ├── decision-demo/           ✅ static demo on GitHub Pages, with only the Decisions API          P-13
│   ├── playground/              ✅ local demo and Decisions API playground: QR code, HTTPS, local cache, question editor, result and JSON    R-05 to R-07
│   └── vanilla/ · react/        minimal integrations                                              A-08
│
├── docs/
│   ├── METHODOLOGY.md           ✅ how we decide, measure and claim
│   ├── STRUCTURE.md             ✅ this file
│   ├── adr/                     ✅ architecture decision records                             DT-02
│   ├── rfcs/                    ✅ public surface and format proposals                     P-02
│   ├── spec/                    ✅ normative specifications, in English                            T-05
│   ├── standards/               explainer, prior art and evidence, in English                     S-01
│   ├── reports/                 ✅ milestone and gate reports                                 T-06
│   ├── guides/                  usage and security guides                                      A-09
│   ├── assets/                  ✅ banner and documentation images
│   └── figures/                 ✅ figures from the research reports
│
├── research/                    ✅ raw research sources — not normative
│   └── ERRATA.md                ✅ audit: what is wrong and the correction
│
├── scripts/                     ✅ repository automation
│   ├── check-docs.py            ✅ documentation contract (CI)
│   ├── roadmap.py               ✅ validates and draws the roadmap DAG (CI)
│   └── validate-wgsl.mjs        ✅ compiles all WGSL with Tint, through Dawn (CI)                    P-03
│
├── .github/                     ✅ workflows, issue and PR templates, rulesets
└── .agents/ · .claude/          ✅ local CoALA memory and agent skills
```

The numbered research texts in `research/` describe the from-scratch engine design; they stay as a raw source, not as a plan.

Three folders changed content with [ADR 0015](adr/0015-sem-modelos-pequenos.md) and activity `R-01`:

- **`models/`** has **six models** since [ADR 0019](adr/0019-laya-crivo-e-glide.md): `laya-multilingual` (the default), `crivo-17m`, `crivo-68m`, `glide-0.4b`, `glide-0.8b` and `glide-2b`, each pinned by revision with a block manifest under `models/manifests/<id>/<revision>/`. Under [ADR 0015](adr/0015-sem-modelos-pequenos.md), now superseded, it had only the multilingual Laya.
- **`tools/synthetic/`** is new: the generator of the CI's **synthetic test Laya** (`generate.py`, fixed seed, 1.9 MB). It never enters the catalog and is never offered to anyone — it exists so that CI can run the Laya architecture in software, without downloading the 644 MB of the product model.
- **`tests/fixtures/`** keeps the golden corpus in a neutral path, `corpus/corpus.json`, and one folder per model: `laya-multilingual/` (the product model's fixtures) and `laya-synthetic/` (the test model's). The `ts-ettin-17m/` folder no longer exists.

---

<a id="pacotes"></a>
## 2. npm packages

The workspace is npm (`workspaces` in the root `package.json`), with a single lockfile. The two packages are private: nothing is published to npm until `A-08`, and publishing is the owner's decision. The local demo (`examples/playground/`) is also a private workspace: the `npm run playground` command needs the server tools (Vite, node-forge, qrcode-generator), which enter only as devDependencies and are pinned in the lockfile.

| Package | Contents | Notes |
|---|---|---|
| `packages/core` (`@som-web/core`) | the public API — `DecisionModel` with Chrome's surface and behavior ([`decisions-api-surface.md`](spec/decisions-api-surface.md)): validation, `availability()`, `create()` with `monitor`, `preference`, `decide()`, `destroy()`; the Worker, the loader and the separate configuration point (catalog, budget, license policy) | contract in RFC-0001 (`P-02`), implementation over the engine in `K-05`; it never replaces the native `DecisionModel` when one exists. The published name is decided in `A-08`; `@som-web/core` is provisional |
| `packages/engine` (`@som-web/engine`) | the decision engine, born from the fork of the lightweight engine ([ADR 0008](adr/0008-k-02-motor-de-decisao.md)): the streaming safetensors reader (`src/safetensors.js`), the **ModernBERT/mmBERT** encoder and the **Qwen3.5 hybrid decoder** in WGSL over static plans (`src/webgpu/`), the CPU references in f64 (`src/cpu.js`, `src/cpu-qwen35.js`) and each model's translation of the questions: Laya's decision head (`src/models/laya.js`), Crivo's option scorer (`src/models/crivo.js`) and GLiDE's 255-way readout (`src/models/glide.js`) | `K-02`; runs the six models of the catalog — the multilingual Laya, Crivo-17M, Crivo-68M, GLiDE-0.4B, GLiDE-0.8B and GLiDE-2B — and no TS-Ettin checkpoint ([ADR 0019](adr/0019-laya-crivo-e-glide.md)); the origin of the snippet copied from upstream and its license in `ORIGIN.md` and `LICENSE-MIT-johnhenry` |
| `packages/react` | optional hook | `A-08`; never a dependency of `core` |

Rules: ESM only; JavaScript with JSDoc types and `.d.ts` declarations, checked by `tsc`; no package downloads weights on install; the Worker is bundled so that it works in Vite, webpack and Next without extra configuration.

Each package has `src/` (code) and `test/` (tests): `*.test.js` runs in Node without a GPU (`npm test`); `*.webgpu.js` needs WebGPU and runs on Dawn (`npm run test:webgpu`). WGSL lives in `.wgsl` files whenever possible; what the engine builds at runtime is compiled by the same Tint in the WebGPU tests.

---

<a id="dependencias"></a>
## 3. Dependency rules

```mermaid
flowchart BT
    engine["packages/engine<br/>(WGSL encoder, CPU reference, Laya head)"]
    core["packages/core<br/>(DecisionModel)"] --> engine
    react["packages/react"] --> core
    tools[("tools/ (Python)")] -.fixtures and converted weights.-> engine
```

1. **The arrows only point downward.** `engine` does not know `core` nor the Decisions API: it receives tensors and token IDs and returns vectors. The translation of each question type into the model's format lives in `core`.
2. **The engine's CPU reference never imports WebGPU.** It is the internal oracle, in f64, against which the kernels are compared (oracle chain, [methodology, section 6](METHODOLOGY.md#6-numeric-parity)).
3. **Only `core` knows the browser** (Worker, OPFS, user activation); `engine` runs the same in Node (Dawn) and in the browser.
4. **No ML framework in the runtime.** ONNX Runtime, Transformers.js and PyTorch appear only in `bench/` and `tools/`, never in `packages/`. `webgpu` (Dawn in Node) is a development dependency, only for the tests.
5. **A new runtime dependency requires justification in the PR**: bundle size, license and the alternative considered.
6. **Offline tools are Python** while the models' reference is PyTorch; they are not imported by the runtime.

---

<a id="toolchains"></a>
## 4. Toolchains and CI

| What | Version | Where it is pinned |
|---|---|---|
| Node | 22 (22.23.1 in CI) | `.nvmrc` and the `engines` of the `package.json` files |
| npm and dependencies | those of the lockfile | `package-lock.json`, installed with `npm ci` |
| Dawn in Node | `webgpu` 0.6.2 | root `devDependencies` |
| ESLint · TypeScript | 10.15.0 · 7.0.2 | root `devDependencies` |
| Python | 3 from the runner | tools in `tools/` and `scripts/`, with no third-party dependencies in CI |

The workflow `.github/workflows/ci.yml` has three jobs:

| Job | Where | What it does |
|---|---|---|
| `code` | Linux, macOS and Windows | `npm ci`, `npm run lint` (ESLint and `tsc`) and `npm test` (tests in Node, without GPU) |
| `webgpu` | Linux, with lavapipe (Vulkan on the CPU) as the software adapter | `npm run validate:wgsl` (every `.wgsl` compiled by Tint) and `npm run test:webgpu` (WebGPU × CPU parity); without an adapter, it fails instead of skipping (`SOM_REQUIRE_WEBGPU=1`) |
| `build` | Linux | the ruleset's required check: documentation contract, model catalog, commit messages, and it only passes if `code` and `webgpu` pass |

The engine and library tests run the **synthetic test Laya** (`tools/synthetic/`), 1.9 MB with a fixed seed, and never a product model: the 644 MB of the multilingual Laya are left for the scheduled routine of `R-10` ([ADR 0015](adr/0015-sem-modelos-pequenos.md)).

The product weights and the *fuzzing* of the weight reader do not enter the CI of every PR: they run in the scheduled workflow `.github/workflows/agendado.yml` (weekly and manual), with the weights cache verified by SHA-256 and an issue opened when the routine fails (`R-10`).

---

<a id="onde"></a>
## 5. Where to put each thing

| You have… | It goes to… |
|---|---|
| A new kernel or an optimized variant | `packages/engine/src/webgpu/kernels.js`, with a WebGPU × CPU reference parity test in `packages/engine/test/*.webgpu.js` |
| A test for a module | the package's `test/`: `*.test.js` without GPU, `*.webgpu.js` with GPU |
| A golden vector | an entry in `tests/fixtures/corpus/corpus.json` and the answers in `tests/fixtures/<model>/` (`laya-multilingual/`, `laya-synthetic/`); if it is large, a command in `tools/reference/` that generates it |
| A benchmark result | `bench/results/<date>-<machine>-<browser>.json`, validated by the schema |
| A decision-table run | `bench/results/<date>-decision-table-v<version>-<model>.json`, written by `bench/decision-table/run.mjs`; the results and their evolution in `docs/reports/decision-table.md` |
| A milestone or gate report | `docs/reports/` |
| An architecture decision | `docs/adr/NNNN-titulo.md` |
| An API or format proposal | `docs/rfcs/NNNN-titulo.md` |
| An accepted specification | `docs/spec/` |
| Material for standards groups | `docs/standards/` |
| A mistake found in the research | `research/ERRATA.md` and a note in the report |
| A new model for the catalog | an entry in `models/catalog.json` with license, revision, hashes and source of the metric (today the catalog has a single entry, `laya-multilingual`) |
| An integration example | `examples/<name>/`, with its own README and a smoke test |
| A repository maintenance script | `scripts/` |
| A conversion or data-generation tool | `tools/` |

---

<a id="nomes"></a>
## 6. Naming conventions

| Item | Convention | Example |
|---|---|---|
| Packages | `packages/<role>`, npm name `@som-web/<role>` (provisional until `A-08`) | `packages/engine` |
| JavaScript modules | kebab-case, `.js` (ESM) | `weight-loader.js` |
| Tests | `<subject>.test.js` (Node) · `<subject>.webgpu.js` (WebGPU) | `gemv-f16.webgpu.js` |
| Shaders | `<operation>[_<variant>].wgsl`, snake_case | `gemm.wgsl`, `gemv_f16.wgsl` |
| ADR and RFC | `NNNN-titulo-em-kebab-case.md`, continuous numbering | `0003-cabeca-no-host.md` |
| Model IDs in the catalog | `<family>-<variant>[-<quantization>]`, lowercase | `laya-multilingual`, `laya-multilingual-q8` |
| Fixtures | `<model>/<file>.{json,bin}` | `laya-synthetic/reference.json` |
| Benchmark reports | `YYYY-MM-DD-<machine>-<browser>.json` | `2027-01-15-m1-air-chrome.json` |
| Branches | `<type>/<slug>` | `feat/gemm-kernel` |
| Commits and PR titles | Conventional Commits | `feat(engine): add gemm kernel` |
| Activity IDs | milestone prefix + two digits, never reused | `P-08` |

---

<a id="fora-do-git"></a>
## 7. What does not go into git

- **Model weights** (`*.safetensors`, `*.onnx`, `*.sombin`, `*.gguf`, `*.pt`): the repository does not distribute weights. They come from the source repository, by pinned revision and hash (`tools/fetch_model.py`), or from the project's model registry.
- **The original research PDFs.**
- **The CoALA memory base** (`.agents/**/memory/`).
- **Dependencies and build artifacts** (`node_modules/`, `dist/`, `.venv/`).
- **Large fixtures**: they are generated by command; git keeps the command, the model revision and the expected hash.
