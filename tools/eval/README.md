# The decision-set evaluation tool (`C-09` and `R-08`)

A single implementation, `core.py`, for both languages. Each language has its own data directory and a thin `evaluate.py` that declares the `Language` and delegates:

| Directory | What it has | Activity |
|---|---|---|
| [`eval-ptbr/`](../eval-ptbr/) | the Brazilian Portuguese set and the recorded answers | `C-09` |
| [`eval-en/`](../eval-en/) | the English set and the recorded answers | `R-08` |

The split came in `R-08`: the logic (Chrome framing by the oracle, published and fitted temperatures, cross-validation, *bootstrap*, `--reuse` and `--review`) all stayed in `core.py`, without copies. Each language's `evaluate.py` becomes a data declaration — `Language(code, name, activity, kind, directory, models, frozen, bench)` — and the CLI remains the same on both sides.

**To add a language:** create `tools/eval-<language>/` with `questions.json` and `decisions/*.json` (in the shape that `core.py` reads), a ten-line `evaluate.py` that declares the `Language` and delegates, and the test in `tests/tools/`. No new computation.

The recorded results are in each language's `results/`, in the format `{kind, items, run, metrics}`; the answers are valid by the pair (question, text), so changing a ground truth does not require the model. With `--bench`, the measurement also records the dated raw result in `bench/results/`, with the declared environment.
