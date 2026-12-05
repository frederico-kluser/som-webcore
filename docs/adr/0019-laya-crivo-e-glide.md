# ADR 0019 — Six models: the multilingual Laya, Crivo and GLiDE, chosen by the user

- **Date:** 2026-12-05
- **Status:** accepted: decision of the owner.
- **Supersedes:** [ADR 0015](0015-sem-modelos-pequenos.md) (no small models), and the "only Laya" part of the top rule of [ADR 0011](0011-regra-maxima-laya-e-lfm3.md) and [ADR 0014](0014-so-o-laya-multilingue.md). Their other parts still hold: System One only, no LLMs, latency measured and never a gate, correctness not relaxed, the English Laya and TS-Ettin out.

## Context

Until `v0.3.0`, the catalog had one model: the multilingual Laya. It is the same checkpoint that Google's MediaPipe Decision Maker ships as `laya_s256.task` ([the comparison](../reports/kit-google-vs-som-2026-12-03.md)). Since then, other open System One models have been published, and the public Decision Index board ranks them well above Laya:

| Model | Parameters | Architecture | Licence | Decision Index 0.4.1 Full (board) |
|---|---|---|---|---|
| Crivo-17M (`tardellirs/crivo-17m`) | 17 M | Ettin cross-encoder (ModernBERT) and an option scorer | CC BY-NC 4.0 | 11.65 |
| Crivo-68M (`tardellirs/crivo-68m`) | 68 M | same | CC BY-NC 4.0 | 19.51 |
| GLiDE-0.4B (`fastino/GLiDE-0.4B`) | 0.40 B | Ettin encoder (ModernBERT) and a 255-way readout | Fastino Community License | 33.59 |
| GLiDE-0.8B (`fastino/GLiDE-0.8B`) | 0.75 B | Qwen3.5 hybrid decoder (gated DeltaNet and gated full attention) and the readout | Fastino Community License | 35.91 |
| GLiDE-2B (`fastino/GLiDE-2B`) | 1.88 B | same | Fastino Community License | 43.22 |

The board's figures are maintainer-run (data of 2026-12-04, edition 0.4.1); the English Laya scores 9.21 there, and the multilingual Laya has no entry. The sources and the caveats are in `models/catalog.json` and in the research notes of the benchmark table.

## Decision

The owner decided, on 2026-12-05: *"quero que tenhamos as opções Crivo-17M, Crivo-68M, GLiDE-0.4b até o GLiDE-2B; e remova os outros modelos deixando apenas o mesmo Laya que temos no concorrente da google … e no playground o usuario escolhe o modelo que quiser"* ("I want the options Crivo-17M, Crivo-68M, GLiDE-0.4B up to GLiDE-2B; remove the other models, keeping only the same Laya the Google competitor has … and in the playground the user chooses whichever model they want").

1. **The catalog has six models:** `laya-multilingual`, `crivo-17m`, `crivo-68m`, `glide-0.4b`, `glide-0.8b` and `glide-2b`. Each is pinned by revision, with the size and SHA-256 of every file and a block manifest for its weights (`models/manifests/<id>/<revision>/`). No other model enters: not the English Laya, not TS-Ettin, not an LLM.
2. **GLiDE is System One.** GLiDE 0.8B and 2B are built on a decoder, but they do not generate: the question becomes one prompt that ends in `Answer: (`. Their full-attention layers read the whole prompt (non-causal), and a 255-way readout trained for decisions turns the hidden state of that final `(` into one probability per option. A chat LLM scored on the letters of the options, like Chrome's `language-model` backend, stays out.
3. **The user chooses the model.** The library takes the choice with `configure({ model })`. The licence policy still applies, so naming a Crivo model also needs `"non-commercial"` in `licenses`, and naming a GLiDE model needs `"custom"`. Without a choice, the default policy (`["permissive"]`) picks the multilingual Laya, as before. The playground offers all six and shows each model's licence and attribution before the download.
4. **Licences, shown where the model is chosen:**
   - Laya: Apache-2.0.
   - Crivo: CC BY-NC 4.0, no commercial use.
   - GLiDE: the Fastino Community License. Commercial use in production by an entity with more than US$10M of annual revenue needs a separate agreement with Fastino. Any commercial use displays "Built with Fastino GLiDE". Redistributing the weights keeps the LICENSE, the NOTICE and the upstream licences. This project does not redistribute them: the browser downloads them from their pinned revision.
5. **Each model is read as published,** with no conversion: Laya in F16, Crivo in F32, GLiDE in BF16 (widened exactly on the GPU).
   - The engine gains a ModernBERT encoder without a GPU head. Crivo's scorer and GLiDE's readout run on the CPU in double precision over the rows the encoder returns.
   - The engine also gains a Qwen3.5 hybrid decoder in WGSL, with WebGPU's default limits.
   - The decoders' embedding table (0.5 to 1 GB) never goes to the GPU: its rows are read from the stored weights (OPFS) for each sequence, so GLiDE 0.8B and 2B need the OPFS.
6. **Correctness is not relaxed.**
   - Each model has a PyTorch FP32 oracle rebuilt from what its revision publishes, never importing the model's own code: `tools/reference/crivo.py` and `tools/reference/glide.py`.
   - The decoder has a CPU reference in double precision, checked against transformers' `Qwen3_5TextModel` on a tiny checkpoint.
   - Weights are checked by SHA-256, block by block, before they reach the GPU, and there is no network during `decide()`.

## Consequences

- **Memory decides what runs where** (C-08). The GPU needs:

  | Model | GPU memory (weights) |
  |---|---|
  | Crivo-17M | 16 MB, plus a 52 MB table |
  | Crivo-68M | 169 MB, plus a 103 MB table |
  | GLiDE-0.4B | 687 MB, plus a 103 MB table, which goes off the GPU with the OPFS |
  | GLiDE-0.8B | 997 MB |
  | GLiDE-2B | 2.75 GB |

  Where the device's band is smaller, as on the iPhone (400 MiB), the model is `"unavailable"`, or runs out of core with `"capability"` when that fits. An application may raise `memoryBudgetBytes` at its own risk, and the playground offers that explicitly.
- **CI still downloads no model.** It runs the synthetic Laya of `R-01`, the tiny ModernBERT in F32, F16, BF16 and 8 bits, and a tiny Qwen3.5 checkpoint checked against PyTorch. The real weights run on the bench and in the scheduled routines, with the oracles' fixtures under `tests/fixtures/<id>/` ([parity report](../reports/crivo-glide-in-the-browser.md)).
- **The benchmark measures the six models:** the same corpus, the same gold answers, accuracy and calibration per type and language, with latency published and never a gate.
- **The top rule of `CLAUDE.md` and `AGENTS.md` changes accordingly.** The English Laya and TS-Ettin stay out of the catalog; their measurements stay as a record in `bench/results/` and the reports.
