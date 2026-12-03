#!/usr/bin/env python3
"""Verification of the reviewed ground truth of the evaluation sets (C-09 and R-08).

Checks the data as it is in `tools/eval-<language>/decisions/*.json`, without running the model and without
writing anything:

- each item points to an existing question and the `gold` is one of the declared options;
- every item was checked (`"revisado": true`);
- the texts are unique in the set and not empty;
- the set summary: total, reviewed, `"ambiguo": true` (out of the measure) and the distribution by
  type.

With `--metrics`, measures again the accuracy and the calibration over the answers recorded in `results/` —
the same numbers that `evaluate.py --reuse` would record, but without rewriting any file; it is the
check of the effect of the ground-truth review.

    python3 tools/eval/review_check.py
    python3 tools/eval/review_check.py --metrics

Exit codes: 0 ground truth reviewed and valid · 1 invalid or unreviewed item · 2 invalid usage.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LANGS = ("ptbr", "en")


def load(lang: str):
    """Loads tools/eval-<lang>/evaluate.py as a module; it imports tools/eval/core.py."""
    path = ROOT / "tools" / f"eval-{lang}" / "evaluate.py"
    spec = importlib.util.spec_from_file_location(f"review_check_{lang}", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def summary(ev, lang: str) -> list[str]:
    """The invariants of the reviewed ground truth; returns the list of problems found."""
    problems = []
    try:
        dataset = ev.items()
    except KeyError as error:
        return [f"{lang}: unknown question in decisions/*.json ({error})"]
    by_type: dict[str, int] = {}
    seen: dict[str, list[str]] = {}
    for it in dataset:
        if it["gold"] not in ev.labels_of(it["question"]):
            problems.append(f"{lang}: {it['id']} has gold {it['gold']!r} outside the options")
        if not it["input"].strip():
            problems.append(f"{lang}: {it['id']} has an empty input")
        if not it["revisado"]:
            problems.append(f"{lang}: {it['id']} was not reviewed (missing \"revisado\": true)")
        by_type[it["question"]["type"]] = by_type.get(it["question"]["type"], 0) + 1
        seen.setdefault(it["key"], []).append(it["id"])
    for ids in seen.values():
        if len(ids) > 1:
            problems.append(f"{lang}: repeated text in {', '.join(ids)}")
    measured = sum(1 for it in dataset if not it["ambiguo"])
    revisited = sum(1 for it in dataset if it["revisado"])
    print(f"== {ev.LANG.name} ({ev.LANG.code}, {ev.LANG.activity})")
    ambiguous_count = len(dataset) - measured
    print(f"   {len(dataset)} items · {revisited} reviewed · {ambiguous_count} "
          f"ambiguous{'s' if ambiguous_count != 1 else ''} (measured: {measured})")
    print("   by type: " + ", ".join(f"{tipo} {n}" for tipo, n in sorted(by_type.items())))
    ambiguous = [it["id"] for it in dataset if it["ambiguo"]]
    if ambiguous:
        print("   ambiguous (out of the measure): " + ", ".join(ambiguous))
    return problems


def metrics(ev, lang: str) -> list[str]:
    """Measures again over the recorded answers, without rewriting results/."""
    problems = []
    dataset = ev.items()
    for model in ev.MODELS:
        path = ev.out_of(model)
        if not path.exists():
            problems.append(f"{lang}: missing the recorded answers of {model}")
            continue
        run = json.loads(path.read_text(encoding="utf-8"))["run"]
        try:
            result = ev.evaluate(dataset, run)
        except ev.EvalError as error:
            problems.append(f"{lang}: {error}")
            continue
        published, cross = result["published"], result["crossValidated"]
        print(f"   {model}: {published['n']} measured · accuracy {published['accuracy']:.3f} "
              f"[{published['accuracyCI95'][0]:.3f}, {published['accuracyCI95'][1]:.3f}] · "
              f"ECE {published['ece']:.3f} published, {cross['ece']:.3f} in cross-validation")
    return problems


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        description="Checks the reviewed ground truth of the evaluation sets and, with --metrics, "
                    "measures again over the recorded answers (without writing results/).")
    parser.add_argument("--metrics", action="store_true",
                        help="measures accuracy and calibration over the recorded answers, without writing anything")
    args = parser.parse_args(argv)
    problems: list[str] = []
    for lang in LANGS:
        ev = load(lang)
        problems += summary(ev, lang)
        if args.metrics:
            problems += metrics(ev, lang)
    if problems:
        for problem in problems:
            print(f"Error: {problem} — Fix: check the item in decisions/*.json and mark "
                  f"it reviewed again", file=sys.stderr)
        return 1
    print("OK: ground truth reviewed and valid in both languages")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
