# Origin of the engine code

The decision engine (`packages/engine`) belongs to this project, under Apache-2.0, and was born from the fork of the lightweight engine `@johnhenry` ([ADR 0004](../../docs/adr/0004-dp-01-fork-do-motor-leve.md), [ADR 0006](../../docs/adr/0006-k-01-base-do-fork.md)). [ADR 0008](../../docs/adr/0008-k-02-motor-de-decisao.md) records why the runtime and the kernels were rewritten for the decision path instead of being brought in whole. This file says, piece by piece, what came from outside and under which license — the obligation of [K-01](../../docs/reports/base-do-fork.md#1-license-read-at-the-source).

## Copied code

| Piece | Where it is | Where it came from | License |
|---|---|---|---|
| polynomial of `erf_` and `gelu_` in WGSL (`ERF_WGSL`) | [`src/webgpu/kernels.js`](src/webgpu/kernels.js) | `@johnhenry/backend-webgpu` 0.6.0, `src/kernels.ts` (`HELPERS`), repository `johnhenry/laya-js`, tag `@johnhenry/backend-webgpu@0.6.0`, commit `8c4d3bdafc30` (2026-10-02); npm package checked by `bench/spike-mobile/package-lock.json` | MIT, Copyright (c) 2026 John Henry — text in [`LICENSE-MIT-johnhenry`](LICENSE-MIT-johnhenry) |

| the attention kernel (`attentionKernel`): *flash attention* with tiles in registers — 2×2 scores per thread in `vec4`, incremental softmax with 4 lanes per row, `P·V` with 2 rows × 2 `vec4` per thread | [`src/webgpu/kernels.js`](src/webgpu/kernels.js) | adapted from `sdpaFastKernel` in the same file and version of the upstream; **modified** by this project on 2026-11-30: 16 queries and 64 threads per workgroup (instead of 32 and 128), to fit in the default 16 KiB of workgroup memory; Q, K and V read directly from the `qkv` buffer; no mask buffer — the window is computed and the key blocks outside it are not visited | MIT, Copyright (c) 2026 John Henry |

`erf` was copied unchanged; attention was adapted as described. The file header and the comment of each piece point here.

## Code written from another source (behavior, not text)

| What | Source of the behavior | Source license |
|---|---|---|
| the ModernBERT pass (pre-layer norm, RoPE “rotate half” with `inv_freq` in float32, global and inclusive-window attention `|i − j| ≤ local_attention / 2`, GeGLU `act(input) · gate`) | `transformers` 5.24.0, `models/modernbert/modeling_modernbert.py` and `masking_utils.py` (the reference implementation that Laya's `rl_common.py` uses); the `@johnhenry/modernbert` 0.3.1 graph follows the same math | Apache-2.0 |
| Laya's decision head and the translation of the questions | the pinned revision's `rl_common.py` (`convaiinnovations/laya`) and the framing of Chromium's `laya` backend (`laya_query_adapter.cc`, `ai_laya_decision_model.cc`), read at the source | Apache-2.0 |
| the safetensors reader | the format specification (`huggingface/safetensors`) | Apache-2.0 |

## What did not come from upstream

`Runtime`, the kernel generators, `tensor-backend`, `backend-cpu` and `@johnhenry`'s `modernbert` are **not** here: the generic runtime allocates per operation and the kernels only store weights in f16 with the optional `shader-f16` feature (ADR 0008). The oracle chain becomes PyTorch FP32 → this package's CPU reference (`src/cpu.js`, f64) → the WGSL kernels.
