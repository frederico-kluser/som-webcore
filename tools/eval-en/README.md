# Evaluation in English (`R-08`)

The English decision set and the evaluation of the multilingual Laya on it. The report is in [`docs/reports/avaliacao-en.md`](../../docs/reports/avaliacao-en.md). The implementation is the same as pt-BR's — [`tools/eval/core.py`](../eval/core.py) —, extracted in this activity so that both languages share a single codebase.

## The set

- **311 typed decisions**: 105 `boolean`, 131 `choice` (4 to 8 options) and 75 `score` (5 levels), in four themes:
  - customer support (`support`, 75);
  - health (triage and scheduling) (`health`, 78);
  - commerce (product reviews) (`commerce`, 65);
  - informal messages, with slang and abbreviations (`informal`, 93).
- The questions mirror those of the [pt-BR evaluation](../eval-ptbr/) (`C-09`), with the same themes and the same item counts per question, so that the two languages are comparable in design; the texts are written directly in English, they are not a translation of the Portuguese set.
- [`questions.json`](questions.json) carries the questions, in the Decisions API format ([RFC-0001](../../docs/rfcs/0001-decision-contract.md)), plus the fields `language`, `license` and `origin`. [`decisions/`](decisions/) carries the texts and the ground truths, one file per theme, each with `license` and `origin` as well.
- **Written for this project**, with no third-party texts and no public-domain corpus: no text from another source went in. License: Apache-2.0, like the repository.

## The owner's review

The ground truth is only valid after the owner's review (`ROADMAP.md`, `R-08`). Until then, the report's numbers are **provisional**. To review:
1. generate the review sheet, which brings the set without the model's answers. Knowing what the model said would pull the review toward it, so do not open the results file before finishing:

   ```bash
   python3 tools/eval-en/evaluate.py --review > revisao-en.md
   ```

2. in `decisions/*.json`, fix `gold` when the ground truth is wrong;
3. mark `"ambiguo": true` on an ambiguous item. **Do not delete the item**: the item numbers (`commerce-013`) are their position in the file;
4. mark `"revisado": true` on each item checked;
5. measure again over the recorded answers, without running the model:

   ```bash
   python3 tools/eval-en/evaluate.py --reuse
   ```

Each recorded answer is valid for the pair (question, text). Changing a ground truth does not require the model; changing a text or adding an item requires running without `--reuse`. The test [`tests/tools/test_eval_en.py`](../../tests/tools/test_eval_en.py) runs in CI and checks:
- the set: number of decisions and types, four themes, ground truths among the options, texts without repetition, valid questions, declared license;
- the recorded numbers, against the set and the answers;
- that both languages use the same implementation, `tools/eval/core.py`.

## The evaluation

```bash
.venv/Scripts/python.exe -I tools/eval-en/evaluate.py               # the multilingual Laya (CPU, ~30 s)
.venv/Scripts/python.exe -I tools/eval-en/evaluate.py --bench       # and records the dated raw results in bench/results/
python3 tools/eval-en/evaluate.py --reuse                           # measures again over the recorded answers
```

The measures are those of the common module: accuracy, ECE, NLL and Brier with the published temperatures; ECE with temperatures fitted per (type, number of options) in 5-fold cross-validation; 95% CI by *bootstrap*. The answers and the measures are in [`results/`](results/), and the dated raw results, with the declared environment, in [`bench/results/`](../../bench/results/).

Each item is framed the way Chrome's `laya` backend frames a question, by the reference implementation ([`tools/reference/laya.py`](../reference/laya.py)). The weights come from the pinned revision, verified by SHA-256. The model is `laya-multilingual`, the only Laya in the catalog ([ADR 0014](../../docs/adr/0014-so-o-laya-multilingue.md)).
