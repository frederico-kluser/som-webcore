#!/usr/bin/env python3
"""The Crivo oracle (`crivo-17m`, `crivo-68m`): PyTorch FP32 answers of the pinned Crivo checkpoints on the golden
corpus of the P-04, framed exactly as Crivo's own code frames a typed decision — the reference for the engine's port
of Crivo.

    .venv/Scripts/python.exe -I tools/reference/crivo.py --model crivo-17m             # writes tests/fixtures/crivo-17m/
    .venv/Scripts/python.exe -I tools/reference/crivo.py --model crivo-68m --check     # regenerates in memory, compares byte for byte
    .venv/Scripts/python.exe -I tools/reference/crivo.py --model crivo-17m --limit 20  # the first 20 requests (a quick look)
    .venv/Scripts/python.exe -I tools/reference/crivo.py --model crivo-17m --catalog draft.json   # pins from a draft catalog

The network is Crivo's own `DecisionModel` (model.py and crivo.py at the pinned revision, CC BY-NC 4.0, tardellirs),
rebuilt here from what the revision publishes and never imported — code downloaded with a model does not run in this
project: the ModernBERT encoder of config.json (the file without its "decision" block and its "architectures"), whose
last hidden state (after the final norm) is gathered at each option's [OPT] marker; the question-type embedding
(noul 0, choice 1, score 2) added to the gathered rows; and the scorer (LayerNorm → Linear → GELU → Linear), one logit
per option. The weights are F32 (encoder.*, type_embedding.weight, scorer.0/1/3.*); every file is checked by SHA-256
against the catalog (models/catalog.json, or --catalog).

The framing is Crivo's (model.py: `Encoder.encode`, `option_texts`, `render`), over the repository's tokenizer.json —
the Ettin BPE plus the special token [OPT] (config.json `decision.opt_token_id`):

    [CLS] <instructions> [SEP] <state> [SEP] [OPT] <option 0> [OPT] <option 1> … [OPT] <option k>

- there is no closing [SEP]; each text is stripped (`render`) and encoded without special tokens; an empty text adds
  no token;
- a Decisions API question becomes Crivo's typed question: the state is the request's input, the instructions are the
  prompt; boolean → `noul` without criteria, whose options are "No." then "Yes." (false first); choice → criteria
  {label: description}, options "<label>: <description>" ("<label>" alone when the description is blank or equals the
  label); score → criteria = the levels in option order (the description, or the label when it is blank), options
  "<i>: <level>";
- the probabilities are the float64 softmax of the logits (crivo.py: `logits.double().softmax(-1)`), without any
  temperature; P(true) of a noul question is the probability of its second option.

The decision follows the project's contract (RFC-0003): `label` is the most likely option (the first one on ties),
`confidence` its probability, `score` the expected level over the 0-based option positions of a score question (the
labels are display-only). The logits are written in sequence order (one per [OPT] marker; noul: false, true) and the
probabilities in the corpus label order (boolean: true, false). Every request of the corpus runs, the six that only the
model format accepts (`apiValid` false: empty instructions or input) included. Crivo truncates nothing: crivo.py
refuses a sequence above its max_length (32,768 tokens); a request above the config's max_position_embeddings (7,999,
the catalog's maxTokens, which the library enforces) is marked `truncated` — none in the corpus. Crivo batches with
padding to a multiple of 16; this oracle runs a batch of one, without padding, on one CPU thread.
"""
from __future__ import annotations

import argparse
import json
import os
import platform
import sys
import time
from dataclasses import dataclass
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from common import (CATALOG, FIXTURES, OracleError, blank, catalog_model, compile_question, decide, dumps,  # noqa: E402
                    margin, pinned_dir, sha256_bytes)

CORPUS = FIXTURES / "corpus" / "corpus.json"
MODELS = ("crivo-17m", "crivo-68m")
FILES = ["config.json", "tokenizer.json", "tokenizer_config.json", "model.safetensors"]
NEAR_TIE = 0.01
MAX_LENGTH = 32768  # crivo.py: Crivo(max_length=32768) raises ValueError above it

# Crivo's model.py
QUESTION_TYPES = {"noul": 0, "choice": 1, "score": 2}
OPT_TOKEN = "[OPT]"
NOUL_FALSE, NOUL_TRUE = "No.", "Yes."

PROBE_ROWS = 8  # values of each probed row
PROBE_REQUESTS = 8


@dataclass
class Checkpoint:
    """The pinned revision of one Crivo model in the cache."""

    model_id: str
    directory: Path
    max_tokens: int  # config.json max_position_embeddings
    provenance: dict  # repo, revision, weightsSha256, tokenizerSha256


def checkpoint_of(model_id: str, catalog: Path) -> Checkpoint:
    """The files of the model, checked by size and SHA-256 against the catalog."""
    entry = catalog_model(model_id, catalog)
    directory = pinned_dir(entry, FILES)
    config = json.loads((directory / "config.json").read_text(encoding="utf-8"))
    return Checkpoint(
        model_id=model_id, directory=directory, max_tokens=int(config["max_position_embeddings"]),
        provenance={"repo": entry["repo"], "revision": entry["revision"],
                    "weightsSha256": entry["files"]["model.safetensors"]["sha256"],
                    "tokenizerSha256": entry["files"]["tokenizer.json"]["sha256"]},
    )


# ----------------------------------------------------------------------------- Crivo's framing
def render(content) -> str:
    """model.py render(): a text is stripped, None is empty, anything else is compact sorted JSON."""
    if content is None:
        return ""
    if isinstance(content, str):
        return content.strip()
    return json.dumps(content, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def native(question: dict) -> tuple[str, object]:
    """A Decisions API question as Crivo's typed question: (type, criteria)."""
    options = question.get("options") or []
    if question["type"] == "boolean":
        return "noul", None
    if question["type"] == "choice":
        return "choice", {o["label"]: o.get("description") or "" for o in options}
    return "score", [o["label"] if blank(o.get("description")) else o["description"] for o in options]


def option_texts(qtype: str, criteria) -> list[str]:
    """model.py option_texts(): the text after each [OPT] marker, in sequence order."""
    if qtype == "choice":
        texts = []
        for key, description in criteria.items():
            d = render(description)
            texts.append(f"{key}: {d}" if d and d != key else str(key))
        return texts
    if qtype == "noul":  # the Decisions API gives no criteria: Crivo's trained defaults, false first
        return [NOUL_FALSE, NOUL_TRUE]
    return [f"{i}: {render(level)}" for i, level in enumerate(criteria)]


def encode(tok, opt_id: int, instructions, state, options: list[str]) -> tuple[list[int], list[int]]:
    """model.py Encoder.encode(): the sequence and the position of each [OPT] marker."""
    ids = lambda text: tok(text, add_special_tokens=False)["input_ids"] if text else []  # noqa: E731
    seq = [tok.cls_token_id, *ids(render(instructions)), tok.sep_token_id, *ids(render(state)), tok.sep_token_id]
    positions = []
    for text in options:
        positions.append(len(seq))
        seq += [opt_id, *ids(text)]
    return seq, positions


# ----------------------------------------------------------------------------- the network
def load_model(ckpt: Checkpoint):
    """model.py load(): the ModernBERT encoder of config.json (SDPA attention, as Crivo loads it), the type
    embedding and the scorer, from the F32 weights; every tensor of the file is used."""
    import torch.nn as nn
    from safetensors.torch import load_file
    from transformers import ModernBertConfig, ModernBertModel

    raw = json.loads((ckpt.directory / "config.json").read_text(encoding="utf-8"))
    decision = raw.pop("decision")
    config = ModernBertConfig(**{k: v for k, v in raw.items() if k != "architectures"})
    config._attn_implementation = "sdpa"
    encoder = ModernBertModel(config)
    state = load_file(str(ckpt.directory / "model.safetensors"))
    part = lambda prefix: {k[len(prefix):]: v.float() for k, v in state.items() if k.startswith(prefix)}  # noqa: E731
    encoder.load_state_dict(part("encoder."), strict=True)
    d = config.hidden_size
    type_embedding = nn.Embedding(len(QUESTION_TYPES), d)
    type_embedding.load_state_dict(part("type_embedding."), strict=True)
    scorer = nn.Sequential(nn.LayerNorm(d), nn.Linear(d, d), nn.GELU(), nn.Linear(d, 1))
    scorer.load_state_dict(part("scorer."), strict=True)
    extra = sorted(k for k in state if not k.startswith(("encoder.", "type_embedding.", "scorer.")))
    if extra:
        raise OracleError(f"unexpected tensors in {ckpt.model_id}: {extra[:5]}", "check the pinned revision against model.py")
    for module in (encoder, type_embedding, scorer):
        module.eval()
    return encoder, type_embedding, scorer, decision


def summary(name: str, tensor, rows: list[int], cls: bool = True) -> dict:
    """Mean, standard deviation and L2 norm (float64) of one stage, and the first values of [CLS] and of the rows the
    head reads."""
    flat = tensor.double().reshape(-1)
    head = lambda r: [float(x) for x in tensor[r, :PROBE_ROWS].float().tolist()]  # noqa: E731
    out = {"stage": name, "mean": float(flat.mean()), "std": float(flat.std(unbiased=False)), "l2": float(flat.norm())}
    if cls:
        out["cls"] = head(0)
    out["markers"] = [head(r) for r in rows]
    return out


def run(model_id: str, limit: int | None, catalog: Path, threads: int = 1) -> dict[str, bytes]:
    os.environ.setdefault("HF_HUB_OFFLINE", "1")  # everything is local: no network while answering
    import numpy as np
    import torch
    import transformers
    from transformers import AutoTokenizer

    started = time.time()
    torch.set_num_threads(threads)
    torch.set_grad_enabled(False)
    ckpt = checkpoint_of(model_id, catalog)
    tok = AutoTokenizer.from_pretrained(str(ckpt.directory))
    opt_id = tok.convert_tokens_to_ids(OPT_TOKEN)
    encoder, type_embedding, scorer, decision = load_model(ckpt)
    if decision.get("opt_token_id") != opt_id or decision.get("question_types") != QUESTION_TYPES:
        raise OracleError(f"{model_id}: config.json decision block {decision.get('opt_token_id')}/{decision.get('question_types')} "
                          f"does not match the tokenizer ([OPT] = {opt_id}) or model.py", "check the pinned revision")
    corpus = json.loads(CORPUS.read_text(encoding="utf-8"))
    requests = corpus["requests"][:limit] if limit else corpus["requests"]

    out, layers, peak = [], [], 0.0
    for n, r in enumerate(requests):
        question = r["question"]
        compiled = compile_question(question)
        qtype, criteria = native(question)
        options = option_texts(qtype, criteria)
        if len(options) != len(compiled["labels"]):
            raise OracleError(f"{r['id']}: {len(options)} options for {len(compiled['labels'])} labels", "labels must be unique")
        ids, positions = encode(tok, opt_id, question.get("prompt"), r["input"], options)
        if len(ids) > MAX_LENGTH:
            raise OracleError(f"{r['id']}: {len(ids)} tokens, above Crivo's max_length {MAX_LENGTH}", "shorten the request")
        probe = n < PROBE_REQUESTS
        captured, hooks = [], []
        if probe:
            hooks.append(encoder.embeddings.register_forward_hook(lambda _m, _i, o: captured.append(("embeddings", o))))
            for i, layer in enumerate(encoder.layers):
                hooks.append(layer.register_forward_hook(
                    lambda _m, _i, o, i=i: captured.append((f"layers.{i}", o[0] if isinstance(o, tuple) else o))))
        input_ids = torch.tensor([ids])
        h = encoder(input_ids=input_ids, attention_mask=torch.ones_like(input_ids)).last_hidden_state
        for hook in hooks:
            hook.remove()
        qid = QUESTION_TYPES[qtype]
        g = h[0, positions].float() + type_embedding(torch.tensor([qid])).float()  # crivo.py: head_fp32 — gather, then add
        s0 = scorer[0](g)
        s2 = scorer[2](scorer[1](s0))
        z = scorer[3](s2).squeeze(-1).float()
        logits = [float(x) for x in z.tolist()]
        native_p = [float(x) for x in z.double().softmax(-1).tolist()]
        p = [native_p[1], native_p[0]] if qtype == "noul" else native_p  # the corpus label order: true, false
        m = margin(p)
        peak = max(peak, max(abs(x) for x in logits))
        out.append({"id": r["id"], "apiValid": r["apiValid"], "ids": ids, "positions": positions, "qtype": qid, "options": options,
                    "logits": logits, "probabilities": p, "decision": decide(p, compiled), "margin": m, "tie": m == 0.0,
                    "nearTie": m < NEAR_TIE, "truncated": len(ids) > ckpt.max_tokens})
        if probe:
            stages = [summary(name, t[0], positions) for name, t in captured]
            stages.append(summary("final_norm", h[0], positions))
            rows = list(range(len(positions)))
            stages += [summary("type_embedding", g, rows, cls=False), summary("scorer.0", s0, rows, cls=False),
                       summary("scorer.2", s2, rows, cls=False)]
            layers.append({"id": r["id"], "tokens": len(ids), "positions": positions, "stages": stages})
        if (n + 1) % 50 == 0:
            print(f"  {n + 1}/{len(requests)}", file=sys.stderr, flush=True)

    reference = {"kind": "crivo-reference", "model": model_id,
                 "implementation": "Crivo DecisionModel rebuilt in PyTorch (FP32, CPU, batch of one) from the pinned F32 weights, "
                                   "framed as Crivo's model.py",
                 "maxTokens": ckpt.max_tokens, "questionTypes": QUESTION_TYPES, "temperature": 1.0, "nearTieMargin": NEAR_TIE,
                 "requests": out}
    files = {"reference.json": dumps(reference).encode("utf-8"),
             "layers.json": dumps({"kind": "crivo-layers", "model": model_id, "probeRows": PROBE_ROWS, "requests": layers}).encode("utf-8")}
    count = lambda key: sum(1 for o in out if o[key])  # noqa: E731
    lengths = [len(o["ids"]) for o in out]
    manifest = {"kind": "crivo-fixtures-manifest", "model": model_id, **ckpt.provenance,
                "corpus": "tests/fixtures/corpus/corpus.json",
                "command": f".venv/Scripts/python.exe -I tools/reference/crivo.py --model {model_id}"
                           + (f" --limit {limit}" if limit else "") + (f" --threads {threads}" if threads != 1 else ""),
                "dtype": "float32", "threads": threads,
                "versions": {"python": platform.python_version(), "torch": torch.__version__, "transformers": transformers.__version__,
                             "numpy": np.__version__},
                "stats": {"requests": len(out), "apiInvalid": sum(1 for o in out if not o["apiValid"]),
                          "tokens": [min(lengths), max(lengths)], "truncated": count("truncated"), "ties": count("tie"),
                          "nearTies": count("nearTie"), "maxAbsLogit": peak,
                          "byType": {k: sum(1 for o in out if o["qtype"] == QUESTION_TYPES[t]) for k, t in
                                     (("boolean", "noul"), ("choice", "choice"), ("score", "score"))}},
                "files": {name: sha256_bytes(data) for name, data in files.items()}}
    files["MANIFEST.json"] = dumps(manifest).encode("utf-8")
    print(f"{model_id}: {len(out)} requests in {time.time() - started:.1f} s", file=sys.stderr)
    return files


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--model", choices=MODELS, default=MODELS[0], help="the checkpoint (default: %(default)s)")
    parser.add_argument("--check", action="store_true", help="regenerates in memory and compares with the files")
    parser.add_argument("--limit", type=int, help="only the first N requests")
    parser.add_argument("--catalog", type=Path, default=CATALOG, help="the catalog that pins the files (default: models/catalog.json)")
    parser.add_argument("--threads", type=int, default=1, help="CPU threads (default 1, as the fixtures were made; others may differ in the last bits)")
    args = parser.parse_args(argv)
    try:
        files = run(args.model, args.limit, args.catalog, args.threads)
        out = FIXTURES / args.model
    except OracleError as error:
        print(error, file=sys.stderr)
        return 1
    if args.check:
        bad = [name for name, data in files.items() if not (out / name).exists() or (out / name).read_bytes() != data]
        if bad:
            print(f"Error: differ from {out}: {', '.join(bad)} — Fix: run without --check and review the difference", file=sys.stderr)
            return 1
        print(f"OK: {len(files)} identical files")
        return 0
    out.mkdir(parents=True, exist_ok=True)
    for name, data in files.items():
        (out / name).write_bytes(data)
    print(f"tests/fixtures/{args.model}: {len(files)} files")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
