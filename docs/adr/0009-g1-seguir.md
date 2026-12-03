# ADR 0009 — G1: proceed with our own engine

- **Date:** 2026-12-01
- **Status:** accepted — 2026-12-01, after `P-14` was concluded
- **Fork:** gate `G1` from the [roadmap](../../ROADMAP.md#g1) — proceed, iterate or pivot
- **Decided by delegation of the owner** ([roadmap, forks](../../ROADMAP.md#bifurcacoes); [ADR 0007](0007-ambiente-de-teste-no-acer.md)).

## Context

`G1` closes milestone M1 (proof of concept): does our own engine on WebGPU, behind the library's `DecisionModel`, decide correctly, without locking up memory, and is it competitive with ONNX Runtime Web? The criteria were fixed on 2026-11-23 ([ADR 0005](0005-replanejamento-capacidade-e-memoria.md)), before any PoC measurement, and were not loosened.

## Evidence

The [PoC report](../reports/poc-v0.1.0.md) brings the conclusion per criterion, with the raw data in `bench/results/`. In summary **[MEASURED]**:

- **Functional:** the three question types, from 2 to 16 options, up to 1,056 tokens, through the `DecisionModel` in stable Chrome 158; parity within all tolerances on the 344-request golden corpus (FP32 1.5e-6; FP16 7.6e-4; the 8-bit artifact 9.1e-3 with top-1 of 99.42%); the surface equal to Chrome's in 72 of 72 cases; zero network requests in `decide()`.
- **Memory:** heap peak on load ≤ 9.7 MiB (limit 24 MiB); 1,000 decisions within 0.044 MiB, without a new buffer; GPU at zero after `destroy()`; in the emulated iPhone profile, 5 pages × 20 sessions without Wasm memory and with 33.6 MB of GPU against the 1,664 MiB ceiling.
- **Performance, against ONNX Runtime Web 1.31.1 WebGPU `fp32` on the same machine:** p50 of 0.19× (RTX 4070, stable Chrome and Canary) and 0.36× (Intel UHD); 0.08 MB of code against 4.37 MB (1.8%); first decision with the cached model 0.54 s against 1.43 to 1.48 s; worst frame of 4 to 12 ms with the engine in a worker.
- **Engineering:** green CI on the three systems and on the software adapter; from clone to local demo in 48 s.

**What is not known:** the real iPhone (latency — the p95 ≤ 150 ms criterion —, freezes and memory in Safari), Chrome on the Mac (Metal) and an Android with a phone GPU; and how much the baseline would change with another ONNX Runtime provider (the 1.31.1 WebGPU deviates up to 4.8e-2 from the reference).

## Branches

| Branch | What would be done | Effort | Risk | What is lost |
|---|---|---|---|---|
| **Proceed** | close M1 with the `v0.1.0` release (`P-15`) and open M2 (worker lifecycle, OPFS cache, weight format v1, the path without WebGPU, the track C model ladder) | that of M2, already planned | latency and freezes on the real iPhone remain pending; a surprise there forces a revisit | nothing |
| **Iterate** | an optimization round of up to 2 weeks before re-evaluating | up to 2 weeks | none, beyond the delay | 2 weeks with no criterion gain: the p50 is already below 1× the baseline's |
| **Pivot** | replace the engine with the third-party one, keeping the contract, catalog, track C and standardization | redo the roadmap from `G1` | the third-party engine has 55× the code, 3 to 5× the latency and a parity deviation on WebGPU | our own engine and the measured advantage |

## Criterion applied

The G1 rules: **proceed** requires p50 ≤ 2× the baseline's on WebGPU/FP32 **and** a structural advantage (bundle ≤ 50% **or** first decision with cached weights ≤ the baseline's); **iterate** applies to a p50 between 2× and 4× with a fixable cause; **pivot**, if parity does not close or the p50 stays above 2× after the iteration. The p50 came out between 0.19× and 0.36×, and both structural advantages were measured; parity closed.

## Decision

**Proceed.** `G1` becomes `done`; M1 closes with `P-15` (release `v0.1.0`); M2 opens. There are no activities of the iterate and pivot branches in the graph, so nothing becomes `discarded`.

## Consequences

- The G1 criteria that ask for the iPhone, the Mac or a real Android are recorded as **not measured**, external pending items: they come in as measurement when there is a device or the Mac mini returns, by instruction of the owner ([ADR 0007](0007-ambiente-de-teste-no-acer.md)), without reopening this gate — unless the iPhone fails the 150 ms p95, which reopens the question.
- The parity deviation of the ONNX Runtime 1.31.1 WebGPU provider is recorded in the [P-12 report](../reports/baseline-ort.md#3-the-webgpu-parity-of-onnx-runtime); reporting it to the project means speaking outside the repository and is left to the owner.
- The prompts of the activities that `G1` unblocks enter the roadmap, as the protocol asks.
