#!/usr/bin/env python3
"""The block manifest of a pinned weights file as published — for models the engine reads without
conversion (Laya: the F16 file of the pinned revision, streamed from its source).

    python3 tools/convert/manifest.py --model laya-multilingual

Writes <cache>/derived/<repo>/<revision>/som/<model>/original.manifest.json (per model: two checkpoints
can share a repository and a revision, as the two Laya checkpoints of convaiinnovations/laya do): the file's size and SHA-256 and
the SHA-256 of every 4 MiB block, in the format of tools/convert/convert.py, so the engine checks each
block before it reaches the GPU (K-03). The file is first checked against models/catalog.json.
Deterministic: the same file gives the same manifest.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "reference"))
sys.path.insert(0, str(ROOT / "tools" / "convert"))

from common import OracleError, catalog_entry, cache_dir, model_dir  # noqa: E402

FORMAT = "som-weights"
FORMAT_VERSION = 0
MANIFEST_BLOCK = 4 * 1024 * 1024


def weights_of(entry: dict) -> str:
    """The model's one weights file (model.safetensors, or multilingual/model.safetensors)."""
    names = [name for name, f in entry["files"].items() if f["role"] == "weights" and name.endswith(".safetensors")]
    if len(names) != 1:
        raise OracleError(f"{entry['id']}: {len(names)} arquivos de pesos safetensors no catálogo", "o manifesto precisa de exatamente um")
    return names[0]


def manifest_of(entry: dict) -> dict:
    weights = weights_of(entry)
    directory = model_dir(entry, files=[weights])
    path = directory / weights
    whole = hashlib.sha256()
    blocks = []
    size = 0
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(MANIFEST_BLOCK), b""):
            whole.update(block)
            blocks.append(hashlib.sha256(block).hexdigest())
            size += len(block)
    pin = entry["files"][weights]
    if size != pin["size"] or whole.hexdigest() != pin["sha256"]:
        raise OracleError(f"{path} não confere com o catálogo", f"python3 tools/fetch_model.py {entry['id']}")
    return {
        "format": FORMAT,
        "formatVersion": FORMAT_VERSION,
        "variant": "original",
        "model": entry["id"],
        "file": weights,
        "size": size,
        "sha256": whole.hexdigest(),
        "blockSize": MANIFEST_BLOCK,
        "blocks": blocks,
        "source": {"repo": entry["repo"], "revision": entry["revision"], "file": weights, "sha256": pin["sha256"]},
    }


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--model", required=True, help="id em models/catalog.json")
    parser.add_argument("--out", type=Path, help="pasta de saída (padrão: o cache de modelos, em derived/)")
    args = parser.parse_args(argv)
    try:
        entry = catalog_entry(args.model)
        manifest = manifest_of(entry)
    except OracleError as error:
        print(error, file=sys.stderr)
        return 1
    target = args.out or cache_dir() / "derived" / entry["repo"] / entry["revision"] / "som" / entry["id"]
    target.mkdir(parents=True, exist_ok=True)
    out = target / "original.manifest.json"
    out.write_text(json.dumps(manifest, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(f"{entry['id']}: {manifest['size']:,} B, {len(manifest['blocks'])} blocos de {MANIFEST_BLOCK} B → {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
