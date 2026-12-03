# ADR 0010 — DA-01: without WebGPU, `availability()` answers `"unavailable"`

- **Date:** 2026-12-01
- **Status:** accepted — 2026-12-01, after gate `G1` ([ADR 0009](0009-g1-seguir.md))
- **Fork:** `DA-01` of the [roadmap](../../ROADMAP.md#bifurcacoes) — "what to do where there is no WebGPU?"
- **Decided by delegation from the owner** ([roadmap, forks](../../ROADMAP.md#bifurcacoes); [ADR 0007](0007-ambiente-de-teste-no-acer.md)).

## Context

The library runs the model on the GPU, through WebGPU. Where there is no WebGPU, today it already answers `"unavailable"` in `availability()` (the engine host does not find an adapter), like Chrome answers where its model does not run. `DA-01` decides whether M2 builds an alternative path (`A-03`) or whether it stays this way.

## Evidence

- **Who does not have WebGPU.** Browsers with WebGPU add up to about 84% of page views worldwide, plus ~3% with partial support **[REPORTED: Can I Use data analysis, 2026-08-24]**. Left out are mainly Chrome on Linux, Firefox outside Windows and ARM macOS ("in progress" for Linux, Android and Intel Macs **[REPORTED: web.dev, "WebGPU is now supported in major browsers"; Mozilla, *intent to ship* for macOS, 2025]**), Safari earlier than 26 and devices whose GPU is on the blocklist. Coverage is growing: Safari 26 (iOS and macOS) and Firefox 141+ brought WebGPU.
- **(a) ONNX Runtime Wasm where it does not lock memory up** **[MEASURED: [P-12](../reports/baseline-ort.md)]**: exact parity (Δp 1.6e-6 in `fp32`); p50 of 35.5 ms and p95 of 293 ms on desktop Chrome (one thread), p95 of 1.1 s in the Android emulator; 2.49 MB of runtime and a separate ONNX graph per model (23 to 68 MB); on the main thread, worst frame of 0.5 to 2 s (in a worker that goes away). In Safari, the 4th initialization in a process fails (shared-memory slots, [memory budget](../reports/orcamento-memoria.md)) — that is why the branch excludes it. 1.31.1 is the last on npm and the source repository was down **[REPORTED, 2026-11-23]**.
- **(b) CPU backend in JavaScript, optimized:** in milestone T, `@johnhenry`'s JavaScript CPU backend was about 6 times slower than ONNX Runtime Wasm **[MEASURED: [milestone T report](../reports/teste-mobile.md)]** — p50 around 200 ms on a computer, above the 150 ms target of `A-03` even before the phone. The engine's CPU reference (f64, made to check, not to run) takes ~0.5 s per request **[MEASURED: `packages/engine/test/parity-cpu.test.js`, 310 requests in 165 s]**.
- **(c) own Wasm SIMD kernels, fixed-size memory:** non-shared memories escape the iPhone slot limit **[MEASURED: memory budget, section 2]**, so it would cover old Safari; but it requires a Wasm toolchain — the Rust/`wasm32` branch was discarded in [ADR 0004](0004-dp-01-fork-do-motor-leve.md) and in [ADR 0005](0005-replanejamento-capacidade-e-memoria.md) — and the latency was not measured **[HYPOTHESIS]**.
- **(d) none:** it is the current behavior; zero cost; the surface already handles `"unavailable"` like Chrome.

## Branches

| Branch | Covers | Extra runtime | Expected latency | Risk of lock-up | Effort |
|---|---|---|---|---|---|
| (a) ONNX Runtime Wasm, outside Safari | Chrome on Linux, Firefox outside Windows, Androids without WebGPU | 2.49 MB + one ONNX per model | p50 ~35 ms, p95 ~0.3 s on the computer; ~1 s on the phone **[MEASURED in the emulator]** | low outside Safari | M |
| (b) CPU in JavaScript | all | small | ~6× that of ONNX Runtime Wasm: above 150 ms already on the computer | low | L |
| (c) own Wasm SIMD | all, including old Safari | small | not measured | low (fixed, non-shared memory) | L to XL, with a new toolchain |
| (d) `"unavailable"` | — | none | — | none | none |

## Criterion applied

The target of `A-03` (p50 ≤ 150 ms, 17M, 1 thread) eliminates (b) by the evidence. (a) covers part of the ~16% without WebGPU, but not old Safari, and adds a third-party runtime stuck at 1.31.1, a second model format and extra downloads per model. (c) is the only one that would cover everyone, but without a latency measurement and with the toolchain the project discarded. The slice without WebGPU shrinks with every browser release. The branch that the evidence supports today is (d), with a trigger to reopen.

## Decision

**(d): without WebGPU, `availability()` answers `"unavailable"`.** `A-03` becomes `discarded` (superseded by this decision); the automatic selection it asked for stays as it is: the engine host tries WebGPU and, without an adapter, the library says `"unavailable"`.

## Consequences

- The library documentation says, in the README and the guides, that it needs WebGPU and what the application should do with `"unavailable"` (as with Chrome's `DecisionModel`).
- **Trigger to reopen:** if WebGPU coverage stays below 90% of page views for more than two quarters after 2027-06, or if the owner asks for a path without WebGPU, a new ADR re-evaluates (c) — starting by measuring a GEMM prototype in Wasm SIMD against ONNX Runtime Wasm — and (a) as a bridge.
- `A-05` (browser matrix) records browsers without WebGPU as "unavailable by decision (ADR 0010)", not as a failure.
