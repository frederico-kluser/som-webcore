# Draft — Shared model storage across sites

- **Target:** W3C WebML Community Group and the Decisions API explainer
- **Status:** prepared, not sent.
- **Evidence:** [shared storage report](../../reports/armazenamento-compartilhado.md), [ADR 0012](../../adr/0012-modelo-compartilhado-entre-sites.md)

## Proposed issue body

**Title:** One model download for every site: storage is the missing primitive

Browser storage is partitioned by origin, so every site that uses the same 644 MB model downloads its own copy. That is the strongest argument for a browser-level Decisions API, and it is independent of the API shape.

The Cross-Origin Storage proposal would address it, but it has not shipped in 2026 and the public positions are adverse (WebKit's review and Mozilla's rejection of the solution are documented in our [report](../../reports/armazenamento-compartilhado.md)). Our library already falls back to per-origin storage and verifies every block by SHA-256, and it reads the shared store when the browser exposes it; the shared copy is verified block by block too.

**Questions for the WebML CG:**

1. Is shared model storage in scope for the group, separately from the Decisions API?
2. What would a minimally testable design look like (content-addressed, integrity-checked, no cross-site tracking surface)?
3. Would the group accept a short evidence document with the download/memory costs of the partition-per-origin model?

We are not asking for a new API today; we are asking whether the problem is acknowledged and where it should be discussed.
