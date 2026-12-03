# Laya quantization — the `R-02` analysis

The tools behind the analysis of which version of the **multilingual Laya** the device downloads and runs: the comparison
of quantized variants against the F16 oracle, on the golden corpus (338 requests) and on the evaluation
sets — `C-09` in pt-BR (`tools/eval-ptbr/`) and the English one of `R-08` (`tools/eval-en/`). The report
is [`docs/reports/laya-quantizado.md`](../../docs/reports/laya-quantizado.md) and the decision, an ADR in
[`docs/adr/`](../../docs/adr/). The raw results are in [`bench/results/`](../../bench/results/),
in JSON.

Here no weight is written to disk and the oracle (`tools/reference/`) is not touched: the F16 is loaded from
the cache, each tensor is quantized and de-rounded to F32, and the same graph and the same framing
as the oracle are run. **Candidate (a)** is the proof of the measurement path: at 1 thread it reproduces the oracle bit
by bit, and at 8 threads the floor sits at ~1e-6 — four orders of magnitude below the variant budget
(`Δp ≤ 0.03` and top-1 ≥ 99% with a margin ≥ 0.01, [methodology](../../docs/METHODOLOGY.md#paridade)).

## How to run

```bash
# the whole corpus, all candidates (needs the Laya weights in the cache: tools/fetch_model.py)
.venv/Scripts/python.exe -I tools/quant/simulate.py

# a quick look (not a measurement: only the first N requests, without C-09 or validations)
.venv/Scripts/python.exe -I tools/quant/simulate.py --limit 12 --candidates a,b

# only the engine's GPU plan, over the cache headers
node tools/quant/residency.mjs --config <cache>/.../multilingual/encoder/config.json \
  a=<cache>/.../multilingual/model.safetensors b=<cache>/derived/.../q8.safetensors
```

The result goes to `bench/results/<data>-laya-r02-quantizacao.json`: per candidate, the quantization
policy, the download size, the GPU plan, `Δp` (median, p99, maximum), top-1 with the reference
margin ≥ 0.01, accuracy and ECE on the two sets (pt-BR and English), the budget decision and the
request by request.
The GPU plan calls `packages/engine/src/residency.js` on the artifact header — the same calculation as
`models/catalog.json`, which the test `packages/engine/test/residency.webgpu.js` checks byte by byte against what
the encoder allocates in Dawn.

## The candidates

| id | embedding table | attention | MLP | what it is |
|---|---|---|---|---|
| `a` | F16 | F16 | F16 | the published file |
| `b` | q8 block 32 | q8 block 32 | q8 block 32 | the `tools/convert/convert.py` grid |
| `d` | q8 block 32 | GPTQ 32 | GPTQ 32 | calibrated 8 bits, own calibration data |
| `e` | F16 | F16 | q8 block 32 | mixed precision |
| `f8` | q8 block 32 | F16 | F16 | the table out of the GPU (C-03), 8 bits |
| `f4` | q4 block 32 | F16 | F16 | the table out of the GPU, 4 bits |
| `ep` | F16 | GPTQ 32 | GPTQ 32 | extra variant: less download and the format the engine already accepts |

## The calibration

`calibration.json` is the GPTQ calibration set: 16 requests written for this analysis, in
Portuguese and English, in the `laya` Chrome backend's own framing. It is **separate from the evaluation
sets**: neither the golden corpus (`tests/fixtures/corpus/corpus.json`), nor `C-09`
(`tools/eval-ptbr/`), nor the English one (`tools/eval-en/`) appear in it, and `tests/tools/test_quant.py` checks
that no text repeats.
`simulate.py` collects the Gram `Σ x·xᵀ` that each encoder matrix receives, in the F16 model, over that set,
and GPTQ uses it to compensate for the rounding error in the following columns.

## What the analysis does not measure

- **Browser latency** (p50/p95): the new candidates have no artifact or engine path yet — that
  is `A-07`, which delivers the variant and measures. The report says, per candidate, what is measured and what is
  an estimate.
- **Chrome's internal artifact** (`laya-ml-wint8`): it is not published as a file with SHA-256; the report
  records what Chromium documents as [REPORTED], with a source, and why it was not measured.

## Tests

```bash
python3 -m unittest tests.tools.test_quant -v
```

numpy only: the 8-bit grid equal to the converter's, the 4-bit one, GPTQ (identity and error compensation) and
the separation of the calibration set from the two evaluation sets. The rest of the analysis needs the
real weights and runs by hand.
