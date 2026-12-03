# Laya in the browser (`C-04`)

> **Note of 2026-12-01.** The English Laya left the catalog: the project uses only the multilingual one, in all languages ([ADR 0014](../adr/0014-so-o-laya-multilingue.md)). Its measurements stay here as a record.

Activity `C-04` of the [roadmap](../../ROADMAP.md#trilha-c), under the owner's top rule ([ADR 0011](../adr/0011-regra-maxima-laya-e-lfm3.md)): **Laya runs in the browser**, through this project's engine on WebGPU and through the library, with the same surface as Chrome's Decisions API, and answers like its reference. Measured on 2026-12-01 on this machine ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Labels as in the [methodology](../METHODOLOGY.md#rotulos).

## 1. The model and the reference

- **The model:** `convaiinnovations/laya` at revision `44240c3` (2026-11-30), Apache-2.0: a ModernBERT-large encoder (28 layers, H = 1,024), the question-type embedding added to all positions, a two-layer transformer head (16 heads, ReLU, 4,096 feed-forward) and a scorer over the `[MASK]` marker of each option. That is 421M parameters and 842,609,210 B in F16, pinned by SHA-256 in the [catalog](../../models/catalog.json) **[MEASURED]**.
- **The framing is Chrome's**, because Chromium adopted Laya as the `laya` backend of the Decisions API (CLs 8600368 and 8797626) **[REPORTED: `laya_query_adapter.cc` and `ai_laya_decision_model.cc` on `main`, read on 2026-12-01]**: `[CLS] <type> question: <prompt> [SEP] [MASK] <option 0> … [SEP] <input> [SEP]`; booleans as `[true, false]` with Laya's trained descriptions; options of up to 48 tokens; prefix budget of `max_seq_len − 8`; one temperature per question type (the ones in `rl_agent_config.json`). Laya's own code adjusts the temperature of choice questions by the number of options; Chrome does not, and the library follows Chrome.
- **The oracle** ([`tools/reference/laya.py`](../../tools/reference/laya.py)): the network rebuilt in PyTorch FP32 from the revision's files — `rl_common.py` read as a specification, never imported —, with that framing, over the 338 valid requests of the `P-04` golden corpus (19 to 1,043 tokens, English and Portuguese). The answers stayed in `tests/fixtures/laya-en/` (removed with [ADR 0014](../adr/0014-so-o-laya-multilingue.md)).
- **What Chrome does differently and the library does not copy:** Chrome runs Laya repackaged into TFLite with int8 weights, on the CPU and only on the computer, and truncates the input that does not fit; the library uses the published F16 weights, on the GPU, and refuses the input that does not fit (`QuotaExceededError`), as it does with any model.

## 2. What changed in the engine and in the library

- **Large weights within WebGPU's default limits** (128 MiB per binding, 256 MiB per buffer): the layer matrices (686 MB) and the head matrices go into several buffers, each whole matrix in one of them; the norms and the head vectors, F16 in the file, reach the GPU as F32; the few tensors outside the file's 4-byte grid (Laya ends with a 2-byte bias) are assembled on the host before uploading.
- **Laya's head runs on the GPU**, after the encoder: the final norm over all rows, the type embedding, the two layers (LayerNorm with bias, attention, ReLU) and the scorer (LayerNorm, GELU) over the marker rows; only the K logits go back to JavaScript. The kernels gained bias, ReLU and GELU in the GEMM epilogue and option rows.
- **The token cap comes from the device's limits:** with the default limits, Laya's largest activation (2 × 2,624 floats per token) limits a sequence to **6,393 tokens**; Chrome accepts up to 8,192. Above that, `QuotaExceededError`.
- **The library** reads the `laya` format in the runtime catalog (with `rl_agent_config.json`), and `preference: "capability"` picks Laya. On the site, the weights come from Hugging Face itself, at the pinned revision (CORS and `Range`), and only the block manifest is from this project ([`models/manifests/`](../../models/manifests/)).
- **Large files in parts:** Chromium on Android refuses a Cache Storage entry the size of Laya (section 4); the library stores files above 128 MiB in parts, each one downloaded with a byte-range request, and an interrupted download continues from the parts it already has.

## 3. Parity with the oracle

| Where | Requests | Max Δp | top-1 (margin ≥ 0.01) | Δ `expectedScore` | Evidence |
|---|---:|---:|---:|---:|---|
| Dawn in Node, RTX 4070 | 338 | 2.04e-5 | 327/327 | 2.03e-5 | [`…-paridade-dawn-rtx-4070`](../../bench/results/2026-12-01-laya-paridade-dawn-rtx-4070.json) |
| Dawn in Node, Intel UHD | 338 | 1.47e-5 | 327/327 | 1.89e-5 | [`…-paridade-dawn-intel-uhd`](../../bench/results/2026-12-01-laya-paridade-dawn-intel-uhd.json) |
| Chrome Canary 160, Intel UHD, through the `DecisionModel` | 156 questions | 1.47e-5 | 151/151 | — | [`…-laya-canary-intel-uhd`](../../bench/results/2026-12-01-laya-canary-intel-uhd.json) |
| Chrome Canary 160, RTX 4070, through the `DecisionModel` | 156 questions | 7.69e-6 | 151/151 | — | [`…-laya-canary-rtx-4070`](../../bench/results/2026-12-01-laya-canary-rtx-4070.json) |

The token ids of all requests are identical to the oracle's (`laya.webgpu.js`) **[MEASURED]**. The tolerance of the `G1` FP16 variants is Δp ≤ 1e-3: Laya stays two orders of magnitude below. In CI, without the 842 MB, a tiny Laya with the same file layout checks the head on the GPU against an f64 reference: max |Δ logit| of 2.8e-7, with one and with six matrix buffers (`laya-tiny.webgpu.js`).

## 4. Latency and memory

Under the top rule, latency is measured and published, with 1 s as a reference line, never as a gate ([ADR 0011](../adr/0011-regra-maxima-laya-e-lfm3.md)).

**Per question, in the engine** (Dawn in Node, one sequence at a time, read included) **[MEASURED]**:

| Tokens | RTX 4070: p50 / max. | Intel UHD: p50 / max. |
|---|---:|---:|
| up to 64 | 74 ms / 246 ms | 204 ms / 468 ms |
| 65 to 128 | 74 ms / 266 ms | 364 ms / 624 ms |
| 129 to 256 | 107 ms / 280 ms | 570 ms / 884 ms |
| 257 to 512 | 150 ms / 277 ms | 1.21 s / 1.54 s |
| 513 to 1,043 | 230 ms / 594 ms | 2.93 s / 3.60 s |

**Per decision, in the browser** (`decide()` of 2 to 4 questions, in the library's worker) **[MEASURED]**:

| Where | Visit | First load | Warm `decide()`: p50 / p95 / max. | Worst frame | Long tasks |
|---|---|---|---|---:|---:|
| Canary 160, Intel UHD | first: 842 MB from the local server to Cache Storage | 11.6 s to the first decision | 746 ms / 2.26 s / 4.49 s | 4.6 ms | 0 |
| Canary 160, RTX 4070 | second: weights already saved | 2.0 s on the first `create()` | 77 ms / 156 ms / 217 ms | 16.9 ms | 0 |

**Through the demo site**, as a visitor: `?modelo=laya` in a new Canary profile (Intel UHD), with the files coming from Hugging Face itself at the pinned revision — CORS, byte ranges and parts —, the first decision came 94 s after the click (842 MB download included) and the following ones, of 3 questions, in ~750 ms each **[MEASURED: [`…-laya-demo-huggingface-canary-intel`](../../bench/results/2026-12-01-laya-demo-huggingface-canary-intel.json)]**. The site's default model remains TS-Ettin; the demo's zero-network test passed (0 requests in the decisions).

**Memory** **[MEASURED]**: 871 MB live on the GPU after `create()` (842 MB of weights) and 900 MB after the warm decisions, because the arena grows with the longest input; JS heap below 4 MB; peak of 1,740 MiB of shared GPU memory in Chrome's GPU process, on the Intel UHD (Windows per-process GPU memory counter).

**Reading:** on a dedicated GPU, Laya decides well below 1 s at any corpus size. On a weak integrated GPU, inputs above ~256 tokens go over 1 s — which the top rule accepts to validate the idea; speeding up the GEMM on those GPUs is follow-up work, not a condition.

## 5. Android (emulator)

**The first download failed**, and the cause was found and fixed **[MEASURED: [`…-laya-emulador-chromium160`](../../bench/results/2026-12-01-laya-emulador-chromium160.json)]**: in Chromium 160 of the emulator, with 8.6 GB of free quota, the `Cache.put()` of the 842 MB of weights failed with "network error". The network was healthy (the same file arrived whole in 24 s, at 35 MB/s); what fails is the size of an entry: synthetic bodies of 100 and 300 MB go in, and of 500, 700 and 900 MB do not. Hence the storage in 128 MiB parts (section 2).

**With the parts, Laya runs on Android** **[MEASURED: [`…-laya-emulador-chromium160-partes`](../../bench/results/2026-12-01-laya-emulador-chromium160-partes.json)]** — Chromium 160.0.8195 in the emulator, WebGPU over Vulkan on the computer's GPU, through the library, in a worker:

| Measurement | Value |
|---|---|
| first `create()`: 842 MB in 7 parts through `adb reverse`, write and load on the GPU | 40.5 s (first decision at 43.1 s) |
| warm `decide()` (2 to 4 questions): p50 / p95 / max. | 77 ms / 136 ms / 217 ms |
| parity with the oracle | 156 questions, max Δp 1.37e-5, top-1 156/156 |
| consecutive sessions (each one reloads the model from storage) | 3 out of 3, ~11.5 s each |
| worst frame / long tasks | 33.4 ms / 0 |
| live GPU / Chrome PSS (browser, renderer, GPU) | 871 to 900 MB / 157, 154 and 87 MiB |

The GPU is the computer's RTX 4070, as seen by the emulator: this proves it works in Chrome for Android (the same browser, the same storage and memory rules), it is **not** a phone's latency ([EMULADOR.md](../../bench/spike-mobile/EMULADOR.md)).

**Under the emulated iPhone profile** (`profile=iphone`, [ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)): the page applies the caps measured on the owner's iPhone before the engine — the 1,664 MiB GPU cap per tab and the Wasm memory slots — and fails the run that goes past them. It is the computer's Chrome with the iPhone rules, not an iPhone measurement. Both Laya fit **[MEASURED]**:

| Model, in Canary 160 with the Intel UHD | GPU peak / cap | Parity with the oracle | Warm `decide()`: p50 / p95 | First decision | Result |
|---|---|---|---|---|---|
| English Laya (whole corpus) | 900 MB / 1,745 MB | 156 questions, Δp ≤ 1.47e-5, top-1 156/156 | 733 ms / 3.19 s | 9.3 s (842 MB from the local server) | [`…-laya-perfil-iphone-canary-intel-uhd`](../../bench/results/2026-12-01-laya-perfil-iphone-canary-intel-uhd.json) |
| Multilingual Laya (schemas in Portuguese) | 662 MB / 1,745 MB | 76 questions, Δp ≤ 1.10e-5, top-1 76/76 | 264 ms / 783 ms | 6.6 s (644 MB) | [`…-multilingue-perfil-iphone-canary-intel-uhd`](../../bench/results/2026-12-01-laya-multilingue-perfil-iphone-canary-intel-uhd.json) |

No shared Wasm memory was created (the engine does not use Wasm), consecutive sessions without failure and no long tasks. The GPU margin left (~840 MB with the English one) is what the iPhone would leave for the page, if the measured cap holds on the real device **[HYPOTHESIS]**.

## 6. The multilingual Laya

The `laya-multilingual` (`multilingual/` folder of the same revision) is an mmBERT-base with the same head: H = 768, 22 layers, 12 heads, 256k vocabulary, 100+ languages, 322M parameters and 643,835,514 B in F16 **[MEASURED]**. It shipped without calibration (temperature 1.0 in all three types); the model card warns that it is overconfident, with an average ECE of 0.314 as published **[REPORTED]**. The same oracle, with `--model laya-multilingual`, generated the answers for the 338 requests ([`tests/fixtures/laya-multilingual/`](../../tests/fixtures/laya-multilingual/)).

**What the engine needed:** the embedding table is 393 MB in F16 and goes into 3 buffers of whole rows (87,381 rows each, at the 128 MiB limit), and the kernel picks the buffer by row; and the LayerNorm kernels now accept H/4 = 192, which is not a power of two (the extra threads hold zeros). The token cap is the model's, 8,192.

**The library chooses by language:** `laya-multilingual` declares `mul` (several languages) in the catalog, and the model chosen for a `create()` covers all languages of `expectedInputs`: a request in Portuguese goes to the multilingual one, even without `preference`; one in English with `preference: "capability"` goes to the English Laya. Measuring this in Canary found a bug, already fixed: the language check read the catalog before it arrived and refused a first request in Portuguese.

| Where | Parity with the oracle | Time | Evidence |
|---|---|---|
| Dawn in Node, RTX 4070 (338 req.) | Δp ≤ 1.73e-5; top-1 326/326 | per question: p50 13.5 ms, p95 24.7 ms | [`…-multilingue-paridade-dawn-rtx-4070`](../../bench/results/2026-12-01-laya-multilingue-paridade-dawn-rtx-4070.json) |
| Dawn in Node, Intel UHD (338 req.) | Δp ≤ 1.10e-5; top-1 326/326 | per question: p50 131 ms, p95 751 ms | [`…-multilingue-paridade-dawn-intel-uhd`](../../bench/results/2026-12-01-laya-multilingue-paridade-dawn-intel-uhd.json) |
| Chrome Canary 160, Intel UHD: the schemas in Portuguese, through the library | 76 questions, Δp ≤ 1.10e-5, top-1 76/76 | warm `decide()`: p50 266 ms, p95 791 ms; first `create()` in 3.7 s (644 MB from the local server) | [`…-multilingue-canary-intel-uhd`](../../bench/results/2026-12-01-laya-multilingue-canary-intel-uhd.json) |
| Chrome Canary 160, Intel UHD: whole corpus, English and Portuguese | the English schemas went to the English Laya (80 questions, Δp ≤ 2.7e-6) and the Portuguese ones asked for the multilingual | — | [`…-roteamento-por-idioma-canary-intel-uhd`](../../bench/results/2026-12-01-laya-roteamento-por-idioma-canary-intel-uhd.json) |

| Chromium 160 in the Android emulator (computer's GPU, through Vulkan): the schemas in Portuguese | 76 questions, Δp ≤ 1.18e-5, top-1 76/76 | warm `decide()`: p50 31 ms, p95 51 ms; first decision at 28 s (644 MB in parts through `adb reverse`); 662 MB live on the GPU; Chrome PSS (browser, renderer, GPU) up to 158, 467 and 87 MiB | [`…-multilingue-emulador-chromium160`](../../bench/results/2026-12-01-laya-multilingue-emulador-chromium160.json) |

**[MEASURED]** in all rows. In the second-to-last one, the Portuguese schemas stopped at `NotAllowedError`, as they should: the second model was not yet on the device, and each download asks for a user gesture, as in Chrome; the harness gives only one gesture per run (which is why the previous row runs only the Portuguese schemas). No long tasks on the page; 662 MB live on the GPU with the multilingual one.

## 7. 8-bit weights: measured and out of budget

`C-04` called for Laya in 8 bits on the GPU, within the budget of a quantized variant (Δp ≤ 0.03 and top-1 ≥ 99% on the corpus, [methodology](../METHODOLOGY.md#paridade)). The engine and the converter gained the format: [`tools/convert/convert.py`](../../tools/convert/convert.py) `--model laya-en --variant q8` writes the embedding table and the layer matrices in int8, symmetric, with one F16 scale per block of 32 values of each row; the decision head stays as published. The engine reads the int8 in the GEMM (four per word, with `extractBits`, times the block scale), and the 8-bit table also in parts (the multilingual one is 197 MB). In CI, a tiny model with everything in 8 bits checks the GPU against the CPU reference with the same weights (error ≤ 2.7e-6). **Against the oracle, the result does not fit the budget** **[MEASURED]**:

| Model | q8 file (original) | On the GPU | Median / p99 / max Δp | Top-1 (with margin ≥ 0.01) | Per question, RTX 4070 (F16) | Result |
|---|---|---|---|---|---|---|
| English Laya | 472,745,392 B (842,609,210) | 472 MB | 0.0043 / 0.048 / **0.243** | 98.2% (325/327) | p50 23 ms (76 ms) | [`…-laya-q8-paridade-dawn-rtx-4070`](../../bench/results/2026-12-01-laya-q8-paridade-dawn-rtx-4070.json) |
| Multilingual Laya | 356,235,928 B (643,835,514) | 356 MB | 0.0047 / 0.060 / **0.082** | 98.5% (322/326) | p50 10 ms (13.5 ms) | [`…-multilingue-q8-paridade-dawn-rtx-4070`](../../bench/results/2026-12-01-laya-multilingue-q8-paridade-dawn-rtx-4070.json) |

**Where the error is.** To find out whether some tensor group concentrated the error, each group was rounded to the 8-bit grid and stored back in F16, so that the engine's F16 path runs unchanged (the "everything" case reproduces the real q8: 0.2455 against 0.243). In the English Laya, over the 338 requests **[MEASURED]**:

| In 8 bits | Δp p99 | Max Δp | Above 0.03 | Top-1 |
|---|---|---|---|---|
| only the embedding table | 0.034 | 0.202 | 6 | 98.8% |
| only the attention (Wqkv, Wo) | 0.035 | 0.062 | 4 | 98.8% |
| only the MLP (Wi, Wo) | 0.023 | 0.082 | 2 | 98.5% |
| everything, blocks of 32 / 16 / 8 | 0.048 / 0.053 / 0.037 | 0.246 / 0.063 / 0.075 | 10 / 10 / 7 | 98.5% / 97.6% / 99.4% |
| attention and MLP, embeddings in F16, blocks of 32 / 16 | 0.038 / 0.038 | 0.057 / 0.042 | 7 / 6 | 98.5% / 98.2% |

No group alone fits the budget, and smaller blocks help little: the 8-bit noise per weight, summed over 28 layers, goes above 0.03 on a handful of sensitive inputs — the median stays at 0.003 to 0.004. **That is why the library keeps offering only the published file (F16).** Correctness is not loosened ([ADR 0011](../adr/0011-regra-maxima-laya-e-lfm3.md)): an 8-bit Laya only goes in with a quantization that compensates the error with calibration data, in the style of GPTQ or AWQ (`A-07`), and measured against the same oracle. 8-bit support stays in the engine and in the converter, tested. `SOM_LAYA_VARIANT=q8` runs [the parity test](../../packages/engine/test/laya.webgpu.js) with the artifact and the 8-bit budget, and today it fails, as the numbers above say.

## 8. The embedding table out of the GPU (`C-03`)

With the weights in OPFS ([`A-02`](armazenamento-local.md)), the embedding table of a large model no longer goes up to the GPU. Before each sequence runs, the engine receives only the rows of its tokens, read from the saved file, and the embedding kernel reads them in order ([`encoder.js`](../../packages/engine/src/webgpu/encoder.js), `embeddingRows` option). In a worker, the read uses one *sync access handle* per file part: 500 rows of 1.5 kB in ~1.4 ms in Chrome, against ~200 ms with Blob slices. A cache of 4,096 rows makes the questions of one decision, which repeat the input, read each row once. The rule is to keep tables of 64 MiB or more out of the GPU, that is, both Laya. TS-Ettin's 11 MB table stays on the GPU, where reading row by row would cost more than it saves. The table bytes are still checked by the manifest during loading. Without OPFS, the table goes to the GPU as before.

| Measurement | Before | With the table out of the GPU | Result |
|---|---|---|---|
| Multilingual Laya, GPU peak (Canary 160, Intel UHD) | 662 MB | **269.5 MB** | [`…-c03-multilingue-canary-intel`](../../bench/results/2026-12-01-c03-multilingue-canary-intel.json) |
| Multilingual Laya, under the emulated iPhone profile | 662 of 1,745 MB | **269.5 of 1,745 MB** | [`…-c03-multilingue-perfil-iphone-canary-intel`](../../bench/results/2026-12-01-c03-multilingue-perfil-iphone-canary-intel.json) |
| English Laya, GPU peak (Canary 160, Intel UHD) | 900 MB | **799 MB** | [`…-c03-laya-canary-intel`](../../bench/results/2026-12-01-c03-laya-canary-intel.json) |
| Parity | Δp ≤ 1.47e-5 (English), 1.10e-5 (multilingual) | the same, top-1 156/156 and 76/76 | the same files |
| Warm `decide()`, p50 (multilingual / English) | 264 / 746 ms | 269 / 798 ms | the same files |

**[MEASURED]** in all rows. In CI, a tiny model, with the F16 table and with the 8-bit one, checks that the values come out identical, bit by bit, to those of the table on the GPU, and that GPU memory drops by exactly the size of the table.

**Binding limits and long inputs** **[MEASURED]**:
- With all adapter limits (`SOM_WEBGPU_LIMITS=max`, RTX 4070), the parity of the 338 requests is the same as with the default 128 MiB limit: Δp 2.04e-5 and 1.73e-5 ([`…-c03-paridade-limites-max-rtx-4070-laya-en`](../../bench/results/2026-12-01-c03-paridade-limites-max-rtx-4070-laya-en.json), [`…-laya-multilingual`](../../bench/results/2026-12-01-c03-paridade-limites-max-rtx-4070-laya-multilingual.json)).
- With those limits, the English Laya's cap rises from 6,393 to the model's 8,192 tokens.
- An input of 8,192 tokens runs in 2.2 s (English) and 1.4 s (multilingual) on the RTX, without a dense mask: the window is computed in the kernel, and the arena stays at 464 and 292 MB.

## 9. What is missing

- **On a real iPhone**: under the emulated profile both fit (section 5); proof on the device is left to the real-device lab. The Portuguese evaluation of `C-09`, when the revised ground truth exists.
- **8 bits within the budget**, with calibrated quantization (`A-07`; section 7).
- **Faster GEMM on integrated GPUs**, for long inputs below 1 s.
- **Production storage** (`A-02`, OPFS) and **shared across sites** (`A-11`, [ADR 0012](../adr/0012-modelo-compartilhado-entre-sites.md)): the first site that downloads the 842 MB serves the others.
