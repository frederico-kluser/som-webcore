#!/usr/bin/env python3
"""The conformance vectors of the weights format v1 (docs/spec/weights-format.md, section 7).

Writes to tests/fixtures/weights-format/ small files, valid and invalid, and the index
`vectors.json` with what each one must give: valid (the tensors and the data bytes) or invalid, with the
error class (`format` or `integrity`) and the reason. Deterministic: the same code writes the same
bytes. Standard library only.

    python3 tools/weights-format/vectors.py [--check]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "tests" / "fixtures" / "weights-format"
BLOCK = 64  # small blocks: the vectors must fit in a few bytes


def pattern(n: int, seed: int) -> bytes:
    """Deterministic bytes (a linear congruential generator)."""
    out = bytearray(n)
    x = seed or 1
    for i in range(n):
        x = (x * 1103515245 + 12345) % 2147483648
        out[i] = x >> 16 & 0xFF
    return bytes(out)


def container(tensors: list[tuple[str, str, list[int], bytes]], metadata: dict | None = None, *, order=None, pad: int = 8) -> bytes:
    """A file of the format: the tensors back to back, in the given order; the header padded with spaces
    up to a multiple of `pad` (as the safetensors writers do)."""
    header: dict = {}
    if metadata is not None:
        header["__metadata__"] = metadata
    offset = 0
    entries = []
    for name, dtype, shape, data in tensors:
        entries.append((name, {"dtype": dtype, "shape": shape, "data_offsets": [offset, offset + len(data)]}))
        offset += len(data)
    for name, info in (order(entries) if order else entries):
        header[name] = info
    raw = json.dumps(header, separators=(",", ":")).encode("utf-8")
    raw += b" " * ((-(8 + len(raw))) % pad)
    return struct.pack("<Q", len(raw)) + raw + b"".join(t[3] for t in tensors)


def manifest(data: bytes, block: int = BLOCK) -> dict:
    blocks = [hashlib.sha256(data[i:i + block]).hexdigest() for i in range(0, len(data), block)]
    return {"format": "som-weights", "formatVersion": 0, "variant": "vector", "model": "vector", "file": "weights.safetensors",
            "size": len(data), "sha256": hashlib.sha256(data).hexdigest(), "blockSize": block, "blocks": blocks}


def raw_header(header_json: bytes, data: bytes = b"") -> bytes:
    return struct.pack("<Q", len(header_json)) + header_json + data


def vectors() -> list[dict]:
    """Each vector: name, bytes, optional manifest and what it must give."""
    v: list[dict] = []

    def ok(name, data, *, man=None, why):
        v.append({"name": name, "data": data, "manifest": man, "valid": True, "why": why})

    def bad(name, data, error, why, *, man=None):
        v.append({"name": name, "data": data, "manifest": man, "valid": False, "error": error, "why": why})

    # Valid.
    ok("valid-minimal", container([("w", "F32", [2, 2], pattern(16, 1))]), why="an F32 [2, 2] tensor")
    ok("valid-all-dtypes", container([
        ("f32", "F32", [3], pattern(12, 2)), ("f16", "F16", [2, 2], pattern(8, 3)), ("bf16", "BF16", [2], pattern(4, 4)),
        ("i8", "I8", [4], pattern(4, 5)), ("u8", "U8", [4], pattern(4, 6)), ("i32", "I32", [1, 2], pattern(8, 7)),
    ], {"note": "all dtypes"}), why="the six dtypes, with metadata")
    ok("valid-scalar-and-empty", container([("scalar", "F32", [], pattern(4, 8)), ("empty", "F32", [0, 3], b""), ("after", "U8", [4], pattern(4, 9))]),
       why="a scalar (shape []) and a zero-byte tensor in the middle")
    ok("valid-q8", container([("m.weight", "I8", [2, 64], pattern(128, 10)), ("m.weight_scale", "F16", [2, 2], pattern(8, 11))], {"q8Block": "32"}),
       why="an I8 matrix with the F16 scales and q8Block in the metadata")
    ok("valid-off-grid", container([("bias", "F16", [1], pattern(2, 12)), ("next", "F32", [2], pattern(8, 13))]),
       why="a tensor off the 4-byte grid (F16 [1]) pushes the next one")
    ok("valid-header-order", container([("a", "F32", [1], pattern(4, 14)), ("b", "F32", [1], pattern(4, 15)), ("c", "F32", [1], pattern(4, 16))],
                                       order=lambda e: list(reversed(e))),
       why="the header lists the tensors out of file order")
    multi = container([("big", "U8", [200], pattern(200, 17))])
    ok("valid-with-manifest", multi, man=manifest(multi), why="a file with the manifest, in 64-byte blocks")
    ok("valid-no-padding", container([("w", "U8", [3], pattern(3, 18))], pad=1), why="the header with no padding")
    ok("valid-integral-numbers", raw_header(b'{"w":{"dtype":"F32","shape":[2.0],"data_offsets":[0,8e0]}}', pattern(8, 25)),
       why="integer-valued numbers written with a fraction or exponent (2.0, 8e0) count as integers")

    # Invalid: format.
    good = container([("w", "F32", [2], pattern(8, 19))])
    bad("invalid-short", b"\x01\x00\x00", "format", "fewer than 8 bytes")
    bad("invalid-header-beyond-file", struct.pack("<Q", 1000) + b"{}", "format", "the header goes past the end of the file")
    bad("invalid-header-too-large", struct.pack("<Q", (1 << 20) + 1) + b"{}", "format", "header above 1 MiB")
    bad("invalid-not-json", raw_header(b"{not json}"), "format", "the header is not JSON")
    bad("invalid-not-utf8", raw_header(b'{"\xff":{}}'), "format", "the header is not UTF-8")
    bad("invalid-array", raw_header(b"[1,2,3]"), "format", "the header is a list")
    bad("invalid-dtype", raw_header(json.dumps({"w": {"dtype": "F64", "shape": [1], "data_offsets": [0, 8]}}).encode(), pattern(8, 20)),
        "format", "F64 dtype, outside the list")
    bad("invalid-shape", raw_header(json.dumps({"w": {"dtype": "U8", "shape": [-1], "data_offsets": [0, 0]}}).encode()),
        "format", "negative shape")
    bad("invalid-offsets", raw_header(json.dumps({"w": {"dtype": "U8", "shape": [2], "data_offsets": [2, 0]}}).encode(), pattern(2, 21)),
        "format", "inverted data_offsets")
    bad("invalid-size", raw_header(json.dumps({"w": {"dtype": "F32", "shape": [2], "data_offsets": [0, 4]}}).encode(), pattern(4, 22)),
        "format", "F32 [2] asks for 8 bytes, the offsets give 4")
    bad("invalid-gap", raw_header(json.dumps({"a": {"dtype": "U8", "shape": [2], "data_offsets": [0, 2]}, "b": {"dtype": "U8", "shape": [2], "data_offsets": [4, 6]}}).encode(), pattern(6, 23)),
        "format", "a gap between two tensors")
    bad("invalid-overlap", raw_header(json.dumps({"a": {"dtype": "U8", "shape": [4], "data_offsets": [0, 4]}, "b": {"dtype": "U8", "shape": [4], "data_offsets": [2, 6]}}).encode(), pattern(6, 24)),
        "format", "two overlapping tensors")
    bad("invalid-trailing", good + b"\x00", "format", "a byte after the last tensor")
    bad("invalid-truncated", good[:-1], "format", "the file ends before the last tensor")
    bad("invalid-metadata", raw_header(json.dumps({"__metadata__": {"q8Block": 32}, "w": {"dtype": "U8", "shape": [1], "data_offsets": [0, 1]}}).encode(), b"\x00"),
        "format", "a metadata value that is not text")
    bad("invalid-nan", raw_header(b'{"w":{"dtype":"U8","shape":[NaN],"data_offsets":[0,1]}}', b"\x00"), "format", "NaN in the header (not JSON)")
    bad("invalid-metadata-null", raw_header(b'{"__metadata__":null,"w":{"dtype":"U8","shape":[1],"data_offsets":[0,1]}}', b"\x00"),
        "format", "__metadata__ null")
    bad("invalid-dtype-inherited", raw_header(b'{"w":{"dtype":"constructor","shape":[1],"data_offsets":[0,1]}}', b"\x00"),
        "format", "a dtype that is the name of an object's inherited property")
    bad("invalid-duplicate-name", raw_header(b'{"w":{"dtype":"U8","shape":[2],"data_offsets":[0,2]},"w":{"dtype":"U8","shape":[2],"data_offsets":[2,4]}}', pattern(4, 26)),
        "format", "the same name twice, with different offsets")
    bad("invalid-fraction", raw_header(b'{"w":{"dtype":"U8","shape":[1.5],"data_offsets":[0,1]}}', b"\x00"), "format", "shape with a fraction")
    bad("invalid-tensor-not-object", raw_header(b'{"w":null}'), "format", "a tensor's description is null")

    # Invalid: integrity (the file follows the format; the manifest says other bytes).
    m = manifest(multi)
    flipped = bytearray(multi)
    flipped[len(multi) - 5] ^= 0x01
    bad("invalid-block-hash", bytes(flipped), "integrity", "a flipped bit in the last block", man=m)
    # 201 bytes are still 4 blocks of 64: the manifest differs only in the size.
    bad("invalid-manifest-size", multi, "integrity", "the manifest says one byte more", man=dict(m, size=len(multi) + 1))
    bad("invalid-manifest-block-size", multi, "integrity", "a blockSize that is not a multiple of 4", man=dict(m, blockSize=63, blocks=[hashlib.sha256(multi[i:i + 63]).hexdigest() for i in range(0, len(multi), 63)]))
    bad("invalid-manifest-block-count", multi, "integrity", "one block hash fewer in the manifest", man=dict(m, blocks=m["blocks"][:-1]))
    bad("invalid-manifest-block-too-large", multi, "integrity", "a blockSize above 64 MiB (the reader would hold the whole block)",
        man=dict(m, blockSize=128 * 1024 * 1024, blocks=[hashlib.sha256(multi).hexdigest()]))
    return v


def write(check: bool) -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    index = []
    changed = []
    for vec in vectors():
        name = vec["name"]
        files = {f"{name}.safetensors": vec["data"]}
        if vec["manifest"] is not None:
            files[f"{name}.manifest.json"] = (json.dumps(vec["manifest"], indent=1) + "\n").encode("utf-8")
        for fname, content in files.items():
            path = OUT / fname
            if not path.exists() or path.read_bytes() != content:
                changed.append(fname)
                if not check:
                    path.write_bytes(content)
        entry = {"file": f"{name}.safetensors", "valid": vec["valid"], "why": vec["why"]}
        if vec["manifest"] is not None:
            entry["manifest"] = f"{name}.manifest.json"
        if not vec["valid"]:
            entry["error"] = vec["error"]
        index.append(entry)
    body = (json.dumps({"format": "weights-format-v1-vectors", "spec": "docs/spec/weights-format.md", "vectors": index}, ensure_ascii=False, indent=1) + "\n").encode("utf-8")
    if not (OUT / "vectors.json").exists() or (OUT / "vectors.json").read_bytes() != body:
        changed.append("vectors.json")
        if not check:
            (OUT / "vectors.json").write_bytes(body)
    if check and changed:
        print(f"Error: outdated vectors: {', '.join(changed)} — Fix: python3 tools/weights-format/vectors.py")
        return 1
    print(f"OK: {len(index)} vectors in {OUT.relative_to(ROOT)}" + ("" if check else f" ({len(changed)} file(s) written)"))
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true", help="only checks that the vectors on disk are the ones from this code")
    sys.exit(write(parser.parse_args().check))
