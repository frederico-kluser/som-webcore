#!/usr/bin/env python3
"""The evaluation tool for the decision sets (C-09 and R-08): the logic common to the languages.

Each language has its own directory — `tools/eval-ptbr/` and `tools/eval-en/` — with the questions
(`questions.json`), the texts and the ground truths (`decisions/*.json`) and the recorded answers
(`results/`). This module is the single implementation: each language's `evaluate.py` only declares the
`Language` and delegates, so that pt-BR keeps working as in C-09 and English enters in R-08 without
duplicating code.

Each item is framed as Chrome's `laya` backend frames a Decisions API question, by the reference
implementation (`tools/reference/laya.py`: the same prefix, the same options, the same
cut). The model is the one of the pinned revision, checked by SHA-256. Measurements:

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
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import random
import sys
import time
from dataclasses import dataclass
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "tools" / "reference"))

BINS = 10
FOLDS = 5
BOOTSTRAP = 1000


class EvalError(Exception):
    pass


@dataclass(frozen=True)
class Language:
    """An evaluation set: the data directory, the models measured and the report's label."""

    code: str  # the short id: "pt-br" or "en"
    name: str  # how the language appears in the text: "pt-BR" or "English"
    activity: str  # the ROADMAP activity that made the set: "C-09" or "R-08"
    kind: str  # the kind of the recorded results: "eval-ptbr" or "eval-en"
    directory: Path
    models: tuple[str, ...]
    frozen: tuple[str, ...] = ()
    # The suffix of the dated file in bench/results/ (`--bench`): None turns off the raw recording.
    bench: str | None = None

    @property
    def questions_path(self) -> Path:
        return self.directory / "questions.json"

    @property
    def decisions_dir(self) -> Path:
        return self.directory / "decisions"

    @property
    def results_dir(self) -> Path:
        return self.directory / "results"

    def out_of(self, model: str) -> Path:
        return self.results_dir / f"{model}.json"

    def rel(self, path: Path) -> str:
        return path.relative_to(ROOT).as_posix()


def key_of(q: str, text: str) -> str:
    """The key of a recorded answer: the pair (question, text), not the item's position."""
    return hashlib.sha256(f"{q}\n{text}".encode("utf-8")).hexdigest()[:16]


def labels_of(question: dict) -> list[str]:
    return ["true", "false"] if question["type"] == "boolean" else [o["label"] for o in question["options"]]


def items(lang: Language) -> list[dict]:
    questions = json.loads(lang.questions_path.read_text(encoding="utf-8"))["questions"]
    out = []
    for path in sorted(lang.decisions_dir.glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        for i, it in enumerate(data["items"]):
            out.append({"id": f"{data['tema']}-{i + 1:03d}", "tema": data["tema"], "q": it["q"], "question": questions[it["q"]],
                        "input": it["input"], "gold": it["gold"], "key": key_of(it["q"], it["input"]),
                        "revisado": bool(it.get("revisado", False)), "ambiguo": bool(it.get("ambiguo", False))})
    return out


def out_of(lang: Language, model: str) -> Path:
    return lang.out_of(model)


def dataset_sha256(lang: Language) -> str:
    """The SHA-256 of the whole set: the questions and the texts, with each file's path in the hash."""
    digest = hashlib.sha256()
    for path in [lang.questions_path, *sorted(lang.decisions_dir.glob("*.json"))]:
        digest.update(lang.rel(path).encode("utf-8") + b"\0")
        digest.update(path.read_bytes())
    return digest.hexdigest()


def bench_report(lang: Language, result: dict, run: dict) -> dict:
    """The dated raw results for bench/results/: the declared environment and the whole measurement."""
    import platform

    source = lang.out_of(run["model"])
    return {
        "kind": lang.kind,
        "activity": lang.activity,
        "date": time.strftime("%Y-%m-%d"),
        "command": f"python3 {lang.rel(lang.directory / 'evaluate.py')} --bench",
        "dataset": lang.rel(lang.directory),
        "datasetSha256": dataset_sha256(lang),
        "model": run["model"],
        "revision": run["revision"],
        "weightsSha256": run["weightsSha256"],
        "items": result["published"]["n"],
        "environment": {
            "os": platform.platform(),
            "machine": platform.machine(),
            "processor": platform.processor(),
            "python": platform.python_version(),
            "torch": run["versions"]["torch"],
            "transformers": run["versions"]["transformers"],
            "device": "CPU, FP32, batch of one, 8 threads (torch.set_num_threads(8))",
            "framing": "Chrome laya backend, tools/reference/laya.py",
            "maxSeqLen": run["maxSeqLen"],
            "temperature": run["temperature"],
        },
        "seconds": run["seconds"],
        "resultsSha256": hashlib.sha256(source.read_bytes()).hexdigest(),
        "metrics": result,
        "run": run,
    }


def run_model(lang: Language, dataset: list[dict], model: str) -> dict:
    import torch
    import transformers
    from transformers import AutoTokenizer

    import laya as ref  # tools/reference/laya.py

    torch.set_num_threads(8)
    torch.set_grad_enabled(False)
    # The checkpoint of the pinned revision, with every file checked by SHA-256 (tools/reference/laya.py).
    ckpt = ref.checkpoint_of(model)
    agent = json.loads(ckpt.agent.read_text(encoding="utf-8"))
    max_seq_len = ckpt.max_seq_len
    tk = ref.Tokenizer(AutoTokenizer.from_pretrained(ckpt.tokenizer))
    encoder, head, type_emb, scorer = ref.load_model(ckpt)
    rows = []
    started = time.time()
    for n, it in enumerate(dataset):
        question = it["question"]
        prefix, positions = ref.build_prefix(tk, question, max_seq_len)
        ids, truncated = ref.build_sequence(tk, prefix, it["input"], max_seq_len)
        qtype = ref.LAYA_QTYPE[question["type"]]
        input_ids = torch.tensor([ids])
        h = encoder(input_ids=input_ids, attention_mask=torch.ones_like(input_ids)).last_hidden_state
        h = h + type_emb(torch.tensor([qtype]))[:, None, :]
        for layer in head.layers:
            h = layer(h)
        logits = [float(x) for x in scorer(h[0, positions, :]).squeeze(-1).tolist()]
        rows.append({"key": it["key"], "id": it["id"], "tokens": len(ids), "truncated": truncated, "qtype": qtype, "logits": logits})
        if (n + 1) % 50 == 0:
            print(f"  {n + 1}/{len(dataset)} ({time.time() - started:.0f} s)", file=sys.stderr, flush=True)
    return {"model": model, "revision": ckpt.provenance["revision"], "weightsSha256": ckpt.provenance["weightsSha256"],
            "temperature": [float(t) for t in agent["temperature"]], "maxSeqLen": max_seq_len,
            "versions": {"torch": torch.__version__, "transformers": transformers.__version__}, "rows": rows,
            "seconds": round(time.time() - started, 1)}


def softmax(logits: list[float], t: float) -> list[float]:
    z = [v / t for v in logits]
    top = max(z)
    e = [math.exp(v - top) for v in z]
    s = sum(e)
    return [v / s for v in e]


def nll(rows: list[dict], t: float) -> float:
    return -sum(math.log(max(softmax(r["logits"], t)[r["gold"]], 1e-12)) for r in rows) / max(1, len(rows))


def fit_temperature(rows: list[dict]) -> float:
    """The temperature that minimizes the NLL, by golden-section search in log T ∈ [log 0.05; log 20]."""
    lo, hi = math.log(0.05), math.log(20.0)
    g = (math.sqrt(5) - 1) / 2
    a, b = hi - g * (hi - lo), lo + g * (hi - lo)
    fa, fb = nll(rows, math.exp(a)), nll(rows, math.exp(b))
    for _ in range(60):
        if fa < fb:
            hi, b, fb = b, a, fa
            a = hi - g * (hi - lo)
            fa = nll(rows, math.exp(a))
        else:
            lo, a, fa = a, b, fb
            b = lo + g * (hi - lo)
            fb = nll(rows, math.exp(b))
    return math.exp((lo + hi) / 2)


def argmax(p: list[float]) -> int:
    return max(range(len(p)), key=lambda i: (p[i], -i))


def metrics(rows: list[dict], temps) -> dict:
    """Accuracy, ECE, NLL and Brier, with the temperatures `temps(row)`."""
    if not rows:
        return {}
    probs = [softmax(r["logits"], temps(r)) for r in rows]
    correct = [argmax(p) == r["gold"] for p, r in zip(probs, rows)]
    conf = [max(p) for p in probs]
    bins = [[] for _ in range(BINS)]
    for c, ok in zip(conf, correct):
        bins[min(BINS - 1, int(c * BINS))].append((c, ok))
    ece = sum(len(b) / len(rows) * abs(sum(c for c, _ in b) / len(b) - sum(ok for _, ok in b) / len(b)) for b in bins if b)
    nll_ = -sum(math.log(max(p[r["gold"]], 1e-12)) for p, r in zip(probs, rows)) / len(rows)
    brier = sum(sum((p[i] - (1.0 if i == r["gold"] else 0.0)) ** 2 for i in range(len(p))) for p, r in zip(probs, rows)) / len(rows)
    return {"n": len(rows), "accuracy": sum(correct) / len(rows), "ece": ece, "nll": nll_, "brier": brier, "meanConfidence": sum(conf) / len(rows)}


def bootstrap(rows: list[dict], temps, key: str, seed: int = 7) -> list[float]:
    rnd = random.Random(seed)
    values = sorted(metrics([rows[rnd.randrange(len(rows))] for _ in rows], temps)[key] for _ in range(BOOTSTRAP))
    return [values[int(0.025 * BOOTSTRAP)], values[int(0.975 * BOOTSTRAP) - 1]]


def group_key(r: dict) -> str:
    return f"{r['type']}/{r['options']}"


def rows_of(lang: Language, dataset: list[dict], run: dict) -> list[dict]:
    """The recorded answers of each measured item, in the set order, with the ground truth in the options order."""
    by_key = {row["key"]: row for row in run["rows"]}
    measured = [it for it in dataset if not it["ambiguo"]]
    missing = [it["id"] for it in measured if it["key"] not in by_key]
    if missing:
        raise EvalError(f"{len(missing)} item(s) without a recorded answer, by a new or changed text ({', '.join(missing[:5])}"
                        f"{', …' if len(missing) > 5 else ''}) — Fix: run evaluate.py --model {run['model']} without --reuse, so the model answers again")
    rows = []
    for it in measured:
        labels = labels_of(it["question"])
        rows.append({**by_key[it["key"]], "id": it["id"], "tema": it["tema"], "type": it["question"]["type"], "options": len(labels),
                     "gold": labels.index(it["gold"]), "goldLevel": int(it["gold"]) if it["question"]["type"] == "score" else None})
    return rows


def evaluate(lang: Language, dataset: list[dict], run: dict) -> dict:
    rows = rows_of(lang, dataset, run)
    published = lambda r: max(run["temperature"][r["qtype"]], 1e-3)  # noqa: E731
    result = {"published": metrics(rows, published)}
    result["published"]["accuracyCI95"] = bootstrap(rows, published, "accuracy")
    result["published"]["eceCI95"] = bootstrap(rows, published, "ece")
    result["byType"] = {t: metrics([r for r in rows if r["type"] == t], published) for t in ("boolean", "choice", "score")}
    result["byTema"] = {t: metrics([r for r in rows if r["tema"] == t], published) for t in sorted({r["tema"] for r in rows})}
    # Temperatures per (type, number of options), in cross-validation: fitted on 4 parts, measured on the fifth.
    rnd = random.Random(11)
    order = list(range(len(rows)))
    rnd.shuffle(order)
    fold_of = {rows[i]["key"]: k % FOLDS for k, i in enumerate(order)}
    held = {}
    for f in range(FOLDS):
        train = [r for r in rows if fold_of[r["key"]] != f]
        fitted = {g: fit_temperature([r for r in train if group_key(r) == g]) for g in {group_key(r) for r in train}}
        for r in rows:
            if fold_of[r["key"]] == f:
                held[r["key"]] = fitted.get(group_key(r), published(r))
    cv = lambda r: held[r["key"]]  # noqa: E731
    result["crossValidated"] = metrics(rows, cv)
    result["crossValidated"]["eceCI95"] = bootstrap(rows, cv, "ece")
    result["temperatures"] = {g: round(fit_temperature([r for r in rows if group_key(r) == g]), 4) for g in sorted({group_key(r) for r in rows})}
    # The score questions: one-level tolerance and the expected level (Σ i·p, with levels 1 to 5).
    score = [r for r in rows if r["type"] == "score"]
    if score:
        probs = [softmax(r["logits"], published(r)) for r in score]
        top = [argmax(p) + 1 for p in probs]
        expected = [sum((i + 1) * pi for i, pi in enumerate(p)) for p in probs]
        result["score"] = {"n": len(score), "exact": sum(t == r["goldLevel"] for t, r in zip(top, score)) / len(score),
                           "withinOne": sum(abs(t - r["goldLevel"]) <= 1 for t, r in zip(top, score)) / len(score),
                           "expectedLevelMae": sum(abs(e - r["goldLevel"]) for e, r in zip(expected, score)) / len(score)}
    result["truncated"] = sum(1 for r in rows if r["truncated"])
    result["reviewed"] = sum(1 for it in dataset if it["revisado"])
    result["ambiguous"] = sum(1 for it in dataset if it["ambiguo"])
    return result


def compare(lang: Language, dataset: list[dict], a: dict, b: dict, seed: int = 5) -> dict:
    """The accuracy difference between two models on the same items: paired bootstrap and McNemar's exact test."""
    ok_a = [argmax(r["logits"]) == r["gold"] for r in rows_of(lang, dataset, a)]
    ok_b = [argmax(r["logits"]) == r["gold"] for r in rows_of(lang, dataset, b)]
    n = len(ok_a)
    rnd = random.Random(seed)
    diffs = sorted(sum(ok_a[i] - ok_b[i] for i in (rnd.randrange(n) for _ in range(n))) / n for _ in range(BOOTSTRAP))
    only_a = sum(x and not y for x, y in zip(ok_a, ok_b))
    only_b = sum(y and not x for x, y in zip(ok_a, ok_b))
    m = only_a + only_b
    p = min(1.0, 2 * sum(math.comb(m, k) for k in range(min(only_a, only_b) + 1)) / 2 ** m) if m else 1.0
    return {"n": n, "difference": (sum(ok_a) - sum(ok_b)) / n, "differenceCI95": [diffs[int(0.025 * BOOTSTRAP)], diffs[int(0.975 * BOOTSTRAP) - 1]],
            "onlyA": only_a, "onlyB": only_b, "mcnemarP": p}


def review(lang: Language, dataset: list[dict]) -> str:
    """The set in Markdown, question by question, with the ground truth and without the model's answers."""
    directory = lang.rel(lang.directory)
    out = [f"# Ground-truth review in {lang.name} ({lang.activity})", "",
           f"Without the model's answers, on purpose. Fix the `gold` in `{directory}/decisions/*.json`, mark "
           '`"revisado": true` and, for an ambiguous item, `"ambiguo": true`.', ""]
    for q in dict.fromkeys(it["q"] for it in dataset):
        group = [it for it in dataset if it["q"] == q]
        question = group[0]["question"]
        options = " · ".join(labels_of(question)) if question["type"] != "score" else " · ".join(
            f"{o['label']}{' (' + o['description'] + ')' if o.get('description') else ''}" for o in question["options"])
        out += [f"## `{q}` ({question['type']}): {question['prompt']}", "", f"Options: {options}", "",
                "| Item | Text | Gold | Reviewed |", "|---|---|---|---|"]
        out += [f"| {it['id']} | {it['input'].replace('|', '/')} | {it['gold']} | {'yes' if it['revisado'] else ''}"
                f"{' (ambiguous)' if it['ambiguo'] else ''} |" for it in group]
        out.append("")
    return "\n".join(out)


def main(lang: Language, argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        description=f"The evaluation in {lang.name} ({lang.activity}): the Laya over the decisions of {lang.rel(lang.decisions_dir)}/.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=("The recorded answers are worth by the pair (question, text): changing a ground truth does not need the model; changing a text "
                "needs running without --reuse. The ground truth is only valid after the owner's review: until then, the numbers are provisional."),
    )
    parser.add_argument("--model", choices=lang.models, default=lang.models[0], help="the Laya to measure (default: %(default)s)")
    parser.add_argument("--bench", action="store_true",
                        help="also records the dated raw results in bench/results/ (with the declared environment)")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--reuse", action="store_true", help="measures over the already recorded answers, without running the model")
    mode.add_argument("--review", action="store_true", help="prints the set in Markdown to review, without the model's answers")
    mode.add_argument("--compare", action="store_true", help="compares the accuracy of two models on the same items, over the recorded answers")
    args = parser.parse_args(argv)
    dataset = items(lang)
    if args.review:
        sys.stdout.reconfigure(encoding="utf-8")
        print(review(lang, dataset))
        return 0
    if args.compare:
        try:
            runs = [json.loads(out_of(lang, m).read_text(encoding="utf-8"))["run"] for m in lang.models]
            c = compare(lang, dataset, *runs)
        except FileNotFoundError:
            print(f"Error: missing the recorded answers of one of the models of the set in {lang.name} — "
                  f"Fix: run evaluate.py --model <model> for each one", file=sys.stderr)
            return 1
        except EvalError as error:
            print(f"Error: {error}", file=sys.stderr)
            return 1
        print(f"{lang.models[0]} − {lang.models[1]}, on the same {c['n']} items: {100 * c['difference']:+.1f} accuracy points "
              f"(95% CI, paired bootstrap: {100 * c['differenceCI95'][0]:+.1f} to {100 * c['differenceCI95'][1]:+.1f}); "
              f"only the first is right {c['onlyA']}, only the second {c['onlyB']}; exact McNemar p = {c['mcnemarP']:.2g}")
        return 0
    out = out_of(lang, args.model)
    try:
        if args.model in lang.frozen and not args.reuse:
            raise EvalError(f"the {args.model} left the catalog (ADR 0014) and no longer runs — Fix: use --reuse, which measures the recorded answers again")
        if args.reuse and not out.exists():
            raise EvalError(f"there are no recorded answers ({lang.rel(out)}) — Fix: run without --reuse")
        run = json.loads(out.read_text(encoding="utf-8"))["run"] if args.reuse else run_model(lang, dataset, args.model)
        result = evaluate(lang, dataset, run)
    except EvalError as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"kind": lang.kind, "items": len(dataset), "run": run, "metrics": result}, ensure_ascii=False, indent=1) + "\n",
                   encoding="utf-8", newline="\n")
    if args.bench:
        if not lang.bench:
            print(f"Error: the set in {lang.name} does not declare a bench file — Fix: add `bench` to the Language", file=sys.stderr)
            return 1
        report = bench_report(lang, result, run)
        bench_path = ROOT / "bench" / "results" / f"{report['date']}-{lang.bench}.json"
        bench_path.parent.mkdir(parents=True, exist_ok=True)
        bench_path.write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
        print(f"raw results: {lang.rel(bench_path)}", file=sys.stderr)
    p = result["published"]
    print(f"{args.model} ({lang.name}): {p['n']} decisions measured out of {len(dataset)} ({result['reviewed']} with a reviewed ground truth, "
          f"{result['ambiguous']} ambiguous); accuracy {p['accuracy']:.3f} [{p['accuracyCI95'][0]:.3f}, {p['accuracyCI95'][1]:.3f}]; "
          f"ECE {p['ece']:.3f} with the published temperatures, {result['crossValidated']['ece']:.3f} with the fitted ones (cross-validation)")
    return 0
