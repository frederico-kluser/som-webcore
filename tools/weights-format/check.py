#!/usr/bin/env python3
"""O leitor independente contra os vetores de conformidade (docs/spec/weights-format.md, seção 7):
cada vetor de tests/fixtures/weights-format/vectors.json, lido por tools/weights-format/reader.py, tem
de dar o que o índice diz. Só a biblioteca padrão.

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
            wrong.append(f"{v['file']}: esperado {want or 'válido'}, deu {got or 'válido'}")
    if wrong:
        print("Erro: o leitor independente diverge dos vetores — Solução: corrija o leitor ou a especificação\n  " + "\n  ".join(wrong))
        return 1
    print(f"OK: o leitor independente aprova os {len(index['vectors'])} vetores")
    return 0


if __name__ == "__main__":
    sys.exit(main())
