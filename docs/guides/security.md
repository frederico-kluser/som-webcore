# Security: the threat model and what the application configures (`A-09`)

`@som-web/core` runs a decision model in the browser of whoever uses the application. The text and the questions do not leave the device, and the only request is the model download, once. This guide has three parts:
- what can go wrong, the defense for each case and the test or report that proves it;
- what the application configures: CSP, COOP and COEP;
- how to report a flaw.

Labels as in the [methodology](../METHODOLOGY.md#rotulos). Measured on 2026-12-01.

## 1. Threats and defenses

| Threat | Defense | The proof |
|---|---|---|
| **Tampered weights** on the path, in the CDN or in local storage | Each model file is checked by the catalog's SHA-256. The weights are checked block by block (4 MiB) against the manifest, already at download and again before the GPU. A wrong block stops the load with `IntegrityError`, and the file is downloaded again | [`opfs-store.test.js`](../../packages/core/test/opfs-store.test.js) and [`integrity.test.js`](../../packages/engine/test/integrity.test.js); [local storage](../reports/armazenamento-local.md) |
| **Swapped catalog** | The default catalog comes over HTTPS from the project site, and each file in it carries size and SHA-256. A catalog of the application's own (`configure({ catalog })`) is its responsibility | [`catalog.js`](../../packages/core/src/catalog.js) (`loadCatalog` refuses a file without SHA-256) |
| **Weights coming from another site** through shared storage (`A-11`) | The library only queries and offers the public hash of a catalog model's weights: no new identifier passes between sites. The weights that come from there go through the same block-by-block check, and a damaged file is refused | [`store.test.js`](../../packages/core/test/store.test.js); [shared storage](../reports/armazenamento-compartilhado.md) |
| **Malicious input** (*prompt injection* in the decided text) | The model only returns probabilities for the options the application asked about. It does not generate text, and nothing it returns is executed. The application decides what to do with the decision | the contract ([RFC-0001](../rfcs/0001-decision-contract.md)): `decide()` returns labels and numbers of the options |
| **The text leaking through the network** | No request during `decide()`: the model is already on the device | [`no-network.mjs`](../../examples/decision-demo/test/no-network.mjs) |
| **The fallback markers** (`A-04`) | They keep only the model name, the time and whether the page was hidden, in the site's own storage. No text | [`fallback.test.js`](../../packages/core/test/fallback.test.js) |
| **Third-party code** that the library loads | The library uses neither `eval`, `new Function` nor WebAssembly, and runs under the strict CSP of section 2 with no violation at all **[MEASURED]** | [`test-bundlers.mjs`](../../examples/test-bundlers.mjs); [result](../../bench/results/2026-12-01-a09-csp-estrita-canary.json) |
| **The supply chain** | Dependencies are pinned to the exact version, with a lockfile. CI actions are pinned by SHA. CI runs `npm audit` and `npm audit signatures` (registry signatures and provenance attestations), and the package is published with provenance (`npm publish --provenance`) | [`ci.yml`](../../.github/workflows/ci.yml), [`publish.yml`](../../.github/workflows/publish.yml) |

**The dependency audit**, on 2026-12-01:
- **The runtime dependencies** (what the application receives) had no vulnerability at all (`npm audit --omit=dev`).
- **Among the development ones**, there was one critical: `cross-spawn` 7.0.6, which `eslint` brought in ([GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), command injection on Windows). It was updated to 7.1.2.
- **The signatures:** 91 packages had a verified registry signature, and 21 had a provenance attestation.

## 2. What the application configures

### Content Security Policy

The library runs under this policy, with nothing *inline*, without `eval` and without WebAssembly **[MEASURED]**. The vanilla example, built by Vite and by webpack, decided in the worker with it, with no violation at all ([result](../../bench/results/2026-12-01-a09-csp-estrita-canary.json)):

```http
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; worker-src 'self';
  connect-src 'self' https://frederico-kluser.github.io; img-src 'self'; object-src 'none';
  base-uri 'none'; form-action 'none'; frame-ancestors 'none'
```

What each directive allows:

| Directive | Why |
|---|---|
| `worker-src 'self'` | the engine runs in a *module worker*, served together with the page. Without it, the library still decides, but on the page, and the CSP records the blocked worker **[MEASURED]** |
| `connect-src` | the origin of the catalog and of the files it points to. With the default catalog, the project site (`https://frederico-kluser.github.io`). The Laya models come from Hugging Face: add `https://huggingface.co` and the CDNs it redirects to. With a catalog of your own, its origin. Without the origin, `availability()` answers `"unavailable"`, and the CSP records the blocked request **[MEASURED]** |
| `script-src 'self'` | the library chunks are modules of the same site; no `'unsafe-eval'` nor `'wasm-unsafe-eval'` |

**Next and other frameworks with *inline* scripts:** follow the framework's guide for CSP with *nonce*. The library adds nothing *inline*. The React (Next) example runs without CSP in the test.

**Without a bundler** (an *import map*): the *import map* is an *inline* script. Use a *hash* or a *nonce* for it in `script-src`.

### COOP and COEP

They are not needed: the engine does not use `SharedArrayBuffer`. Where the application already uses origin isolation (`Cross-Origin-Embedder-Policy: require-corp`), the catalog and the files need to answer with CORS. The project site and Hugging Face do.

### Permissions and storage

- **The first download asks for a user gesture**, as in Chrome: `create()` without transient activation rejects with `NotAllowedError`.
- **The model stays in the site's storage** (OPFS). Clearing the site data erases the model, which is downloaded again next time, without error.
- **Cross-site shared storage**, where the browser offers it, keeps only files addressed by the weights' SHA-256 ([ADR 0012](../adr/0012-modelo-compartilhado-entre-sites.md)).

## 3. How to report a flaw

Through GitHub's [private vulnerability report](https://github.com/frederico-kluser/som-webcore/security/advisories/new), as [`SECURITY.md`](../../SECURITY.md) says. Never through a public *issue*.
