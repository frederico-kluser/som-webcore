#!/usr/bin/env python3
"""The Laya oracle (`laya-multilingual`): PyTorch FP32 answers of the pinned Laya checkpoint on the golden corpus
of the P-04, framed exactly as Chrome's `laya` backend frames a Decisions API query — the reference for
the engine's port of Laya (ADR 0011).

    .venv/Scripts/python.exe -I tools/reference/laya.py            # writes tests/fixtures/laya-multilingual/
    .venv/Scripts/python.exe -I tools/reference/laya.py --check    # regenerates in memory, compares byte for byte
    .venv/Scripts/python.exe -I tools/reference/laya.py --limit 20 # the first 20 valid requests (a quick look)
    .venv/Scripts/python.exe -I tools/reference/laya.py --model laya-synthetic      # the CI's test model (R-01)

The network is Laya's own `DecisionModel` (rl_common.py at the pinned revision, Apache-2.0,
convaiinnovations), rebuilt here from what the revision publishes and never imported — code downloaded
with a model does not run in this project: the ModernBERT-large encoder of `encoder/config.json`, the
question-type embedding added to every position, two pre-norm `nn.TransformerEncoderLayer`s (16 heads,
ReLU, feed-forward 4096), the hidden state gathered at each option's [MASK] marker, and the scorer
(LayerNorm → Linear → GELU → Linear). Every file is checked by SHA-256 against models/catalog.json.

The framing is Chrome's, not that of Laya's training script (Chromium, `services/on_device_model/
decision/laya_query_adapter.cc` and `chrome/browser/ai/ai_laya_decision_model.cc`, read on main):

    [CLS] <type> question: <prompt> [SEP] [MASK] <option 0> … [MASK] <option k> [SEP] <input> [SEP]

- boolean options are [true, false], described with Laya's trained texts ("yes, the statement holds",
  "no, the statement does not hold"); choice options are "<label>" or "<label>: <description>"; score
  options are "level <i>: <description, or the label when it is blank>"; each option is cut to 48 tokens;
- the prefix budget is max_seq_len − 8, with Chrome's uniform option truncation when it is tight;
- literal special-token strings become a space and special-token ids are dropped after encoding;
- probabilities are softmax(logits / T[type]) over the question's options, with one temperature per
  question type (choice, score, boolean): Laya's `temperature` in rl_agent_config.json. Laya's own API
  refines the choice temperature by the number of options; Chrome does not, and neither does this.

The `laya-synthetic` model is the test checkpoint of activity R-01 (tools/synthetic/generate.py): the
same network, with two encoder layers and H = 128, random weights of a fixed seed, and a reduced
tokenizer — the CI compares the engine against it without downloading the 644 MB file. Its folder is
the generator's output (`<cache>/synthetic/laya-synthetic/<revision>`), never the product catalog.

The decision follows the project's contract (RFC-0003, Chrome 160.0.8195): `label` is the most likely
option (the first one on ties), `confidence` its probability, `score` the expected level over the
0-based option positions of a score question (the labels are display-only). Chrome cuts an input that
does not fit in max_seq_len; the library refuses it, so such a request is marked `truncated`.
"""
from __future__ import annotations

import argparse
import json
import platform
import sys
from dataclasses import dataclass
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from common import (FIXTURES, OracleError, catalog_entry, compile_question, decide, dumps, margin,  # noqa: E402
                    model_dir, sha256_bytes, sha256_file)

CORPUS = FIXTURES / "corpus" / "corpus.json"
MODELS = ("laya-multilingual", "laya-synthetic")  # the catalog's one Laya (ADR 0014) and the CI's test model (R-01)
SYNTHETIC = "laya-synthetic"
FILES = ["encoder/config.json", "rl_agent_config.json", "tokenizer/tokenizer.json", "tokenizer/tokenizer_config.json", "model.safetensors"]
NEAR_TIE = 0.01


@dataclass
class Checkpoint:
    """Where one model's files are: the pinned revision in the cache, or the synthetic generator's output."""

    model_id: str
    directory: Path  # the folder with the tokenizer and the weights
    config: Path  # the encoder's config.json
    weights: Path
    tokenizer: Path
    agent: Path
    max_seq_len: int
    provenance: dict  # repo, revision, weightsSha256, tokenizerSha256, command
    synthetic: bool = False


def synthetic_dir() -> Path:
    """The synthetic checkpoint's folder: what tools/synthetic/generate.py writes by default."""
    from common import cache_dir

    expected = json.loads((Path(__file__).resolve().parents[1] / "synthetic" / "expected.json").read_text(encoding="utf-8"))
    return cache_dir() / "synthetic" / SYNTHETIC / expected["revision"]


def checkpoint_of(model_id: str) -> Checkpoint:
    """The files of the model, checked by SHA-256 against the catalog (or against the generator's hashes)."""
    if model_id == SYNTHETIC:
        directory = synthetic_dir()
        expected = json.loads((Path(__file__).resolve().parents[1] / "synthetic" / "expected.json").read_text(encoding="utf-8"))
        for name, pin in expected["files"].items():
            path = directory / name
            if not path.exists() or path.stat().st_size != pin["size"] or sha256_file(path) != pin["sha256"]:
                raise OracleError(f"{name} missing or with a different hash in {directory}", "python3 tools/synthetic/generate.py")
        config = json.loads((directory / "config.json").read_text(encoding="utf-8"))
        return Checkpoint(
            model_id=model_id, directory=directory, config=directory / "config.json", weights=directory / "model.safetensors",
            tokenizer=directory / "tokenizer", agent=directory / "rl_agent_config.json", max_seq_len=config["max_position_embeddings"],
            provenance={
                "repo": "synthetic", "revision": expected["revision"], "seed": expected["seed"],
                "weightsSha256": expected["files"]["model.safetensors"]["sha256"],
                "tokenizerSha256": expected["files"]["tokenizer/tokenizer.json"]["sha256"],
                "generator": "tools/synthetic/generate.py",
            },
            synthetic=True,
        )
    entry = catalog_entry(model_id)
    folder = prefix_of(entry)
    directory = model_dir(entry, files=[folder + f for f in FILES]) / folder
    return Checkpoint(
        model_id=model_id, directory=directory, config=directory / "encoder" / "config.json", weights=directory / "model.safetensors",
        tokenizer=directory / "tokenizer", agent=directory / "rl_agent_config.json", max_seq_len=entry["architecture"]["maxTokens"],
        provenance={
            "repo": entry["repo"], "revision": entry["revision"],
            "weightsSha256": entry["files"][folder + "model.safetensors"]["sha256"],
            "tokenizerSha256": entry["files"][folder + "tokenizer/tokenizer.json"]["sha256"],
        },
    )


def prefix_of(entry: dict) -> str:
    """Where the checkpoint sits in the repository: "multilingual/" for laya-multilingual."""
    name = next(n for n in entry["files"] if n.endswith("rl_agent_config.json"))
    return name[: -len("rl_agent_config.json")]

# Chrome's laya backend (laya_query_adapter.cc, ai_laya_decision_model.cc).
LAYA_QTYPE = {"choice": 0, "score": 1, "boolean": 2}
TYPE_NAME = {"choice": "choice", "score": "score", "boolean": "noul"}
BOOLEAN_DESCRIPTIONS = ["yes, the statement holds", "no, the statement does not hold"]
SPECIAL_STRINGS = ["[CLS]", "<bos>", "[SEP]", "<eos>", "[PAD]", "<pad>", "[MASK]", "<mask>"]
FRAMING_TOKENS, MIN_INPUT_TOKENS, MAX_OPTION_TOKENS, MIN_OPTION_TOKENS, TARGET_HEAD_TOKENS, MIN_HEAD_TOKENS = 4, 4, 48, 4, 16, 8
MAX_OPTIONS = 16
ASCII_WHITESPACE = " \t\n\v\f\r"

PROBE_ROWS = 8
PROBE_REQUESTS = 8


# ----------------------------------------------------------------------------- Chrome's framing
class Tokenizer:
    """Chrome's LayaQueryAdapter::Tokenizer over the model's own tokenizer.json."""

    def __init__(self, tok):
        self.tok = tok
        self.cls, self.sep, self.pad, self.mask = tok.cls_token_id, tok.sep_token_id, tok.pad_token_id, tok.mask_token_id
        self.special = {self.cls, self.sep, self.pad, self.mask}

    def __call__(self, text: str) -> list[int]:
        if not text:
            return []
        for token in SPECIAL_STRINGS:
            text = text.replace(token, " ")
        return [i for i in self.tok(text, add_special_tokens=False)["input_ids"] if i not in self.special]


def ascii_blank(text: str) -> bool:
    return not text.strip(ASCII_WHITESPACE)


def options_of(question: dict) -> list[tuple[str, str]]:
    """(label, description) in the Decisions API order, as Chrome hands them to the laya backend."""
    if question["type"] == "boolean":
        return [("true", BOOLEAN_DESCRIPTIONS[0]), ("false", BOOLEAN_DESCRIPTIONS[1])]
    # RFC-0003: every "score" question carries its explicit options; there is no default scale.
    return [(o["label"], o.get("description") or "") for o in (question.get("options") or [])]


def render_option(label: str, description: str, index: int, kind: str) -> str:
    if kind == "score":
        return f"level {index}: {label if ascii_blank(description) else description}"
    return label if ascii_blank(description) else f"{label}: {description}"


def build_prefix(tk: Tokenizer, question: dict, max_seq_len: int) -> tuple[list[int], list[int]]:
    """LayaQueryAdapter::Create for one question: the prefix ids and the [MASK] marker positions."""
    kind = question["type"]
    head_max_len = max_seq_len - FRAMING_TOKENS - MIN_INPUT_TOKENS
    head = tk(f"{TYPE_NAME[kind]} question: {question['prompt']}")
    options = [[tk.mask] + tk(" " + render_option(label, description, i, kind))[:MAX_OPTION_TOKENS]
               for i, (label, description) in enumerate(options_of(question))]
    if not 2 <= len(options) <= MAX_OPTIONS:
        raise OracleError(f"{question['id']}: {len(options)} options", f"the Laya accepts 2 to {MAX_OPTIONS}")
    total = sum(len(o) for o in options)
    remaining = max(0, head_max_len - total)
    if remaining < TARGET_HEAD_TOKENS:
        reserved = TARGET_HEAD_TOKENS if head_max_len >= TARGET_HEAD_TOKENS + len(options) * MIN_OPTION_TOKENS else min(head_max_len, MIN_HEAD_TOKENS)
        per = max(MIN_OPTION_TOKENS, (head_max_len - reserved) // len(options))
        options = [o[:per] for o in options]
        total = sum(len(o) for o in options)
        remaining = max(0, head_max_len - total)
    if remaining < min(len(head), MIN_HEAD_TOKENS):
        raise OracleError(f"{question['id']}: the options do not fit in {max_seq_len} tokens", "shorten the options")
    prefix = [tk.cls] + head[:remaining] + [tk.sep]
    markers = []
    for option in options:
        if len(prefix) + 1 < max_seq_len:
            markers.append(len(prefix))
        prefix += option
    prefix.append(tk.sep)
    if len(markers) != len(options) or len(prefix) + 1 > max_seq_len:
        raise OracleError(f"{question['id']}: the options do not fit in {max_seq_len} tokens", "shorten the options")
    return prefix, markers


def build_sequence(tk: Tokenizer, prefix: list[int], text: str, max_seq_len: int) -> tuple[list[int], bool]:
    """LayaQueryAdapter::ProcessInput: the prefix, the input that fits, and the closing [SEP]."""
    ids = tk(text)
    room = max_seq_len - len(prefix) - 1 if max_seq_len > len(prefix) + 1 else 0
    return prefix + ids[:room] + [tk.sep], len(ids) > room


# ----------------------------------------------------------------------------- the network
def load_model(ckpt: Checkpoint):
    """The checkpoint's network in PyTorch: the encoder from the config, the head and the scorer from the
    weights file. Every checkpoint of the project has the same names, so the synthetic model loads here too."""
    import torch
    import torch.nn as nn
    from safetensors.torch import load_file
    from transformers import AutoConfig, AutoModel

    config = AutoConfig.from_pretrained(ckpt.config.parent)
    config.reference_compile = False
    encoder = AutoModel.from_config(config, attn_implementation="eager")
    state = {k: v.float() for k, v in load_file(str(ckpt.weights)).items()}
    part = lambda prefix: {k[len(prefix):]: v for k, v in state.items() if k.startswith(prefix)}  # noqa: E731
    encoder.load_state_dict(part("encoder."), strict=True)
    d = config.hidden_size
    layer = nn.TransformerEncoderLayer(d, max(1, d // 64), 4 * d, 0.0, batch_first=True, norm_first=True)
    head = nn.TransformerEncoder(layer, 2, enable_nested_tensor=False)
    head.load_state_dict(part("head."), strict=True)
    type_emb = nn.Embedding(3, d)
    type_emb.load_state_dict(part("type_emb."), strict=True)
    scorer = nn.Sequential(nn.LayerNorm(d), nn.Linear(d, d), nn.GELU(), nn.Linear(d, 1))
    scorer.load_state_dict(part("scorer."), strict=True)
    for module in (encoder, head, type_emb, scorer):
        module.eval()
    return encoder, head, type_emb, scorer


class ReducedTokenizer:
    """The synthetic model's tokenizer through the `tokenizers` library: the same three members Chrome's
    adapter uses (the special ids and the encoding)."""

    def __init__(self, path: Path):
        from tokenizers import Tokenizer as Raw

        self.tok = Raw.from_file(str(path))
        self.cls = self.tok.token_to_id("[CLS]")
        self.sep = self.tok.token_to_id("[SEP]")
        self.pad = self.tok.token_to_id("[PAD]")
        self.mask = self.tok.token_to_id("[MASK]")
        self.special = {self.cls, self.sep, self.pad, self.mask}

    def __call__(self, text: str) -> list[int]:
        if not text:
            return []
        for token in SPECIAL_STRINGS:
            text = text.replace(token, " ")
        return [i for i in self.tok.encode(text, add_special_tokens=False).ids if i not in self.special]


def summary(name: str, tensor, positions: list[int]) -> dict:
    flat = tensor[0].double().reshape(-1)
    head = lambda r: [float(x) for x in tensor[0, r, :PROBE_ROWS].float().tolist()]  # noqa: E731
    return {"stage": name, "mean": float(flat.mean()), "std": float(flat.std(unbiased=False)), "l2": float(flat.norm()),
            "cls": head(0), "markers": [head(p) for p in positions]}


def run(model_id: str, limit: int | None) -> dict[str, bytes]:
    import math

    import numpy as np
    import torch
    import transformers

    torch.set_num_threads(1)
    torch.set_grad_enabled(False)
    ckpt = checkpoint_of(model_id)
    agent = json.loads(ckpt.agent.read_text(encoding="utf-8"))
    temperature = [float(t) for t in agent["temperature"]]
    max_seq_len = ckpt.max_seq_len
    if ckpt.synthetic:
        tk = ReducedTokenizer(ckpt.tokenizer / "tokenizer.json")
    else:
        from transformers import AutoTokenizer

        tk = Tokenizer(AutoTokenizer.from_pretrained(ckpt.tokenizer))
    encoder, head, type_emb, scorer = load_model(ckpt)
    depth = len(encoder.layers)
    probe_layers = sorted({0, depth // 3, (2 * depth) // 3, depth - 1})
    corpus = json.loads(CORPUS.read_text(encoding="utf-8"))
    requests = [r for r in corpus["requests"] if r.get("apiValid")]
    if limit:
        requests = requests[:limit]

    out, layers = [], []
    for n, r in enumerate(requests):
        question = r["question"]
        compiled = compile_question(question)
        prefix, positions = build_prefix(tk, question, max_seq_len)
        ids, truncated = build_sequence(tk, prefix, r["input"], max_seq_len)
        qtype = LAYA_QTYPE[question["type"]]
        captured, hooks = {}, []
        if n < PROBE_REQUESTS:
            for i in probe_layers:
                hooks.append(encoder.layers[i].register_forward_hook(
                    lambda _m, _i, o, i=i: captured.__setitem__(f"encoder.layers.{i}", o[0] if isinstance(o, tuple) else o)))
        input_ids = torch.tensor([ids])
        h = encoder(input_ids=input_ids, attention_mask=torch.ones_like(input_ids)).last_hidden_state
        for hook in hooks:
            hook.remove()
        stages = [("encoder.final", h)]
        h = h + type_emb(torch.tensor([qtype]))[:, None, :]
        stages.append(("type_emb", h))
        for i, layer in enumerate(head.layers):
            h = layer(h)
            stages.append((f"head.layers.{i}", h))
        logits = [float(x) for x in scorer(h[0, positions, :]).squeeze(-1).tolist()]
        t = max(temperature[qtype], 1.0e-3)
        z = [v / t for v in logits]
        top = max(z)
        e = [math.exp(v - top) for v in z]
        p = [v / sum(e) for v in e]
        m = margin(p)
        out.append({"id": r["id"], "ids": ids, "positions": positions, "qtype": qtype, "temperature": t, "logits": logits,
                    "probabilities": p, "decision": decide(p, compiled), "margin": m, "tie": m == 0.0, "nearTie": m < NEAR_TIE,
                    "truncated": truncated})
        if n < PROBE_REQUESTS:
            layers.append({"id": r["id"], "tokens": len(ids),
                           "stages": [summary(name, tensor, positions) for name, tensor in list(captured.items()) + stages]})
        if (n + 1) % 25 == 0:
            print(f"  {n + 1}/{len(requests)}", file=sys.stderr, flush=True)

    implementation = ("Laya DecisionModel rebuilt in PyTorch (FP32, CPU, one thread, batch of one) from the synthetic "
                      "checkpoint's F16 weights (R-01), framed as Chrome's laya backend" if ckpt.synthetic else
                      "Laya DecisionModel rebuilt in PyTorch (FP32, CPU, one thread, batch of one) from the pinned F16 weights, framed as Chrome's laya backend")
    reference = {"kind": "laya-reference", "model": model_id, "synthetic": ckpt.synthetic,
                 "implementation": implementation,
                 "maxSeqLen": max_seq_len, "temperature": temperature, "nearTieMargin": NEAR_TIE, "requests": out}
    files = {"reference.json": dumps(reference).encode("utf-8"),
             "layers.json": dumps({"kind": "laya-layers", "model": model_id, "probeRows": PROBE_ROWS, "requests": layers}).encode("utf-8")}
    count = lambda key: sum(1 for o in out if o[key])  # noqa: E731
    lengths = [len(o["ids"]) for o in out]
    manifest = {"kind": "laya-fixtures-manifest", "model": model_id,
                **ckpt.provenance,
                **({"synthetic": True} if ckpt.synthetic else {}),
                "corpus": "tests/fixtures/corpus/corpus.json",
                "command": f".venv/Scripts/python.exe -I tools/reference/laya.py --model {model_id}" + (f" --limit {limit}" if limit else ""),
                "versions": {"python": platform.python_version(), "torch": torch.__version__, "transformers": transformers.__version__, "numpy": np.__version__},
                "stats": {"requests": len(out), "tokens": [min(lengths), max(lengths)], "truncated": count("truncated"), "ties": count("tie"),
                          "nearTies": count("nearTie"), "byType": {k: sum(1 for o in out if o["qtype"] == v) for k, v in LAYA_QTYPE.items()}},
                "files": {name: sha256_bytes(data) for name, data in files.items()}}
    files["MANIFEST.json"] = dumps(manifest).encode("utf-8")
    return files


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--model", choices=MODELS, default=MODELS[0], help="the checkpoint (default: %(default)s)")
    parser.add_argument("--check", action="store_true", help="regenerates in memory and compares with the files")
    parser.add_argument("--limit", type=int, help="only the first N valid requests")
    args = parser.parse_args(argv)
    try:
        files = run(args.model, args.limit)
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
