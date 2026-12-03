# ADR 0012 — One download serves all sites: the model in the browser's shared storage

- **Date:** 2026-12-01
- **Status:** accepted — request of the owner, 2026-12-01
- **Decided by the owner.** In his words: "if possible, the model should be saved in the browser's shared storage, so that other sites first fetch from that storage and only then download, if that is not the case; this way we create a standard in which the first one to download serves all the other sites — write that down in the documentation too".

## Context

English Laya is 842 MB of F16 weights, and the multilingual one, 644 MB ([ADR 0011](0011-regra-maxima-laya-e-lfm3.md)). Downloading that once **per site** makes the idea impractical: every site that uses the library would pay the whole download again, in the same browser.

Today the browser does not let one site read what another stored **[REPORTED]**:

- the **HTTP cache** is partitioned by top-level site — the same file, at the same URL, downloaded by site A, is downloaded again by site B;
- **storage** (Cache Storage, IndexedDB, OPFS) belongs to the origin, and in a third-party iframe it is further partitioned by top-level site — an iframe from a common domain does not solve it;
- these partitions exist to prevent cross-site tracking, and no page trick should bypass them.

The path that respects these protections is **Cross-Origin Storage (COS)**, an API proposed for exactly this case: large files, such as AI models, addressed by hash and shared across origins. Status on 2026-12-01 **[REPORTED: explainer at github.com/WICG/cross-origin-storage; Blink, "Intent to Prototype: Cross-Origin Storage", 2026-08-18; Hugging Face blog, 2026-06-23; extension README]**:

- `navigator.crossOriginStorage.getFileHandle({ algorithm: 'SHA-256', value: '<64 hex>' }, { create, origins })` returns a `FileSystemFileHandle`: `getFile()` reads; `createWritable()` writes. The browser checks the hash when closing the write and refuses bytes that do not match (`DataError`).
- The scope is the same site by default, a list of origins or `'*'` (all), with protections against tracking: public hash list (k-anonymity), user activation, fake "not found" responses and a query limit per top-level site. A refusal and an absence look the same (`NotFoundError`).
- **No browser ships it yet.** Chromium is in the prototype phase; there is an extension that implements it as a polyfill (Chrome, Firefox and Safari), storing the files in Cache Storage; Transformers.js (`env.experimental_useCrossOriginStorage`), WebLLM and wllama already use it as an option and fall back to the Cache API without it.

Chrome's native `DecisionModel` already has this behavior by construction: the model is a browser component, downloaded once and used by all sites.

## Decision

1. **The search order for a model's files** becomes: (1) cross-site shared storage, when the browser offers it — today, Cross-Origin Storage, detected by the presence of `navigator.crossOriginStorage` —, by the SHA-256 that the catalog pins; (2) the origin's own storage (Cache Storage today; OPFS with `A-02`); (3) the network.
2. **After a verified download** (the block-by-block manifest and the whole-file SHA-256), the library writes the file to shared storage, visible to all origins: **the first site that downloads serves the others**.
3. **Weights read from shared storage are verified like those from the network**: block by block, by the manifest, before reaching the GPU. Nothing changes in the integrity chain.
4. **Never block or leak:** without the API, on refusal or on "not found", the library follows the usual path, without error and without a long wait; it creates no new cross-site identifier and respects the API's protections.
5. **Interoperability:** the catalog hashes are those that Hugging Face publishes for the same files (the LFS SHA-256, which Transformers.js uses as the key in COS). A Laya stored by another library serves ours, and ours serves it.
6. **Where the native `DecisionModel` is available**, the page uses it, and the browser's model is already shared.

## Consequences

- Activity **`A-11` — Cross-site shared storage** enters the roadmap, after `A-02`, tested with the polyfill in this machine's Chrome Canary: the second site, on another origin, loads the model with no network bytes for the weights. It does not block gate `G2`, because it depends on browsers that have not shipped the API yet.
- The library documentation (`packages/core/README.md`) comes to describe the search order and what depends on the browser.
- Supporting the COS standardization (comments in the explainer, use cases with decision models) is an external contribution: it stays with the owner (`S-04`).
- If COS changes shape or name, or if another API takes its place, the decision applies to the new one: what the owner asked for is the behavior — the first site downloads, the others reuse —, not a particular API.

## Implementation (2026-12-01)

`A-11` was done on top of the storage the library already has (Cache Storage in parts), without waiting for `A-02`. With the *polyfill* in Chrome Canary, the second site, on another origin, loaded Laya with no network bytes for the weights and with parity ([report](../reports/armazenamento-compartilhado.md)). Two implementation choices:

- only the weights are looked up, because cross-site queries have a budget;
- the offer happens after the model loads. The blocks have already gone through the engine's verification, and the browser verifies the whole-file SHA-256 when closing the write.

Between sites of different domains, the proposal only exposes an entry if the hash is in the Public Hash List. Putting Laya's there is an external contribution, and it stays with the owner.
