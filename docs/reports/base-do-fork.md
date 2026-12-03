# Base of the light-engine fork (`K-01`)

Activity `K-01` of the [roadmap](../../ROADMAP.md#m1): license, what stays and what goes, the engine's memory audit, and the plan for following the upstream. Decision recorded in [ADR 0006](../adr/0006-k-01-base-do-fork.md). **No fork was made**: `K-02` brings the code into `packages/engine`.

**Sources and conventions.** Read on 2026-11-23.

- `UP` = the `johnhenry/laya-js` repository on GitHub, read through the API (`gh api repos/johnhenry/laya-js/...`).
- `JH/` = `bench/spike-mobile/node_modules/@johnhenry/` in the Mac mini clone, installed by `bench/spike-mobile/package-lock.json` (the versions below); `file:line` points to the `dist/` published on npm.
- `SM/` = `bench/spike-mobile/`; `R/` = `bench/results/`.
- Labels as in the [methodology](../METHODOLOGY.md#rotulos): **[MEASURED]** by this project (with file), **[REPORTED]** by third parties (with source and date), **[HYPOTHESIS]** without data.

## 1. License, read at the source

| Source | What it says | Label |
|---|---|---|
| `UP/LICENSE` (root) | MIT, “Copyright (c) 2026 John Henry” | [MEASURED, GitHub API, 2026-11-23] |
| `UP/LICENSE-APACHE-2.0` (root) | full text of the Apache License 2.0 (10,173 B) | [MEASURED, same] |
| `UP/NOTICE` and `JH/modernbert/NOTICE` (identical) | “laya-js, Copyright 2026 John Henry”; the package is Apache-2.0 and ports logic from three Apache-2.0 works: `mizorewww/laya-mlx`, `NandhaKishorM/laya`, and the Hugging Face Transformers ModernBERT architecture; “Those works were modified: rewritten in TypeScript”; the weights are not distributed with the code | [MEASURED] |
| `package.json` of each package in `UP/packages/*` | MIT: `tensor-backend` 0.4.0, `backend-cpu` 0.3.4, `backend-webgpu` 0.6.0, `backend-mlx` 0.5.0, `backend-mlx-darwin-arm64` 0.1.1, `hf-cache` 0.1.2, `pyjson` 0.1.2. Apache-2.0: `modernbert` 0.3.1, `laya` 0.3.2, `laya-core` 0.1.1, `laya-cli` 0.3.1, `laya-router` 0.1.4, `laya-presets` 0.2.0, `langdetect-lite` 0.1.1, `laya-fixtures` 0.0.0 (private) | [MEASURED] |
| `JH/*/LICENSE` | `tensor-backend`, `backend-cpu`, `backend-webgpu`: MIT; `modernbert`: Apache-2.0 | [MEASURED, Mac clone] |
| Dependencies of what stays (npm) | `@johnhenry/math-plus-tensor-cpu` 0.3.0, `math-plus-tensor-core` 0.2.1, `math-plus-special` 0.1.1, `math-plus-safetensors` 0.1.3 — MIT, repository `johnhenry/math-plus` (MIT, not archived); `webgpu` 0.6.2 (Dawn for Node) — MIT | [MEASURED, `npm view` and GitHub API] |
| Works ported by `modernbert` | `mizorewww/laya-mlx` and `NandhaKishorM/laya`: Apache-2.0, not archived | [MEASURED, GitHub API] |

**Observation.** The root `NOTICE` says “licensed under the Apache License, Version 2.0 (see LICENSE)”, but the root `LICENSE` is MIT; the license declared in each package prevails, and the `NOTICE` is `modernbert`'s. Nothing changes for the fork.

**Conclusion: both licenses allow the fork, modification, and redistribution, including commercial use.**

**Fork obligations** (met in `K-02`):

1. **MIT** (`tensor-backend`, `backend-cpu`, `backend-webgpu`, `math-plus-*`): keep the copyright notice and the license text in all copies or substantial portions — one `LICENSE` per package brought in.
2. **Apache-2.0** (`modernbert`), section 4: (a) deliver a copy of the license; (b) mark every modified file with a visible notice (“Modified by SOM WebCore on YYYY-MM-DD: …”); (c) keep the copyright, patent, trademark, and attribution notices from the origin; (d) include the contents of the upstream `NOTICE` in a readable `NOTICE` of the distribution — the project's `NOTICE` gains a fork section, without deleting the upstream one.
3. **Use of the name** (Apache-2.0, section 6; MIT grants no trademark): the names `laya`, `laya-js`, and the `@johnhenry` scope appear only to describe the origin. The fork's packages have neutral project names and are never published under the author's scope.
4. **Recorded origin**: repository, tag, and commit of each package brought in (section 4) in an origin file in `packages/engine`, plus the marking of changes.
5. **Weights**: the code does not bring weights; the model has its own license and enters through the catalog (`P-01`).

## 2. What stays and what goes

The monorepo has 15 packages in `UP/packages/` [MEASURED]. A single-pass decision model in the browser needs a tensor backend, WGSL kernels, and the ModernBERT graph; the rest is CLI, routing, presets, disk cache, or a native backend.

| Package | License | Destination | Reason |
|---|---|---|---|
| `tensor-backend` 0.4.0 | MIT | **stays** | the backend interface that both backends implement; keeping it identical is what allows receiving kernel fixes (section 5) |
| `backend-webgpu` 0.6.0 | MIT | **stays** (with changes: `K-03`, `K-04`) | the WGSL kernels and the runtime; the path that runs on the iPhone |
| `modernbert` 0.3.1 | Apache-2.0 | **stays** (with changes: `K-02`, `K-03`) | the encoder graph; weight loading is replaced by streaming |
| `backend-cpu` 0.3.4 | MIT | **stays as a reference** | second link of the oracle chain (section 6); it runs in the Node tests and does not enter the browser package |
| `math-plus-tensor-cpu` 0.3.0, `math-plus-tensor-core` 0.2.1, `math-plus-special` 0.1.1 | MIT | **stay with `backend-cpu`** (its dependencies; `erf` comes from here and the TS-Ettin head uses it) | only in the tests and the reference |
| `math-plus-safetensors` 0.1.3 | MIT | **leaves the load path** | it reads the whole file into memory (section 3, blocker 1); `K-02`'s converter is in Python and `K-03`'s reader reads the header and streams |
| `webgpu` 0.6.2 (Dawn) | MIT | **development only** | today it is a runtime dependency of `backend-webgpu`; in the fork it becomes a `devDependency`, for WebGPU parity in Node in CI (`P-03`) |
| `backend-mlx`, `backend-mlx-darwin-arm64` | MIT | **go** | native macOS backend (MLX via FFI), does not run in a browser |
| `laya-cli` | Apache-2.0 | **goes** | command line |
| `laya-router`, `laya-presets`, `langdetect-lite` | Apache-2.0 | **go** | routing between models, presets, and language detection of the Laya product; the project's model choice is by `preference` and catalog (`C-08`) |
| `hf-cache` | MIT | **goes** | Node disk cache; the browser cache is OPFS (`A-02`) |
| `pyjson` | MIT | **goes** | Python-compatible serialization for Laya prompts; TS-Ettin assembles the sequence through `dinah.py` |
| `laya-core`, `laya` | Apache-2.0 | **go** | the contract and loader of the Laya product (another API, another question format); the project's surface is the Decisions API (`P-02`, `K-05`) |
| `laya-fixtures` | Apache-2.0, private | **goes** | Laya fixtures; the project's come from `P-04` |

The “to be confirmed” items of [ADR 0004](../adr/0004-dp-01-fork-do-motor-leve.md) are confirmed, with two additions: the three `math-plus-*` dependencies of `backend-cpu` and the move of `webgpu` (Dawn) to a development dependency.

## 3. Memory audit

Each blocker with the evidence in the code, the measured evidence, and the activity that resolves it. The changes go into the cited activities, not here.

| # | Blocker | Evidence in the code | Measured or reported evidence | Resolves |
|---|---|---|---|---|
| 1 | **The whole weights file in JS memory** | `SM/engines/fetch.js:18–31` joins the response chunks and then copies them into a `Uint8Array` the size of the file (two copies at peak); `SM/engines/johnhenry.js:30–33` passes the whole file to `readSafetensors`; `JH/modernbert/dist/index.js:96–105` creates a per-tensor view over that file, which stays alive while the writes are in flight | `f32` file of 67,484,624 B; on the iPhone, the monolithic path with 1 GiB killed the tab when assembling the `Uint8Array`, and 512 MiB passed **[MEASURED: `R/2026-11-23-iphone-2124-opfs-monolitico.json`, [budget, section 5](orcamento-memoria.md#5-todays-monolithic-load-kills-the-tab-from-1-gib-on)]**; block streaming loaded the same 1 GiB **[MEASURED: budget section 3]** | `K-03` |
| 2 | **The copies of `queue.writeBuffer`** | `JH/backend-webgpu/dist/runtime.js:176` sends each whole tensor in one `writeBuffer`; `JH/modernbert/dist/index.js:151–167` (`loadInBatch`) fires all the sends at once, without waiting for the queue | on Chrome, writes of 4 MiB or more go through new shared memory and a *staging* buffer of the same size: 3 to 4 copies of the model on load **[REPORTED: [research/03](../../research/03-modelos-maiores-sem-travas-de-memoria.md), 2026-11-23]**; on the iPhone, 8 GiB of `writeBuffer` without waiting for the queue did not crash the GPU process, and 4 MiB blocks with a wait every 64 MiB are safe **[MEASURED: `R/2026-11-23-iphone-2124-gpu-escrita.json`]** | `K-03` |
| 3 | **The pool of up to 1 GiB of idle buffers** | `JH/backend-webgpu/dist/backend.js:104` (`maxPooledBytes ?? 2 ** 30`); `runtime.js:127–145` keeps each freed buffer in the pool by size class up to that ceiling; `runtime.js:152` (`trim()`) is never called by the adapter; on the `f16` path, each weight goes up in `f32`, is converted on the GPU, and the `f32` returns to the pool (`JH/modernbert/dist/index.js:112–128`) | on the iPhone, GPU, `ArrayBuffer`, and Wasm add up to a single tab ceiling of ~1.7 to 2.0 GiB, with no error before death **[MEASURED: [budget, section 1](orcamento-memoria.md#1-the-iphone-tab-ceiling-a-single-budget-from-17-to-20-gib)]**: 1 GiB of idle pool fits in that ceiling only once | `K-04` |
| 4 | **The `[B, L, H]` readback per decision** | `SM/engines/johnhenry.js:46–49` reads back all hidden states and converts them with `toF32`; `JH/backend-webgpu/dist/backend.js:314–330` (`read`) and `runtime.js:333–367` (`readBytes`, with a *staging* pool by size, no ceiling) | for the forensic report batch (`B = 3`, `L = 523`, `H = 256`), that is 1,606,656 B of readback against 8 KiB of `K × H` for 8 options (computed from the shapes; [forensic, section 5](forense-iphone-2026-11-22.md#5-what-each-engine-allocates-per-session-question-3)) | `K-04` |
| 5 | **The `f16` path that computes in f16** | `JH/backend-webgpu/dist/kernels.js:2–17`: each kernel loads to the compute type and stores back in the storage type — with `preferF16`, every intermediate activation is stored in f16, and the rounding error accumulates between operations (the computation inside the kernel is f32 in `backend.js:573` and `:1216`); dequantization with `r16` multiplies in f16 (`kernels.js:311–324`) | max. \|Δp\| 1.7e-3 on the desktop and 1.5e-3 on the iPhone, above the FP16 tolerance (1e-3) **[MEASURED: `R/2026-11-21-desktop-macmini-chrome157-jh-webgpu-f16-ts-ettin-17m.json`, `R/2026-11-22-iphone-0229-jh-webgpu-f16-17m.json`; [teste-mobile](teste-mobile.md)]**. That the accumulation comes from the f16 activations is **[HYPOTHESIS]** | `K-02` (FP16 weights decoded with `unpack2x16float`, activations and arithmetic in f32) |
| 6 | **The +50 MiB heap over 200 decisions** | candidates in the code: the readback of blocker 4 and the copy into a `Float32Array` at each decision; the bind group cache, of up to 4,096 entries (`runtime.js:253–263`); the *staging* pool with no ceiling (`runtime.js:365–367`) | JS heap 96.04 → 146.12 MiB over the 200 decisions (+50.09 MiB), Chrome 157 on the Mac mini **[MEASURED: `R/2026-11-21-desktop-macmini-chrome157-jh-webgpu-f32-ts-ettin-17m-resistencia-200.json` → `memory[]`]**. Which candidate accounts for how much is **[HYPOTHESIS]** — `K-04` measures with the internal statistics | `K-04` |

**Extra blockers found in the reading** (they go into the same activities):

- **Release depends on the caller.** The engine only returns the GPU in `model.dispose()` and `device.destroy()` (`SM/engines/johnhenry.js:83`; `JH/backend-webgpu/dist/backend.js:238–248`). Until the forensic analysis nobody called them ([forensic, section 5](forense-iphone-2026-11-22.md#5-what-each-engine-allocates-per-session-question-3)); the bench page started calling them at the end of each run (`SM/app.js:271–289`, experiment X6), but the engine has no reference counting, no idle unload, and no `pagehide`, and in Safari 26.6 only the explicit `destroy()` returns GPU memory → `K-04` and `K-05`.
- **Device requested with the adapter's maximum limits** (`JH/backend-webgpu/dist/device.js:40–60`; 1 GiB buffer on the iPhone **[MEASURED: `R/2026-11-23-iphone-2011-sonda.json`]**). It allocates nothing by itself, but it hides until the moment of death that the model asks for more than the device can take → `K-04` requests only the limits the model needs and `C-03` slices whatever exceeds them.
- **Up to 128 *dispatches* per submit** (`backend.js:104`, `maxBatch ?? 128`), against the rule of one pass per command buffer in WebKit **[REPORTED, WebKit bug 311598]** → `K-04`.
- **Head copies in `Float64Array`** (`SM/engines/johnhenry.js:34–42`): ≈ 0.5 MiB for `H = 256`, small but per load → the host head of `K-02`, from weights already in f32.

**What already helps.** The `Runtime` keeps `stats` with `liveBytes`, `pooledBytes`, `buffersCreated`, `bindGroups`, and `submits` (`runtime.js:58`): it is the basis of the internal statistics that `K-04` exposes to the tests. `backend-webgpu` already has 8-bit weights quantized by group, decoded on the GPU with `unpack2x16float` (`kernels.js:303–330`, since version 0.4; `UP`, commit `07941a43b0d5`, 2026-09-24): `K-02` starts from there for the 8-bit embeddings.

## 4. The state of the upstream

| Field | Value | Source |
|---|---|---|
| Repository | `johnhenry/laya-js`, public, not archived, MIT at the root; created on 2026-09-23 | GitHub API, 2026-11-23 |
| Last commit | `1efbe7ee9101`, 2026-11-07 (merge of PR #26, examples run bit); the last one that touches the packages that stay is `f69ba36d92db`, 2026-10-23 (`backend-cpu` 0.3.4) | same |
| Latest changes in the packages that stay | `backend-webgpu` and `modernbert`: `d265c55feebb`, 2026-10-02 (versions); before that, `805676f086ba`, 2026-09-25 (cumsum in u32) and `07941a43b0d5`, 2026-09-24 (quantized weights on the device) | same |
| Versions on npm (= the ones in the bench lockfile) | `tensor-backend` 0.4.0, `backend-webgpu` 0.6.0, `modernbert` 0.3.1 — tag `@johnhenry/<package>@<version>` on commit `8c4d3bdafc30`, 2026-10-02; `backend-cpu` 0.3.4 — commit `f69ba36d92db`, 2026-10-23 | `npm view`, `UP` tags |
| Maintainers | `johnhenry` (93 commits) and `christopherpaulmorrison` (1); 0 stars, 0 forks | GitHub API |
| Open issues and PRs | 1 issue (#21, 2026-10-16: browser entry, download progress, resumable downloads, type on the CPU, table of sizes in `modernbert` and `hf-cache`); 0 PRs | same |
| CI | `ci.yml`: Node 24 and Bun 1.2 on Linux; the WebGPU suites run only if Dawn finds an adapter on the runner and, if not, they are skipped (the workflow itself says so); MLX jobs on macOS with `continue-on-error`. `pages.yml` publishes two examples, with no test. **No job runs in a browser.** Actions pinned by version (`@v4`), not by SHA | `UP/.github/workflows/*.yml` |

Reading: a new project, from one author, with 0.x and interface changes between minor versions (`tensor-backend` went from 0.2.0, on 2026-09-24, to 0.4.0, on 2026-10-02) **[MEASURED: tags]**. The engine was never tested in a browser by the upstream CI: that coverage is ours (`P-03`, software adapter; iPhone laboratory).

## 5. Plan for following the upstream

**What stays the same**, to keep receiving kernel fixes:

1. The `tensor-backend` interface (types, `dtype`, `fromHost`, `read`, `dispose`, operations) — no method removed or with a changed signature; whatever the fork needs extra enters as an extension in a new file.
2. The `backend-webgpu` WGSL generators (`kernels.js` and the corresponding `src/`), byte for byte whenever possible. A precision or performance fix in an upstream kernel should come in as a direct copy.
3. The encoder graph in `modernbert` (`forward`, masks, RoPE, local and global attention).

**What changes, isolated** in new modules, with the minimum of patches in the upstream files (each patch marked, as Apache-2.0 requires):

- streaming load and header reader (`K-03`) in place of `loadInBatch` and `math-plus-safetensors`;
- per-session arena, bounded pool, collection of the `[OPT]` on the GPU, and submission per pass (`K-04`) — in the `Runtime`, it is the part that diverges most;
- 8-bit/FP16 weight format with f32 activations (`K-02`), on top of the quantized path the upstream already has.

**How to follow:**

1. `K-02` records, in an origin file in `packages/engine`, the repository, tag, commit, and npm integrity of each package brought in (today: tags on `8c4d3bdafc30` and on `f69ba36d92db`).
2. At each new tag `@johnhenry/{tensor-backend,backend-webgpu,modernbert,backend-cpu}@*` — checked at each project release and at the start of each milestone — generate the diff between the recorded tag and the new one in the packages that stay, apply what is a fix, and run parity (`P-04`, CPU and WebGPU) before updating the record.
3. The upstream test suites for the packages that stay (`tensor-backend/fixtures` and the backends' conformance tests) run in our CI (`P-03`).
4. Our fixes that serve the upstream (for example, the pool ceiling or the minimal readback) are kept ready as a patch; **the owner is the one who sends them** (owner's rule; same rule as `S-04` and `S-06`).
5. If the upstream stops or changes its license, the fork continues on its own from the last recorded version: licenses already granted cannot be revoked.

## 6. The fork's oracle chain

Written in the [methodology, section 6](../METHODOLOGY.md#6-numeric-parity): PyTorch FP32 reference → fork CPU backend (f32, in Node) → WGSL kernels (Dawn in Node and software adapter in CI) → browser. The CPU backend is already at 1.1e-6 from the reference with the published 17M weights (156/156 with the same winner) **[MEASURED: [teste-mobile](teste-mobile.md), milestone T summary]**, and WebGPU in f32 at 1.9e-6 **[MEASURED: `R/2026-11-21-desktop-macmini-chrome157-jh-webgpu-f32-ts-ettin-17m.json`]**. The tolerances remain the same; only who occupies each link changes.

## 7. What is left for `K-02` onward

- Bring the packages of section 2 with `LICENSE`, `NOTICE`, origin, and change marking (`K-02`).
- Resolve blockers 1 and 2 (`K-03`), 3, 4, and 6 (`K-04`), and 5 (`K-02`), with the measurements each one asks for.
- No public GitHub fork and no published package: the code enters this repository (`packages/engine`), and publishing is the owner's decision (`A-08`).
