# ADR 0013 — The stronger Laya above the band: out-of-core execution (`C-07`)

- **Date:** 2026-12-01
- **Status:** accepted, with [RFC-0005](../rfcs/0005-fora-do-nucleo.md) for what changes in the catalog schema and in the choice
- **Activity:** `C-07` of the [roadmap](../../ROADMAP.md), fixed-deadline investigation; measurements in the [report](../reports/fora-do-nucleo.md).

## Context

[`C-08`](../reports/faixa-do-aparelho.md) gives each device a GPU memory band. On the iPhone, it is 400 MiB. There, English Laya does not fit whole (769 MB with a typical decision), and `"capability"` picked the multilingual one. The [top rule](0011-regra-maxima-laya-e-lfm3.md) says the opposite: run the strongest model, even if slower. "Never discard, downgrade or postpone a stronger model […] for being slower."

`C-07` investigated the path: reading the layers from local storage (OPFS) on every pass, keeping on the GPU only a window of them. The activity's prompt foresaw a target: the mode would enter if p50 stayed up to 10× that of the whole model on the GPU **[TARGET]**. That target is of latency, and the top rule, later than it, says that latency is measured and not a gate.

## What was measured

The engine's out-of-core mode keeps on the GPU a window of one layer (the four matrices, 24.5 MB in English Laya), the head, the norms and the arena. On every pass, before each layer runs, its matrices are read from the stored file and written into the window. Measured on 2026-12-01:
- **The outputs are the same, bit for bit**, as those of the whole model, in Dawn (TS-Ettin, both Laya, windows of 1 and 2 layers) and in the browser (parity 80/80, the same Δp);
- **English Laya's GPU peak drops from 769 MB to 107.6 MB**, within the iPhone's 400 MiB;
- **warm latency** rises 1.5× on the Intel UHD (750 → 1,110 ms) and 10.4× on the RTX 4070 (77 → 802 ms). The RTX computes so fast that reading ~686 MB per sequence dominates.

## Decision

1. **The mode enters, only with `preference: "capability"`.** When the strongest model does not fit whole in the band and fits with a one-layer window, the library picks it and runs it out of core. The weights must also be in OPFS, from where the layers are read.
2. **The criterion is correctness, not latency.** The prompt's 10× target yields to the top rule: latency is measured and published, never a gate. Correctness is the same as the whole model's (identical outputs).
3. **`"auto"` and `"speed"` never go out of core**: they choose only among the models that fit whole.
4. **A one-layer window.** In a single GPU queue, more slots do not speed things up: the copy of one layer and the computation of the previous one already overlap, because the file read continues while the GPU computes.
5. **An old copy in Cache Storage** (from before OPFS, `A-02`) migrates to OPFS on first load, verified block by block, without network. If the migration does not fit, the load fails as out of memory, and the session steps down (`A-04`).

## Alternatives considered

- **Above the band, `availability()` answers `"unavailable"`** (the prompt's other branch). Rejected: it would leave the iPhone without English Laya, against the top rule.
- **A larger band on the iPhone.** Rejected: the tab dies without warning, and the 400 MiB hold for any iPhone ([C-08](../reports/faixa-do-aparelho.md)).
- **Batched decisions:** reading each layer once for all the questions of a decision. It would divide the read cost by the number of questions (2.35 on average in the corpus). It stays for later: it requires an arena per in-flight sequence.
- **8-bit weights out of core:** half the read. It stays with `A-07`; Laya's q8 is still outside the quality budget.

## Consequences

- **On the iPhone**, `"capability"` in English comes to run English Laya, at ~1–2 s per decision estimated from the Intel UHD measurement **[HYPOTHESIS: the iPhone was not measured; the Mac mini and the devices are not used now]**.
- **The catalog** gains `layer` and `layers` in `memory` ([RFC-0005](../rfcs/0005-fora-do-nucleo.md)).
- **Storage** migrates the old copies to OPFS. That also enables the embeddings table outside the GPU (`C-03`) for them.

## How to revert

`fitOf` in [`catalog.js`](../../packages/core/src/catalog.js) goes back to returning `null` above the band, and the mode stays in the engine unused. No file format changes.
