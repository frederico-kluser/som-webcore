# The device band and the model through `preference` (`C-08`)

Activity `C-08` of the [roadmap](../../ROADMAP.md): the same application code uses the larger model just by changing `preference`, within the device's memory band. **Done**, with [RFC-0004](../rfcs/0004-faixa-do-aparelho.md) for what changes in the catalog schema and in `configure()`. With `"capability"`, the library chooses the largest Laya that fits the band; with `"speed"`, the smallest. Measured on 2026-12-01 on this machine, on Chrome Canary 160, under the emulated iPhone profile and on the emulator's Chromium 160 ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Labels as in the [methodology](../METHODOLOGY.md#rotulos).

## 1. What each model occupies on the GPU

[`residency()`](../../packages/engine/src/residency.js) computes, without a GPU, what the engine will allocate for a model. The plans are the engine's own (`planWeights`, `planLayaHead`), applied to the configuration and the header of the weights file:
- the matrices, the norms and the decision head;
- the embedding table;
- the per-token sequence arena;
- the fixed buffers.

The numbers are in the [catalog](../../models/catalog.json) (`memory`, per weights variant) and pass into the run catalog.

| Model | Weights without the table | Table | Arena per token | With the table out of the GPU (C-03), at 512 tokens |
|---|---|---|---|---|
| TS-Ettin-17M (`q8f16`) | 7.8 MB | 13.7 MB (stays on the GPU: less than 64 MiB) | 11,012 B | 28.0 MB |
| Laya multilingual | 250.3 MB | 393.2 MB | 35,588 B (+ 1,536 B of the row) | **269.5 MB** |
| Laya in English | 739.1 MB | 103.2 MB | 56,580 B (+ 2,048 B of the row) | **769.4 MB** |

**Verified byte by byte** **[MEASURED]**:
- in Dawn ([`residency.webgpu.js`](../../packages/engine/test/residency.webgpu.js)): the weights and the table, the arena at the capacity it grew to and each live byte, for the three models. The test also checks that the catalog carries those numbers, and the CI `webgpu` job runs it with the TS-Ettin;
- in the browser: the GPU peak of each run below is exactly the predicted one (769,373,568 B for the English Laya, in Canary and in the emulator; 269,533,056 B for the multilingual one; 28,006,544 B for the TS-Ettin).

## 2. The band

The band is what a model can occupy on this device's GPU ([`band.js`](../../packages/core/src/band.js)). It is decided without allocating anything: iOS kills the tab that probes memory, without warning ([C-01](orcamento-memoria.md)).

| Device | Band | Where it comes from |
|---|---|---|
| iPhone and iPad | **400 MiB** | The iPhone measured in `C-01` dies at ~1.7–2.0 GiB, adding GPU, `ArrayBuffer` and Wasm. Half of that (~800 MiB) is that device's band. The browser does not say which iPhone it is nor how much RAM it has, and the older iPhones with WebGPU have half the RAM. 400 MiB fits in any of them: it is the roadmap's starting band **[HYPOTHESIS, to be measured on more devices]** |
| Android | a quarter of `navigator.deviceMemory` (512 MiB when the browser does not say) | the GPU shares the RAM with the system and the other apps **[HYPOTHESIS: not measured on a phone]** |
| Computer | half of `navigator.deviceMemory` (1.5 GiB when the browser does not say: Safari and Firefox) | 1.5 GiB is the floor measured on the Mac mini (`C-01`) **[HYPOTHESIS for dedicated GPUs]** |
| Any | `configure({ memoryBudgetBytes })` | the application that knows more says so |

In the choice (`pickTier`, [`catalog.js`](../../packages/core/src/catalog.js)), a model enters if it occupies up to the band with a typical decision (512 tokens). The embedding table counts out of the GPU where the browser has OPFS (C-03).

**It never goes past the band.** The engine limits a sequence to what the band leaves of room (`bandTokens`), and the arena does not grow beyond that. A longer input is a `QuotaExceededError`, like an input above the model's limit.

**When the band errs**, [`A-04`](recuperacao-de-falhas.md) applies: loading out of memory, or the tab that dies while loading, goes down one step, on this page or the next.

**Diagnostics:** `band` (`bytes`, `rule` and the token limit of each loaded band) in the engine's diagnostics.

## 3. The same code, only the `preference`

| Where | `preference` | Band | Chosen | Limit of one sequence | GPU peak | Parity | Result |
|---|---|---|---|---|---|---|---|
| Canary 160, Intel UHD | `"capability"` | 16 GiB (`deviceMemory` 32) | **Laya in English** | 8,192 tokens (the model's) | 769.4 MB | 80/80, Δp ≤ 2.7e-6 | [`…-c08-capacidade-canary`](../../bench/results/2026-12-01-c08-capacidade-canary.json) |
| Canary, emulated iPhone profile | `"capability"` | 400 MiB (`ios`) | **Laya multilingual** | 4,549 tokens | 269.5 MB, within the profile's 1.74 GB | 80/80, Δp ≤ 7.1e-6 | [`…-c08-capacidade-perfil-iphone-canary`](../../bench/results/2026-12-01-c08-capacidade-perfil-iphone-canary.json) |
| Chromium 160, Android emulator | `"capability"` | 1 GiB (`deviceMemory` 4) | **Laya in English** | 5,703 tokens | 769.4 MB | 80/80, Δp ≤ 4.2e-6 | [`…-c08-capacidade-emulador-chromium160`](../../bench/results/2026-12-01-c08-capacidade-emulador-chromium160.json) |
| Canary 160 | `"speed"` | 16 GiB | TS-Ettin-17M | 8,192 tokens | 28.0 MB | Δp ≤ 0.005 (variant budget: 0.03) | [`…-c08-velocidade-canary`](../../bench/results/2026-12-01-c08-velocidade-canary.json) |

- **All runs in English.** In Portuguese, `"capability"` and `"speed"` give the multilingual Laya: it is the only one that covers the language.
- **`availability()`** answers for the band's model: `"available"` when it is in OPFS (the first three runs), `"downloadable"` when it is not (the TS-Ettin, which the profile did not have; the run asked for the gesture and downloaded).
- **Under the iPhone profile**, the harness also emulates the device identity: the iPhone Safari's *user agent*, no `deviceMemory` and a touch screen. It is the library's own `ios` rule that chooses the band.
- **No model name on the surface:** the application sees only the `preference` and the availability; the chosen model appears only in the diagnostics.

## 4. What is left for later

- **The band of each iPhone.** The 400 MiB are for any iPhone; the measured device holds ~800 MiB. Measuring more devices (the laboratory, `memoria` profile) waits for the Mac mini and the devices, which are not used now.
- **The Android band on a real phone**, to replace the hypothesis of a quarter of the RAM with a measurement.
- **The `"speed"` latency target.** Today `"speed"` is the smallest model in the band. With Laya only, “the smallest that meets the target” is the same, and latency is measured, not a gate ([ADR 0011](../adr/0011-regra-maxima-laya-e-lfm3.md)).
