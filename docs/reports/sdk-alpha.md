# The npm alpha package (`A-08`)

Activity `A-08` of the [roadmap](../../ROADMAP.md): `@som-web/core` publishable as alpha, working in the bundlers, with examples whose quick start is only the Decisions API. **Done, without publishing:** publishing is talking outside the repository, and it is up to the owner. Measured on 2026-12-01 on this machine ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)) and in CI. Labels as in the [methodology](../METHODOLOGY.md#rotulos).

## 1. The package

- **`@som-web/core` and `@som-web/engine`** stop being private. They gain a repository, page, *issues*, keywords and `publishConfig.access: public`, and the engine declares `sideEffects: false`. The `engines` (Node 22) stays only at the root: it describes the development environment, and if published it would warn every user about another Node version.
- **Typed ESM:** the types in `types/`, as before. The core package has 20 files, 43.9 kB (`npm pack --dry-run`).
- **The publication:** the [`publish.yml`](../../.github/workflows/publish.yml) workflow publishes the engine and then the core, with provenance (`npm publish --provenance`, signed by GitHub's OIDC) and the requested *dist-tag* (`alpha` by default). It runs only by manual dispatch, with the token in the `production` Environment:

  ```bash
  echo "$NPM_TOKEN" | gh secret set NPM_TOKEN --env production
  gh workflow run publish.yml -f tag=alpha
  ```

  Beforehand, the calculated version (`oss-version.py next`), the generated CHANGELOG and the release tag, as in any release.

## 2. The worker in the bundlers

The engine runs in a *module worker*. It needs to find its modules (the engine, the tokenizer, the host) in two ways ([`worker.js`](../../packages/core/src/worker.js)):

| Where | How the worker finds the modules |
|---|---|
| Without a bundler (an *import map* on the page) | the page sends the URLs, resolved by `import.meta.resolve`: the worker does not see the page's *import map* |
| Vite, webpack, Next | the page cannot resolve a name without an *import map* and sends nothing; the worker imports the modules by name, and the bundler follows them to the worker chunk |

- **The literal pattern** `new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })` is what the three bundlers recognize to build the worker as its own chunk. No configuration is needed in the application.
- **Only `import.meta.resolve`, read as a property.** With `import.meta.url`, or with the whole `import.meta` object, webpack wrote the builder's computer `file://` path into the bundle. With a computed `new URL(…)`, it copied the whole `src/` folder as context. Both were seen and fixed before the PR; the final build has no local path at all.

## 3. The examples

| Example | Bundler | What it is |
|---|---|---|
| [`examples/vanilla`](../../examples/vanilla/) | Vite 8 and webpack 5 | the quick start in plain JavaScript |
| [`examples/react`](../../examples/react/) | Next 16 (static export, client component) | the same in React |

Both use only the Decisions API and do not call `configure()`: the library downloads the model from its default catalog. The same code runs on Chrome's native `DecisionModel`.

## 4. The bundlers test

[`examples/test-bundlers.mjs`](../../examples/test-bundlers.mjs) builds the three builds and opens each one in a Chromium with its own profile. The requests of the default catalog, of the page and of the worker are answered through the debug protocol with the models from the local cache, and nothing leaves the machine. For each build, the test checks:
- the decision: the click, with user activation, downloads the model and decides;
- the engine in the library worker (`som-decisions`);
- the JavaScript within the budget ([`bundle-budget.json`](../../examples/bundle-budget.json)).

**In Canary 160** **[MEASURED]** ([result](../../bench/results/2026-12-01-a08-bundlers-canary.json)):

| Bundler | Decision (download + load + decision) | Worker | JavaScript, gzip (all `.js`) | Budget |
|---|---|---|---|---|
| Vite 8.4 | 1.5 s | `worker-…js` | 82,218 B | 100,000 B |
| webpack 5.113 | 1.8 s | `som-decisions.…js` | 47,553 B | 60,000 B |
| Next 16.4 | 1.6 s | `som-decisions.…js` | 331,697 B, with React and Next | 400,000 B |

**In CI** **[MEASURED]**: the `webgpu` job runs the same test in the Ubuntu runner's Chrome stable, without a GPU. WebGPU comes from the SwiftShader software adapter (`--headless=new --enable-unsafe-webgpu --use-webgpu-adapter=swiftshader`). The three builds decided in the library worker, within the budget: Vite in 7.4 s, webpack in 8.1 s and Next in 7.9 s, with download, load and decision on the CPU. The answers are the same as Canary's (`refund: false (0.52)`, `topic: delivery (0.45)`). The CI's Next generated 22 files, 330,848 B; the local one, 24 files, 331,697 B. The first run was the PR's (run 46641313029).

**Without a bundler** **[MEASURED]**: the harness loads the library through an *import map*, and the engine stays in the worker (`where: "worker"`; [result](../../bench/results/2026-12-01-a08-sem-bundler-canary.json)).

## 5. What is up to the owner

- **Publishing to npm:** the token, the account and the workflow dispatch.
- **The alpha version:** `0.1.0` today. The next release calculates its own (`oss-version.py next`).
