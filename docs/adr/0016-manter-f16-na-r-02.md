# ADR 0016 — Keep F16: no quantized variant fits the `R-02` budget

- **Date:** 2026-12-01
- **Status:** accepted. It is the technical decision of the `R-02` analysis ([report](../reports/laya-quantizado.md)); the implementation of a future variant remains in activity `A-07` of the [roadmap](../../ROADMAP.md).
- **Relates:** [ADR 0015](0015-sem-modelos-pequenos.md) (no small models: the path to get smaller is to quantize Laya itself), [ADR 0011](0011-regra-maxima-laya-e-lfm3.md) (correctness is not relaxed) and the [methodology, section 6](../METHODOLOGY.md#paridade) (the variant budget).

## Context

With no small model in the catalog ([ADR 0015](0015-sem-modelos-pequenos.md)), the download size became that of Laya itself: **644 MB** in the published F16. Activity `R-02` was to measure the candidate quantized versions and choose, with numbers, the one the device downloads and runs. The budget is that of the [methodology](../METHODOLOGY.md#paridade): **maximum `Δp` ≤ 0.03 and top-1 ≥ 99% with margin over the reference ≥ 0.01**, against the F16 oracle, in the 338 requests of the golden corpus; plus accuracy and ECE on the `C-09` set, download, GPU and p50/p95 where there is measurement.

The seven candidates measured (the methodology and each number are in the [report](../reports/laya-quantizado.md)):

| Candidate | Maximum `Δp` | Top-1 (margin ≥ 0.01) | Download | Fits? |
|---|---|---|---|---|
| `a` published F16 | 2.34e-05 (measurement floor; 0.0 to 1 thread) | 100.0% | 644 MB | base |
| `b` converter's symmetric q8 | 0.0818 | 98.8% | 356 MB | no |
| `d` calibrated 8 bits (GPTQ) | 0.0690 | 99.7% | 356 MB | no |
| `e` mixed (table and attention F16) | 0.0633 | 99.7% | 589 MB | no |
| `f8` embeddings table in 8 bits | 0.0492 | 99.7% | 460 MB | no |
| `f4` embeddings table in 4 bits | 0.4552 | 95.4% | 361 MB | no |
| `ep` matrices in GPTQ, F16 table (extra) | 0.0783 | 99.7% | 541 MB | no |

Candidate (c) of the sheet, Chrome's `laya-ml-wint8`, **could not be measured**: the artifact is not published as a file with SHA-256 (Chrome delivers it through the model *broker*), the backend still failed to create in Beta 159 until CL 8797626 **[REPORTED]** ([research report 3](../../research/03-modelos-maiores-sem-travas-de-memoria.md), second-hand source), and LiteRT's public package (`litert-community/laya-LiteRT`) only publishes fp32 and float16 weights, not int8 **[REPORTED]**, verified on 2026-12-01. The [report](../reports/laya-quantizado.md) records this with sources and the reason.

All the numbers in the table are **[MEASURED]** on this machine on 2026-12-01, in PyTorch CPU simulation; the sizes of (d), (e), (f8), (f4) and (ep) are the exact sum of the format's tensors (the artifacts were not generated) and the GPU peak is the engine plan [HYPOTHESIS], as the report details.

## Decision

1. **The product keeps downloading and running the published F16.** No quantized variant enters the catalog now: all exceed the maximum `Δp` of 0.03, and two also fall below 99% on top-1. The closest one (`f8`) exceeds the allowed maximum by 1.6×.
2. **The budget does not change because of this analysis.** Loosening the criterion (or replacing it with another) is the owner's decision, in an ADR with the evidence; it is not the decision of whoever measured, and the result does not authorize reinterpreting the gate.
3. **Quantization is not closed; it is without a candidate that passes.** `A-07` remains the path to a variant, with this ADR's gate. The analysis writes down where the error lives and what to measure next:
   - **the embeddings table is the largest group** — alone in 8 bits (`f8`) it accounts for a maximum `Δp` of 0.0492, and GPTQ does not quantize it (it is a row lookup, without sum of products); calibrating it is the next attempt;
   - **GPTQ improves the tail, but not enough:** against (b), it takes the maximum from 0.0818 to 0.0690 and top-1 from 98.8% to 99.7%, and is still 2.3× above the budget;
   - **mixed precision needs format support:** (e) and (f4) are not loadable today (the engine requires the same dtype in all encoder matrices and has no I4); if the best split is mixed, `A-07` has to extend the format and measure it in the engine;
   - **measure again in the engine:** `A-07`, with the real artifact, measures `Δp`/top-1 against the same oracle and p50/p95 on the RTX 4070, on the Intel UHD, in the Android emulator and under the iPhone profile, as `C-04` did for the F16. An estimate does not replace a measurement.
4. **Where the chosen artifact is hosted.** The chosen artifact is the already published F16, and it stays **where it is**: the file `multilingual/model.safetensors` of the `convaiinnovations/laya` repository on Hugging Face, at the pinned revision `44240c3b14f06c5559c20adeb61eb6aa89fa2007` (Apache-2.0), served with CORS and `Range` from there, with the project's block manifest at `models/manifests/laya-multilingual/<revision>/original.manifest.json` and the catalog pointing to that file. **No account is created or changed.**
   - If `A-07` delivers a variant that passes the budget, **its hosting is the owner's decision**: the project does not create an account, organization or model repository in his name. Technically, the path is the same one the catalog already uses: a Hugging Face repository (the owner's) with the artifact and the manifest, SHA-256 pinned in `models/catalog.json` and in the block manifest, download served with CORS and `Range`. GitHub Pages does not host 644 MB nor 356 MB (`scripts/runtime-catalog.mjs`); weights never enter git.
5. **The engine keeps 8-bit support, tested.** The converter (`tools/convert/convert.py --variant q8`) and the engine's int8 path stay as they are, covered by the tests; the engine's `SOM_LAYA_VARIANT=q8` test with the real artifact still fails the 8-bit budget, as `C-04` documented — it is the correct picture of the state, not a bug.

## Consequences

- **The first decision remains the heaviest:** every device downloads 644 MB. Download progress (`R-03`, `R-04`) and cross-site shared storage ([ADR 0012](0012-modelo-compartilhado-entre-sites.md)) gain weight, as [ADR 0015](0015-sem-modelos-pequenos.md) already said.
- **The download can drop without touching the budget only where quality allows.** (f8) drops to 460 MB without changing GPU memory (the table already stays outside it, `C-03`), but its maximum is 0.0492 > 0.03: it is not an option today. The same goes for the 4-bit table, which would additionally need I4 in the format.
- **The GPU has slack at 147 MB**, not the download: (b), (d) and (ep) reduce the resident weights from 250 MB to 147 MB. If the gate were only of memory, they would pass; the gate is of correctness, and that is why they do not pass.
- **The decision is reviewed with data**, by a new ADR: when a candidate measures maximum `Δp` ≤ 0.03 and top-1 ≥ 99% (margin over the reference ≥ 0.01) on the whole corpus, or when the owner decides to change the budget with the evidence in hand.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| (b) the converter's current q8 | maximum 0.0818 (2.7× the budget) and top-1 98.8%; it is what `C-04` had already measured as outside |
| (d) GPTQ in the matrices with the table in q8 | maximum 0.0690; the table's error dominates and GPTQ does not touch it |
| (e) mixed precision with table and attention in F16 | maximum 0.0633; only 5 requests above 0.03, but the worst case is the criterion; and the engine format does not accept the mixture |
| (f8) table in 8 bits and the rest F16 | the closest: maximum 0.0492 and p99 0.0304; still 1.6× the budget |
| (f4) table in 4 bits and the rest F16 | maximum 0.4552 and top-1 95.4%; catastrophe; and I4 does not exist in the format |
| (ep) GPTQ matrices and F16 table | maximum 0.0783; it reduces the GPU to 147 MB, not the correctness |
| (c) Chrome's `laya-ml-wint8` | it is not a public artifact with SHA-256; not measured, with sources and reason in the report |
| Change the budget so it fits | it is the owner's decision, not the measurer's; correctness does not relax on its own ([ADR 0011](0011-regra-maxima-laya-e-lfm3.md)) |

## References

- [`R-02` report](../reports/laya-quantizado.md) and raw result in [`bench/results/2026-12-01-laya-r02-quantizacao.json`](../../bench/results/2026-12-01-laya-r02-quantizacao.json).
- [Report on Laya in the browser (`C-04`)](../reports/laya-no-navegador.md): the measured 8 bits outside the budget (section 7) and the sensitivity per tensor group.
- [Methodology: parity and variant budget](../METHODOLOGY.md#paridade) and [evidence labels](../METHODOLOGY.md#rotulos).
- [Weights format specification v1](../spec/weights-format.md) and [`tools/convert/convert.py`](../../tools/convert/convert.py).
- [Chromium decision backend README, revision `a9cb86f`](https://chromium.googlesource.com/chromium/src/+/a9cb86f53b33e9e8e017f71230af03a963ba483f/services/on_device_model/decision/README.md) and [model `litert-community/laya-LiteRT`](https://huggingface.co/litert-community/laya-LiteRT), consulted on 2026-12-01: Chrome's int8 format and the public package without int8.
