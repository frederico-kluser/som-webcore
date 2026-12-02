# Draft — Decisions API on mobile

- **Target:** issue in `explainers-by-googlers/decisions-api`
- **Status:** prepared by the project, not sent. Sending is the owner's.
- **Evidence:** [evidence package](../evidence.md), [compatibility matrix](../../reports/compat-matrix.md), [iPhone record](../../reports/iphone-real-2026-12-02.md)

## Proposed issue body

**Title:** Decisions API on Android and iOS: current plans and an independent mobile measurement

The explainer describes a desktop-first API. In Chromium 160 the decision service is compiled out on Android, iOS and Fuchsia, and `availability()` answers `"unavailable"` there; Edge's preview also lists desktop requirements. Meanwhile a substantial part of the web is mobile, and that is where local decisions are most useful (privacy, no server round-trip, offline).

We built an independent implementation of the same `DecisionModel` surface with our own WebGPU engine and the multilingual Laya. It runs on the owner's real iPhone in Safari 26 with WebGPU: 678.21 MB served from a local cache, the decision in the device ([record](../../reports/iphone-real-2026-12-02.md)). On a Mac mini M1 with Safari 27.2 it gives parity of 7.22e-6 and warm p50/p95 of 198/757 ms; on Chromium and Gecko the same model gives parity of 1.1e-5 to 1.7e-5 ([matrix](../../reports/compat-matrix.md)). Android is measured only on the emulator in this cycle.

**Questions:**

1. Is mobile (Android, iOS) on the team's roadmap for the Decisions API, even if later than desktop?
2. Would independent measurements from a WebGPU implementation on real phones be useful to the team? If so, in which form (issue, dataset, web-platform-tests vectors)?
3. Does the team plan a platform-specific `availability()` answer that a page can use to choose a server fallback without feature-sniffing?

We are not proposing a competing standard: the API surface is the one in the explainer. We are offering the mobile evidence and the conformance data.
