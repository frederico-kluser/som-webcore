# ADR 0001 — DT-02: the native model became available; the fork does not apply

- **Date:** 2026-11-21
- **Status:** accepted — 2026-11-21, in the PR that concluded `T-03`
- **Fork:** `DT-02` from the [roadmap](../../ROADMAP.md#bifurcacoes) — "the built-in Chrome model does not become available on this machine: how to compare with the native one?"
- **Decided by delegation of the owner.**

## Context

During the environment verification, `DecisionModel.availability()` returned `"unavailable"` in a new Chrome profile in headless mode. If it stayed that way in a real profile, the comparison of the test page with the native implementation (`T-03`) would be left without native answers, and `DT-02` would choose between three branches: (a) compare only the shape of the API; (b) install Edge Canary and use its built-in model; (c) leave the answer comparison for another machine.

## Evidence

Everything **[MEASURED]** on 2026-11-21, with a dedicated `--user-data-dir` (never the everyday profile), in a real window:

1. Chrome Canary 160.0.8174.2 with `--enable-features=AIDecisionModelAPI`, new profile: everything `"unavailable"`; the console says the "On-device AI" switch in `chrome://settings/ai` is off. Capture: [`2026-11-21-surface-chrome-canary-160.json`](../../bench/results/2026-11-21-surface-chrome-canary-160.json) (the last run, already with the switch on, also saves the console).
2. With the preference for that switch (`optimization_guide.on_device_foundational_model_user_settings`) enabled in the test profile: `availability()` → `"downloadable"` for English or without a language; `create()` without a gesture → `NotAllowedError`; with the user activation given by the debugging protocol (`Runtime.evaluate` with `userGesture`), `create()` downloaded the default backend model (`embedding-gemma-v1`) and `decide()` answered. Same capture, key `createWithActivation`.
3. After the download: `availability()` → `"available"`, and `create()` works without a gesture: [`2026-11-21-surface-chrome-canary-160-apos-download.json`](../../bench/results/2026-11-21-surface-chrome-canary-160-apos-download.json).
4. The test page runs entirely on the native `DecisionModel` — 66 entries, without failures, shape checked: [`2026-11-21-desktop-macmini-chrome160-native.json`](../../bench/results/2026-11-21-desktop-macmini-chrome160-native.json) ([milestone T report, section 6](../reports/teste-mobile.md#6-native-api-t-03)).
5. Steps 1 to 3 repeated on macOS (Mac mini), with Canary 160.0.8176.2: the same values, the same surface (0 differences in 72 validation results against Windows) and the model downloaded without a person — `2026-11-21-surface-macmini-chrome-canary-160*.json`.

Stable Chrome 157 remains `"unavailable"`: its only backend (`language_model`) requires two more features and the Prompt API model, of several GB ([specification](../spec/decisions-api-surface.md#5-availability)).

## Criterion applied

The `DT-02` prompt in the roadmap: "if `availability()` ever reached `"available"`, record it, close the fork as 'does not apply' and move on". And the owner's rule for this fork: try in a real profile, not headless, and use the native answers if they can be obtained without a person.

## Decision

`DT-02` closes as **does not apply**. `T-03` uses the native answers of Chrome Canary 160 (160.0.8176.2 on macOS, where the page ran), default backend `embedding-gemma-v1`. Edge Canary was not installed: it was no longer needed.

## Consequences

- The comparison with the native one is valid for one backend: Canary 160's `embedding-gemma-v1`, which only accepts English. The answers come from **another model** (EmbeddingGemma, not TS-Ettin): shape and agreement are compared, not parity.
- The result depends on two steps that a person would do and the agent did in the test profile: turning on "On-device AI" and giving a gesture on the first `create()`.
- Branches (a), (b) and (c) were not needed.

## How to revert

If the model stops being available (another Chrome version, preference erased, API changed), repeat the capture with `bench/spike-mobile/surface.html`; if it returns `"unavailable"`, reopen `DT-02` with the three branches and record the new decision in an ADR that supersedes this one.
