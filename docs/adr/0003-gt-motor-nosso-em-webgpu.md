# ADR 0003 — GT gate: our engine on WebGPU

- **Date:** 2026-11-22
- **Status:** accepted
- **Gate:** `GT` from the [roadmap](../../ROADMAP.md#gt) — "does the existing engine suffice, or is there a window for an engine of our own?"
- **Decided by delegation of the owner.**

## Context

Milestone T measured the existing engine — ONNX Runtime Web 1.31.1, with Tokenizers.js — and the lightweight engine `@johnhenry`, in the Chrome of the Android emulator (arm64, on the Mac mini), in the Safari of the iOS simulator and in the desktop Chrome of macOS, always through the Decisions API identical to Chrome's. The evidence is in the [milestone T report](../reports/teste-mobile.md): the `T-04` verdict (section 8) and the `T-10` window analysis (section 7), with the raw data in `bench/results/`.

## Evidence

Everything **[MEASURED]**, TS-Ettin-17M model:

- **`T-04` verdict: the existing engine is not satisfactory.** In the Android Chrome it gets it right with the right artifact (`q8emb32-f16`: max. |Δp| 8.9e-3 and same winner in 155/156; `fp32`: 1.6e-6) and withstands 200 decisions in a row without failure, but the configuration that gets it right weighs 26.34 MB on the first visit, above the gate's 25 MB, and those that fit do not get it right. Phone latency was not measured (`T-02` discarded, [ADR 0002](0002-dt-01-seguir-com-o-emulador.md)).
- **`T-10` conclusion: there is a window.** Two measured limitations of the existing engine are solved by an engine of our own:
  1. the ONNX Runtime Web runtime (2,483,259 B in brotli) is what takes `q8emb32-f16` out of the limit: without it, the first visit would be 23.86 MB; the `@johnhenry` lightweight engine runtime is 86,798 B;
  2. on WebGPU (desktop, Metal), the ONNX Runtime provider gets it wrong even with the FP32 weights (max. |Δp| 4.8e-2 against the native one with the same file) and hangs with the published quantized ones; `@johnhenry` on WebGPU gets it right with FP32 (1.9e-6).
- **What the window does not cover:** in the measured mobile environments there is no usable WebGPU (emulator and simulator); there, ONNX Runtime in Wasm is the path that works.

## Branches

| Branch | What will be done | Effort **[TARGET, roadmap sizes]** | Risk | What is lost |
|---|---|---|---|---|
| (a) existing engine, thin library | `L-01` and `L-02`: the `DecisionModel` over ONNX Runtime Web, with Worker and cache | M + M | the configuration that gets it right remains above 25 MB; the ONNX Runtime WebGPU path gets it wrong and hangs | the 25 MB criterion with parity; correct WebGPU |
| (b) our engine on WebGPU | fork `DP-01`: fork of the existing lightweight engine (`K-01`, `K-02`) or engine from scratch (`P-05` to `P-10`) | S + L (fork) or the sequence `P-05`–`P-10` | maintaining an engine; without WebGPU in the measured mobile environments, a WebGPU-only engine does not run on them | the shortcut of using a ready-made engine |
| (c) evidence and contributions only | track S; the product milestones become `discarded` | only track S | — | the product |

**Recommendation:** (b). It is the only branch in which the measured limitation — heavy runtime and incorrect WebGPU — has a fix, and the owner's rule chooses it (below). ONNX Runtime in Wasm remains useful as a comparison reference in the PoC and as a path for devices without WebGPU.

## Criterion applied

The owner's rule for `GT`: "choose our engine only if `T-10` points to a MEASURED limitation that an engine of ours solves. Without that, the branch is the existing engine. If nothing works on Android, the branch is 'evidence only'." Something works on Android (ONNX Runtime in Wasm), so it is not (c); `T-10` points to two measured limitations that an engine of ours solves, so it is (b). The written `GT` criteria say the same: the "existing engine" branch requires that the engine meet the criteria **and** that the analysis find no window — neither thing happened.

## Decision

Branch **(b), our engine on WebGPU**. `GT` becomes `done`; `L-01` and `L-02` (existing engine branch) become `discarded`; the next decision is fork `DP-01` (fork or from scratch).

## Consequences

- The PoC (`M1`) measures our engine against ONNX Runtime Web running the same model, as the roadmap already foresees.
- **What is left uncovered:** devices without WebGPU. Our engine is WebGPU; the CPU fallback is outside the PoC's scope in the roadmap. On a phone, the path proven today is ONNX Runtime in Wasm — and it does not meet the 25 MB with parity. The PoC report must say what to do with those devices.
- The latency criterion remains **not measured**: only a real device provides an answer.

## How to revert

If the PoC (`P-14`, gate `G1`) shows that our engine does not beat ONNX Runtime Web, the roadmap itself already foresees the pivot to a third-party engine (risk 1 of the risks section). A new ADR supersedes this one if data from a real device (a reopened `T-02`) change the verdict.
