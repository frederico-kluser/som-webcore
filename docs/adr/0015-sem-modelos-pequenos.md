# ADR 0015 — No small models: only the multilingual Laya

- **Date:** 2026-12-01
- **Status:** accepted: decision of the owner. The implementation is activity `R-01` of the [roadmap](../../ROADMAP.md#o-que-falta).
- **Supersedes:** item 4 of [ADR 0014](0014-so-o-laya-multilingue.md), which kept TS-Ettin-17M.

## Context

In `v0.2.0`, the catalog has two models:
- **the multilingual Laya:** 644 MB, mmBERT-base, 100+ languages;
- **TS-Ettin-17M:** 22 MB, English only.

[ADR 0014](0014-so-o-laya-multilingue.md) removed English Laya and kept TS-Ettin for two reasons:
- it is the CI model: it runs on the software WebGPU adapter in seconds;
- it is the small English step for weak devices.

## Decision

The owner decided, on 2026-12-01: **"we will only have the Laya multi language, I don't want the small models anymore."**

1. **The product has a single model, the multilingual Laya.** TS-Ettin-17M leaves the catalog, the library, the demo and the usage documentation. No other small model comes in its place.
2. **To get smaller, the path is to quantize Laya itself.** The analysis of the quantized version to use on the device is activity `R-02`, and the implementation, `A-07`.
3. **CI needs a test model that runs in software.** It will be a **tiny synthetic Laya**:
   - the same architecture (mmBERT with the typed decision head), with few layers and a reduced vocabulary;
   - random weights generated deterministically, checked against the PyTorch oracle;
   - it never enters the catalog nor is offered to anyone. It serves only to test the engine.
4. **Where Laya does not fit**, the library runs out of core ([C-07](../reports/fora-do-nucleo.md)). If it does not fit even then, it answers `"unavailable"`, as the Decisions API requires. There is no longer a smaller model to step down to.

## Consequences

- **Activity `R-01` makes the swap.** It covers:
  - the catalog and the choices by `preference`;
  - the demo and the oracle;
  - the golden corpus, which moves to a neutral folder;
  - the fixtures and CI with the synthetic model.

  Until it lands, `v0.2.0` continues with TS-Ettin.
- **`preference` with a single model:** `"speed"`, `"auto"` and `"capability"` pick the same Laya. The difference becomes how it runs: whole or out of core, and, after `A-07`, F16 or quantized. `R-01` documents this.
- **What loses meaning leaves the roadmap as discarded:**
  - the model ladder;
  - the microbenchmark for choosing a step;
  - the step selector and *upgrade*.
- **Weak devices:** the first decision becomes heavier. Without the 22 MB model, every device downloads Laya (644 MB, or less if quantized), and the first decision depends on that download. Download progress (`R-03`, `R-04`) and cross-site shared storage ([ADR 0012](0012-modelo-compartilhado-entre-sites.md)) gain weight.
- **TS-Ettin's measurements stay as a record:** the reports, the results in `bench/results/` and the browser matrix.
