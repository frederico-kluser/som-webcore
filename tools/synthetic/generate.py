#!/usr/bin/env python3
"""The test synthetic Laya (activity R-01): a tiny, deterministic Laya checkpoint.

    .venv/Scripts/python.exe -I tools/synthetic/generate.py                    # writes to the model cache
    .venv/Scripts/python.exe -I tools/synthetic/generate.py --out DIR          # writes to DIR
    .venv/Scripts/python.exe -I tools/synthetic/generate.py --check           # checks the hashes in expected.json
    .venv/Scripts/python.exe -I tools/synthetic/generate.py --update-expected # rewrites expected.json (in a PR, with the reason)

Why it exists: since ADR 0015 the product has a single model, the multilingual Laya; CI cannot download its
644 MB for every PR. This generator produces a **test** checkpoint with the same architecture — the
mmBERT encoder (ModernBERT), Laya's typed decision head (embeddings per question type, two
transformer layers, scorer LayerNorm → Linear → GELU → Linear) and the same weights format v1 of the
engine (tools/convert/convert.py) — and random weights of a fixed seed. It never enters the product
catalog: it is the model of the engine's and the library's tests in CI.

Files written (names and paths of the published checkpoint, so the engine and the library read them without
special code):

    config.json                     the encoder, as in multilingual/encoder/config.json
    rl_agent_config.json            the temperatures per question type (the second reading layer)
    tokenizer/tokenizer.json        the reduced tokenizer (WordPiece, the vocabulary of vocabulary.txt)
    tokenizer/tokenizer_config.json the tokenizer card
    model.safetensors               the weights in format v1 (som-weights): matrices in F16, vectors in F32
    model.manifest.json             the block manifest (4 MiB) with the SHA-256 of every block

`--check` compares what the generator writes with tools/synthetic/expected.json (size and SHA-256 of every
file): the same seed must give the same bytes, on any machine. The weights stay out of git;
the generator, the vocabulary and expected.json stay in.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "convert"))
sys.path.insert(0, str(ROOT / "tools" / "reference"))

from common import OracleError, cache_dir  # noqa: E402
from convert import DTYPES, FORMAT, FORMAT_VERSION, MANIFEST_BLOCK, Q8_BLOCK, serialize, tensor_order  # noqa: E402

MODEL_ID = "laya-synthetic"
REVISION = "2026-12-01"
SEED = 20261201
# The shapes: two encoder layers, two head layers, H = 128 (two attention heads of 64, as in mmBERT),
# the head's feed-forward 4H (it is the transformer's own layer), and the vocabulary of vocabulary.txt.
H = 128
I = 256
LAYERS = 2
HEADS = 2
HEAD_LAYERS = 2
HEAD_FF = 4 * H
MAX_TOKENS = 2048
TEMPERATURE = [1.2, 0.8, 1.0]  # choice, score, boolean (rl_agent_config.json)
# RoPE: one base per layer kind, as ModernBERT publishes (global 160000, local 10000).
ROPE_FULL, ROPE_SLIDING = 160000.0, 10000.0
LOCAL_ATTENTION = 64
SPECIALS = ["[PAD]", "[UNK]", "[CLS]", "[SEP]", "[MASK]"]
LETTERS = "abcdefghijklmnopqrstuvwxyz"
DIGITS = "0123456789"
PUNCTUATION = list(".,;:!?'\"-()[]{}<>/\\|@#$%&*=+~^_`")
EXPECTED = Path(__file__).resolve().parent / "expected.json"


def vocabulary() -> dict[str, int]:
    """The WordPiece vocabulary: the specials, the letters and digits (so any word can be spelled) and
    the words of vocabulary.txt, in that order."""
    tokens: list[str] = list(SPECIALS)
    tokens += list(LETTERS)
    tokens += [f"##{c}" for c in LETTERS]
    tokens += list(DIGITS)
    tokens += [f"##{c}" for c in DIGITS]
    tokens += PUNCTUATION
    for word in (Path(__file__).resolve().parent / "vocabulary.txt").read_text(encoding="utf-8").split():
        if len(word) <= 16 and word not in tokens:
            tokens.append(word)
    return {token: i for i, token in enumerate(tokens)}


def config(vocab: dict[str, int]) -> dict:
    return {
        "architectures": ["ModernBertModel"],
        "model_type": "modernbert",
        "hidden_size": H,
        "intermediate_size": I,
        "num_hidden_layers": LAYERS,
        "num_attention_heads": HEADS,
        "vocab_size": len(vocab),
        "norm_eps": 1e-5,
        "norm_bias": False,
        "attention_bias": False,
        "mlp_bias": False,
        "hidden_activation": "gelu",
        "local_attention": LOCAL_ATTENTION,
        "global_attn_every_n_layers": LAYERS,
        "layer_types": ["full_attention", "sliding_attention"],
        "rope_parameters": {
            "full_attention": {"rope_theta": ROPE_FULL, "rope_type": "default"},
            "sliding_attention": {"rope_theta": ROPE_SLIDING, "rope_type": "default"},
        },
        "max_position_embeddings": MAX_TOKENS,
        "pad_token_id": vocab["[PAD]"],
        "bos_token_id": vocab["[CLS]"],
        "eos_token_id": vocab["[SEP]"],
        "cls_token_id": vocab["[CLS]"],
        "sep_token_id": vocab["[SEP]"],
        "mask_token_id": vocab["[MASK]"],
        "_comment": "Test synthetic Laya (activity R-01, ADR 0015): the multilingual Laya architecture with random weights of a fixed seed. It never enters the product catalog.",
    }


def agent_config() -> dict:
    return {
        "encoder": "jhu-clsp/mmBERT-base (reduced decision head)",
        "temperature": TEMPERATURE,
        "temperature_by_options": {},
        "_comment": "Test synthetic Laya (R-01): only the temperatures per question type are read.",
    }


def tokenizer_files(vocab: dict[str, int]) -> tuple[bytes, bytes]:
    """tokenizer.json (WordPiece, lowercase, like the BertTokenizer) and tokenizer_config.json."""
    from tokenizers import Tokenizer, decoders, models, normalizers, pre_tokenizers

    tk = Tokenizer(models.WordPiece(vocab=dict(vocab), unk_token="[UNK]", max_input_chars_per_word=100))
    tk.normalizer = normalizers.Lowercase()
    tk.pre_tokenizer = pre_tokenizers.BertPreTokenizer()
    tk.decoder = decoders.WordPiece(prefix="##")
    tk.add_special_tokens(SPECIALS)
    text = tk.to_str()
    tokenizer = json.loads(text)
    # The tokenizers serialization does not fix the key order; we rewrite it with stable separators.
    data = json.dumps(tokenizer, ensure_ascii=False, indent=1, sort_keys=True, allow_nan=False) + "\n"
    config = {
        "model_max_length": MAX_TOKENS,
        "tokenizer_class": "BertTokenizer",
        "do_lower_case": True,
        "unk_token": "[UNK]",
        "pad_token": "[PAD]",
        "cls_token": "[CLS]",
        "sep_token": "[SEP]",
        "mask_token": "[MASK]",
        "model_input_names": ["input_ids", "attention_mask"],
    }
    return data.encode("utf-8"), (json.dumps(config, ensure_ascii=False, indent=1, allow_nan=False) + "\n").encode("utf-8")


def tensors(vocab: dict[str, int], seed: int) -> dict:
    """The checkpoint's tensors, as tools/convert/convert.py writes them: matrices in F16, vectors in F32."""
    import numpy as np

    rng = random.Random(seed)

    def values(n: int, scale: float, offset: float = 0.0) -> np.ndarray:
        return np.array([offset + scale * rng.uniform(-1.0, 1.0) for _ in range(n)], dtype=np.float32)

    def matrix(rows: int, cols: int, scale: float) -> np.ndarray:
        return values(rows * cols, scale).reshape(rows, cols).astype(np.float16)

    def vector(n: int, scale: float, offset: float = 0.0) -> np.ndarray:
        return values(n, scale, offset)

    out: dict[str, np.ndarray] = {
        "encoder.embeddings.tok_embeddings.weight": matrix(len(vocab), H, 0.5),
        "encoder.embeddings.norm.weight": vector(H, 0.2, 1.0),
    }
    for layer in range(LAYERS):
        if layer > 0:
            out[f"encoder.layers.{layer}.attn_norm.weight"] = vector(H, 0.2, 1.0)
        out[f"encoder.layers.{layer}.attn.Wqkv.weight"] = matrix(3 * H, H, 0.15)
        out[f"encoder.layers.{layer}.attn.Wo.weight"] = matrix(H, H, 0.15)
        out[f"encoder.layers.{layer}.mlp_norm.weight"] = vector(H, 0.2, 1.0)
        out[f"encoder.layers.{layer}.mlp.Wi.weight"] = matrix(2 * I, H, 0.15)
        out[f"encoder.layers.{layer}.mlp.Wo.weight"] = matrix(H, I, 0.15)
    out["encoder.final_norm.weight"] = vector(H, 0.2, 1.0)
    out["type_emb.weight"] = values(3 * H, 0.3).reshape(3, H)
    for head in range(HEAD_LAYERS):
        n = f"head.layers.{head}."
        out[f"{n}linear1.weight"] = matrix(HEAD_FF, H, 0.1)
        out[f"{n}linear1.bias"] = vector(HEAD_FF, 0.05)
        out[f"{n}linear2.weight"] = matrix(H, HEAD_FF, 0.05)
        out[f"{n}linear2.bias"] = vector(H, 0.05)
        out[f"{n}norm1.weight"] = vector(H, 0.2, 1.0)
        out[f"{n}norm1.bias"] = vector(H, 0.1)
        out[f"{n}norm2.weight"] = vector(H, 0.2, 1.0)
        out[f"{n}norm2.bias"] = vector(H, 0.1)
        out[f"{n}self_attn.in_proj_weight"] = matrix(3 * H, H, 0.1)
        out[f"{n}self_attn.in_proj_bias"] = vector(3 * H, 0.05)
        out[f"{n}self_attn.out_proj.weight"] = matrix(H, H, 0.1)
        out[f"{n}self_attn.out_proj.bias"] = vector(H, 0.05)
    out["scorer.0.weight"] = vector(H, 0.2, 1.0)
    out["scorer.0.bias"] = vector(H, 0.1)
    out["scorer.1.weight"] = matrix(H, H, 0.4)
    out["scorer.1.bias"] = vector(H, 0.05)
    out["scorer.3.weight"] = matrix(1, H, 0.5)
    out["scorer.3.bias"] = vector(1, 0.1)
    out["temperature"] = np.array(TEMPERATURE, dtype=np.float32)
    for name, value in out.items():
        if value.nbytes % 4:
            raise OracleError(f"{name}: {value.nbytes} B, not a multiple of 4", "the engine writes to the GPU in 4-byte words")
    return out


def weights(tensors: dict, seed: int) -> tuple[bytes, dict]:
    """The format v1 file and the block manifest, as tools/convert/convert.py writes them."""
    metadata = {
        "format": FORMAT,
        "formatVersion": str(FORMAT_VERSION),
        "variant": "f16",
        "model": MODEL_ID,
        "repo": "synthetic",
        "revision": REVISION,
        "q8Block": str(Q8_BLOCK),
        "synthetic": "true",
        "seed": str(seed),
    }
    data = serialize(tensors, metadata)
    manifest = {
        "format": FORMAT,
        "formatVersion": FORMAT_VERSION,
        "variant": "f16",
        "model": MODEL_ID,
        "file": "model.safetensors",
        "size": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "blockSize": MANIFEST_BLOCK,
        "blocks": [hashlib.sha256(data[i:i + MANIFEST_BLOCK]).hexdigest() for i in range(0, len(data), MANIFEST_BLOCK)],
        "source": {"repo": "synthetic", "revision": REVISION, "file": "model.safetensors", "sha256": hashlib.sha256(data).hexdigest()},
        "tensors": {name: {"dtype": DTYPES[str(tensors[name].dtype)], "shape": list(tensors[name].shape)} for name in tensor_order(tensors)},
    }
    return data, manifest


def build(seed: int = SEED) -> dict[str, bytes]:
    """Every file of the synthetic checkpoint, in memory: name → bytes."""
    vocab = vocabulary()
    tokenizer, tokenizer_config = tokenizer_files(vocab)
    data, manifest = weights(tensors(vocab, seed), seed)
    return {
        "config.json": (json.dumps(config(vocab), ensure_ascii=False, indent=1, allow_nan=False) + "\n").encode("utf-8"),
        "rl_agent_config.json": (json.dumps(agent_config(), ensure_ascii=False, indent=1, allow_nan=False) + "\n").encode("utf-8"),
        "tokenizer/tokenizer.json": tokenizer,
        "tokenizer/tokenizer_config.json": tokenizer_config,
        "model.safetensors": data,
        "model.manifest.json": (json.dumps(manifest, ensure_ascii=False, indent=1, allow_nan=False) + "\n").encode("utf-8"),
    }


def default_out() -> Path:
    return cache_dir() / "synthetic" / MODEL_ID / REVISION


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, help="output folder (default: the model cache, under synthetic/)")
    parser.add_argument("--seed", type=int, default=SEED, help="weights seed (default: %(default)s)")
    parser.add_argument("--check", action="store_true", help="compares with tools/synthetic/expected.json")
    parser.add_argument("--update-expected", action="store_true", help="rewrites tools/synthetic/expected.json")
    args = parser.parse_args(argv)
    try:
        files = build(args.seed)
    except OracleError as error:
        print(error, file=sys.stderr)
        return 1
    sizes = {name: {"size": len(data), "sha256": hashlib.sha256(data).hexdigest()} for name, data in files.items()}
    expected = {
        "kind": "synthetic-laya",
        "model": MODEL_ID,
        "revision": REVISION,
        "seed": args.seed,
        "architecture": {"hidden": H, "intermediate": I, "layers": LAYERS, "heads": HEADS, "headLayers": HEAD_LAYERS, "headFF": HEAD_FF, "maxTokens": MAX_TOKENS},
        "files": sizes,
    }
    if args.check:
        if not EXPECTED.exists():
            print(f"Error: {EXPECTED} does not exist — Fix: run --update-expected once and commit the file", file=sys.stderr)
            return 1
        want = json.loads(EXPECTED.read_text(encoding="utf-8"))
        if want != expected:
            print(f"Error: the generated synthetic model differs from {EXPECTED.name} — Fix: check the change and run --update-expected, with the reason in the PR", file=sys.stderr)
            return 1
        print(f"OK: {len(files)} files identical to those of {EXPECTED.name} (seed {args.seed})")
        return 0
    if args.update_expected:
        EXPECTED.write_text(json.dumps(expected, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
        print(f"wrote {EXPECTED}")
    target = args.out or default_out()
    for name, data in files.items():
        path = target / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    total = sum(len(data) for data in files.values())
    print(f"{MODEL_ID}: {len(files)} files, {total:,} B → {target}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
