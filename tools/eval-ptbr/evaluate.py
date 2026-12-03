#!/usr/bin/env python3
"""The pt-BR evaluation (C-09): the multilingual Laya over the decisions of tools/eval-ptbr/decisions/.

The implementation is a single one for both languages — `tools/eval/core.py`, extracted in R-08. This file
declares the pt-BR set and delegates; the English one (`tools/eval-en/evaluate.py`) does the same over its
own set. The measurements, Chrome's framing and the rules are those of the common module:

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

    .venv/Scripts/python.exe -I tools/eval-ptbr/evaluate.py                    # runs the multilingual Laya and measures
    python3 tools/eval-ptbr/evaluate.py --model laya-en --reuse                # the English Laya, only from the recorded answers
    .venv/Scripts/python.exe -I tools/eval-ptbr/evaluate.py --reuse            # measures again over the recorded answers
    python3 tools/eval-ptbr/evaluate.py --review > revisao.md          # the set to review, without the answers
"""
from __future__ import annotations

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "eval"))

import core  # noqa: E402

LANG = core.Language(code="pt-br", name="pt-BR", activity="C-09", kind="eval-ptbr", directory=HERE,
                     models=("laya-multilingual", "laya-en"), frozen=("laya-en",))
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


def compare(dataset: list[dict], a: dict, b: dict) -> dict:
    return core.compare(LANG, dataset, a, b)


def review(dataset: list[dict]) -> str:
    return core.review(LANG, dataset)


def main(argv: list[str]) -> int:
    return core.main(LANG, argv)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
