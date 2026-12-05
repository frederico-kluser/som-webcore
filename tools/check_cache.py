#!/usr/bin/env python3
"""Checks the model cache against models/catalog.json: the size and the SHA-256 of every file of
the given models (catalog ids), with the evidence printed. The scheduled routine runs it after
fetch_model.py, before any test, so a tampered file in a restored cache never reaches a test.

Usage:
    python3 tools/check_cache.py laya-multilingual [crivo-17m ...]

Exit codes: 0 every file matches · 1 a file is missing or differs · 2 invalid usage.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_model import cache_dir, sha256  # noqa: E402

CATALOG = Path(__file__).resolve().parent.parent / "models" / "catalog.json"


def main(ids: list[str]) -> int:
    if not ids:
        print("Error: no model given — Fix: python3 tools/check_cache.py <catalog id> [...]", file=sys.stderr)
        return 2
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    known = {m["id"]: m for m in catalog["models"]}
    unknown = [i for i in ids if i not in known]
    if unknown:
        print(f"Error: not in the catalog: {', '.join(unknown)} — Fix: use the ids of models/catalog.json", file=sys.stderr)
        return 2
    failures = 0
    for model_id in ids:
        model = known[model_id]
        folder = cache_dir() / model["repo"] / model["revision"]
        for name, pin in model["files"].items():
            path = folder / name
            if not path.is_file():
                print(f"MISSING   {model_id} {name}")
                failures += 1
                continue
            size, digest = path.stat().st_size, sha256(path)
            ok = size == pin["size"] and digest == pin["sha256"]
            print(f"{'ok       ' if ok else 'DIFFERENT'} {model_id} {name} {size} B sha256={digest}")
            failures += 0 if ok else 1
    if failures:
        print(f"Error: {failures} file(s) missing or outside the catalog — Fix: rebuild the cache with python3 tools/fetch_model.py {' '.join(ids)}", file=sys.stderr)
        return 1
    print(f"OK: {len(ids)} model(s), every file with the catalog's SHA-256")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
