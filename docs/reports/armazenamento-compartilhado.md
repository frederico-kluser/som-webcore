# One download serves every site (`A-11`)

Activity `A-11` of the [roadmap](../../ROADMAP.md), requested by the owner ([ADR 0012](../adr/0012-modelo-compartilhado-entre-sites.md)): the first site that downloads a model serves the others. **It works with Cross-Origin Storage**: on Chrome Canary with the extension that implements it, a second site loaded Laya's 842 MB without a single byte of network for the weights, with parity against the oracle. Without the API, nothing changes. Measured on 2026-12-01 on this machine ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Labels as in the [methodology](../METHODOLOGY.md#rotulos).

## 1. The API, on 2026-12-01

Cross-Origin Storage is a WICG proposal **[REPORTED: [explainer](https://github.com/WICG/cross-origin-storage) and its `cross-origin-storage.d.ts`, read on 2026-12-01]**:

- `navigator.crossOriginStorage.getFileHandle({ algorithm: 'SHA-256', value }, { create, origins })` returns a `FileSystemFileHandle`. It exists on the page and in dedicated workers, only in a secure context, and not in service workers.
- Writing: `getFileHandle(hash, { create: true, origins: '*' })`, `createWritable()`, the bytes and `close()`. On `close()`, the browser computes the hash of what was written and only stores it if it matches; otherwise, `DataError`.
- Privacy: a refusal looks like a miss (`NotFoundError`). An entry outside the Public Hash List (PHL) is only visible to the site that wrote it and to the origins of the same site. A `'*'` write only becomes visible to other sites after a user interaction with the site that wrote it. There is a budget of cross-site lookups, from 8 to 16 per week per top-level site.
- No browser implements it natively. There is an extension (*polyfill*) for Chrome, Firefox and Safari ([web-ai-community/cross-origin-storage-extension](https://github.com/web-ai-community/cross-origin-storage-extension), version 0.1.45 read and used here).

## 2. What the library does

In [`packages/core/src/store.js`](../../packages/core/src/store.js):

1. **Before downloading**, and only if the weights are not yet in this site's storage, it looks for them by SHA-256. Only the weights, because the other files are small and the lookups have a budget. Found: the parts from this site's storage come from the shared file, not from the network. A miss, a refusal, no answer within 3 s or a file of another size lead to the network, as always.
2. **After downloading from the network and loading the model**, it offers the weights with `{ create: true, origins: '*' }`, in the background: the decision does not wait. The browser checks the hash when closing the write. A refusal is not an error.
3. **Verification does not change:** the weights that come from shared storage go, like the ones from the network, through block-by-block verification against the manifest before the GPU (`packages/engine`, K-03).
4. **Privacy:** the library only looks up and offers the public hash of the weights of a model from the catalog. No new identifier passes between sites.

The counters (`hits`, `misses`, `written`, `writeErrors`) appear in the engine diagnostics, `store.shared`. Four unit tests cover the cases with an in-memory shared storage: hit without network, miss, refusal, delay, wrong size, single offer after the download, no lookup when the weights are already here and nothing without the API.

## 3. The proof in the browser

**Setup** **[MEASURED]**:

- Chrome Canary 160 on this machine (Intel UHD), with the extension. Since Chrome 137, brand Chrome ignores `--load-extension`, so the bench runner loads it through the debugging protocol: `Extensions.loadUnpacked` over the *pipe*, with `--enable-unsafe-extension-debugging` (the `--extension` option of [`run-desktop.mjs`](../../bench/spike-mobile/run-desktop.mjs)).
- The extension only reaches workers with the `workerPatchEnabled` option on, and the engine runs in a worker. The runner turns it on in the extension's options page (`--extension-storage`).
- Two sites on different origins: the bench server on ports 8392 and 8393, the same browser profile, the harness with `preference=capability` (the English Laya).

| | Site A (`localhost:8392`) | Site B (`localhost:8393`) |
|---|---|---|
| shared storage | 1 lookup, miss; then the weights offered and written (`written: 1`) | 1 lookup, found (`hits: 1`) |
| weight bytes over the network | 842,624,509 (the `model.safetensors`) | **15,299**: only `rl_agent_config.json` and the manifest; no request for `model.safetensors` |
| first decision | 12.9 s | 9.6 s (842 MB copied from shared storage) |
| parity against the oracle | — | 156 questions, Δp ≤ 1.47e-5, top-1 156/156 |
| result | [`…-cos-site-a-canary-intel-uhd`](../../bench/results/2026-12-01-cos-site-a-canary-intel-uhd.json) | [`…-cos-site-b-canary-intel-uhd`](../../bench/results/2026-12-01-cos-site-b-canary-intel-uhd.json) |

Without the extension, the same harness ran all day with the counters at zero: no lookup, no wait and no error.

## 4. What depends on the browsers

- **Between real sites, the PHL decides.** The two ports are different origins of the same site (`localhost`), and the proposal leaves an entry outside the Public Hash List visible only on the same site. For a site on another domain to find Laya's weights, their hash needs to be in the PHL, a list maintained by the proposal's community. Asking for that is talking outside the repository, and it is up to the owner.
- **The first `'*'` offer waits for a user interaction** with the site that wrote it. In the library this already happens, because the download requires a gesture.
- **Disk:** each site keeps its copy in its own storage, in addition to the shared one. With the lookup budget, reading from shared storage on every visit is not viable; the gain is the network, not the disk.
- **No native implementation** in any browser: today, only whoever installs the extension gets the single download. When the API arrives, nothing changes in the library.
