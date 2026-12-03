# ADR 0006 — K-01: the fork base of the lightweight engine

- **Date:** 2026-11-23
- **Status:** accepted
- **Activity:** `K-01` from the [roadmap](../../ROADMAP.md#m1) — fork base: license, what is removed, what changes, memory audit and plan to track the upstream.
- **Evidence:** [docs/reports/base-do-fork.md](../reports/base-do-fork.md).
- **Complements:** [ADR 0004](0004-dp-01-fork-do-motor-leve.md) (fork of the lightweight engine) and [ADR 0005](0005-replanejamento-capacidade-e-memoria.md) (without memory constraints).

## Context

[ADR 0004](0004-dp-01-fork-do-motor-leve.md) chose the fork of `@johnhenry` (repository `johnhenry/laya-js`) and left to `K-01` what was "to be confirmed": what is removed, what changes and how to track the original. [ADR 0005](0005-replanejamento-capacidade-e-memoria.md) added the memory audit and the fork's oracle chain.

## Decision

1. **License.** The fork is allowed: MIT in the backends and in `tensor-backend`, Apache-2.0 with `NOTICE` in `modernbert`, MIT in the `math-plus-*` dependencies — read at the source on 2026-11-23 **[MEASURED]**. The fork meets the obligations of [section 1 of the report](../reports/base-do-fork.md#1-license-read-at-the-source): `LICENSE` per package, the upstream `NOTICE` preserved in the project's `NOTICE`, every modified `modernbert` file with a visible notice, origin recorded and no use of the upstream name beyond describing the origin.
2. **What stays:** `tensor-backend`, `backend-webgpu` and `modernbert` in the browser package; `backend-cpu` and its `math-plus-tensor-cpu`, `math-plus-tensor-core` and `math-plus-special` dependencies only as a reference in the tests; `webgpu` (Dawn) only as a development dependency.
3. **What is removed:** `backend-mlx`, `backend-mlx-darwin-arm64`, `laya-cli`, `laya-router`, `laya-presets`, `langdetect-lite`, `hf-cache`, `pyjson`, `laya-core`, `laya` and `laya-fixtures`; and `math-plus-safetensors` leaves the load path.
4. **Memory constraints and who resolves them** ([section 3 of the report](../reports/base-do-fork.md#3-memory-audit)): whole file in JS and `writeBuffer` copies → `K-03`; pool of up to 1 GiB, readback of `[B, L, H]`, heap +50 MiB over 200 decisions, release only by explicit call, maximum adapter limits and 128 *dispatches* per submit → `K-04`; computation with activations in f16 → `K-02`.
5. **Tracking the upstream** ([section 5 of the report](../reports/base-do-fork.md#5-plan-for-following-the-upstream)): the `tensor-backend` interface, the WGSL generators and the `modernbert` graph stay the same; changes go into new modules, with minimal, marked patches; each new upstream tag in the packages that stay is compared and only goes in with green parity; patches that would serve the upstream are prepared and the owner sends them.
6. **Fork oracle chain**, now in the [methodology](../METHODOLOGY.md#6-numeric-parity): PyTorch FP32 → fork CPU backend (f32) → WGSL kernels (Dawn and software adapter) → browser. The tolerances do not change; the CPU backend takes the place of `som-ref`, at the same thresholds.
7. **No public fork.** The code enters this repository in `K-02`; nothing is published in the owner's name.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Depend on the npm packages and patch on top (`patch-package`) | constraints 1 to 4 are in the `Runtime` and in the loader, which need to change from the inside; and the 0.x interface changes between minor versions |
| Bring the whole monorepo | 11 of the 15 packages do not serve a decision model in the browser and would bring the Laya product API, against the rule of the API identical to Chrome's |
| Rewrite the kernels already in `K-02` | loses the upstream kernel fixes; the `f32` WebGPU path already gets it right (1.9e-6 **[MEASURED]**) |

## Consequences

- `K-02` has the exact list of what to bring and the obligations to meet; `K-03` and `K-04` have each constraint with evidence and criterion.
- Section 8 of the methodology (tests) still cites the engine from scratch in some points; `P-03` revises it together with `docs/STRUCTURE.md`.

## How to revert

If `K-02` shows that the weight format or the memory do not fit in the fork, the reversion of [ADR 0004](0004-dp-01-fork-do-motor-leve.md) applies: reopen `DP-01` in a new ADR.
