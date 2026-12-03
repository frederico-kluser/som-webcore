#!/usr/bin/env python3
"""Independent reader of the weights format v1 (docs/spec/weights-format.md).

Written only from the specification, without reading the engine's code: it checks a weights file and,
if present, its manifest, and returns the tensors or the error, with the class the specification gives
it: `FormatError` (the file does not follow the format) or `IntegrityError` (the bytes are not the ones
of the manifest).

    python3 tools/weights-format/reader.py <file> [--manifest <manifest.json>]

Standard library only. Exits with 0 (valid), 1 (FormatError) or 2 (IntegrityError).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import struct
import sys
from pathlib import Path

# Section 2.3 of the specification: the dtypes and the bytes per element.
DTYPE_BYTES = {"F32": 4, "F16": 2, "BF16": 2, "I8": 1, "U8": 1, "I32": 4}
# Section 2.1: the maximum header size.
MAX_HEADER = 1 << 20
# Section 3: the manifest.
MANIFEST_FORMAT = "som-weights"
MANIFEST_VERSIONS = (0, 1)
MAX_BLOCK = 64 * 1024 * 1024
SAFE = (1 << 53) - 1


class FormatError(Exception):
    """The file, or the manifest, does not follow the format."""


class IntegrityError(Exception):
    """The bytes are not the ones the manifest says."""


def _strict_json(raw: bytes):
    try:
        text = raw.decode("utf-8", errors="strict")
    except UnicodeDecodeError as error:
        raise FormatError(f"the header is not UTF-8 ({error})") from error

    def no_duplicates(pairs):
        keys = [k for k, _ in pairs]
        if len(keys) != len(set(keys)):
            raise FormatError("the header repeats a name")
        return dict(pairs)

    try:
        return json.loads(text, object_pairs_hook=no_duplicates, parse_constant=lambda c: (_ for _ in ()).throw(FormatError(f"JSON value not allowed: {c}")))
    except FormatError:
        raise
    except (ValueError, RecursionError) as error:
        raise FormatError(f"the header is not JSON ({error})") from error


def _safe_int(value) -> bool:
    """A JSON number with an integer value between 0 and 2⁵³ − 1 (section 2.2): 2, 2.0 and 2e0 are the same."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    if isinstance(value, float) and not value.is_integer():
        return False
    return 0 <= value <= SAFE


def read(data: bytes) -> dict:
    """Checks a whole weights file (section 2) and returns the header read."""
    if len(data) < 8:
        raise FormatError("the file has fewer than 8 bytes")
    (n,) = struct.unpack("<Q", data[:8])
    if n < 2 or n > MAX_HEADER:
        raise FormatError(f"header of {n} bytes, outside 2 to {MAX_HEADER}")
    if 8 + n > len(data):
        raise FormatError("the file ends before the end of the header")
    header = _strict_json(data[8:8 + n])
    if not isinstance(header, dict):
        raise FormatError("the header is not an object")
    metadata = header.pop("__metadata__", {})
    if not isinstance(metadata, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in metadata.items()):
        raise FormatError("__metadata__ must be an object of texts")
    tensors = []
    for name, info in header.items():
        if not isinstance(info, dict):
            raise FormatError(f"{name}: the description is not an object")
        dtype, shape, offsets = info.get("dtype"), info.get("shape"), info.get("data_offsets")
        if dtype not in DTYPE_BYTES:
            raise FormatError(f"{name}: unknown dtype {dtype!r}")
        if not isinstance(shape, list) or not all(_safe_int(d) for d in shape):
            raise FormatError(f"{name}: invalid shape")
        if not isinstance(offsets, list) or len(offsets) != 2 or not all(_safe_int(o) for o in offsets) or offsets[0] > offsets[1]:
            raise FormatError(f"{name}: invalid data_offsets")
        shape = [int(d) for d in shape]
        offsets = [int(o) for o in offsets]
        count = 1
        for d in shape:
            count *= d
        nbytes = count * DTYPE_BYTES[dtype]
        if offsets[1] - offsets[0] != nbytes:
            raise FormatError(f"{name}: {offsets[1] - offsets[0]} bytes, {dtype} {shape} asks for {nbytes}")
        tensors.append({"name": name, "dtype": dtype, "shape": shape, "begin": offsets[0], "end": offsets[1]})
    tensors.sort(key=lambda t: (t["begin"], t["end"]))
    cursor = 0
    for t in tensors:
        if t["begin"] != cursor:
            raise FormatError(f"{t['name']} starts at {t['begin']}, expected {cursor} (gap or overlap)")
        cursor = t["end"]
    if len(data) != 8 + n + cursor:
        raise FormatError(f"the file has {len(data)} bytes; the header asks for {8 + n + cursor}")
    return {"headerBytes": n, "dataOffset": 8 + n, "dataBytes": cursor, "metadata": metadata, "tensors": tensors}


def check_manifest(data: bytes, manifest, *, whole_file: bool = True) -> None:
    """Checks the bytes against the manifest (section 3). A manifest that does not describe a file (invalid
    fields, blockSize that is not a multiple of 4, wrong number of blocks) is an integrity error, like
    the bytes that do not match (section 6). `whole_file`: also checks the SHA-256 of the whole file, which
    the specification leaves optional for streaming readers."""
    if not isinstance(manifest, dict) or manifest.get("format") != MANIFEST_FORMAT or manifest.get("formatVersion") not in MANIFEST_VERSIONS:
        raise IntegrityError("not a som-weights manifest")
    size, block, blocks, whole = manifest.get("size"), manifest.get("blockSize"), manifest.get("blocks"), manifest.get("sha256")
    if not _safe_int(size) or not _safe_int(block) or not isinstance(blocks, list) or not isinstance(whole, str):
        raise IntegrityError("manifest with invalid fields")
    if block == 0 or block % 4 != 0 or block > MAX_BLOCK:
        raise IntegrityError(f"blockSize {block}: must be a multiple of 4, from 4 bytes to 64 MiB")
    if any(not isinstance(b, str) or len(b) != 64 for b in blocks):
        raise IntegrityError("manifest with invalid hashes")
    if len(blocks) != (size + block - 1) // block:
        raise IntegrityError(f"{len(blocks)} blocks for {size} bytes of {block}")
    if len(data) != size:
        raise IntegrityError(f"the file has {len(data)} bytes; the manifest says {size}")
    for i, expected in enumerate(blocks):
        got = hashlib.sha256(data[i * block:(i + 1) * block]).hexdigest()
        if got != expected:
            raise IntegrityError(f"block {i}: SHA-256 {got}, the manifest says {expected}")
    if whole_file and hashlib.sha256(data).hexdigest() != whole:
        raise IntegrityError("the SHA-256 of the whole file does not match")


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("file", type=Path)
    parser.add_argument("--manifest", type=Path)
    args = parser.parse_args(argv)
    data = args.file.read_bytes()
    try:
        if args.manifest:
            check_manifest(data, json.loads(args.manifest.read_text(encoding="utf-8")))
        header = read(data)
    except FormatError as error:
        print(f"FormatError: {error}")
        return 1
    except IntegrityError as error:
        print(f"IntegrityError: {error}")
        return 2
    print(json.dumps({"tensors": len(header["tensors"]), "dataBytes": header["dataBytes"], "metadata": header["metadata"]}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
