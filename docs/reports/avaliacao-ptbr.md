# The Laya's decisions in Portuguese (`C-09`)

Activity `C-09` of the [roadmap](../../ROADMAP.md): the quality of the decisions in Brazilian Portuguese, on a set with ground truth, and the temperatures that calibrate the model. **In progress:** the set and the evaluation are ready, and the ground truth awaits the owner's review. Until then, every number here is **[MEASURED, provisional: ground truth not reviewed]**. Measured on 2026-12-01 on this machine. Labels as in the [methodology](../METHODOLOGY.md#rotulos).

**The candidate.** By the [top rule](../adr/0011-regra-maxima-laya-e-lfm3.md), only Laya, and in Portuguese only the multilingual one (mmBERT-base) serves. The other candidates from the original prompt (TS-Ettin, moBERTo, tasksource-decider, jev-ettin, Qwen) left the roadmap (`C-05` and `C-06` discarded).

## 1. The set

[`tools/eval-ptbr/`](../../tools/eval-ptbr/):
- **311 typed decisions**, written for this project (Apache-2.0 license):
  - 105 `boolean`;
  - 131 `choice`, from 4 to 8 options;
  - 75 `score`, of 5 levels.
- **Four topics:** customer service (75), health (78), commerce (65) and informal messages, with slang and abbreviations (93).
- **The ground truths** were written together with the texts, before the model ran, and were not changed after seeing its answers.
- **The review** is the owner's, without looking at the model's answers (the [README](../../tools/eval-ptbr/README.md) says how). An ambiguous item leaves the measurement without leaving the file.
- **In CI**, [`tests/tools/test_eval_ptbr.py`](../../tests/tools/test_eval_ptbr.py) checks the set and the recorded numbers against it.

## 2. The multilingual Laya

The model of the pinned revision, framed as Chrome's `laya` backend, by the reference implementation (PyTorch, CPU). The 311 decisions took 28 s. No input went over the token limit. Result: [`results/laya-multilingual.json`](../../tools/eval-ptbr/results/laya-multilingual.json), with the answers for each item.

| | Accuracy | ECE | NLL | Mean confidence |
|---|---|---|---|---|
| **Everything** (311), published temperatures | **65.3%** (95% CI: 59.8–70.4%) | 0.152 (95% CI: 0.112–0.202) | 1.028 | 0.788 |
| Everything, fitted temperatures (5-fold cross-validation) | 65.3% | **0.064** (95% CI: 0.045–0.121) | 0.847 | 0.659 |
| `boolean` (105) | 74.3% | 0.182 | 0.572 | 0.891 |
| `choice` (131) | 72.5% | 0.146 | 0.956 | 0.820 |
| `score` (75) | 40.0% exact; **76.0% one level away** | 0.225 | 1.794 | 0.587 |

| Topic | Accuracy |
|---|---|
| service (75) | 68.0% |
| informal messages (93) | 67.7% |
| health (78) | 62.8% |
| commerce (65) | 61.5% |

- **The model is overconfident with the published temperatures**, which are 1 in all three types: the mean confidence is 0.79 for 65% accuracy. On the `boolean`, it is right 74% of the time with 89% mean confidence. The model card itself warns, on its own sets: a mean ECE of 0.314 as published and of 0.106 with one temperature per (type, number of options) **[REPORTED]**.
- **One temperature per (type, number of options)** lowers the ECE to 0.064, measured in cross-validation: fitted on 4 folds, measured on the fifth. The accuracy does not change, because the temperature does not swap the most likely option.
- **On `score`**, the exact level is right 40%, but 76% of the answers stay one level away from the ground truth. The mean error of the expected level (Σ i·p) is 0.94.

**The temperatures of the multilingual Laya**, fitted on the whole set, to be used after the owner's review:

| Type / options | `boolean`/2 | `choice`/4 | `choice`/5 | `choice`/6 | `choice`/7 | `choice`/8 | `score`/5 |
|---|---|---|---|---|---|---|---|
| T | 2.27 | 0.49 | 2.49 | 2.33 | 1.10 | 1.33 | 3.02 |

## 3. The English Laya, for comparison

The library chose the multilingual Laya when the application requested Portuguese. To check that choice, the English Laya (ModernBERT-large, 28 layers) answered the same set, by the same path: 86 s on CPU. Result: [`results/laya-en.json`](../../tools/eval-ptbr/results/laya-en.json).

| | Accuracy | ECE, published temperatures | ECE, fitted (cross-validation) | NLL, fitted | `boolean` / `choice` / `score` |
|---|---|---|---|---|---|
| **Multilingual Laya** | **65.3%** (59.8–70.4%) | 0.152 | 0.064 (0.045–0.121) | **0.847** | 74.3% / **72.5%** / 40.0% |
| English Laya | 55.6% (49.8–60.8%) | 0.087 (0.062–0.146) | 0.057 (0.051–0.125) | 1.129 | 72.4% / 51.1% / 40.0% |

- **The multilingual one is right 9.6 points more on the same items:** 95% CI from +3.5 to +16.1, by paired *bootstrap*. Only the multilingual one gets 72 items right; only the English one, 42 (exact McNemar test, p = 0.006). The difference is in `choice`: on `boolean` and on `score`, the two tie. **The library's choice holds up.** After this comparison, the owner decided to stay with only the multilingual one, in every language ([ADR 0014](../adr/0014-so-o-laya-multilingue.md)). The English answers are recorded, as evidence.
- **As published, the English one comes out less overconfident**, because its temperatures are already greater than 1: 1.64 on `choice`, 1.25 on `score` and 1.98 on `boolean`. After fitting, the two become similar, with intervals that overlap.
- `python3 tools/eval-ptbr/evaluate.py --compare` redoes the comparison over the recorded answers.

## 4. What remains

- **The owner's review of the ground truth.** The numbers change with it: `evaluate.py --reuse` measures again without running the model.
- **Using the temperatures in the library.** Today the library, like Chrome, uses the published ones. Replacing them with the ones measured here changes the probabilities that the application sees. That requires a decision (ADR) after the review, and the comparison with Chrome is recorded.
- **`C-10`**, the capacity report, joins this evaluation with `C-07` and `C-08`.
