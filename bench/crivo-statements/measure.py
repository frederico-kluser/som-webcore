#!/usr/bin/env python3
"""Crivo's yes/no reads a statement: the English evaluation set's yes/no items asked as questions and as statements.

Crivo's `noul` type answers the probability that the statement in the instructions is true. Its model card shows the
form: `{"type": "noul", "instructions": "The customer needs a fast response."}`. A Decisions API `boolean` prompt is
usually a question, and the library passes it to Crivo unchanged (ADR 0019). This measures what that costs, with the
project's PyTorch reference of Crivo (tools/reference/crivo.py: the same framing, network and weights as the engine,
whose parity with it is in docs/reports/crivo-glide-in-the-browser.md).

The items are the 105 `boolean` items of tools/eval-en (R-08), with the owner's reviewed gold answers. Each one is asked
twice: with the set's question, and with the same claim written as a statement (STATEMENTS below, one per question of
tools/eval-en/questions.json). The decision is Chrome's: the most probable label, `true` on a tie.

    .venv/Scripts/python.exe -I bench/crivo-statements/measure.py            # writes bench/results/<date>-crivo-noul-statements.json
    .venv/Scripts/python.exe -I bench/crivo-statements/measure.py --out x.json

Needs the pinned Crivo weights in the model cache (python3 tools/fetch_model.py crivo-17m crivo-68m) and PyTorch with
transformers (the oracles' environment, tools/reference/README.md). Nothing is read from the network.
"""
from __future__ import annotations

import argparse
import collections
import datetime
import json
import os
import platform
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "reference"))

import crivo  # noqa: E402
from common import CATALOG, OracleError  # noqa: E402

EVAL = ROOT / "tools" / "eval-en"
# The same claims as the set's questions (tools/eval-en/questions.json), written as statements.
STATEMENTS = {
    "support-refund": "The customer is asking for their money back.",
    "health-emergency": "The person is describing a medical emergency.",
    "commerce-positive": "The product review is positive.",
    "informal-invite": "The message is an invitation to do something together.",
}


def items() -> tuple[dict, list[dict]]:
    questions = json.loads((EVAL / "questions.json").read_text(encoding="utf-8"))["questions"]
    chosen = []
    for path in sorted((EVAL / "decisions").glob("*.json")):
        for n, item in enumerate(json.loads(path.read_text(encoding="utf-8"))["items"], start=1):
            if questions[item["q"]]["type"] == "boolean" and not item.get("ambiguo"):
                chosen.append({"id": f"{path.stem}-{n:03d}", **item})
    missing = {i["q"] for i in chosen} - set(STATEMENTS)
    if missing:
        raise OracleError(f"no statement for {sorted(missing)}", "add it to STATEMENTS")
    return questions, chosen


def measure(model_id: str, questions: dict, chosen: list[dict]) -> dict:
    import torch
    from transformers import AutoTokenizer

    ckpt = crivo.checkpoint_of(model_id, CATALOG)
    tok = AutoTokenizer.from_pretrained(str(ckpt.directory))
    opt_id = tok.convert_tokens_to_ids(crivo.OPT_TOKEN)
    encoder, type_embedding, scorer, _ = crivo.load_model(ckpt)
    noul = torch.tensor([crivo.QUESTION_TYPES["noul"]])

    def p_true(instructions: str, state: str) -> float:
        ids, positions = crivo.encode(tok, opt_id, instructions, state, crivo.option_texts("noul", None))
        x = torch.tensor([ids])
        h = encoder(input_ids=x, attention_mask=torch.ones_like(x)).last_hidden_state
        g = h[0, positions].float() + type_embedding(noul).float()
        z = scorer[3](scorer[2](scorer[1](scorer[0](g)))).squeeze(-1).float()
        return float(z.double().softmax(-1)[1])  # the options are "No." then "Yes."

    rows, summary = [], {}
    for item in chosen:
        rows.append({"id": item["id"], "q": item["q"], "gold": item["gold"],
                     "question": p_true(questions[item["q"]]["prompt"], item["input"]),
                     "statement": p_true(STATEMENTS[item["q"]], item["input"])})
    for phrasing in ("question", "statement"):
        confusion, per_q, brier = collections.Counter(), collections.defaultdict(lambda: [0, 0]), 0.0
        for r in rows:
            label = "true" if r[phrasing] >= 0.5 else "false"
            confusion[f"{r['gold']}->{label}"] += 1
            per_q[r["q"]][0] += label == r["gold"]
            per_q[r["q"]][1] += 1
            brier += (r[phrasing] - (r["gold"] == "true")) ** 2
        right = confusion["true->true"] + confusion["false->false"]
        summary[phrasing] = {"accuracy": right / len(rows), "right": right, "brier": brier / len(rows),
                             "confusion": dict(sorted(confusion.items())),
                             "perQuestion": {q: f"{a}/{n}" for q, (a, n) in sorted(per_q.items())}}
    return {"model": model_id, "revision": ckpt.provenance["revision"], "weightsSha256": ckpt.provenance["weightsSha256"],
            "n": len(rows), "summary": summary, "items": rows}


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, help="the results file (default: bench/results/<date>-crivo-noul-statements.json)")
    parser.add_argument("--threads", type=int, default=4, help="CPU threads (default 4)")
    args = parser.parse_args(argv)
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    try:
        import torch
        import transformers

        torch.set_num_threads(args.threads)
        torch.set_grad_enabled(False)
        questions, chosen = items()
        models = [measure(m, questions, chosen) for m in crivo.MODELS]
    except OracleError as error:  # already "Error: <what> — Fix: <how>"
        print(error, file=sys.stderr)
        return 1
    out = args.out or ROOT / "bench" / "results" / f"{datetime.date.today().isoformat()}-crivo-noul-statements.json"
    result = {"kind": "crivo-noul-statements", "set": "tools/eval-en (R-08), boolean items, reviewed gold",
              "statements": STATEMENTS, "decision": "the most probable label, true on a tie (Chrome's decoder)",
              "reference": "tools/reference/crivo.py (PyTorch FP32, CPU)",
              "versions": {"python": platform.python_version(), "torch": torch.__version__, "transformers": transformers.__version__},
              "models": models}
    out.write_text(json.dumps(result, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    for m in models:
        q, s = m["summary"]["question"], m["summary"]["statement"]
        print(f"{m['model']}: {q['right']}/{m['n']} right with the questions (Brier {q['brier']:.3f}), "
              f"{s['right']}/{m['n']} with the statements (Brier {s['brier']:.3f})")
    print(f"written: {out.relative_to(ROOT) if out.is_relative_to(ROOT) else out}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
