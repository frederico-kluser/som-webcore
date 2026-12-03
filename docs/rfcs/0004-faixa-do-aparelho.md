# RFC-0004 — The device band: each model's memory in the catalog and `memoryBudgetBytes`

- **Status:** accepted on 2026-12-01 by the owner, sole maintainer, who closed the comment period opened in PR #71 (it would run until 2026-12-08) ahead of time to integrate the pending work. No objection had been recorded. With a single maintainer, he decides and records the reason ([governance](../../GOVERNANCE.md)); the decision can be reopened with new evidence.
- **Activity:** `C-08` of the [roadmap](../../ROADMAP.md).
- **Reference implementation:** the same PR. The engine has [`residency.js`](../../packages/engine/src/residency.js). The library has [`band.js`](../../packages/core/src/band.js), [`catalog.js`](../../packages/core/src/catalog.js) and `config.js`. The catalog gains [`catalog.schema.json`](../../models/catalog.schema.json) and [`catalog.json`](../../models/catalog.json). Measurements: [report](../reports/faixa-do-aparelho.md).
- **Decisions API surface:** no new name ([`decisions-api-surface.md`](../spec/decisions-api-surface.md)). What changes is outside it: the catalog schema and the library's `configure()` (RFC-0001, section 2.5). Hence this RFC.

## 1. Motivation

With `preference: "capability"`, the application asks for the strongest model the device can hold (RFC-0001). For that, the library needs to know two things before downloading or loading anything:
- how much each model occupies on the GPU;
- how much this device can hold.

Today it knows neither. On the iPhone, the English Laya (~770 MB on the GPU) would exceed what the tab can hold, and the tab would die without warning ([C-01](../reports/orcamento-memoria.md)). Probing by allocating does not work: on iOS, the probe is what kills the tab. [`A-04`](../reports/recuperacao-de-falhas.md) recovers after the crash; this RFC avoids the crash.

## 2. Proposal

### 2.1 Each model's memory, in the catalog

An **optional** `memory` field per model in the catalog schema, per weights variant. The numbers are bytes, as the engine allocates:

| Field | What it is |
|---|---|
| `weights` | the matrices, the norms and the decision head, without the embedding table |
| `table` | the embedding table (and its scales), on the GPU unless it stays out of it (C-03) |
| `token` | the per-sequence-token arena, with the table on the GPU |
| `row` | per extra token, with the table out of the GPU (the sequence rows) |
| `fixed` | the buffers made once |

```json
"memory": {
  "variants": {
    "original": { "weights": 250323712, "table": 393216000, "token": 35588, "row": 1536, "fixed": 201856 }
  },
  "source": "calculated by packages/engine/src/residency.js …; verified byte by byte in Dawn …"
}
```

The runtime catalog (what the library downloads, `scripts/runtime-catalog.mjs`) carries the `memory` of the served variant, without `variants`. The numbers come from the engine's own plans (`residency()`) and are verified byte by byte against what the encoder allocates: in Dawn, in a test that CI runs, and at the GPU peak measured in the browser.

### 2.2 The device band

The band is what a model can occupy on this device's GPU. It is decided **without allocating anything**:

| Device | Band |
|---|---|
| iPhone and iPad | 400 MiB |
| Android | a quarter of `navigator.deviceMemory` (512 MiB without it) |
| Computer | half of `navigator.deviceMemory` (1.5 GiB without it) |

The justifications, with the evidence labels, are in the [report](../reports/faixa-do-aparelho.md), section 2.

### 2.3 `configure({ memoryBudgetBytes })`

An **optional** key in the library's configuration point (RFC-0001, section 2.5): the GPU bytes a model can occupy. It applies instead of the device band, for the application that knows more (an app installed on a known device, a test). An invalid value is `RangeError`, like the other keys.

```js
configure({ memoryBudgetBytes: 800 * 1024 * 1024 }); // this iPhone holds ~1.7 GiB in the tab (C-01)
```

### 2.4 The behavior

- **The choice** (`preference`) considers only the models that fit the band with a typical decision (512 tokens). The embedding table counts out of the GPU where the browser has OPFS. A model without `memory` in the catalog is not limited by the band.
- **`availability()`** answers for the band's model: `"available"` only with it verified in the local storage; `"unavailable"` if none fits.
- **A sequence** is limited to what the band leaves free. A longer input is `QuotaExceededError`, like an input above the model's limit: the arena never takes the model beyond the band.
- **No model name** appears on the surface. The chosen model and the band appear only in the diagnostics (`band`).

## 3. Examples

The same three models from the catalog, the same application code ([report](../reports/faixa-do-aparelho.md), section 3):

| Device | `preference: "capability"`, in English | `"speed"` |
|---|---|---|
| Computer (Canary, `deviceMemory` 32) | English Laya | TS-Ettin-17M |
| iPhone (emulated profile) | multilingual Laya, up to 4,549 tokens | TS-Ettin-17M |
| Android (emulator, `deviceMemory` 4) | English Laya, up to 5,703 tokens | TS-Ettin-17M |

## 4. Alternatives

- **Probing by allocating.** On iOS, the probe kills the tab, without `GPUOutOfMemoryError` and without `device.lost` ([C-01](../reports/orcamento-memoria.md)). Refused.
- **Measure on the first load and remember.** It also kills the tab the first time. `A-04` already does that as recovery; it does not work as a rule.
- **Compute the memory in the library, from the configuration and the weights header.** That requires downloading the header before choosing. `availability()` does not use the network. Refused.
- **Only the weights file size.** It is off by almost half on the multilingual Laya, whose table (393 MB) stays out of the GPU, and it ignores the arena, which grows with the sequence.
- **A fixed token cap.** The band varies from 400 MiB to several GiB; a fixed cap either wastes the computer or does not protect the iPhone.

## 5. Compatibility and standardization

- **Additive.** Catalogs without `memory` remain valid (`fetch_model.py --check`), and their models are not limited by the band. The application without `configure()` does not change a line.
- **What changes in behavior is the goal:** on a small device, `"capability"` starts choosing a smaller model, instead of one that would bring the tab down.
- **Standardization:** the Decisions API explainer leaves the model choice to the browser. This RFC is how the library makes that choice, with nothing new on the surface.

## 6. Open questions

- **Each iPhone's band.** The 400 MiB apply to any iPhone; the measured device holds ~800 MiB. Measuring more devices waits for the Mac mini lab and the devices, which are not used now.
- **The Android band on a real phone**, to replace the one-quarter-of-RAM hypothesis with a measurement.
- **512 tokens as the typical decision of the choice.** It comes from the parity corpus. A production corpus may ask for another number.
