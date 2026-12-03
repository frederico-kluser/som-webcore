# The quantized Laya (`R-02`)

Activity `R-02` of the [roadmap](../../ROADMAP.md): **which version of the multilingual Laya the device downloads and runs**. [ADR 0015](../adr/0015-sem-modelos-pequenos.md) removed the small model from the catalog and left a way out for the download size: quantizing the Laya itself. This analysis measures the candidates against the F16 oracle, on the golden corpus and on the `C-09` set, and the decision is in [ADR 0016](../adr/0016-manter-f16-na-r-02.md).

**One-line result:** no candidate fits the variant budget of the [methodology](../METHODOLOGY.md#paridade) (`Δp ≤ 0.03` and top-1 ≥ 99% with a margin ≥ 0.01). The closest is the embeddings table in 8 bits with the rest in F16 (`f8`: maximum 0.049), followed by mixed precision (`e`: 0.063); GPTQ improves the maximum and the top-1, but not enough. **The decision keeps F16** and the budget does not change — changing it is the owner's decision, not the agent's.

Labels as in the [methodology](../METHODOLOGY.md#rotulos). Everything here was **[MEASURED]** on this machine on 2026-12-01, in a PyTorch CPU simulation (not browser latency), except what carries another label. Raw data: [`bench/results/2026-12-01-laya-r02-quantizacao.json`](../../bench/results/2026-12-01-laya-r02-quantizacao.json). Tools: [`tools/quant/`](../../tools/quant/).

## 1. The question, the budget and what counts as "fits"

The budget of a quantized variant ([methodology, section 6](../METHODOLOGY.md#paridade)) is:

- **`Δp ≤ 0.03`**, where `Δp` is the largest absolute probability difference per option in a request, against the F16 oracle; the budget number is the **maximum** over the 338 requests of the corpus;
- **top-1 ≥ 99%** on the requests where the oracle's margin is ≥ 0.01 (the "reference margin"); on near-ties the top-1 is not a criterion.

The 338 requests are the valid ones of the golden corpus (`tests/fixtures/corpus/corpus.json`: 344 in the file, 338 with `apiValid`), the same ones as the oracle [`tests/fixtures/laya-multilingual/reference.json`](../../tests/fixtures/laya-multilingual/reference.json). The top-1 is counted over the **326** requests with reference margin ≥ 0.01 (12 near-ties leave the denominator; the reference has 12 `nearTies` in the fixtures manifest). All 338 enter the `Δp`.

`C-09` is the set of 311 decisions in Portuguese ([`tools/eval-ptbr/`](../../tools/eval-ptbr/)); accuracy and ECE are those of the evaluation itself. **The `C-09` numbers are provisional:** the ground truth has not yet been reviewed by the owner (0 items `revisado`, 0 `ambiguo` in the result), as the [`C-09` report](avaliacao-ptbr.md) says. An accuracy tie within the confidence interval is not a gain.

## 2. How each number was obtained

**The measurement path is the oracle's.** The script [`tools/quant/simulate.py`](../../tools/quant/simulate.py) loads the published F16 (revision and SHA-256 verified by the catalog), applies the candidate quantization to the tensors, de-rounds them to F32 and runs the **same graph and the same framing** as [`tools/reference/laya.py`](../../tools/reference/laya.py): the encoder from `config.json`, the head and the scorer from the weights, the same sequence `[CLS] <type> question: … [MASK] <option>…`, the published temperature from `rl_agent_config.json` (1.0 in the three types) and the oracle's softmax. It is the same simulation that `C-04` used to locate the error per tensor group ([Laya report](laya-no-navegador.md), section 7).

**Four proofs that the path is right [MEASURED]:**

| Proof | Result | What it is for |
|---|---|---|
| Candidate (a) at **1 thread**, 338 requests | maximum `Δp` **0.0** (bit for bit) | the F16 simulation is the oracle itself; it is the proof of the path |
| Candidate (a) at **8 threads**, 338 requests | maximum `Δp` **2.34e-05** | measurement floor of the machine (multithread arithmetic); 4 orders of magnitude below the budget |
| Candidate (b) against the **engine** measurement with the q8 artifact (Dawn, RTX 4070, `C-04`) | maximum **0.0818396** simulated × **0.0818332** measured; difference per request ≤ **6.6e-06** | the `q8` simulation reproduces the real engine |
| F16 simulated against the recorded `C-09` evaluation | accuracy **0.652733** and ECE **0.151960** identical to the recorded ones | the `C-09` path is the same |

The reference probabilities in the engine's JSON are identical, byte for byte, to those of the fixture (difference 0.0): the two `C-04` files speak of the same oracle.

**Download size** = sum of the tensor sizes of the artifact the converter would write (`tools/convert/convert.py`: int8 in blocks of 32, F16 scales, vectors in F32, head as published). For (a) and (b) the file exists and the number is that of the file [MEASURED]; for the others the artifact has not been generated yet, and the number is the exact sum the format would give [HYPOTHESIS, premise: same shapes and dtypes].

**GPU peak** = engine plan, `packages/engine/src/residency.js` with the `laya` head, over the header the artifact would have. The same plan reproduces **byte for byte** what the engine allocates: the 250,323,712 B of weights and 393,216,000 B of table match `models/catalog.json`, and the 355,816,192 B of q8 match the `weightBytesOnGpu` measured in the engine. The embeddings table stays **outside the GPU** in the large models ([`C-03`](laya-no-navegador.md#8-the-embedding-table-out-of-the-gpu-c-03)), so the column compares the **resident weights without the table**; for F16 the measured live sum was 269,533,056 B. For (e) and (f4) the engine plan does not accept the format (mixed dtypes per matrix and I4), and the number is an estimate from the sum of the tensors [HYPOTHESIS].

**Latency** p50/p95 only appears where it was actually measured: the engine (Dawn in Node) with F16 and with q8, on the 338 requests, on this machine; the numbers come from [`…paridade-dawn-rtx-4070`](../../bench/results/2026-12-01-laya-multilingue-paridade-dawn-rtx-4070.json) and [`…multilingue-q8-paridade-dawn-rtx-4070`](../../bench/results/2026-12-01-laya-multilingue-q8-paridade-dawn-rtx-4070.json), recomputed per request. The new variants have no artifact and no path in the engine: **not measured**, and it is `A-07` that measures after implementing them.

**Environment [MEASURED]:** Acer Predator PHN16-72, Intel Core i9-14900HX (24 cores, 32 threads), Windows 11 26200, Python 3.12.10, PyTorch 2.15.0+cpu (8 threads), transformers 5.24.0, numpy 2.5.5, for a total of 1,261 s of simulation. Machine GPUs: NVIDIA RTX 4070 Laptop and Intel UHD (it is on them that `C-04` measured the engine latency).

## 3. The candidates

| id | Embeddings table | Attention (`Wqkv`, `Wo`) | MLP (`Wi`, `Wo`) | What it is |
|---|---|---|---|---|
| `a` | F16 | F16 | F16 | the published file, without quantization |
| `b` | q8 block 32 | q8 block 32 | q8 block 32 | the grid of `tools/convert/convert.py`, the same as the q8 artifact |
| `d` | q8 block 32 | GPTQ 32 | GPTQ 32 | 8 bits calibrated, with the calibration data of section 4 |
| `e` | F16 | F16 | q8 block 32 | mixed precision: the groups that `C-04` showed to be sensitive in F16 |
| `f8` | q8 block 32 | F16 | F16 | only the table in 8 bits on the host; the rest F16 |
| `f4` | q4 block 32 | F16 | F16 | only the table in 4 bits on the host; the rest F16 |
| `ep` | F16 | GPTQ 32 | GPTQ 32 | **extra:** calibrated matrices and F16 table, the variant the engine format already accepts |

The brief's candidate (c) — the `laya-ml-wint8` that Chrome uses — has no public file and is in section 6.

## 4. The calibration: our own data, separate from the evaluation set

GPTQ needs the activations the matrices receive in order to know where rounding is expensive. The calibration texts **cannot come from the corpus or from `C-09`**: the variant would memorize the answers that measure it. The set is [`tools/quant/calibration.json`](../../tools/quant/calibration.json): **16 requests and 2,142 tokens**, written for this analysis, in Portuguese and English, in the framing of the `laya` backend (three question types, options from 2 to 6, inputs from 30 to 120 words, including one in Japanese). The separation is checked in CI: [`tests/tools/test_quant.py`](../../tests/tools/test_quant.py) fails if an input or a question from the calibration equals one from the corpus or from `C-09`.

**The method [MEASURED, with written premises]:** for each encoder matrix `Σ x·xᵀ` is accumulated in the **F16** model over that set; GPTQ (Frantar et al., 2022) uses the inverse of that Gram to compensate, column by column, the rounding error in the following columns. The scales are **static**, taken from the original weight and rounded to F16 as the format writes, so that the variant could be read by the engine **without changing the format** (symmetric 8 bits, block of 32). Two premises: the calibration activations of each layer come from the F16 model (without feeding the model back with the already quantized layers), and the set has 2,142 tokens, of which the `damp` of 0.01 covers the missing correlation. GPTQ **does not apply to the embeddings table** (one lookup per row, without a sum of products): in (d) it stays on the grid of (b), and it is candidate (f) that measures the table alone.

## 5. Results

### 5.1 Quality against the F16 oracle and `C-09` — all [MEASURED]

| Candidate | `Δp` median | `Δp` p99 | `Δp` maximum | Top-1 (margin ≥ 0.01) | Requests above 0.03 | `C-09` accuracy | `C-09` ECE | Fits? |
|---|---|---|---|---|---|---|---|---|
| `a` F16 | 4.5e-09 | 3.7e-06 | 2.34e-05 | **326/326 (100.0%)** | 0 | 65.3% | 0.152 | base |
| `b` q8 of the converter | 0.0047 | 0.0580 | **0.0818** | 322/326 (98.8%) | 21 | 65.9% | 0.151 | no |
| `d` GPTQ | 0.0046 | 0.0599 | **0.0690** | 325/326 (99.7%) | 21 | 66.2% | 0.141 | no |
| `e` mixed | 0.0023 | 0.0310 | **0.0633** | 325/326 (99.7%) | 5 | 65.9% | 0.149 | no |
| `f8` 8-bit table | 0.0012 | 0.0304 | **0.0492** | 325/326 (99.7%) | 4 | 65.0% | 0.155 | no |
| `f4` 4-bit table | 0.0145 | 0.3277 | **0.4552** | 311/326 (95.4%) | 119 | 64.3% | 0.158 | no |
| `ep` GPTQ matrices | 0.0048 | 0.0500 | **0.0783** | 325/326 (99.7%) | 19 | 66.6% | 0.143 | no |

How to read the table:

- **`a` is the base and the measurement floor.** The maximum `Δp` of 2.34e-05 is not from the model (at 1 thread it is 0.0): it is PyTorch's multithread arithmetic. No conclusion of this analysis uses differences smaller than that.
- **The criterion that fails everyone is the maximum `Δp`.** Four candidates (`d`, `e`, `f8`, `ep`) already meet top-1 ≥ 99%; all exceed 0.03 at the maximum, and (b) and (f4) also fall below 99% in top-1. The top-1 barely moves because option swaps are rare; what changes are the probabilities in the already correct decisions — and the budget measures the probability, not just the label.
- **The maximum `Δp` is a rank, not an average.** The worst requests are **not** near-ties: the reference margins in them range from 0.14 to 0.53. In (b) there are 21 requests above 0.03, all outside the 12 near-ties; in (f8), 4. That is why the high top-1 of (d), (e), (f8) and (ep) does not compensate for the maximum.
- **The p99 depends on the quantile method.** With linear interpolation, the p99 of (b) is 0.0580; with the nearest rank it is **0.0604**, which is the 0.060 of the `C-04` report. Both are right; the difference is the convention. The maximum of (b) matches the engine's to 6.6e-06 (section 2), so the simulation is not underestimating.
- **GPTQ improves the tail, not enough.** (d) against (b): maximum 0.0818 → **0.0690** (−16%), top-1 98.8% → **99.7%**, but the p99 stays at 0.0599. The remaining error is dominated by the embeddings table — which in (d) is the same grid as (b) — and GPTQ does not act on it. (d) and (ep) quantize **the same matrices** (same Gram, same result): the difference between the two is only the table, and the maximum of (ep) (0.0783) being larger than that of (d) (0.0690) shows that the errors do not add up monotonically at the maximum rank — they are different requests that become the worst case.
- **Where each group weighs.** The embeddings table alone in 8 bits (`f8`) reaches 0.0492 and is the closest candidate; only the matrices (`ep`, GPTQ) reach 0.0783; only the MLP (`e`, with table and attention in F16) reaches 0.0633. Quantized attention is what separates (ep) from (e): 0.0783 against 0.0633, with the same MLP — both above the budget.
- **`C-09`:** the accuracy ranges from 64.3% to 66.6% and the ECE from 0.141 to 0.158 (published temperatures). With 311 items and an unreviewed ground truth, these differences are noise: no candidate gains or loses accuracy demonstrably. The ECE is also not comparable to the 0.064 of `C-09` with adjusted temperatures (which is another measurement); the column serves to show that quantization did not visibly break the calibration.
- **Candidate (a) reproduces exactly the recorded `C-09` evaluation** (65.2733% and ECE 0.151960), which validates the path again.

### 5.2 Size, GPU and latency

| Candidate | Download | GPU: weights without the table (C-03) | GPU: weights + table | measured p50 / p95 (RTX 4070, Dawn) | Source of the numbers |
|---|---|---|---|---|---|
| `a` F16 | **643,835,514 B (644 MB)** [MEASURED] | 250,323,712 B (250 MB), **269,533,056 B live** [MEASURED] | 643,539,712 B [MEASURED in the engine] | **13.5 / 24.6 ms** [MEASURED] | catalog file; `C-03`; `C-04` |
| `b` q8 | **356,235,928 B (356 MB)** [MEASURED] | 146,920,192 B (147 MB) [HYPOTHESIS = validated plan] | **355,816,192 B** [MEASURED in the engine] | **10.1 / 24.5 ms** [MEASURED] | q8 artifact; engine |
| `d` GPTQ | 356,235,928 B (356 MB) [HYPOTHESIS: same shape as b] | 146,920,192 B (147 MB) [HYPOTHESIS = validated plan] | 355,816,192 B [HYPOTHESIS: same header as b] | same as (b), same format [HYPOTHESIS] | format and plan |
| `e` mixed | 589,189,144 B (589 MB) [HYPOTHESIS: sum of the tensors] | ~195,973,144 B (~196 MB) [HYPOTHESIS] | — | **not measured** | sum of the tensors |
| `f8` q8 table | 459,612,184 B (460 MB) [HYPOTHESIS: sum of the tensors] | 250,323,712 B (250 MB), same as F16 [HYPOTHESIS = plan] | 459,219,712 B [HYPOTHESIS = plan] | **not measured** | engine plan |
| `f4` q4 table | 361,308,184 B (361 MB) [HYPOTHESIS: sum of the tensors] | ~250,716,184 B (~251 MB) [HYPOTHESIS] | — | **not measured** | sum of the tensors |
| `ep` GPTQ matrices | 540,528,664 B (541 MB) [HYPOTHESIS: sum of the tensors] | 146,920,192 B (147 MB) [HYPOTHESIS = validated plan] | 540,136,192 B [HYPOTHESIS = plan] | **not measured** | engine plan |

What these numbers mean:

- **Download.** (b) and (d) have the same size because they have the same shape (int8 + scales); only the values change — and GPTQ does not change the size. (f8) removes 184 MB from F16 just with the table in 8 bits; (f4) would remove 283 MB, but the engine format has no I4 (that would be `A-07`'s work) and the quality does not fit. (e) and (ep) **spend more** than (b) because they keep the table in F16 (393.2 MB): mixed precision that keeps the table saves GPU, not download. Download by itself decides nothing; the quality budget decides.
- **GPU.** `Δp` and GPU move separately: (f8) does not change GPU memory (the table already stays outside it, `C-03`) and only changes the download; (b), (d) and (ep) drop the resident weights from 250 MB to 147 MB; (e) stays at ~196 MB. (b)/(d)/(ep) fit the engine's current format; (e) would require accepting different dtypes per matrix (today the engine requires the same dtype for all matrices) and (f4) would require a 4-bit dtype — both would be `A-07`'s.
- **Latency.** Only (a) and (b) have an engine measurement (the same 338 requests, `C-04`): q8 is ~25% faster at p50 on the RTX 4070 and equal at p95, which is consistent with the 8-bit GEMM and the same number of passes. For (d) the p50/p95 should be the same as (b)'s (same format and same kernel), but that is **[HYPOTHESIS]**, not a measurement. For (e), (f8), (f4) and (ep) it **was not measured**: there is no artifact and no engine path for those variants yet; measuring a guess would not go into the table. `A-07`, which implements the artifact, then measures on the RTX 4070, on the Intel UHD, in the Android emulator and under the iPhone profile, as `C-04` did for F16.

### 5.3 The budget arithmetic

| Candidate | maximum `Δp` (budget ≤ 0.03) | Top-1 on the clear ones (budget ≥ 99%) | Verdict |
|---|---|---|---|
| `a` F16 | 2.34e-05 (measurement floor) | 100.0% | base |
| `b` | 0.0818 — 2.7× above | 98.8% — below | **does not fit** |
| `d` | 0.0690 — 2.3× above | 99.7% — meets | **does not fit** |
| `e` | 0.0633 — 2.1× above | 99.7% — meets | **does not fit** |
| `f8` | 0.0492 — 1.6× above | 99.7% — meets | **does not fit** |
| `f4` | 0.4552 — 15× above | 95.4% — below | **does not fit** |
| `ep` | 0.0783 — 2.6× above | 99.7% — meets | **does not fit** |

**No candidate fits.** The closest (f8) still exceeds 1.6× the allowed maximum; and its top-1 (99.7%) meets the other criterion. It is not "almost": the budget is about the worst case of 338 requests, and `C-04` had already shown that the 8-bit noise per weight accumulates over 22 layers and exceeds 0.03 in the sensitive inputs, with the median at 0.003–0.004 — this analysis reconfirms the `C-04` number (0.0818 against 0.082) and shows how much calibration and mixed precision recover: **not enough**.

## 6. Candidate (c): Chrome's `laya-ml-wint8` **[REPORTED]**

The brief asks to measure the `laya-ml-wint8` that Chrome uses, with the official LiteRT interpreter, as a reference for what Google accepts. **It was not measured, and the reason is not Windows:**

1. **The artifact is not a public file with a SHA-256.** Chrome delivers it through the browser's model *broker*, not through a versioned address that one could pin and verify as the project does with the weights. The Chromium decision backend README (revision `a9cb86f`) describes the format: **"Weights are quantized to int8"**, `seq_N` signatures from 8 to 8192 tokens, tokenizer and temperatures embedded in the `.tflite` ([decision backend README](https://chromium.googlesource.com/chromium/src/+/a9cb86f53b33e9e8e017f71230af03a963ba483f/services/on_device_model/decision/README.md), consulted on 2026-12-01). The name `laya-ml-wint8` is that of the backend in Beta 159, which still **failed to create** until CL 8797626 ([research report 3](../../research/03-modelos-maiores-sem-travas-de-memoria.md), second-hand source, CL 8600368).
2. **The nearest public package does not have int8.** The official repository [`litert-community/laya-LiteRT`](https://huggingface.co/litert-community/laya-LiteRT) publishes the same checkpoints in **fp32** and in **float16 weights** (`wfp16`), not in int8; the Hugging Face API file tree on 2026-12-01 lists 7 `.tflite` files and no int8 file ([model API](https://huggingface.co/api/models/litert-community/laya-LiteRT/tree/main?recursive=true)). The multilingual one is `laya_ml_s256_wfp16.tflite` with **644,077,360 B (644 MB)** — the same size as our F16 —, and the model card reports parity over 201 rows against the publisher's fp32: maximum `Δp` ≤ **1.5e-03** for the fp16 weight files and ≤ **3e-05** for the fp32 ones, identical label in all **[REPORTED]**.
3. **Running the public file would measure something else.** `wfp16` is a rewritten LiteRT graph (fixed windows, exact Erf, embeddings table inside the graph), with **f16** weights, not Chrome's int8 artifact; a number from it would not answer candidate (c). Windows, by the way, has an official LiteRT wheel: `ai-edge-litert` 2.2.0 publishes a `cp312-win_amd64` *wheel* ([PyPI](https://pypi.org/project/ai-edge-litert/2.2.0/), consulted on 2026-12-01) — the limitation is the artifact, not the system.

**Consequence for `R-02`:** the Chrome reference does not enter the table as a measured number. What is known about its format **[REPORTED]** is that it is int8 in LiteRT/XNNPACK on the CPU, with weights mapped in memory and temperatures embedded — which is compatible with the conclusion of this analysis: Chrome accepts 8 bits because it **calibrates and measures on its own device**, and even so does not publish the artifact's Δp against the F16 oracle. For the project, the criterion remains the [methodology](../METHODOLOGY.md#paridade)'s, not Google's.

## 7. The decision: keep F16

[ADR 0016](../adr/0016-manter-f16-na-r-02.md) keeps the published F16. In summary:

- **None of the six candidates in the brief (and the extra variant) fits the budget.** The criterion that fails them all is the maximum `Δp`; the top-1 already meets it in four of them.
- **The budget does not change** because of this analysis: changing it is the owner's decision, with the evidence in hand, and not the agent's ([methodology](../METHODOLOGY.md#paridade)).
- **Quantization is not closed; it is without a candidate that passes the gate.** The lowest-cost path for `A-07` is: (i) calibrate **the embeddings table** — in (f8), it alone accounts for 0.0492, and it is the group GPTQ does not touch; (ii) if mixed precision is the way out, the engine format needs to accept different dtypes per matrix (today it does not); (iii) measure the candidates again on the RTX 4070, on the Intel UHD, in the emulator and under the iPhone profile, with the real artifact, as `C-04` did.
- **The chosen artifact (F16) stays where it is:** in the `convaiinnovations/laya` repository on Hugging Face, pinned revision `44240c3b14f06c5559c20adeb61eb6aa89fa2007`, with the project's block manifest in `models/manifests/laya-multilingual/`. The download is measured and served with CORS and `Range` from there; GitHub Pages does not host 644 MB. The ADR details the hosting of a future variant.

## 8. Honest limitations

- **Provisional `C-09`:** 311 decisions with an unreviewed ground truth (`revisado: 0`). The candidates' accuracy and ECE are not conclusive; only the reviewed `C-09` and `R-08` (English) will allow a quality claim.
- **Simulation, not GPU:** the probabilities come from the F16 path with the de-rounded weights, as in `C-04`; the real engine with int8 GEMM may differ. For (b) the measured difference was ≤ 6.6e-06 per request, which gives confidence in the method, but (e) and (f4) have no engine path to check.
- **Simplified GPTQ:** calibration activations from the F16 model (without layer-by-layer feedback) and static scales; a set of 2,142 tokens. A larger or sequential calibration may lower the error, but what is missing is ~2.5× in (b)'s maximum and the dominant error is from the table, which GPTQ does not quantize. Saying so is different from promising that it will work.
- **Size and GPU of the unmeasured variants:** (d), (e), (f8), (f4) and (ep) were not serialized; the download is the exact sum of the format's tensors and the GPU is the validated engine plan (or an estimate, when the plan rejects the format). `A-07` generates the artifact and measures the file and the allocation for real.
- **Latency:** p50/p95 measured only for (a) and (b), in Dawn in Node on this machine — not in Chrome, nor in the Android emulator, nor on the iPhone. For the new variants: **not measured**, because there is no artifact and no engine path. It is the `C-10` table that will consolidate this after `A-07`.
- **Mixed precision (e) and (f4) are not implementable today without changing the format:** the engine requires the same dtype in all encoder matrices and has no I4; the table accepts F16 and int8. The report says this in every row where it appears, so as not to sell it as "ready".

## 9. Files

| What | Where |
|---|---|
| Raw result (per candidate, per request, validations, GPU plan) | [`bench/results/2026-12-01-laya-r02-quantizacao.json`](../../bench/results/2026-12-01-laya-r02-quantizacao.json) |
| Simulation and measurement | [`tools/quant/simulate.py`](../../tools/quant/simulate.py) |
| Quantizations (q8, q4, GPTQ) | [`tools/quant/quantize.py`](../../tools/quant/quantize.py) |
| GPU plan from the engine | [`tools/quant/residency.mjs`](../../tools/quant/residency.mjs) |
| Calibration set (separate from the corpus and from `C-09`) | [`tools/quant/calibration.json`](../../tools/quant/calibration.json) |
| Tests of the quantization and of the calibration separation | [`tests/tools/test_quant.py`](../../tests/tools/test_quant.py) |
| Tools, usage and the candidates | [`tools/quant/README.md`](../../tools/quant/README.md) |
| Decision | [ADR 0016](../adr/0016-manter-f16-na-r-02.md) |
| `C-04` measurements that this analysis reconfirms and cites | [Laya report, sections 7 and 8](laya-no-navegador.md); [`…q8-paridade-dawn-rtx-4070`](../../bench/results/2026-12-01-laya-multilingue-q8-paridade-dawn-rtx-4070.json); [`…c03-multilingue-canary-intel`](../../bench/results/2026-12-01-c03-multilingue-canary-intel.json) |
