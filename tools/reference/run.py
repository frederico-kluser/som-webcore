"""The TS-Ettin oracle (activity P-04): one command builds the golden corpus and runs the model's own
implementation on it, writing the fixtures every engine is compared against.

    .venv/Scripts/python.exe -I tools/reference/run.py                 # writes tests/fixtures/ts-ettin-17m/
    .venv/Scripts/python.exe -I tools/reference/run.py --check         # regenerates in memory, compares byte for byte
    .venv/Scripts/python.exe -I tools/reference/run.py --activations D # also writes every layer, in full, to D

The reference is dinah.py from the pinned checkpoint (PyTorch, FP32, CPU, one thread, deterministic
algorithms), every file checked by SHA-256 against models/catalog.json. Each request runs alone
(batch of one), as the Decisions API sends one question per sequence.

Fixtures (tests/fixtures/<model>/):
  corpus.json     the requests (tools/reference/build_corpus.py)
  reference.json  per request: token ids, [OPT] positions, question type, raw logits (float32, in the
                  model's option order), the confidence-head logit, probabilities in Chrome's label
                  order (float64), Chrome's decision, the top-2 margin and the tie / near-tie marks
  layers.json     per probed request and per stage (embeddings, each layer, final norm): mean, standard
                  deviation and L2 norm of the valid rows, and the first 16 values of the [CLS] row and
                  of each [OPT] row — enough to find the first layer where an engine diverges
  MANIFEST.json   the model revision and hashes, the library versions, the command and the SHA-256 of
                  each fixture (and of each full-activation file, when --activations wrote them)

Large data never enters git: the full activations are regenerated with --activations.
"""

from __future__ import annotations

import argparse
import json
import platform
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from build_corpus import build  # noqa: E402
from common import FIXTURES, OracleError, catalog_entry, compile_question, decide, dumps, margin, model_dir, probabilities, sha256_bytes  # noqa: E402

NEAR_TIE = 0.01  # G1: "top-1 identical whenever the reference margin is >= 0.01"
PROBE_ROWS = 16
# Requests whose every layer is probed: short and long, each question type, both languages, Unicode.
PROBED = [
    "bench/en-01/wants_refund", "bench/pt-01/assunto", "choice/k16/en/0", "score/n10/pt/descriptive",
    "boolean/pt/00", "length/t0128/en", "length/t0512/pt", "length/t1024/en", "unicode/00/pt", "model/minimal",
]


def stage_summary(name: str, tensor, valid: int, positions: list[int]) -> dict:
    """mean, std and L2 norm over the valid rows; the first values of [CLS] and of each [OPT] row."""
    rows = tensor[0, :valid, :].double()
    flat = rows.reshape(-1)
    head = lambda r: [float(x) for x in tensor[0, r, :PROBE_ROWS].float().tolist()]  # noqa: E731
    return {
        "stage": name,
        "mean": float(flat.mean()),
        "std": float(flat.std(unbiased=False)),
        "l2": float(flat.norm()),
        "cls": head(0),
        "opt": [head(p) for p in positions],
    }


def run(entry: dict, activations: Path | None) -> dict[str, bytes]:
    directory = model_dir(entry)
    corpus = build(directory)

    import numpy as np
    import torch
    import transformers

    torch.set_num_threads(1)
    torch.use_deterministic_algorithms(True)
    torch.manual_seed(0)
    import importlib.util

    spec = importlib.util.spec_from_file_location("dinah", directory / "dinah.py")
    dinah = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(dinah)
    model = dinah.Dinah.from_pretrained(directory, device="cpu", dtype="float32")
    encoder = model.net.encoder

    captured: dict[str, object] = {}
    hooks = []

    def keep(name):
        def hook(_module, _inputs, output):
            captured[name] = (output[0] if isinstance(output, tuple) else output).detach().clone()
        return hook

    hooks.append(encoder.embeddings.register_forward_hook(keep("embeddings")))
    for i, layer in enumerate(encoder.layers):
        hooks.append(layer.register_forward_hook(keep(f"layers.{i}")))
    hooks.append(encoder.final_norm.register_forward_hook(keep("final_norm")))
    stages = ["embeddings", *[f"layers.{i}" for i in range(len(encoder.layers))], "final_norm"]

    references, layers, full = [], [], {}
    for r in corpus["requests"]:
        q = r["question"]
        compiled = compile_question(q)
        ids, positions = model._encode(q["prompt"], r["input"], compiled["texts"])
        if len(ids) != r["tokens"]:
            raise OracleError(f"{r['id']}: o corpus conta {r['tokens']} tokens e o dinah.py monta {len(ids)}", "gere o corpus de novo com a mesma revisão do modelo")
        captured.clear()
        logits, conf = model._forward(model._batch([(ids, positions, compiled["qtype"])]))
        raw = [float(x) for x in logits[0, : len(compiled["texts"])]]
        p = probabilities(raw, compiled, model.temperature)
        m = margin(p)
        references.append({
            "id": r["id"],
            "ids": ids,
            "positions": positions,
            "qtype": compiled["qtype"],
            "logits": raw,
            "confLogit": float(conf[0]),
            "probabilities": p,
            "decision": decide(p, compiled),
            "margin": m,
            "tie": m == 0.0,
            "nearTie": m < NEAR_TIE,
        })
        if r["id"] in PROBED:
            layers.append({"id": r["id"], "tokens": len(ids), "stages": [stage_summary(s, captured[s], len(ids), positions) for s in stages]})
            if activations is not None:
                for s in stages:
                    data = captured[s][0, : len(ids), :].float().numpy().astype("<f4").tobytes()
                    name = f"{r['id'].replace('/', '__')}.{s}.f32"
                    full[name] = data
    for h in hooks:
        h.remove()
    missing = sorted(set(PROBED) - {x["id"] for x in layers})
    if missing:
        raise OracleError(f"pedidos sondados que não estão no corpus: {missing}", "corrija PROBED em tools/reference/run.py")

    files = {
        "corpus.json": dumps(corpus).encode("utf-8"),
        "reference.json": dumps({
            "kind": "ts-ettin-reference",
            "model": entry["id"],
            "implementation": "dinah.py Dinah (PyTorch, FP32, CPU, one thread, batch of one)",
            "nearTieMargin": NEAR_TIE,
            "temperature": None if model.temperature is None else model.temperature.tolist(),
            "requests": references,
        }).encode("utf-8"),
        "layers.json": dumps({
            "kind": "ts-ettin-layer-probes",
            "model": entry["id"],
            "probeValues": PROBE_ROWS,
            "note": "mean, std and l2 over the valid rows (float64); cls and opt rows: the first values of each row (float32)",
            "requests": layers,
        }).encode("utf-8"),
    }
    stats = {
        "requests": len(references),
        "apiValid": sum(1 for r in corpus["requests"] if r["apiValid"]),
        "tokens": [min(r["tokens"] for r in corpus["requests"]), max(r["tokens"] for r in corpus["requests"])],
        "ties": sum(1 for r in references if r["tie"]),
        "nearTies": sum(1 for r in references if r["nearTie"]),
        "byType": {t: sum(1 for r in corpus["requests"] if r["question"]["type"] == t) for t in ("boolean", "choice", "score")},
        "byLang": {lang: sum(1 for r in corpus["requests"] if r["lang"] == lang) for lang in ("pt", "en")},
    }
    manifest = {
        "kind": "ts-ettin-fixtures-manifest",
        "model": entry["id"],
        "repo": entry["repo"],
        "revision": entry["revision"],
        "weightsSha256": entry["files"]["model.safetensors"]["sha256"],
        "tokenizerSha256": entry["files"]["tokenizer.json"]["sha256"],
        "command": ".venv/Scripts/python.exe -I tools/reference/run.py",
        "versions": {"python": platform.python_version(), "torch": torch.__version__, "transformers": transformers.__version__, "numpy": np.__version__},
        "stats": stats,
        "files": {name: sha256_bytes(data) for name, data in files.items()},
        "activations": {name: sha256_bytes(data) for name, data in sorted(full.items())} if activations is not None else None,
    }
    files["MANIFEST.json"] = dumps(manifest).encode("utf-8")
    if activations is not None:
        activations.mkdir(parents=True, exist_ok=True)
        for name, data in full.items():
            (activations / name).write_bytes(data)
    return files


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--model", default="ts-ettin-17m", help="id em models/catalog.json")
    parser.add_argument("--check", action="store_true", help="regenera em memória e compara byte a byte com o que está em disco (sem --activations)")
    parser.add_argument("--activations", type=Path, help="pasta para as ativações completas de cada camada (fora do git)")
    args = parser.parse_args(argv)
    try:
        entry = catalog_entry(args.model)
        files = run(entry, args.activations)
    except OracleError as error:
        print(error, file=sys.stderr)
        return 1
    target = FIXTURES / args.model
    if args.check:
        diffs = [name for name, data in files.items() if not (target / name).exists() or (target / name).read_bytes() != data]
        if diffs:
            print(f"Erro: as fixtures regeneradas diferem das que estão em {target}: {', '.join(diffs)} — Solução: confira as versões no MANIFEST.json e rode sem --check", file=sys.stderr)
            return 1
        print(f"OK: {len(files)} fixtures idênticas byte a byte ({target})")
        return 0
    target.mkdir(parents=True, exist_ok=True)
    for name, data in files.items():
        (target / name).write_bytes(data)
    stats = json.loads(files["MANIFEST.json"])["stats"]
    print(f"written {target}: {stats['requests']} requests, tokens {stats['tokens'][0]}–{stats['tokens'][1]}, "
          f"{stats['nearTies']} near ties ({stats['ties']} ties), {stats['byType']}, {stats['byLang']}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
