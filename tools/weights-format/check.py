#!/usr/bin/env python3
"""The independent reader against the conformance vectors (docs/spec/weights-format.md, section 7):
each vector of tests/fixtures/weights-format/vectors.json, read by tools/weights-format/reader.py, must
give what the index says. Standard library only.

    python3 tools/weights-format/check.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))

from reader import FormatError, IntegrityError, check_manifest, read  # noqa: E402

VECTORS = ROOT / "tests" / "fixtures" / "weights-format"


def main() -> int:
    index = json.loads((VECTORS / "vectors.json").read_text(encoding="utf-8"))
    wrong = []
    for v in index["vectors"]:
        data = (VECTORS / v["file"]).read_bytes()
        try:
            if v.get("manifest"):
                check_manifest(data, json.loads((VECTORS / v["manifest"]).read_text(encoding="utf-8")))
            read(data)
            got = None
        except FormatError:
            got = "format"
        except IntegrityError:
            got = "integrity"
        want = None if v["valid"] else v["error"]
        if got != want:
            wrong.append(f"{v['file']}: expected {want or 'valid'}, got {got or 'valid'}")
    if wrong:
        print("Error: the independent reader diverges from the vectors — Fix: fix the reader or the specification\n  " + "\n  ".join(wrong))
        return 1
    print(f"OK: the independent reader approves the {len(index['vectors'])} vectors")
    return 0


if __name__ == "__main__":
    sys.exit(main())
