# ADR 0014 — Only the multilingual Laya

- **Date:** 2026-12-01
- **Status:** accepted: decision of the owner. Item 4, which kept TS-Ettin-17M, was superseded by [ADR 0015](0015-sem-modelos-pequenos.md): no small models.
- **Activities:** `C-04` (Laya in the fork) and `C-09` (the Portuguese evaluation) of the [roadmap](../../ROADMAP.md).

## Context

The catalog had two Laya, from the same revision of `convaiinnovations/laya`:

| | English Laya (`laya-en`) | Multilingual Laya (`laya-multilingual`) |
|---|---|---|
| Encoder | ModernBERT-large, 28 layers | mmBERT-base, 22 layers, 100+ languages |
| Published file (F16) | 842 MB | 644 MB |
| Resident on the GPU, with the embeddings table outside it | 769 MB | 269.5 MB |

The library picked Laya by the requested language: the English one for English and the multilingual one for the other languages ([C-04](../reports/laya-no-navegador.md)). [C-09](../reports/avaliacao-ptbr.md) measured both on the same 311 Portuguese decisions **[MEASURED, provisional: ground truth not reviewed]**:
- the multilingual one gets **65.3%** right;
- the English one gets **55.6%** right;
- the difference is 9.6 points on the same items (95% CI: +3.5 to +16.1), with McNemar p = 0.006.

## Decision

The owner decided, on 2026-12-01: **"we will use only the multilingual Laya; we will not have the English one."**

1. **The catalog keeps a single Laya, the multilingual one.** It answers in all languages, English included. The library stops picking Laya by language.
2. **English Laya leaves the catalog and the tools:** the block manifest (`models/manifests/laya-en/`), the oracle fixtures (`tests/fixtures/laya-en/`) and the engine tests with its weights.
3. **What was measured with it stays as a record:** the reports, the results in `bench/results/` and the recorded answers of `C-09` (`tools/eval-ptbr/results/laya-en.json`), which are measured again with `--reuse`, without the model.
4. **TS-Ettin-17M does not change.** It is not a Laya and does not enter this decision: it continues as the CI model, which runs on the software adapter, and as the small English step.

## Consequences

- **One download serves every language:** 644 MB. With [ADR 0012](0012-modelo-compartilhado-entre-sites.md), the same download serves all sites.
- **The memory fits whole in the measured bands.** The multilingual one's 269.5 MB resident fit the iPhone band (400 MiB) and the Android band (512 MiB or ¼ of the declared memory) ([C-08](../reports/faixa-do-aparelho.md)). Out-of-core execution ([C-07](../reports/fora-do-nucleo.md)) stays for smaller bands: 59 MB on the GPU, with a one-layer window.
- **The measured times of the multilingual one** **[MEASURED]**:
  - on the RTX 4070, through Dawn: p50 13.5 ms and p95 24.7 ms;
  - in Chrome with Intel UHD: warm `decide()` p50 266 ms and p95 791 ms;
  - in the Android emulator's Chromium: p50 31 ms and p95 51 ms.
  By the [top rule](0011-regra-maxima-laya-e-lfm3.md), latency is measured and published, never a gate.
- **The English quality was not measured against a ground truth.** The golden corpus measures parity with the reference, not accuracy. An English evaluation, like `C-09` in Portuguese, stays as debt in the roadmap.
- **What comes next targets only the multilingual one:** the calibrated 8 bits (`A-07`) and the capability report (`C-10`).
- **Chrome's backend names do not change.** The Decisions API surface still accepts `laya-en-wint8` and `laya-ml-wint8` in `devTrialBackend`, like Chrome: they are Chrome's names, not our catalog's.
