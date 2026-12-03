# `@som-web/engine`

The decision engine of [`@som-web/core`](../core/): a ModernBERT encoder in WGSL over a static plan (no allocation per decision), Laya's decision head and the CPU reference. The application does not import this package: it uses the Decisions API of `@som-web/core`, which loads it in a *module worker*.

- **The model:** the multilingual Laya ([ADR 0014](../../docs/adr/0014-so-o-laya-multilingue.md)), with the weights verified block by block by SHA-256 before reaching the GPU. The encoder reads any ModernBERT checkpoint with the same layout; the decision head is Laya's.
- **The tests:** the synthetic test Laya ([ADR 0015](../../docs/adr/0015-sem-modelos-pequenos.md), activity `R-01`) is the CI model, and the multilingual Laya where the 644 MB are in the model cache.
- **Only WebGPU's default features:** no optional feature and no limit above the default.
- **The origin:** the engine belongs to this project, under Apache-2.0, and was born from the fork of the lightweight engine `@johnhenry`; the copied pieces and their licenses are in [`ORIGIN.md`](ORIGIN.md) and [`LICENSE-MIT-johnhenry`](LICENSE-MIT-johnhenry).

Parity, memory and performance reports: [`docs/reports/`](../../docs/reports/). License: Apache-2.0.
