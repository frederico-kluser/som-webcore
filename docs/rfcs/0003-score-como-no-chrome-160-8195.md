# RFC-0003 — Amendment to RFC-0001: `score` questions as in Chrome 160.0.8195

- **Status:** accepted on 2026-12-01 by the owner, sole maintainer, who closed the comment period opened in PR #55 (it would run until 2026-12-08) ahead of time to integrate the pending work. No objection had been recorded. With a single maintainer, he decides and records the reason ([governance](../../GOVERNANCE.md)); the decision can be reopened with new evidence.
- **Implementation:** done in activity `A-12` of the [roadmap](../../ROADMAP.md) (`v0.3.0`, 2026-12-01). The conformance suite compares the `score` cases with the Chromium code, labeled **[REPORTED]**, until there is a capture from Chrome 160.0.8195; the migration is in [`CHANGELOG.md`](../../CHANGELOG.md#unreleased).
- **Amendment to:** [RFC-0001](0001-decision-contract.md) (decision contract v0) and the [normative surface](../spec/decisions-api-surface.md).
- **Origin:** the [alignment with the Decisions API](../standards/decisions-api-alignment.md) (`S-02`), pending changes **P1** and **P2**.

## 1. Motivation

RFC-0001 fixed the behavior of Chrome 160.0.8174.2, and the surface rule is that, where the implementation and the explainer diverge, the implementation prevails. Since then, both sources changed together in `score` questions **[REPORTED: explainer at `78816ab` (PR #10, 2026-11-26); Chromium `main` at 160.0.8195.0, `decision_model.idl`, `decision_model.cc` and `decision_model_schema_compiler.cc`, read on 2026-12-01]**:

1. **Required options.** A `score` question requires 2 to 11 options; the default `"1"`–`"5"` scale no longer exists. Message: `"Score DecisionModelQuestion requires between 2 and 11 levels."`.
2. **`score` instead of `expectedScore`.** The result of a `score` question carries `score` = Σ i·pᵢ over the positions from 0 (from 0 to N − 1); the option labels only serve to display and are no longer read as numbers.

With the library still on `expectedScore`, the same application code would not run the same on current Chrome — which RFC-0001 promises.

## 2. Proposal

| Point | Today (RFC-0001, v0.1.0) | Proposed |
|---|---|---|
| `score` without `options` | accepted; options `"1"`–`"5"` | `TypeError` "Score DecisionModelQuestion requires between 2 and 11 levels.", in `availability()` and `create()`, like the other validation rules |
| `score` with empty `options`, 1 or more than 11 | `TypeError` "Score DecisionModelQuestion options must have between 2 and 11 levels when specified." | the new message, the same as the item above |
| result member | `expectedScore` = Σ valueᵢ·pᵢ (value = the numeric label, or the position from 1) | `score` = Σ i·pᵢ, i from 0; `expectedScore` ceases to exist |
| order of the result members | `confidence`, `expectedScore`, `id`, `label`, `probabilities` | `confidence`, `id`, `label`, `probabilities`, `score` (lexicographic order of the WebIDL dictionaries) |
| `confidence` | the probability of the chosen label | **no change**: Chromium still does it this way; the explainer describes a normalized confidence that the implementation does not have (pending item P3 of `S-02`, tracked) |

Nothing else changes: the question limit (16) and the `choice` option limit (2–26), the messages of the other rules, `availability()`, `create()`, `decide()`, `destroy()` and `preference`.

## 3. Consequences

- **Version.** The change breaks whoever used `expectedScore` or the default scale: it enters the first *minor* version after the implementation (`A-12`), because before 1.0 an incompatible change raises the *minor*, as SemVer commands for the 0 series, with the migration note in the changelog: rename `expectedScore` to `score`, subtract 1 from values that came from the default `"1"`–`"5"` scale and write the options of every `score` question.
- **Data.** The corpora with `score` questions without options (41 of 97 in the `P-04` golden corpus, the milestone T corpus, the demo examples) gain the explicit options of the scale they already used (`"1"`–`"5"`), and the oracle computes `score` by the new definition; the G1 tolerances for `score` (Δ ≤ 0.01) apply to the new value.
- **Conformance.** The suite of 72 cases swaps the `score` messages and starts comparing with a Chrome capture that has the new rule; until there is such a capture, the source is the Chromium code at 160.0.8195.0, labeled **[REPORTED]**.
- **Rejected alternative:** keeping `expectedScore` until stable Chrome brings the change. Rejected because the development channel already has it and the explainer describes it; waiting would leave the library behind the surface it promises to reproduce.

## 4. Open questions

- If Chromium normalizes `confidence` as the explainer describes, a new amendment follows the same path as this one.
