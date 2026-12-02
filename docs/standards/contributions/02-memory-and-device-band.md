# Draft — Memory contract and device band

- **Target:** issue in `explainers-by-googlers/decisions-api`
- **Status:** prepared, not sent.
- **Evidence:** [capacity report](../../reports/capacidade.md), [out-of-core report](../../reports/fora-do-nucleo.md), [memory budget](../../reports/orcamento-memoria.md)

## Proposed issue body

**Title:** A memory contract for `DecisionModel.availability()` and model residency

On a phone the limiting factor is not FLOPs but memory: a 644 MB F16 encoder does not fit in every tab, and browsers kill tabs without a catchable event. Our measurements: 269.5 MB of GPU live for the multilingual Laya after warm-up, with the embedding table outside the GPU, and a 1.5× to 10.4× time cost when the model runs out of core, one layer at a time from the OPFS ([out-of-core](../../reports/fora-do-nucleo.md)).

The API currently reports `"downloadable"` / `"available"` / `"unavailable"` / `"downloading"`, but the page cannot see the memory budget or the device band that produced the answer. That makes it hard for an application to choose a smaller model, a server fallback or a different experience without guessing.

**Suggestions:**

1. Expose the memory/device band that `availability()` used (or a stable error/reason code) in the availability result or in the diagnostics of the session.
2. Define what `availability()` must answer when the model does not fit the tab: `"unavailable"` (with a reason) rather than a crash; our [ADR 0010](../../adr/0010-da-01-sem-webgpu.md) and [ADR 0016](../../adr/0016-manter-f16-na-r-02.md) document the choice on our side.
3. Specify whether a model may be executed out of core, and what quota/eviction guarantees the browser gives the page for the weights.

We can contribute the measurement harness and the raw results.
