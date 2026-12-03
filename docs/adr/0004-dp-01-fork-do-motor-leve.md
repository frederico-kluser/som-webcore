# ADR 0004 — DP-01: our engine is born from a fork of the existing lightweight engine

- **Date:** 2026-11-22
- **Status:** accepted
- **Fork:** `DP-01` from the [roadmap](../../ROADMAP.md#bifurcacoes) — "is our engine born from a fork of the existing lightweight engine or from scratch?"
- **Decided by delegation of the owner.**

## Context

The `GT` gate chose our engine on WebGPU ([ADR 0003](0003-gt-motor-nosso-em-webgpu.md)). The lightweight engine chosen in `T-06` is `@johnhenry` (repository `johnhenry/laya-js`): ModernBERT in JavaScript and WGSL, with CPU and WebGPU backends ([motores-existentes.md](../reports/motores-existentes.md)). The `T-10` window ([report, section 7](../reports/teste-mobile.md#7-window-analysis-t-10)) has two parts: the weight of the ONNX Runtime Web runtime and its WebGPU path.

## Evidence

**Licenses, read at the source on 2026-11-22** **[MEASURED]**: the `johnhenry/laya-js` repository (public, not archived, last push on 2026-11-07, through the GitHub API) has `LICENSE` (MIT, "Copyright (c) 2026 John Henry"), `LICENSE-APACHE-2.0` and `NOTICE`. In the published `package.json` files: `@johnhenry/tensor-backend` 0.4.0, `backend-cpu` 0.3.4 and `backend-webgpu` 0.6.0 are **MIT**; `@johnhenry/modernbert` 0.3.1 is **Apache-2.0** — the `NOTICE` says it ports logic from Apache-2.0 works (laya-mlx, Laya from ConvAI Innovations and the ModernBERT architecture from Hugging Face Transformers); `@johnhenry/math-plus-safetensors` 0.1.3 (repository `johnhenry/math-plus`) is **MIT**. Both licenses allow the fork and redistribution, with the copyright notices and, in Apache-2.0, the `NOTICE` and the marking of changes.

**What the lightweight engine already solves** **[MEASURED]**: 86,798 B runtime in brotli (limitation 1 of `T-10`); on WebGPU, FP32 parity with the published weights — max. |Δp| 1.9e-6, same winner in 156/156 (limitation 2); the 66 entries with the shape checked, on the desktop, in the emulator and in the simulator.

**What would need to be rewritten to close the window** (scope of `K-02`, to be confirmed in `K-01`):

1. **Smaller weights**: today it downloads `model.safetensors` in FP32 (68.06 MB on the first visit; limitation 6). The fork needs a format with 8-bit embeddings and the rest in FP16, like `q8emb32-f16` (23,368,916 B, which meets the 8-bit tolerance), with arithmetic in f32 — the current `f16` path computes in f16 and lands at 1.7e-3, above the FP16 tolerance.
2. **Memory**: the heap grows over the 200 decisions (+7.88 MiB on CPU, +50.09 MiB on WebGPU; limitation 7).

**What is removed**: the monorepo has 15 packages; a single-pass decision model in the browser uses `tensor-backend`, `backend-webgpu` and `modernbert` (and `backend-cpu` as a reference). Left out, to be confirmed in `K-01`: `backend-mlx`, `backend-mlx-darwin-arm64`, `laya-cli`, `laya-router`, `laya-presets`, `langdetect-lite`, `hf-cache`, `pyjson`, `laya-core`, `laya` and `laya-fixtures`.

**Cost of tracking the original**: a new project (0.x versions), from a single author; keeping the `tensor-backend` and `backend-webgpu` interfaces equal allows receiving kernel fixes. The plan is a `K-01` deliverable.

**The engine from scratch** (`P-05` to `P-10`, roadmap sections 6.1 and 6.2): tokenizer, weight container, Rust reference, WGSL kernels, native engine and web target — sizes M, M, L, L, M and M **[TARGET]** —, with no already-working WebGPU engine as a starting point.

## Branches

| Branch | What will be done | Effort **[TARGET]** | Risk | What is lost |
|---|---|---|---|---|
| (a) fork of the existing lightweight engine | `K-01` (fork base) and `K-02` (lean fork, 8-bit/FP16 weights, memory) | S + L | dependency on a single-author project; Apache-2.0 obligations | the Rust stack of the original plan |
| (b) from scratch | `P-05` to `P-10` | M + M + L + L + M + M | redoing what the lightweight engine has already shown to work | time |

**Recommendation:** (a).

## Criterion applied

The owner's rule for `DP-01`: "fork, if the license allows it and the limitation can be fixed within it. Otherwise, from scratch." The license allows it (read at the source, above). The window's limitations fit within the fork: the runtime weight and the precision on WebGPU it already solves, measured; the weight format and the memory are changes in the engine itself, with nothing measured that prevents them. By the owner's tie-breaking order, the fork is also the lowest-effort path that meets the criteria.

## Decision

Branch **(a), fork of the existing lightweight engine**. `DP-01` becomes `done`; `P-05` to `P-10` (engine from scratch) become `discarded`; `K-01` and `K-02` follow.

## Consequences

- `K-01` checks everything marked "to be confirmed" above before any fork: what is removed, what changes and the plan to track the original.
- Roadmap sections 6.1 and 6.2 describe the engine-from-scratch branch; in the fork branch they hold as architecture references (weights in FP16 with arithmetic in f32, head and calibration on the host, embeddings on the host).
- The PoC keeps measuring the engine against ONNX Runtime Web with the same model.

## How to revert

If `K-01` or `K-02` show that the weight format or the memory cannot be fixed within the fork, reopen `DP-01` in a new ADR, with `P-05` to `P-10` back to `to do`.
