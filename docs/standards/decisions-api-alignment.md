# Decisions API alignment (`S-02`)

> **Status:** activity `S-02` of the [roadmap](../../ROADMAP.md#trilha-s). The equivalence between this project's contract ([RFC-0001](../rfcs/0001-decision-contract.md), amended by [RFC-0003](../rfcs/0003-score-como-no-chrome-160-8195.md), the [surface reference](../spec/decisions-api-surface.md) and the `@som-web/core` contract of `v0.3.0`) and the Decisions API as the explainer and Chromium define it today, with the gaps and the pending changes. P1 and P2 landed in the `A-12`, for the next minor (`v0.3.0`).
> **Checked:** 2026-12-01. Nothing here was sent to third parties: contributions are `S-04`, and the owner sends them.
> **Labels** as in the [methodology](../METHODOLOGY.md#rotulos): **[MEASURED]** by this project, **[REPORTED]** read in a third-party source, with the commit or version.

## 1. Sources read

| Tag | Source | Read |
|---|---|---|
| **EX** | Explainer `github.com/explainers-by-googlers/decisions-api`, `README.md` at commit **`78816abdc66594a00e4d03ae942a36faa0f24c2a`** (2026-11-26, the latest on 2026-12-01). `index.bs` is still the empty Bikeshed template | 2026-12-01 |
| **EX0** | The same explainer at `5ce6e10a81f766efaec670282696c0c57ba2de50` (2026-11-11): the base of RFC-0001 and of the surface reference | 2026-11-21 |
| **CR** | Chromium `main` at **160.0.8195.0** (`chrome/VERSION`): `third_party/blink/renderer/modules/ai/decision_model.{idl,cc,h}` and `chrome/browser/ai/decision_model_schema_compiler.cc`, fetched from `chromium.googlesource.com` and decoded on 2026-12-01 | 2026-12-01 |
| **I160** | Chrome Canary **160.0.8174.2**: the source at that tag and the runtime captures of the surface reference (`bench/results/2026-11-21-surface-chrome-canary-160*.json`) — what `@som-web/core` v0.1.0 reproduces (72 of 72 validation cases) | 2026-11-21 |
| **CL** | Chromium code review, queries `DecisionModel status:merged` and `status:open` (2026-12-01) | 2026-12-01 |

A runtime capture of 160.0.8195.0 was tried and did not finish: in the Chromium snapshot for Windows (r1758218, `--enable-features=AIDecisionModelAPI`) the surface page did not post in 300 s ([`2026-12-01-surface-chromium-160-8195-windows.json`](../../bench/results/2026-12-01-surface-chromium-160-8195-windows.json)) — a raw snapshot lacks Chrome's model services **[HYPOTHESIS]** —; in the Chromium for Android of the same build, `DecisionModel` is not defined, as the source predicts (the API is not enabled on Android). The behavior of 160.0.8195 below is therefore **read in the source [REPORTED]**, not measured.

## 2. What changed upstream since the contract was written

| Change | Where | When | Effect on the contract |
|---|---|---|---|
| `score` questions **require** explicit options: **2 to 11** levels; the default `"1"`–`"5"` scale is gone. Message: `"Score DecisionModelQuestion requires between 2 and 11 levels."` | CR (`decision_model.cc`: `!has_opts \|\| num_opts < kMinScoreOptions \|\| num_opts > kMaxScoreOptions`); EX (PR #10: "explicit `options` required for `choice` and `score`") | merged in EX on 2026-11-26; in CR by 160.0.8195 | **done (P1)** in the `A-12`: v0.2.0 accepted a `score` question without options and filled `"1"`–`"5"` (I160); v0.3.0 rejects it with the CR message |
| `expectedScore` renamed to **`score`**: the expected **0-based** level, `Σ i·pᵢ`, from 0 to N − 1; labels are display-only | CR (IDL `float score;`; compiler: `score += i * probs[i]`); EX (PR #10; PR #8, closed, said the same) | same | **done (P2)** in the `A-12`: v0.2.0 returned `expectedScore` = `Σ value·pᵢ`, value = the numeric label or the 1-based position (I160); v0.3.0 returns `score` = `Σ i·pᵢ` |
| `confidence` described as **normalized** — `0` for uniform chance, `1` for certainty | EX only (PR #10) | 2026-11-26 | **none yet**: CR still sets `confidence = probs[top]` (`decision_model_schema_compiler.cc`), as v0.1.0 does; the project follows the implementation (surface reference, rule of §7) and tracks it (P3) |
| option maximums are **backend-dependent** (2–16 is guidance for compact models) | EX (PR #10) | 2026-11-26 | none: validation limits stay those of the implementation (choice 2–26, score 2–11) |
| the `context` option removed | EX0 (`a25ccc9`); CR (CL 8774935, cited in EX issue #9) | 2026-11-10 | none: not in the contract; issue #9 (closed) reports lower accuracy in a third-party demo without it |
| the `laya` backend (`laya-en-wint8`, `laya-ml-wint8`) hooked up; `devTrialBackend` stays *Dev Trial Only* | CL 8600368 (2026-11-09), CL 8797626 (2026-11-24) | — | none: `devTrialBackend` is not in the contract |

## 3. Member by member

`=` the same; **J** a justified difference; **G** a gap; **P** a pending change (section 4).

| Member | EX (`78816ab`) | Chromium (I160 → CR) | Project contract (v0.1.0) | |
|---|---|---|---|---|
| `DecisionModel` interface object, `[SecureContext]` | `window.DecisionModel` | Window and Worker, `RuntimeEnabled=AIDecisionModelAPI` | interface object and prototype equal to I160 (`conformance.test.js`); not exposed to the application's workers | = / **G** (workers: not exposed by the library) |
| `static availability(options?)` → `Availability` | yes | yes | yes; `"unavailable"` without WebGPU ([ADR 0010](../adr/0010-da-01-sem-webgpu.md)) and for languages the model does not declare | = |
| `static create(options?)` | yes; user activation when it starts a download | yes; `NotAllowedError` without activation while `"downloadable"`/`"downloading"` | the same, with the same message | = |
| `decide(input, options?)` → `DecisionModelResult` | yes | yes; blank input → `TypeError`; aborted → `AbortError` | the same; `QuotaExceededError` above the model's limit, never truncation | = |
| `destroy()` | yes | yes | yes; frees the model with the last session | = |
| `readonly attribute preference` | absent | present | present (`"auto"` by default) | **J** (implementation wins) |
| `DecisionModelCreateCoreOptions.expectedInputs` | yes (aligned with the Prompt API) | yes; only `"text"` | the same; languages checked against the catalog | = |
| `…questions` | yes | yes; ≤ 16; `create()` requires a non-empty array | the same limits and messages | = |
| `…preference` (`"auto"`, `"speed"`, `"capability"`) | absent | yes | picks the model tier within the license and download budget | **J** |
| `…devTrialBackend` | absent | I160 and CR, *Dev Trial Only* | absent | **J** (not slated for the final shape) |
| `DecisionModelCreateOptions.signal`, `.monitor` | yes | yes; `downloadprogress` with `loaded` 0 → 1, `total` 1 | the same | = |
| `DecisionModelDecideOptions.signal` | yes | yes | yes; a cancelled decision never reaches the model if it was still queued ([A-01](../reports/ciclo-de-vida.md)) | = |
| `DecisionModelQuestion` `id`, `prompt`, `type`, `options` | yes | yes; boolean without options; choice 2–26 | the same messages (I160) | = |
| `score` question options | **required** | I160: optional, 2–11 when present, default `"1"`–`"5"`; **CR: required, 2–11** | **required, 2–11** (RFC-0003, `A-12`) | = (CR) |
| `DecisionModelOption` `label`, `description` | yes | yes; label unique and non-blank | the same | = |
| `DecisionModelDecision.id`, `.label`, `.probabilities` | yes; probabilities keyed by label | yes; label = top option, first on ties; probabilities normalized to 1 | the same; members in dictionary order | = |
| `DecisionModelDecision.confidence` | **normalized** (0 = chance, 1 = certain) | top probability (I160 and CR) | top probability | **P3** (EX ≠ implementation) |
| `DecisionModelDecision.expectedScore` / `.score` | `score`, 0 … N − 1 | I160 `expectedScore`; **CR `score`** | **`score`, 0 … N − 1** (RFC-0003, `A-12`) | = (CR) |
| `DecisionModelResult` | record keyed by question `id` | the same | the same, in question order | = |
| `DecisionModelQuestionType` | `boolean`, `choice`, `score` | the same | the same | = |
| `Availability` | four values | the same | the same | = |
| Permissions Policy `"language-model"` | DevTrial reuses it | yes | not applicable (the library runs in the page's own context) | **J** |
| Android | not mentioned | always `"unavailable"` | runs on Android with WebGPU (measured in the Chromium of the emulator) | **G** covered by the project |

## 4. Pending changes and what each would change

| | Change | Source | What it changes in the contract and the library |
|---|---|---|---|
| **P1** | `score` options required, 2–11 — **done (`A-12`)** | CR, EX | `validate.js`: dropped the default scale and the "when specified" wording; the conformance suite compares the changed cases with the CR source (`[REPORTED]`); examples and corpora with option-less `score` questions (the demo presets, the T-milestone corpus, the golden corpus) got explicit levels. Breaking for callers that relied on the default. |
| **P2** | `expectedScore` → `score`, `Σ i·pᵢ` over 0-based positions — **done (`A-12`)** | CR, EX | `decode.js`: renamed the member and changed the value (labels are no longer parsed as numbers); the oracle and the parity tolerances for score (`Δ score ≤ 0.01`) moved to the new definition. Breaking. |
| **P3** | normalized `confidence` | EX only | nothing until the implementation does it; when it does, `confidence = (p_top − 1/N)/(1 − 1/N)` reproduces every example of EX (`0.98 → 0.96`, `0.94 → 0.92` with four options) **[HYPOTHESIS: inferred from the examples, not from a definition]** |
| **P4** | cancellation of aborted operations in the browser | CL 8605352 (open) | none: the library already drops queued decisions and discards an aborted one's result |

**How the project takes them.** P1 and P2 change the public contract: they went through the amendment of RFC-0001 ([RFC-0003](../rfcs/0003-score-como-no-chrome-160-8195.md), accepted on 2026-12-01) with the usual comment window, and the library follows the implementation — the rule of the [surface reference](../spec/decisions-api-surface.md#differences) — in its next minor release (`v0.3.0`). The `A-12` implements them: the surface reference is updated with the CR source, and the conformance suite compares the changed cases with that source until a runtime capture of 160.0.8195 exists.

## 5. Gaps

**Covered by the project and not by Chrome:** phones (Chrome answers `"unavailable"` on Android; the library runs with WebGPU there), memory measured and bounded per device ([K-03/K-04](../reports/memoria-do-motor.md), the emulated iPhone profile), the choice of model per device and budget (`preference`, the catalog), Portuguese (track C, `C-09`; Chrome's default backend is English-only).

**Covered by neither:** a definition of calibration (EX asks for calibrated probabilities; no member or guarantee is specified), batched inputs (`decideBatch`, open in EX), a way to ask how much input fits (EX "Clear Input & Context Limits"; no member in CR — the library rejects with `QuotaExceededError` instead of truncating), and the meaning of a normalized `confidence` for `score` questions (EX's `price_tier` example, `0.88 → 0.76`, does not follow the formula above **[REPORTED]**).

## 6. Keeping this current

The explainer and Chromium move weekly. This document is reviewed at each change of the explainer (the commit in section 1) and at each Chromium milestone; `compare_surface.py` against a new runtime capture is the check, when a browser with the new build and its model services is available.
