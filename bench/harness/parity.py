#!/usr/bin/env python3
"""Parity of a harness run (bench/harness, engine=core-som) against the oracle fixtures of its models.

    python3 bench/harness/parity.py bench/results/<run>.json laya-multilingual [ts-ettin-17m ...]

Each answer of the run is matched to the oracle's request `bench/<item>/<question id>`, in the first of
the given models (tests/fixtures/<model>/reference.json) that has it. Prints the answers by status, the
questions compared, the largest probability difference (Δp) and where, the top-1 agreement (all, and
where the reference margin is ≥ 0.01: near-ties are not a criterion, METHODOLOGY §6), and the warm
decide() latency of the run. Exit code 1 when a question has a different number of options.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        print("Error: missing arguments — Solution: parity.py <result.json> <model> [<model> ...]", file=sys.stderr)
        return 2
    run = json.loads(Path(argv[0]).read_text(encoding="utf-8"))
    refs = {}
    for model in argv[1:]:
        reference = json.loads((ROOT / "tests" / "fixtures" / model / "reference.json").read_text(encoding="utf-8"))
        for r in reference["requests"]:
            refs.setdefault(r["id"], (model, r))
    n = clear = top1 = top1_clear = missing = 0
    max_dp, worst, statuses, models, bad = 0.0, None, {}, {}, 0
    for a in run.get("answers", []):
        statuses[a["status"]] = statuses.get(a["status"], 0) + 1
        if a["status"] != "ok":
            continue
        for qid, res in a["result"].items():
            key = f"bench/{a['item']}/{qid}"
            if key not in refs:
                missing += 1
                continue
            model, ref = refs[key]
            models[model] = models.get(model, 0) + 1
            p = list(res["probabilities"].values())
            q = ref["probabilities"]
            if len(p) != len(q):
                print(f"{key}: {len(p)} options, the oracle has {len(q)}")
                bad += 1
                continue
            dp = max(abs(x - y) for x, y in zip(p, q))
            if dp > max_dp:
                max_dp, worst = dp, key
            n += 1
            same = max(range(len(p)), key=p.__getitem__) == max(range(len(q)), key=q.__getitem__)
            top1 += same
            if ref["margin"] >= 0.01:
                clear += 1
                top1_clear += same
    print(f"{Path(argv[0]).name}: answers {statuses}; {n} questions compared {models}; no reference {missing}; "
          f"max Δp {max_dp:.3g} ({worst}); top-1 {top1}/{n}; with margin ≥ 0.01 {top1_clear}/{clear}")
    warm = run.get("latency", {}).get("warm", {})
    if warm:
        print(f"warm decide(): p50 {warm.get('p50')} ms, p95 {warm.get('p95')} ms, n {warm.get('n')}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
