# The model above the band: out-of-core execution (`C-07`)

Activity `C-07` of the [roadmap](../../ROADMAP.md), a fixed-deadline investigation: a model larger than the device band, with the layers read from local storage at each decision. **Done.** The mode gives the same outputs as the whole model and fits the iPhone's band. The decision is in [ADR 0013](../adr/0013-c07-fora-do-nucleo.md), and what changes in the catalog and in the choice, in [RFC-0005](../rfcs/0005-fora-do-nucleo.md). Measured on 2026-12-01 on this machine ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Labels as in the [methodology](../METHODOLOGY.md#rotulos).

## 1. How it works

- **The engine** ([`encoder.js`](../../packages/engine/src/webgpu/encoder.js), options `layerSource` and `layerSlots`) keeps on the GPU a window of layers, instead of all of them. Each slot has the four matrices of a layer (and the scales of the 8-bit ones), aligned to 256 B. The head, the norms and the arena stay as before.
- **At each pass**, before each layer runs, its matrices are read from the stored file and written to the slot. Then that layer's steps go in their own submission. The GPU queue keeps the order: a slot is only rewritten after the work that read it. While the GPU computes a layer, the worker already reads the next one from the file.
- **The bytes come from OPFS** ([A-02](armazenamento-local.md)), through the same reader as the out-of-GPU embedding table ([C-03](laya-no-navegador.md)), with *sync access handles* in the worker. On load, all the weights go through the block-by-block check, as always. The pass reads are not checked again; the file is the same one that was checked, in the origin's own storage.
- **An old copy in Cache Storage** (from before OPFS) migrates to OPFS on the first load, checked block by block, without network ([`opfs-store.js`](../../packages/core/src/opfs-store.js), `migrate`). It is needed because Cache Storage does not read at arbitrary positions. Without it, the first measurement on the RTX failed: the profile had the model from before OPFS.
- **The choice** ([`catalog.js`](../../packages/core/src/catalog.js), `fitOf`): with `"capability"`, a model that does not fit entirely in the band (C-08) and fits with one slot runs out of core. `"auto"` and `"speed"` never.

**What the GPU keeps** (computed by [`residency()`](../../packages/engine/src/residency.js), with `layer` and `layers`; checked in Dawn and in the browser):

| Model | One layer | Whole, at 512 tokens (table out of the GPU) | Out of core, one slot |
|---|---|---|---|
| Laya in English (28 layers) | 24.5 MB | 769.4 MB | **107.6 MB** |
| Laya multilingual (22 layers) | 10.0 MB | 269.5 MB | 59.0 MB |
| TS-Ettin-17M (7 layers) | 1.1 MB | 28.0 MB | 21.3 MB |

## 2. The outputs are the same

**In Dawn** **[MEASURED]** ([`stream.webgpu.js`](../../packages/engine/test/stream.webgpu.js)): the TS-Ettin-17M (`q8f16`, with 8-bit matrices and scales) and the two Laya, with windows of 1 and 2 slots. The outputs were **identical, bit for bit**, to those of the whole model. The GPU bytes are those of `residency()`, and each layer is read once per sequence. CI runs the TS-Ettin.

**In the browser** **[MEASURED]**: the out-of-core parity is the same as the whole model's, 80/80, with the same maximum Δp, on each device of section 3.

## 3. Latency and memory

The English Laya, the 34 responses and 50 warm decisions of the English corpus. Whole, with the device band; out of core, with the band forced to 400 MiB (`?band=400`, the iPhone's):

| Where | Whole: p50 / GPU peak | Out of core: p50 / GPU peak | Out-of-core p50 ÷ whole | Parity | Results |
|---|---|---|---|---|---|
| Canary 160, Intel UHD | 750 ms / 769.4 MB | **1,110 ms / 107.6 MB** | 1.5× | 80/80, Δp ≤ 2.7e-6 in both | [whole](../../bench/results/2026-12-01-c07-inteiro-canary-intel.json), [out of core](../../bench/results/2026-12-01-c07-fora-do-nucleo-canary-intel.json) |
| Chrome 158 stable, RTX 4070 | 77 ms / 769.4 MB | **802 ms / 107.6 MB** | 10.4× | 80/80, Δp ≤ 2.4e-6 in both | [whole](../../bench/results/2026-12-01-c07-inteiro-stable-rtx4070.json), [out of core](../../bench/results/2026-12-01-c07-fora-do-nucleo-stable-rtx4070.json) |
| Chromium 160, Android emulator | 85 ms / 769.4 MB | **32.8 s / 107.6 MB** | ~385× | 80/80, Δp ≤ 4.2e-6 in both | [whole](../../bench/results/2026-12-01-c07-inteiro-emulador-chromium160.json), [out of core](../../bench/results/2026-12-01-c07-fora-do-nucleo-emulador-chromium160.json) |

- **Reading costs the same on any GPU; computing does not.** An English decision makes on average 2.35 questions, and each question is a sequence that reads the 28 layers: ~1.6 GB per decision. On the Intel UHD, computing is slow (750 ms), and reading almost disappears behind it. On the RTX, computing takes 77 ms, and reading (~2.2 GB/s) dominates **[HYPOTHESIS: the throughput comes from the difference of the medians and the average of questions]**.
- **The emulator reads its disk at ~50 MB/s** (the ~1.6 GB per decision in 32.8 s). There, reading dominates everything. A real phone reads its *flash* memory much faster. The emulator's number only shows that the mode works there **[HYPOTHESIS about phones: not measured]**. Out of core, it made 10 warm decisions; whole, 50.
- **The prompt's target** was p50 up to 10× the whole model's **[TARGET]**. On the Intel UHD, it stayed at 1.5×; on the RTX, at 10.4×. By the top rule, latency is measured, not a gate ([ADR 0011](../adr/0011-regra-maxima-laya-e-lfm3.md)): ADR 0013's criterion is correctness.

## 4. Under the emulated iPhone profile

In Canary (Intel UHD), with the harness emulating the iPhone's identity (`profile=iphone`: the iPhone Safari's *user agent*, no `deviceMemory`, with a touch screen). **Nothing was forced** **[MEASURED]**:
- the library's `ios` rule gave the 400 MiB band;
- `"capability"` in English chose the English Laya by itself, out of core, with sequences up to 5,830 tokens;
- GPU peak of 107.6 MB, within the profile's 1.74 GB;
- parity 80/80, Δp ≤ 2.7e-6;
- warm p50 of 1.17 s.

Result: [`…-c07-fora-do-nucleo-perfil-iphone-canary`](../../bench/results/2026-12-01-c07-fora-do-nucleo-perfil-iphone-canary.json). Before `C-07`, the same profile chose the multilingual Laya ([C-08](faixa-do-aparelho.md)).

## 5. What is left for later

- **The real iPhone:** the latency, and whether the OPFS read there keeps up. The Mac mini and the devices are not used now.
- **Batched decisions:** read each layer once for all the questions of the decision. It would divide the reading by 2.35 in the English corpus.
- **8-bit weights** out of core (half the reading), with the `A-07`.
