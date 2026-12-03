#!/usr/bin/env python3
"""The English evaluation (R-08): the multilingual Laya over the decisions of tools/eval-en/decisions/.

The implementation is the same as pt-BR's — `tools/eval/core.py` —, extracted in R-08 so that both languages
share a single code. This file declares the English set and delegates. The measurements, Chrome's
framing and the rules are those of the common module:

- accuracy (the most likely label against the ground truth), overall, by type and by theme, with a 95%
  confidence interval by *bootstrap*;
- calibration with the published temperatures (rl_agent_config.json): ECE in 10 confidence bands,
  negative log-likelihood (NLL) and Brier;
- temperatures fitted per (type, number of options), measured in 5-fold cross-validation, so as
  not to measure on what was fitted; and the temperatures fitted on the whole set, to publish;
- in `score` questions, also the hit with one-level tolerance and the mean error of the expected level.

The ground truth is only valid after the owner's review (`revisado` field of the items; `ambiguo` removes an item from the
measure). Until then, the numbers are provisional. The recorded answers are worth by the text: each one carries the
key of the pair (question, text), and a changed text requires running the model again.

    .venv/Scripts/python.exe -I tools/eval-en/evaluate.py            # runs the multilingual Laya and measures
    python3 tools/eval-en/evaluate.py --reuse                        # measures again over the recorded answers
    python3 tools/eval-en/evaluate.py --review > revisao-en.md       # the set to review, without the answers
"""
from __future__ import annotations

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "eval"))

import core  # noqa: E402

# The multilingual is the only Laya in the catalog (ADR 0014); there is no second model to compare here.
LANG = core.Language(code="en", name="English", activity="R-08", kind="eval-en", directory=HERE,
                     models=("laya-multilingual",), bench="avaliacao-en")
MODELS = LANG.models
FROZEN = LANG.frozen
EvalError = core.EvalError

key_of = core.key_of
labels_of = core.labels_of
softmax = core.softmax
nll = core.nll
fit_temperature = core.fit_temperature
argmax = core.argmax
metrics = core.metrics
bootstrap = core.bootstrap
run_model = core.run_model


def items() -> list[dict]:
    return core.items(LANG)


def out_of(model: str) -> Path:
    return core.out_of(LANG, model)


def rows_of(dataset: list[dict], run: dict) -> list[dict]:
    return core.rows_of(LANG, dataset, run)


def evaluate(dataset: list[dict], run: dict) -> dict:
    return core.evaluate(LANG, dataset, run)


def review(dataset: list[dict]) -> str:
    return core.review(LANG, dataset)


def main(argv: list[str]) -> int:
    return core.main(LANG, argv)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
