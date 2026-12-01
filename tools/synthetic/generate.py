#!/usr/bin/env python3
"""O Laya sintético de teste (atividade R-01): um checkpoint Laya minúsculo e determinístico.

    .venv/Scripts/python.exe -I tools/synthetic/generate.py                    # escreve no cache de modelos
    .venv/Scripts/python.exe -I tools/synthetic/generate.py --out DIR          # escreve em DIR
    .venv/Scripts/python.exe -I tools/synthetic/generate.py --check           # confere os hashes de expected.json
    .venv/Scripts/python.exe -I tools/synthetic/generate.py --update-expected # regrava expected.json (num PR, com o motivo)

Por que existe: desde a ADR 0015 o produto tem um modelo só, o Laya multilíngue; a CI não pode baixar os
644 MB dele para cada PR. Este gerador produz um checkpoint **de teste** com a mesma arquitetura — o
encoder mmBERT (ModernBERT), a cabeça de decisão tipada do Laya (embeddings por tipo de pergunta, duas
camadas de transformer, scorer LayerNorm → Linear → GELU → Linear) e o mesmo formato de pesos v1 do
motor (tools/convert/convert.py) — e pesos aleatórios de semente fixa. Ele nunca entra no catálogo de
produto: é o modelo dos testes do motor e da biblioteca na CI.

Arquivos escritos (nomes e caminhos do checkpoint publicado, para o motor e a biblioteca o lerem sem
código especial):

    config.json                     o encoder, como em multilingual/encoder/config.json
    rl_agent_config.json            as temperaturas por tipo de pergunta (a segunda camada de leitura)
    tokenizer/tokenizer.json        o tokenizador reduzido (WordPiece, o vocabulário de vocabulary.txt)
    tokenizer/tokenizer_config.json o cartão do tokenizador
    model.safetensors               os pesos no formato v1 (som-weights): matrizes em F16, vetores em F32
    model.manifest.json             o manifesto de blocos (4 MiB) com o SHA-256 de cada bloco

`--check` compara o que o gerador escreve com tools/synthetic/expected.json (tamanho e SHA-256 de cada
arquivo): a mesma semente tem de dar os mesmos bytes, em qualquer máquina. Os pesos ficam fora do git;
o gerador, o vocabulário e o expected.json ficam dentro.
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
        "_comment": "Laya sintético de teste (atividade R-01, ADR 0015): a arquitetura do Laya multilíngue com pesos aleatórios de semente fixa. Nunca entra no catálogo de produto.",
    }


def agent_config() -> dict:
    return {
        "encoder": "jhu-clsp/mmBERT-base (camada de decisão reduzida)",
        "temperature": TEMPERATURE,
        "temperature_by_options": {},
        "_comment": "Laya sintético de teste (R-01): só as temperaturas por tipo de pergunta são lidas.",
    }


def tokenizer_files(vocab: dict[str, int]) -> tuple[bytes, bytes]:
    """tokenizer.json (WordPiece, minúsculas, como o BertTokenizer) e tokenizer_config.json."""
    from tokenizers import Tokenizer, decoders, models, normalizers, pre_tokenizers

    tk = Tokenizer(models.WordPiece(vocab=dict(vocab), unk_token="[UNK]", max_input_chars_per_word=100))
    tk.normalizer = normalizers.Lowercase()
    tk.pre_tokenizer = pre_tokenizers.BertPreTokenizer()
    tk.decoder = decoders.WordPiece(prefix="##")
    tk.add_special_tokens(SPECIALS)
    text = tk.to_str()
    tokenizer = json.loads(text)
    # A serialização do tokenizers não fixa a ordem das chaves; reescrevemos com separadores estáveis.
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
            raise OracleError(f"{name}: {value.nbytes} B, não múltiplo de 4", "o motor escreve na GPU em palavras de 4 bytes")
    return out


def weights(tensors: dict, seed: int) -> tuple[bytes, dict]:
    """O arquivo do formato v1 e o manifesto de blocos, como tools/convert/convert.py os escreve."""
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
    parser.add_argument("--out", type=Path, help="pasta de saída (padrão: o cache de modelos, em synthetic/)")
    parser.add_argument("--seed", type=int, default=SEED, help="semente dos pesos (padrão: %(default)s)")
    parser.add_argument("--check", action="store_true", help="compara com tools/synthetic/expected.json")
    parser.add_argument("--update-expected", action="store_true", help="regrava tools/synthetic/expected.json")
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
            print(f"Erro: {EXPECTED} não existe — Solução: rode --update-expected uma vez e commite o arquivo", file=sys.stderr)
            return 1
        want = json.loads(EXPECTED.read_text(encoding="utf-8"))
        if want != expected:
            print(f"Erro: o modelo sintético gerado difere de {EXPECTED.name} — Solução: confira a mudança e rode --update-expected, com o motivo no PR", file=sys.stderr)
            return 1
        print(f"OK: {len(files)} arquivos idênticos aos de {EXPECTED.name} (semente {args.seed})")
        return 0
    if args.update_expected:
        EXPECTED.write_text(json.dumps(expected, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
        print(f"escrito {EXPECTED}")
    target = args.out or default_out()
    for name, data in files.items():
        path = target / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    total = sum(len(data) for data in files.values())
    print(f"{MODEL_ID}: {len(files)} arquivos, {total:,} B → {target}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
