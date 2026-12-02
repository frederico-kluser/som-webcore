# Contributions to the Decisions API explainer and the WebML CG

Activity `S-04` of the [roadmap](../../../ROADMAP.md#p-s-04). These are **drafts**: the owner sends them to the public channels. Nothing here was submitted automatically.

## What is here

| Draft | Target | What it asks |
|---|---|---|
| [01 — Mobile](01-mobile.md) | Explainer issue tracker | The state of Decisions API on Android and iOS, and whether the project's mobile evidence is useful to the team |
| [02 — Memory and device band](02-memory-and-device-band.md) | Explainer issue tracker | A memory contract for `availability()`, the device band and out-of-core execution |
| [03 — Download progress](03-download-progress.md) | Explainer issue tracker / PR | `downloadProgress()` / `watchDownloadProgress()` as a native API (RFC-0006) |
| [04 — Shared model storage](04-shared-model-storage.md) | WebML CG + explainer | Browser-level storage shared across sites, so one download serves every site |
| [05 — Model per device](05-model-per-device.md) | Explainer issue tracker | How the browser chooses the model and reports it to the page |

## Before sending (owner)

1. Check the current state of the explainer's issues and PRs (PR #8, PR #10 and issue #9 were active in November 2026) so the draft does not repeat a resolved point.
2. Send one draft per issue, in English, with the evidence links intact. Do not attach the model weights; link the documents.
3. After sending, record the public links in a new row of the [ROADMAP's S-04 evidence](../../../ROADMAP.md#p-s-04) and follow the replies.

The evidence package is [`docs/standards/evidence.md`](../evidence.md); the surface alignment is [`decisions-api-alignment.md`](../decisions-api-alignment.md).
