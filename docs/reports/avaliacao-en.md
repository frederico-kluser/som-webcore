# The multilingual Laya's decisions in English (`R-08`)

Activity `R-08` of the [roadmap](../../ROADMAP.md): the quality of the multilingual Laya's decisions in English, on a set with ground truth, and the temperatures that calibrate the model in that language. **In progress:** the set and the evaluation are ready, and the ground truth awaits the owner's review. Until then, every number here is **[MEASURED, provisional: ground truth not reviewed]**. Measured on 2026-12-01 on this machine. Labels as in the [methodology](../METHODOLOGY.md#rotulos).

**The candidate.** By the [top rule](../adr/0011-regra-maxima-laya-e-lfm3.md), only Laya, and in every language only the multilingual one ([ADR 0014](../adr/0014-so-o-laya-multilingue.md)). The English Laya left the catalog and is not measured here: its answers on the Portuguese set are recorded as evidence of the [`C-09` evaluation](avaliacao-ptbr.md).

## 1. The set

[`tools/eval-en/`](../../tools/eval-en/):
- **311 typed decisions**, written for this project (Apache-2.0 license, declared in the header of [`questions.json`](../../tools/eval-en/questions.json) and of each topic file):
  - 105 `boolean`;
  - 131 `choice`, from 4 to 8 options;
  - 75 `score`, of 5 levels.
- **Four topics:** customer service (75), health (78), commerce (65) and informal messages, with slang and abbreviations (93).
- **The same topics and the same item counts per question as `C-09`**, so that the two languages are comparable in design. The texts are written directly in English, they are not a translation of the Portuguese set: no third-party text entered, and there is no public-domain corpus.
- **The ground truths** were written together with the texts, before the model ran, and were not changed after seeing its answers.
- **The review** is the owner's, without looking at the model's answers (the [README](../../tools/eval-en/README.md) says how). An ambiguous item leaves the measurement without leaving the file.
- **In CI**, [`tests/tools/test_eval_en.py`](../../tests/tools/test_eval_en.py) checks the set, the declared license and the recorded numbers against it.

## 2. The model and the measurement

The model of the pinned revision (`laya-multilingual`, revision `44240c3`), framed as Chrome's `laya` backend, by the reference implementation (PyTorch, CPU, FP32). The weights are verified by SHA-256 against the catalog (`9d628fd9…`). The 311 decisions took 31.1 s. No input went over the token limit (the largest has 99 tokens, against the model's 8,192). Result: [`results/laya-multilingual.json`](../../tools/eval-en/results/laya-multilingual.json), with the answers for each item; the dated raw results, with the environment declared, in [`bench/results/2026-12-01-avaliacao-en.json`](../../bench/results/2026-12-01-avaliacao-en.json).

The measurement is `C-09`'s, now in a single implementation for the two languages ([`tools/eval/core.py`](../../tools/eval/core.py), extracted in this activity): accuracy, ECE over 10 confidence bins, NLL and Brier with the published temperatures; temperatures fitted by (type, number of options) in 5-fold cross-validation, so as not to measure on what was fitted; 95% CI by *bootstrap* (1,000 resamples). The pt-BR `evaluate.py` stays the same and returns the same recorded numbers from `C-09`.

## 3. The English numbers

The model is overconfident with the published temperatures, which are 1 in all three types: the mean confidence is 0.790 for 64.0% accuracy. One temperature per (type, number of options) lowers the ECE to 0.053, measured in cross-validation; the accuracy does not change, because the temperature does not swap the most likely option.

| | Accuracy | ECE | NLL | Mean confidence |
|---|---|---|---|---|
| **Everything** (311), published temperatures | **64.0%** (95% CI: 58.8–69.5%) | 0.156 (95% CI: 0.129–0.219) | 1.097 | 0.790 |
| Everything, fitted temperatures (5-fold cross-validation) | 64.0% | **0.053** (95% CI: 0.044–0.114) | 0.890 | 0.639 |

| | n | Accuracy | ECE | NLL | Mean confidence |
|---|---|---|---|---|---|
| `boolean` | 105 | 73.3% | 0.168 | 0.685 | 0.894 |
| `choice` (4 to 8 options) | 131 | 70.2% | 0.155 | 0.901 | 0.812 |
| `score` (5 levels) | 75 | 40.0% exact; **76.0% one level away** | 0.237 | 2.018 | 0.608 |

| Topic | n | Accuracy | ECE |
|---|---|---|---|
| informal | 93 | **73.1%** | 0.228 |
| service | 75 | 69.3% | 0.081 |
| health | 78 | 60.3% | 0.178 |
| commerce | 65 | 49.2% | 0.315 |

- **On `score`**, the exact level is right 40.0%, but 76.0% of the answers stay one level away from the ground truth. The mean error of the expected level (Σ i·p) is 1.00.
- **The weakest topic in English is commerce** (49.2%), 12.3 points below the same topic in pt-BR. The sets are different, the ground truth is provisional, and the difference may be the set's or the model's: the owner's review is what decides. It is also the topic with the highest ECE (0.315).

**The temperatures of the multilingual Laya in English**, fitted on the whole set, to be used after the owner's review:

| Type / options | `boolean`/2 | `choice`/4 | `choice`/5 | `choice`/6 | `choice`/7 | `choice`/8 | `score`/5 |
|---|---|---|---|---|---|---|---|
| T | 2.78 | 1.45 | 2.18 | 1.93 | 1.19 | 0.90 | 4.11 |

## 4. The comparison with `C-09`

`C-09` measured the same model on the Portuguese set, with the same design (the same topics and the same item counts per question) and the same path. Since the items are different, the comparison is descriptive: the confidence intervals overlap, and there is no possible paired test between two distinct sets.

| Set | Accuracy | ECE, published temperatures | ECE, fitted (cross-validation) | NLL, fitted | `boolean` / `choice` / `score` |
|---|---|---|---|---|---|
| pt-BR (`C-09`) | **65.3%** (59.8–70.4%) | 0.152 (0.112–0.202) | 0.064 (0.045–0.121) | **0.847** | 74.3% / 72.5% / 40.0% |
| English (`R-08`) | 64.0% (58.8–69.5%) | **0.156** (0.129–0.219) | **0.053** (0.044–0.114) | 0.890 | 73.3% / 70.2% / 40.0% |

| Type / options | `boolean`/2 | `choice`/4 | `choice`/5 | `choice`/6 | `choice`/7 | `choice`/8 | `score`/5 |
|---|---|---|---|---|---|---|---|
| pt-BR (`C-09`) | 2.27 | 0.49 | 2.49 | 2.33 | 1.10 | 1.33 | 3.02 |
| English (`R-08`) | 2.78 | 1.45 | 2.18 | 1.93 | 1.19 | 0.90 | 4.11 |

- **The accuracy is the same within the interval:** 65.3% in pt-BR against 64.0% in English, with CIs that overlap over almost the whole range. What changes is the weakest topic of each set (commerce in English, 49.2%; health in pt-BR, 62.8%).
- **The temperature fit is similar in both languages**, in the same order of magnitude, and `score` asks for the highest temperature in both — the most overconfident type as published. English asks for a higher temperature on the `boolean` and on `choice`/4; pt-BR, on `choice`/6, `choice`/8 and `score`.
- The model card itself warns, on its own sets, of a mean ECE of 0.314 as published and 0.106 with one temperature per (type, number of options) **[REPORTED: model card at the pinned revision, consulted on 2026-12-01](https://huggingface.co/convaiinnovations/laya/blob/44240c3b14f06c5559c20adeb61eb6aa89fa2007/README.md)**. Here, on the project's set, they were 0.156 and 0.053. Numbers from different sets do not compare (methodology, section 2): the card is context, not a target.

## 5. What remains

- **The owner's review of the ground truth.** The numbers change with it: `evaluate.py --reuse` measures again without running the model. Until the review, every number in this report is provisional.
- **Using the temperatures in the library.** Today the library, like Chrome, uses the published ones. Replacing them with the ones measured in `C-09` and here is a decision of [`R-11`](../../ROADMAP.md#o-que-falta), with an ADR: the comparison with Chrome, which uses the published ones, is recorded.
- **Other languages.** `X-02` reuses the tool generalized in this activity: one data directory per language and the same `tools/eval/core.py`, without duplicating code.
- **`C-10`**, the capacity report, joins this evaluation with `C-07` and `C-08`.
