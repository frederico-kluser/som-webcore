# ADR 0011 — Top rule: run System One decision models in the browser, like Laya; latency is not a gate

- **Date:** 2026-11-30
- **Status:** accepted — decision of the owner, 2026-11-30; updated on 2026-12-01 and **corrected by the owner on the same day: only System One models, for now only Laya, no LLM** ([correction](#correcao-do-dono-2026-12-01))
- **Decided by the owner.** In his words: "latency is not a problem, it is not a problem for me to take up to a second; what I want is to run models like laya and lfm3 — that is the top rule, not latency".

## Context

Until now, the roadmap measured success by latency: gate `GT` and `G1` ask for warm p95 ≤ 150 ms on the iPhone, and `A-03` asked for p50 ≤ 150 ms. `G1` decided to go ahead with the project's own WebGPU engine ([ADR 0009](0009-g1-seguir.md)), which runs TS-Ettin-17M in 7 to 16 ms on the computer. Fork `DC-01` — which family of stronger models to port to the engine — was open.

The owner set the project's priority: **model capacity, not latency**. The two models he named:

- **Laya** — the open-weights decision model from ConvAI Innovations (Apache-2.0; "From Laya to Vega", Preprints 2026): a ModernBERT encoder with a typed decision head (two transformer layers and a scorer over each option's token), in an English variant (ModernBERT-large, 421M parameters, trained with 512 tokens) and in a multilingual one (mmBERT-base, ~322M, 1,024 tokens, 100+ languages); files of 0.6 to 0.8 GB in F16. Chromium adopted it as the `laya` backend of the Decisions API: the Hugging Face model repackaged in TFLite with int8 weights, on the CPU (LiteRT/XNNPACK), desktop only (CL 8600368, of 2026-11-09, and CL 8797626, of 2026-11-24). Card, configuration and Chromium code read at the source on 2026-12-01. It is the family the engine already runs.
- **LFM3** — *(misreading, corrected by the owner on 2026-12-01: see [the correction](#correcao-do-dono-2026-12-01); the text stays as a record)* according to third-party sources **[REPORTED]**, the open-weights model family from Liquid AI (released on 2026-10-27), in the 2B-parameter band: LFM3-1.7B has 1.73B parameters and 24 hybrid layers (13 gated short-convolution, 5 windowed-attention, 6 global-attention), a vocabulary of 128 thousand tokens, ~1 GB in 4 bits; LFM Open License v1.0. It is a decoder: it decides by the probability of the options at the output, like Chrome's `language_model` backend.

## Decision

1. **Top rule.** The project's goal is **to run models like Laya and LFM3 in the browser**. It sits above every latency target and is written in `README.md`, `CLAUDE.md` and `AGENTS.md`.
2. **Latency: up to 1 s per decision is acceptable — and, since the 2026-12-01 update (below), going over 1 s too.** The 150 ms targets (`GT`, `G1`, `A-03`) stop deciding: a stronger model that runs correctly beats a smaller and faster one. Latency continues to be measured and published, with 1 s as the reference line.
3. **`DC-01` is answered by the owner:** port **Laya** and **LFM3**. Laya first — the engine already runs ModernBERT; what remains is scaling to ModernBERT-large and mmBERT-base and wiring Laya's head —; then LFM3, which asks for new kernels (gated short convolution, decoder, 4-bit weights) and scoring the options from the model output.
4. **No correctness criterion is relaxed:** parity with each model's reference implementation (for Laya, the published network with the framing of the Chromium `laya` backend: sequence, boolean options and one temperature per question type), within G1's tolerances, checked by SHA-256 and with no network during `decide()`.

## Consequences

- The roadmap is replanned in a following PR, after M1's open PRs land: `DC-01` becomes `done` (decided by the owner), the Laya and LFM3 port activities with prompts come in, and the latency targets become reference measurements (1 s), not gates.
- **Downloads of 0.4 to 1.2 GB** make production storage (`A-02`: OPFS, resumable download, quota) a prerequisite of the new models.
- **Memory:** the measured cap of the iPhone tab (~1.6 GB of GPU, [memory budget](../reports/orcamento-memoria.md)) limits which variants fit on the phone; the computer fits LFM3 in 4 bits. The engine picks the band by device (`preference`, catalog).
- **Licenses:** Laya is Apache-2.0 (model card); LFM3's (LFM Open License v1.0) has its own conditions — the catalog classifies it, and the library's default license policy (`['permissive']`) may require the application to accept it explicitly.

## Owner update (2026-12-01)

The next day, with Laya already running in the engine, the owner went beyond the 1 s limit. In his words: "it doesn't matter if it goes over 1 s; the important thing is to run Laya so we can validate the idea, even if it takes more than a second — write that down too".

- **No latency ceiling blocks** the port, the tests or the publication of Laya (and LFM3): a decision of more than 1 s on a device is a datum to measure and publish, not a failure.
- **The priority is to validate the idea:** Laya running correctly in the browser — parity with the reference, checked weights, no network in `decide()` — before any speed optimization.
- Optimization is still welcome, later: it broadens the devices and input sizes where the experience is good, but it does not decide whether a model comes in.

<a id="correcao-do-dono-2026-12-01"></a>

## Owner correction (2026-12-01): only System One models; for now, only Laya

With LFM3-1.7B already running in the engine on a branch, the owner corrected the course. In his words: "from LFM3 it's d1-omni-2b; I don't want to run an LLM now, let's make this clear: it's only System One Model models; it can be only Laya for now; cancel the others".

- **Only System One models.** The project runs decision models that answer the questions in a single pass, with probabilities, without generating text — Laya, and Liquid AI's d1, which according to them "do not produce tokens: they produce an answer in a single pass" **[REPORTED: [Open d1](https://www.liquid.ai/blog/d1-open), Liquid AI, 2026-10-07]**. **LLMs do not run now**, not even by scoring the option letters that Chrome's `language-model` backend uses.
- **The owner's LFM3 is d1-Omni-2B**, Liquid AI's decision model on top of LFM3-Omni-2B — the "LFM3 for decision" of the [2026-11-25 dossier](../reports/pesquisa-lfm3-decisao.md) —, and not LFM3-1.7B, the language model that the context section above describes. It stays for later.
- **For now, only Laya.** The other model activities of the roadmap are canceled: `C-05` (EmbeddingGemma) and `C-06` (LFM3 and decoders). `DC-01` is answered thus: (a) Laya.
- **The LFM3-1.7B port was canceled before entering `main`.** It did run in the engine (parity with the oracle in 338 requests, on the RTX 4070), on a local branch that was not published; nothing of it enters the project.
- The rest of this ADR stands as it is: latency is measured and published, never a gate; correctness is not relaxed.
