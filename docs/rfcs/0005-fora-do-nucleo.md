# RFC-0005 — The model above the band: the layers in the catalog and the out-of-core choice

- **Status:** accepted on 2026-12-01 by the owner, sole maintainer, who closed the comment period opened in PR #76 (it would run until 2026-12-08) ahead of time to integrate the pending work. No objection had been recorded. With a single maintainer, he decides and records the reason ([governance](../../GOVERNANCE.md)); the decision can be reopened with new evidence.
- **Activity:** `C-07` of the [roadmap](../../ROADMAP.md). The decision is in [ADR 0013](../adr/0013-c07-fora-do-nucleo.md), and the measurements in the [report](../reports/fora-do-nucleo.md).
- **Depends on [RFC-0004](0004-faixa-do-aparelho.md)** (the device band and the `memory` field), accepted on the same day.
- **Decisions API surface:** no new name. What changes is outside it: the catalog schema and the `"capability"` choice.

## 1. Motivation

With RFC-0004, a model that does not fit entirely in the device band is not chosen. On the iPhone (400 MiB), this leaves the English Laya out, and the [top rule](../adr/0011-regra-maxima-laya-e-lfm3.md) says to run the strongest model, even if slower. `C-07` showed a way: the out-of-core model, one layer at a time, read from the local storage. It gives the same outputs, with 107.6 MB of GPU instead of 769 MB. To choose this way, the library needs to know how much a layer occupies.

## 2. Proposal

### 2.1 The catalog

Two **optional** fields in the `memory` variant (RFC-0004), with the same origin rules as the others:

| Field | What it is |
|---|---|
| `layer` | the bytes of one layer's matrices (and of the scales of the 8-bit ones), as one window slot holds them |
| `layers` | how many layers |

```json
"original": { "weights": 739088640, "table": 103153664, "token": 56580, "row": 2048, "fixed": 267392, "layer": 24510464, "layers": 28 }
```

`weights` contains `layers` layers. Out of core, the GPU keeps only the window: `weights − (layers − 1) × layer`, with one layer in the window.

### 2.2 The choice

- With `preference: "capability"`, a model that does not fit entirely in the band (with a typical decision, 512 tokens) enters the choice if it fits with a one-layer window and the weights are in OPFS. The library loads it out of core.
- `"auto"` and `"speed"` remain with only the models that fit entirely.
- The token limit of a sequence comes from the band minus what the window occupies (as in RFC-0004).
- A model without `layer` in the catalog does not go out of core.

### 2.3 The behavior

- **The outputs are the same** as the whole model, bit by bit: the same kernels and the same weights, in per-layer submissions.
- **Latency goes up:** on each sequence, the layers are read again. In the measurements, it was 1.5× on the Intel UHD and 10.4× on the RTX 4070. By the top rule, it is measured, not a gate.
- **No network in the decision:** the layers come from OPFS.

## 3. Alternatives

Those of [ADR 0013](../adr/0013-c07-fora-do-nucleo.md): `"unavailable"` above the band, a larger band on the iPhone, batched decisions (for later), 8-bit weights (`A-07`).

## 4. Compatibility and standardization

- **Additive.** Catalogs without `layer` remain valid, and their models do not go out of core. The application code does not change.
- **What changes in behavior is the goal:** on a small device, `"capability"` starts choosing the strongest, slower model, instead of a smaller one.
- **Standardization:** the explainer leaves the choice to the browser. This RFC is how the library makes it.

## 5. Open questions

- **Latency on a real iPhone.** It waits for the device; the Mac mini is not used now.
- **Batched decisions**, to read each layer once per decision instead of once per question.
