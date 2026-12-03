#!/usr/bin/env python3
"""Compare a SOM WebCore harness report (som-bench-report) with a Google MediaPipe Decision
Maker report (kit-bench-report) produced over the same corpus.

    python3 bench/spike-mobile/kit/compare.py <som.json> <kit.json> [--json out.json]

Prints latency (first decision, first pass, warm p50/p95), answer agreement (label, probability
MAE, score difference) and the question-level mismatches. The kit's `expectedScore` is compared
with the harness `score` field (Chrome 160 semantics); confidence is not compared because the two
APIs define it differently.
"""

import argparse
import json
import statistics
import sys


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def latency(report):
    warm = (report.get("latency") or {}).get("warm") or {}
    first = (report.get("latency") or {}).get("firstPass") or {}
    timings = report.get("timings") or {}
    create = timings.get("createMs")
    if isinstance(create, list):
        create = create[0].get("ms") if create else None
    return {
        "createMs": create,
        "firstDecisionMs": timings.get("firstDecisionMs"),
        "firstPass": {k: first.get(k) for k in ("n", "p50", "p95", "p99", "mean")},
        "warm": {k: warm.get(k) for k in ("n", "p50", "p95", "p99", "mean", "min", "max")},
    }


def quality(som, kit):
    """Return the answer agreement between the two reports (156 question-decisions)."""
    S = {a["item"]: a for a in som.get("answers", [])}
    K = {a["item"]: a for a in kit.get("answers", [])}
    rows = []
    for item in sorted(set(S) & set(K)):
        if S[item].get("status") != "ok" or K[item].get("status") != "ok":
            continue
        for qid, a in S[item]["result"].items():
            b = K[item]["result"].get(qid)
            if not b:
                continue
            pa = a.get("probabilities") or {}
            pb = b.get("probabilities") or {}
            keys = set(pa) | set(pb)
            mae = sum(abs(float(pa.get(x, 0)) - float(pb.get(x, 0))) for x in keys) / len(keys) if keys else None
            score_som = a.get("score", a.get("expectedScore"))
            score_kit = b.get("expectedScore", b.get("score"))
            score_diff = abs(float(score_som) - float(score_kit)) if score_som is not None and score_kit is not None else None
            if score_som is not None:
                typ = "score"
            elif set(pa) == {"true", "false"}:
                typ = "boolean"
            else:
                typ = "choice"
            rows.append({
                "item": item, "lang": S[item].get("lang"), "qid": qid, "type": typ,
                "label_eq": a.get("label") == b.get("label"),
                "mae": mae, "score_diff": score_diff,
                "som": {"label": a.get("label"), "probability": a.get("probabilities")},
                "kit": {"label": b.get("label"), "probability": b.get("probabilities")},
            })

    def summarize(rs):
        n = len(rs)
        if not n:
            return {"n": 0}
        maes = [r["mae"] for r in rs if r["mae"] is not None]
        sds = [r["score_diff"] for r in rs if r["score_diff"] is not None]
        return {
            "n": n,
            "label_agreement": round(sum(1 for r in rs if r["label_eq"]) / n, 4),
            "probability_mae": round(sum(maes) / len(maes), 4) if maes else None,
            "score_abs_diff": round(sum(sds) / len(sds), 4) if sds else None,
        }

    return {
        "overall": summarize(rows),
        "by_type": {t: summarize([r for r in rows if r["type"] == t]) for t in ("boolean", "choice", "score")},
        "by_lang": {l: summarize([r for r in rows if r["lang"] == l]) for l in sorted({r["lang"] for r in rows if r["lang"]})},
        "mismatches": [r for r in rows if not r["label_eq"]],
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("som", help="som-bench-report JSON (engine=core-som)")
    ap.add_argument("kit", help="kit-bench-report JSON")
    ap.add_argument("--json", help="write the full comparison to this file")
    args = ap.parse_args()
    som = load(args.som)
    kit = load(args.kit)
    result = {
        "som": {"file": args.som, "kind": som.get("kind"), "latency": latency(som)},
        "kit": {"file": args.kit, "kind": kit.get("kind"), "latency": latency(kit)},
        "quality": quality(som, kit),
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if args.json:
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False, indent=1)
    mismatches = result["quality"]["mismatches"]
    if mismatches:
        for r in mismatches:
            print(f"\nmismatch {r['item']} {r['qid']}: SOM {r['som']} vs kit {r['kit']}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
