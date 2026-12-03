# Evaluation in pt-BR (`C-09`)

The Brazilian Portuguese decision set and the evaluation of the multilingual Laya on it. The report is in [`docs/reports/avaliacao-ptbr.md`](../../docs/reports/avaliacao-ptbr.md).

The implementation is shared with the English evaluation (`R-08`) in [`tools/eval/core.py`](../eval/core.py); this directory is the pt-BR set and the `evaluate.py` here only declares the data and delegates. The commands and the behavior are the same as `C-09`'s.

## The set

- **311 typed decisions**: 105 `boolean`, 131 `choice` (4 to 8 options) and 75 `score` (5 levels), in four themes:
  - customer support;
  - health (triage and scheduling);
  - commerce (product reviews);
  - informal messages.
- [`questions.json`](questions.json) carries the questions, in the Decisions API format ([RFC-0001](../../docs/rfcs/0001-decision-contract.md)). [`decisions/`](decisions/) carries the texts and the ground truths, one file per theme.
- **Written for this project**, with no third-party texts. License: Apache-2.0, like the repository.

## The owner's review

The ground truth is only valid after the owner's review (`ROADMAP.md`, `C-09`). Until then, the report's numbers are **provisional**. To review:
1. generate the review sheet, which brings the set without the model's answers. Knowing what the model said would pull the review toward it, so do not open the results file before finishing:

   ```bash
   python3 tools/eval-ptbr/evaluate.py --review > revisao.md
   ```

2. in `decisions/*.json`, fix `gold` when the ground truth is wrong;
3. mark `"ambiguo": true` on an ambiguous item. **Do not delete the item**: the item numbers (`saude-013`) are their position in the file;
4. mark `"revisado": true` on each item checked;
5. measure the two Layas again over the already recorded answers, without running the model:

   ```bash
   python3 tools/eval-ptbr/evaluate.py --reuse
   python3 tools/eval-ptbr/evaluate.py --model laya-en --reuse
   python3 tools/eval-ptbr/evaluate.py --compare
   ```

Each recorded answer is valid for the pair (question, text). Changing a ground truth does not require the model; changing a text or adding an item requires running without `--reuse`. The test [`tests/tools/test_eval_ptbr.py`](../../tests/tools/test_eval_ptbr.py) runs in CI and checks:
- the set: ground truths among the options, texts without repetition, valid questions;
- the recorded numbers, against the set and the answers.

## The evaluation

```bash
.venv/Scripts/python.exe -I tools/eval-ptbr/evaluate.py                    # the multilingual Laya (CPU, ~30 s)
python3 tools/eval-ptbr/evaluate.py --model laya-en --reuse                # the English Laya, from the recorded answers
python3 tools/eval-ptbr/evaluate.py --compare                              # the accuracy difference, on the same items
```

The English Laya left the catalog after this comparison ([ADR 0014](../../docs/adr/0014-so-o-laya-multilingue.md)): its answers stay recorded, as evidence, and the model is no longer run.

Each item is framed the way Chrome's `laya` backend frames a question, by the reference implementation ([`tools/reference/laya.py`](../reference/laya.py)). The weights come from the pinned revision, verified by SHA-256. The answers and the measures are in [`results/`](results/), one file per model.
