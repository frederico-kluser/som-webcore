# Draft — Download progress as part of the surface

- **Target:** explainer issue (or a PR to the explainer), plus the WebML CG
- **Status:** prepared, not sent.
- **Evidence:** [RFC-0006](../../rfcs/0006-progresso-do-download.md), [compatibility matrix](../../reports/compat-matrix.md)

## Proposed issue body

**Title:** Progress for a model that can take minutes to download

The multilingual Laya is 643,835,514 B in F16. On a 2.4 GHz Wi-Fi the owner's iPhone took about 4.5 minutes to download it before the first decision; a page needs to show progress, and `create()` alone does not give it. Chrome's built-in AI APIs already expose a `monitor` with `downloadprogress`; the Decisions API's explainer documents `availability()` and `create()` but not a progress surface.

Our RFC-0006 proposes three module-level exports outside the `DecisionModel` global:

- `downloadProgress()` — the current snapshot (state, fraction, bytes, rate, remaining time);
- `watchDownloadProgress()` — sampled at an interval, with the RFC-0006 minimum;
- `observeDownload()` — the same information when the native API exists.

They are implemented in `@som-web/core` and tested on the library and on the native path (through the native `monitor`). The [surface reference](../decisions-api-alignment.md) records the exact names and the privacy rule: the progress must not leak anything about other sites' storage.

**Question:** would the team consider a progress surface in the explainer, or should it stay a community extension? We can open a PR with the text and the conformance cases.
