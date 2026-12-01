"""Converts the pinned checkpoints into the engine's weight artifacts (activities K-02 and C-04).

    .venv/Scripts/python.exe -I tools/convert/convert.py                 # every variant of ts-ettin-17m
    .venv/Scripts/python.exe -I tools/convert/convert.py --variant q8f16 # only the default artifact
    .venv/Scripts/python.exe -I tools/convert/convert.py --model laya-multilingual --variant q8

Variants (ROADMAP §6.2, decision 2: FP16 weights, 8-bit embeddings, arithmetic in f32):

  f32    every tensor in F32, as published (the parity baseline)
  f16    the matrices (embedding table, Wqkv, Wo, Wi, mlp.Wo) in F16; norms and the decision head in F32
  q8f16  the default artifact: the embedding table in 8 bits, symmetric, one F16 scale per block of
         32 values of a row (round(x / s), s = f16(max|x| / 127)); the other matrices in F16; norms
         and the head in F32
  q8     the embedding table and every encoder layer matrix in 8 bits, the same way (each with its
         F16 `<name>_scale`); norms in F32

Laya (laya-multilingual): only q8 — the original is the published F16 file, which the
engine reads as it is. The decision head stays as published (its matrices and the type embedding in
F16); its vectors go to F32, so every tensor keeps the 4-byte grid (the file's 2-byte scorer bias
would not). The artifact of each Laya model goes to its own folder: the two share a repository and
a revision.

The container is safetensors (8-byte little-endian header length, a JSON header, raw little-endian
data): a standard any tool reads, and that the engine reads as a stream (the header first, then
each tensor straight to its GPU buffer). The confidence head (confidence.*) is left out: the
Decisions API defines confidence as the top probability (RFC-0001, section 3.1).

Next to each artifact, <variant>.manifest.json carries the file's SHA-256 and the SHA-256 of every
4 MiB block, so a reader can verify each block as it arrives (K-03).

Output: <cache>/derived/<repo>/<revision>/som/<variant>.safetensors (the cache of
tools/fetch_model.py; weights never enter git). Deterministic: the same input gives the same bytes.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "reference"))

from common import OracleError, catalog_entry, model_dir, sha256_file  # noqa: E402

FORMAT = "som-weights"
FORMAT_VERSION = 0
Q8_BLOCK = 32
MANIFEST_BLOCK = 4 * 1024 * 1024
VARIANTS = ("f32", "f16", "q8f16", "q8")
# What a run without --variant writes for TS-Ettin (the CI's artifacts); q8 only when asked.
DEFAULT_VARIANTS = ("f32", "f16", "q8f16")
MATRICES = ("attn.Wqkv.weight", "attn.Wo.weight", "mlp.Wi.weight", "mlp.Wo.weight")
EMBEDDINGS = "encoder.embeddings.tok_embeddings.weight"


def is_matrix(name: str) -> bool:
    return name == EMBEDDINGS or (name.startswith("encoder.layers.") and name.endswith(MATRICES))


def quantize_q8(table):
    """Symmetric 8-bit per block of 32 along each row, with the F16-rounded scale used to quantize."""
    import numpy as np

    rows, cols = table.shape
    if cols % Q8_BLOCK:
        raise OracleError(f"a largura {cols} não é múltipla de {Q8_BLOCK}", "use outro bloco para este modelo")
    blocks = table.astype(np.float32).reshape(rows, cols // Q8_BLOCK, Q8_BLOCK)
    absmax = np.abs(blocks).max(axis=2)
    scale16 = (absmax / np.float32(127.0)).astype(np.float16)
    scale = scale16.astype(np.float32)[:, :, None]
    with np.errstate(divide="ignore", invalid="ignore"):
        q = np.where(scale > 0, np.rint(blocks / np.where(scale > 0, scale, 1)), 0)
    q = np.clip(q, -127, 127).astype(np.int8).reshape(rows, cols)
    return q, scale16


DTYPES = {"float32": "F32", "float16": "F16", "int8": "I8", "uint8": "U8"}


def tensor_order(names):
    """Small tensors first (head, norms), then the layers in order, the embedding table last."""
    def key(name):
        if name == EMBEDDINGS or name == EMBEDDINGS + "_scale":
            return (2, 0, name)
        if name.startswith("encoder.layers."):
            return (1, int(name.split(".")[2]), name)
        return (0, 0, name)
    return sorted(names, key=key)


def serialize(tensors: dict, metadata: dict) -> bytes:
    """safetensors, written here so that every byte is deterministic (the Rust writer orders the
    metadata through a hash map): 8-byte little-endian header length, a compact JSON header padded
    with spaces to 8 bytes, then the tensors back to back, little-endian, in `tensor_order`."""
    import struct

    import numpy as np

    header = {"__metadata__": dict(sorted(metadata.items()))}
    offset = 0
    order = tensor_order(tensors)
    for name in order:
        t = tensors[name]
        header[name] = {"dtype": DTYPES[str(t.dtype)], "shape": list(t.shape), "data_offsets": [offset, offset + t.nbytes]}
        offset += t.nbytes
    text = json.dumps(header, separators=(",", ":"), ensure_ascii=True).encode("ascii")
    text += b" " * (-len(text) % 8)
    body = b"".join(np.ascontiguousarray(tensors[name]).astype(tensors[name].dtype.newbyteorder("<"), copy=False).tobytes() for name in order)
    return struct.pack("<Q", len(text)) + text + body


def is_laya(entry: dict) -> bool:
    """A Laya checkpoint: its decision head is configured by an rl_agent_config.json."""
    return any(name.endswith("rl_agent_config.json") for name in entry["files"])


def weights_file(entry: dict) -> str:
    """The checkpoint's weights file: model.safetensors, or multilingual/model.safetensors."""
    names = [name for name, f in entry["files"].items() if f.get("role") == "weights" and name.endswith(".safetensors")]
    if len(names) != 1:
        raise OracleError(f"{entry['id']}: {len(names)} arquivos de pesos safetensors no catálogo", "a conversão precisa de exatamente um")
    return names[0]


def convert(entry: dict, variant: str) -> tuple[bytes, dict]:
    import numpy as np
    from safetensors.numpy import load, load_file

    laya = is_laya(entry)
    if laya and variant != "q8":
        raise OracleError(f"{entry['id']}: a variante {variant} não existe para o Laya", "use --variant q8 (o original é o arquivo publicado)")
    weights = weights_file(entry)
    directory = model_dir(entry, (weights,))
    source = load_file(str(directory / weights))
    tensors = {}
    for name in sorted(source):
        if name.startswith("confidence."):
            continue
        value = source[name]
        if variant == "q8" and is_matrix(name):
            q, scale = quantize_q8(value)
            tensors[name] = q
            tensors[name + "_scale"] = scale
        elif laya:
            tensors[name] = value if value.ndim >= 2 else value.astype(np.float32)
        elif variant == "f32" or not is_matrix(name):
            tensors[name] = value.astype(np.float32)
        elif variant == "q8f16" and name == EMBEDDINGS:
            q, scale = quantize_q8(value)
            tensors[name] = q
            tensors[name + "_scale"] = scale
        else:
            tensors[name] = value.astype(np.float16)
    for name, value in tensors.items():
        if value.nbytes % 4:
            raise OracleError(f"{name} tem {value.nbytes} bytes, não múltiplo de 4", "o leitor escreve na GPU em palavras de 4 bytes")
    metadata = {
        "format": FORMAT,
        "formatVersion": str(FORMAT_VERSION),
        "variant": variant,
        "model": entry["id"],
        "repo": entry["repo"],
        "revision": entry["revision"],
        "sourceSha256": entry["files"][weights]["sha256"],
        "q8Block": str(Q8_BLOCK),
    }
    data = serialize(tensors, metadata)
    check = load(data)  # the reference reader accepts the file and gives back every tensor, bit for bit
    for name, value in tensors.items():
        if check[name].dtype != value.dtype or not np.array_equal(check[name], value):
            raise OracleError(f"{name} não volta igual do arquivo", "confira o serializador em tools/convert/convert.py")
    blocks = [hashlib.sha256(data[i:i + MANIFEST_BLOCK]).hexdigest() for i in range(0, len(data), MANIFEST_BLOCK)]
    manifest = {
        "format": FORMAT,
        "formatVersion": FORMAT_VERSION,
        "variant": variant,
        "model": entry["id"],
        "file": f"{variant}.safetensors",
        "size": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "blockSize": MANIFEST_BLOCK,
        "blocks": blocks,
        "source": {"repo": entry["repo"], "revision": entry["revision"], "file": weights, "sha256": entry["files"][weights]["sha256"]},
        "tensors": {name: {"dtype": DTYPES[str(tensors[name].dtype)], "shape": list(tensors[name].shape)} for name in tensor_order(tensors)},
    }
    return data, manifest


def output_dir(entry: dict) -> Path:
    from common import cache_dir

    base = cache_dir() / "derived" / entry["repo"] / entry["revision"] / "som"
    return base / entry["id"] if is_laya(entry) else base


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--model", default="ts-ettin-17m", help="id em models/catalog.json")
    parser.add_argument("--variant", choices=VARIANTS, action="append", help="variante (padrão: todas)")
    parser.add_argument("--out", type=Path, help="pasta de saída (padrão: o cache de modelos, em derived/)")
    args = parser.parse_args(argv)
    try:
        entry = catalog_entry(args.model)
        target = args.out or output_dir(entry)
        target.mkdir(parents=True, exist_ok=True)
        for variant in args.variant or (("q8",) if is_laya(entry) else DEFAULT_VARIANTS):
            data, manifest = convert(entry, variant)
            (target / manifest["file"]).write_bytes(data)
            (target / f"{variant}.manifest.json").write_text(json.dumps(manifest, indent=1) + "\n", encoding="utf-8", newline="\n")
            check = sha256_file(target / manifest["file"])
            if check != manifest["sha256"]:
                raise OracleError(f"{manifest['file']} gravado com hash diferente", "confira o disco e repita")
            print(f"{variant:6s} {manifest['size']:>10,d} B  sha256={manifest['sha256'][:16]}…  {target / manifest['file']}")
    except OracleError as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
