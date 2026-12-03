# ADR 0005 — Replanning: stronger models without memory constraints, and the Decisions API in practice

- **Date:** 2026-11-23
- **Status:** accepted — 2026-11-23, in the replanning PR, by decision of the owner
- **Trigger:** request from the owner (2026-11-23) — run more powerful decision models in the browser, without memory constraints, even if it is necessary to port them to the GPU or maintain a fork of the engine; apply the Google Decisions API pattern in practice; and redo the roadmap if it is not heading in the right direction. It is a replanning trigger from [section 13 of the roadmap](../../ROADMAP.md#riscos-do-plano): the owner changed the objective, and premises of the plan fell with new data.
- **Supersedes:** none. Complements [0003](0003-gt-motor-nosso-em-webgpu.md) and [0004](0004-dp-01-fork-do-motor-leve.md), which remain valid.

## Context

**What our logs show** **[MEASURED]** ([milestone T report](../reports/teste-mobile.md), section 9; `bench/results/2026-11-22-iphone-*`):

- On the iPhone (Safari 26.6.3), the only configuration that gets it right and meets the 150 ms p95 is the `@johnhenry` engine on WebGPU, with `f32` weights: p95 of 70 ms, max. |Δp| of 1.3e-6. On CPU, the same engine has a p95 of 1.5 s.
- The ONNX Runtime Wasm memory stays stuck in the Safari process: after 2 or 3 sessions, `RangeError: Out of memory` until Safari is closed (fixed on 2026-11-23: the first 3 initializations per process pass and the 4th fails — [forensic analysis](../reports/forense-iphone-2026-11-22.md)); iframes, one page per stage and `window.open` do not solve it. The engine in JS + WebGPU kept running in the same process. ONNX Runtime on WebGPU brought the process down twice in a row.
- The iPhone adapter accepts 1 GiB buffers and bindings; the origin has a 41.2 GB quota.
- `@johnhenry` downloads only `f32` weights (67.48 MB), the `f16` path computes in f16 and misses by 1.5e-3 to 1.7e-3, and the heap grows 50.09 MiB over 200 decisions on the desktop WebGPU.

**What the engine code shows** (read in `bench/spike-mobile/node_modules/@johnhenry/*`, versions from 2026-11-21, and in `bench/spike-mobile/engines/johnhenry.js`): the adapter downloads the whole `model.safetensors` into JS memory and uploads it with `queue.writeBuffer`; `backend-webgpu` keeps up to 1 GiB of idle buffers (`maxPooledBytes = 2 ** 30`); each decision reads back the entire hidden states, `[B, L, H]`.

**What the 2026-11-23 research reports** **[REPORTED]**, with the primary sources in [research/03-modelos-maiores-sem-travas-de-memoria.md](../../research/03-modelos-maiores-sem-travas-de-memoria.md):

- On the iPhone, the ceiling is the tab process memory — between ~1.5 GB and 2,048 MB, counting WebGPU, with no error and no `device.lost`; a 2026 article speaks of less than 500 MB. The WebKit code limits iOS to 3 "fast" Wasm memories per process, the most likely explanation for the measured freeze **[HYPOTHESIS]**; there is no Memory64 in stable Safari.
- The large `writeBuffer` is copied again by the browser: with the whole file in JS, the load peak is ~3 to 4× the weights. On Android, 26% of the devices (94% of the Adreno 7xx) expose only a 128 MiB binding.
- Chrome runs the Decisions API only on the desktop, all backends on CPU; one model serves the sessions of all origins and is unloaded after 60 s idle; `preference` reaches the browser, but no backend reads it. The GoogleChromeLabs polyfill loads an 842.6 MB copy of the model on every `create()`.
- The fork's upstream has one maintainer and has never run in a real browser in its CI; ONNX Runtime left GitHub and did not publish 1.32 on npm; WebNN has not shipped in any browser.
- The strongest permissively licensed decision models stronger than TS-Ettin range from 150M ModernBERT encoders (Full ~18–20) to 0.8B Qwen3.5 decoders (~31–33) and 2B (~38–41), in Decision Index 0.4.1, which only measures English; none above 150M has a published browser export.

**What was wrong in the 2026-11-21 roadmap:** M1 to M3 still described the engine from scratch in Rust (Cargo, `crates/`, `wasm32`, `som-ref`, `.sombin` in Rust, Wasm linear memory), which ADR 0004 discarded; the ladder stopped at 150M and "models above 1B" were outside the roadmap; model selection went through a proprietary API (`SOM.load`, `SOM.recommend()`), against the identical-API rule; no activity in the fork branch exposed the `DecisionModel`; G1 measured only on the desktop; the prompts of M1, the milestone in progress, were not written.

## Decision

1. **The direction stands.** Mission, API identical to Chrome's, phone first and the fork of the lightweight engine on WebGPU (ADRs 0003 and 0004) continue. The fork is the right base precisely because it does not use Wasm memory.
2. **M1 is redone for the fork, without memory constraints from the start.** In come `K-03` (streaming load, no double residency), `K-04` (fixed memory per session, no leak, `destroy()` releasing the GPU) and `K-05` (the `DecisionModel` over the fork, with Chrome's behavior). `P-03` becomes the JavaScript workspace and the fork's CI; `K-01` gains the memory audit and the fork's oracle chain.
3. **Track C is born — Capacity** (`C-01` to `C-10`, fork `DC-01`): the ceiling stops being a number of parameters and becomes the **measured** budget of each device class; the ModernBERT ladder runs on the same kernels; slices, embeddings off the GPU and mask in the kernel; evaluation in Portuguese; ports of new architectures (Laya, EmbeddingGemma, decoders) only after `G1` and the owner's choice in `DC-01`; out-of-core execution is a fixed-deadline investigation. `B-01` and `B-02` become `discarded`, replaced by `C-02` and `C-03`.
4. **Model selection goes through the standard API.** `preference` (`"speed"`, `"capability"`, `"auto"`) and `availability()` choose the band; catalog, download budget and licenses stay in a separate configuration point. `SOM.load` and `SOM.recommend()` leave the deliverables (`B-07`, G4).
5. **Chrome's behavior is a contract**, not just the shape: one model per page, shared by the sessions; schema work in `create()`; unload by idleness; download only with a gesture and `monitor`; quota error instead of truncation; a single results decoder. The reference is a pinned Chrome build (today 160). Identical API does not promise identical probabilities.
6. **The path without WebGPU becomes fork `DA-01`**, decided by the owner after `G1`; `A-03` executes the chosen branch.
7. **Gate criteria revised before any PoC measurement.** No threshold was loosened:
   - **G1:** the Rust engine criteria go out (native tests, `wasm32` build, stable Wasm memory) and the fork equivalents come in (CPU backend tests in Node, WebGPU parity on a software adapter); the parity tolerances, the 1,000 decisions without growth and the thresholds against the baseline stay the same; **in come** the Chrome-identical shape, the load without double residency, `destroy()` returning the GPU, consecutive sessions without `Out of memory` on the iPhone and p95 ≤ 150 ms on the iPhone.
   - **G2:** the fallback depends on the `DA-01` branch; "weights never in Wasm linear memory" becomes "never in host memory — neither in JS nor in Wasm"; in come the 20 consecutive sessions on the iPhone.
   - **G3:** capacity per device (`C-10`) and Portuguese (`C-09`) come in; 150M now requires a 128 MiB binding, Android's real floor.
   - **G4:** the full flow now goes through the `DecisionModel` with `preference`; in comes 1 h opening and closing sessions on the iPhone without `Out of memory`.
8. **Out of the roadmap:** "models above 1B" goes out; "a fixed parameter ceiling" comes in — whatever does not fit the measured budget, not even by streaming, answers `"unavailable"`. Decoders come in only as single-pass decision models, without generating a token.
9. **Process:** `S-04` and `S-06` leave the contributions ready, and the owner sends them (owner's rule); `scripts/roadmap.py` gains group `C` and the prefixes `DC` and `DA`, requires the prompt of every unblocked activity and leaves discarded activities off the critical path.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Only adjust statuses and texts, keeping M1 to M3 as they were | the plan would ask for artifacts the fork does not produce (crates, `wasm32`, `som-ref`) and would not meet the owner's new objective |
| Replace the fork with an engine that already runs big models (wllama 4, LiteRT-LM, Transformers.js) | megabytes of runtime and the Wasm heap — precisely what froze the laboratory iPhone —, plus the ONNX Runtime supply risk |
| Memory64 to go beyond 4 GiB | does not exist in stable Safari and costs 10% to over 100% of speed **[REPORTED]** |
| Wait for WebNN or the native `DecisionModel` on the phone | WebNN has not shipped in any browser and has no plan for iOS; Chrome does not compile the Decisions API for Android **[REPORTED]** |
| Put the bigger models in M3, without their own track | the budget measurement and the ladder can start now, in parallel; waiting for G2 would delay the owner's objective with no risk gain |

## Consequences

- More work before `v0.1.0`: `K-03` (M), `K-04` (L) and `K-05` (M). In exchange, the PoC already proves what the phone requires.
- Track C can start now, with `C-01` (budget measured in the laboratory) and `C-09` (evaluation in Portuguese).
- Three new or reopened forks require the owner: `DC-01`, `DA-01` and, at the end of M1, `G1` itself.
- `P-03` revises `docs/STRUCTURE.md` and `K-01` revises the oracle chain of `docs/METHODOLOGY.md`, both still from the engine-from-scratch branch; sections 4.5 and 6.7 of the README, which show `SOM.load`, are fixed in `B-10`.
- The research findings about the README (the 128 MiB binding floor is from Adreno 7xx, not Mali; the "16% with binding ≥ 2 GiB" are a band artifact; the Decision Index edition is 0.4.1; the d1-omni context) go to the errata after being checked (`C-01`, `B-06`).
- The research report enters the repository as `research/03-*.md`, an untrusted source until verified, like reports 1 and 2.

## How to revert

- If the owner rejects track C, the `C-*` activities and `DC-01` become `discarded`, and `B-01` and `B-02` return to `to do` in a new ADR.
- If `G1` sends a pivot to a third-party engine, track C continues on it: the measured budget (`C-01`), the evaluation in Portuguese (`C-09`) and the choice by `preference` (`C-08`) hold for any engine; the ports (`C-04` to `C-06`) are re-evaluated.
- If Chrome removes `preference`, the band choice stays only in the configuration point; the application code does not change.

## Dated correction (2026-11-25)

The [deep research](../reports/pesquisa-modelos-browser.md) verified at the primary source what this ADR claimed about exports and sizes. **The decision does not change**; three premises change:

- **«None above 150M has a published browser export» is false.** Laya 421M runs on WebGPU with q4 of 467 MB (p50 361 ms, live demo) and `julia-1` has an official WebGPU adapter (75.47 ms per decision). What is still missing is an **official first-party export, with the decision head and the calibration** — not an export at all. Each new band still requires that we produce and validate it; the difference is that the proof that it is possible stopped being a hypothesis.
- **`laya-multilingual` has no q8 artifact.** The only browser artifact is an ONNX fp16 of 617.4 MiB, and it is **only the encoder**. In track C, that model goes from the ≤ 400 MB band to ≤ 1 GB, and `C-04` now includes the head and the calibration.
- **The ≤ 25 MB step is attainable with the PoC model:** 17.18 MB of published int8 plus 3.58 MB of tokenizer give 20.77 MB. The `GT` target stops being an unknown.

Full record, with sources and file-by-file bytes: [errata](../../research/ERRATA.md#8-audit-of-2026-11-25-the-model-assembly-line) and [§4.5 of the roadmap](../../ROADMAP.md#correcoes-2026-11-25).
