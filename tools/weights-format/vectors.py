#!/usr/bin/env python3
"""Os vetores de conformidade do formato de pesos v1 (docs/spec/weights-format.md, seção 7).

Escreve em tests/fixtures/weights-format/ arquivos pequenos, válidos e inválidos, e o índice
`vectors.json` com o que cada um deve dar: válido (os tensores e os bytes de dados) ou inválido, com a
classe do erro (`format` ou `integrity`) e o motivo. Determinístico: o mesmo código escreve os mesmos
bytes. Só a biblioteca padrão.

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
BLOCK = 64  # blocos pequenos: os vetores têm de caber em poucos bytes


def pattern(n: int, seed: int) -> bytes:
    """Bytes determinísticos (um gerador congruente)."""
    out = bytearray(n)
    x = seed or 1
    for i in range(n):
        x = (x * 1103515245 + 12345) % 2147483648
        out[i] = x >> 16 & 0xFF
    return bytes(out)


def container(tensors: list[tuple[str, str, list[int], bytes]], metadata: dict | None = None, *, order=None, pad: int = 8) -> bytes:
    """Um arquivo do formato: os tensores encostados, na ordem dada; o cabeçalho completado com espaços
    até um múltiplo de `pad` (como os escritores do safetensors fazem)."""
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
    """Cada vetor: nome, bytes, manifesto opcional e o que deve dar."""
    v: list[dict] = []

    def ok(name, data, *, man=None, why):
        v.append({"name": name, "data": data, "manifest": man, "valid": True, "why": why})

    def bad(name, data, error, why, *, man=None):
        v.append({"name": name, "data": data, "manifest": man, "valid": False, "error": error, "why": why})

    # Válidos.
    ok("valid-minimal", container([("w", "F32", [2, 2], pattern(16, 1))]), why="um tensor F32 [2, 2]")
    ok("valid-all-dtypes", container([
        ("f32", "F32", [3], pattern(12, 2)), ("f16", "F16", [2, 2], pattern(8, 3)), ("bf16", "BF16", [2], pattern(4, 4)),
        ("i8", "I8", [4], pattern(4, 5)), ("u8", "U8", [4], pattern(4, 6)), ("i32", "I32", [1, 2], pattern(8, 7)),
    ], {"note": "todos os tipos"}), why="os seis tipos, com metadados")
    ok("valid-scalar-and-empty", container([("scalar", "F32", [], pattern(4, 8)), ("empty", "F32", [0, 3], b""), ("after", "U8", [4], pattern(4, 9))]),
       why="um escalar (shape []) e um tensor de zero bytes no meio")
    ok("valid-q8", container([("m.weight", "I8", [2, 64], pattern(128, 10)), ("m.weight_scale", "F16", [2, 2], pattern(8, 11))], {"q8Block": "32"}),
       why="uma matriz I8 com as escalas F16 e o q8Block nos metadados")
    ok("valid-off-grid", container([("bias", "F16", [1], pattern(2, 12)), ("next", "F32", [2], pattern(8, 13))]),
       why="um tensor fora da grade de 4 bytes (F16 [1]) empurra o seguinte")
    ok("valid-header-order", container([("a", "F32", [1], pattern(4, 14)), ("b", "F32", [1], pattern(4, 15)), ("c", "F32", [1], pattern(4, 16))],
                                       order=lambda e: list(reversed(e))),
       why="o cabeçalho lista os tensores fora da ordem do arquivo")
    multi = container([("big", "U8", [200], pattern(200, 17))])
    ok("valid-with-manifest", multi, man=manifest(multi), why="um arquivo com o manifesto, em blocos de 64 bytes")
    ok("valid-no-padding", container([("w", "U8", [3], pattern(3, 18))], pad=1), why="o cabeçalho sem espaços de enchimento")
    ok("valid-integral-numbers", raw_header(b'{"w":{"dtype":"F32","shape":[2.0],"data_offsets":[0,8e0]}}', pattern(8, 25)),
       why="números de valor inteiro escritos com fração ou expoente (2.0, 8e0) valem como inteiros")

    # Inválidos: formato.
    good = container([("w", "F32", [2], pattern(8, 19))])
    bad("invalid-short", b"\x01\x00\x00", "format", "menos de 8 bytes")
    bad("invalid-header-beyond-file", struct.pack("<Q", 1000) + b"{}", "format", "o cabeçalho passa do fim do arquivo")
    bad("invalid-header-too-large", struct.pack("<Q", (1 << 20) + 1) + b"{}", "format", "cabeçalho acima de 1 MiB")
    bad("invalid-not-json", raw_header(b"{not json}"), "format", "o cabeçalho não é JSON")
    bad("invalid-not-utf8", raw_header(b'{"\xff":{}}'), "format", "o cabeçalho não é UTF-8")
    bad("invalid-array", raw_header(b"[1,2,3]"), "format", "o cabeçalho é uma lista")
    bad("invalid-dtype", raw_header(json.dumps({"w": {"dtype": "F64", "shape": [1], "data_offsets": [0, 8]}}).encode(), pattern(8, 20)),
        "format", "tipo F64, fora da lista")
    bad("invalid-shape", raw_header(json.dumps({"w": {"dtype": "U8", "shape": [-1], "data_offsets": [0, 0]}}).encode()),
        "format", "shape negativo")
    bad("invalid-offsets", raw_header(json.dumps({"w": {"dtype": "U8", "shape": [2], "data_offsets": [2, 0]}}).encode(), pattern(2, 21)),
        "format", "data_offsets invertidos")
    bad("invalid-size", raw_header(json.dumps({"w": {"dtype": "F32", "shape": [2], "data_offsets": [0, 4]}}).encode(), pattern(4, 22)),
        "format", "F32 [2] pede 8 bytes, os offsets dão 4")
    bad("invalid-gap", raw_header(json.dumps({"a": {"dtype": "U8", "shape": [2], "data_offsets": [0, 2]}, "b": {"dtype": "U8", "shape": [2], "data_offsets": [4, 6]}}).encode(), pattern(6, 23)),
        "format", "uma lacuna entre dois tensores")
    bad("invalid-overlap", raw_header(json.dumps({"a": {"dtype": "U8", "shape": [4], "data_offsets": [0, 4]}, "b": {"dtype": "U8", "shape": [4], "data_offsets": [2, 6]}}).encode(), pattern(6, 24)),
        "format", "dois tensores sobrepostos")
    bad("invalid-trailing", good + b"\x00", "format", "um byte depois do último tensor")
    bad("invalid-truncated", good[:-1], "format", "o arquivo acaba antes do último tensor")
    bad("invalid-metadata", raw_header(json.dumps({"__metadata__": {"q8Block": 32}, "w": {"dtype": "U8", "shape": [1], "data_offsets": [0, 1]}}).encode(), b"\x00"),
        "format", "um valor de metadados que não é texto")
    bad("invalid-nan", raw_header(b'{"w":{"dtype":"U8","shape":[NaN],"data_offsets":[0,1]}}', b"\x00"), "format", "NaN no cabeçalho (não é JSON)")
    bad("invalid-metadata-null", raw_header(b'{"__metadata__":null,"w":{"dtype":"U8","shape":[1],"data_offsets":[0,1]}}', b"\x00"),
        "format", "__metadata__ nulo")
    bad("invalid-dtype-inherited", raw_header(b'{"w":{"dtype":"constructor","shape":[1],"data_offsets":[0,1]}}', b"\x00"),
        "format", "um tipo que é o nome de uma propriedade herdada de objeto")
    bad("invalid-duplicate-name", raw_header(b'{"w":{"dtype":"U8","shape":[2],"data_offsets":[0,2]},"w":{"dtype":"U8","shape":[2],"data_offsets":[2,4]}}', pattern(4, 26)),
        "format", "o mesmo nome duas vezes, com offsets diferentes")
    bad("invalid-fraction", raw_header(b'{"w":{"dtype":"U8","shape":[1.5],"data_offsets":[0,1]}}', b"\x00"), "format", "shape com fração")
    bad("invalid-tensor-not-object", raw_header(b'{"w":null}'), "format", "a descrição de um tensor é null")

    # Inválidos: integridade (o arquivo segue o formato; o manifesto diz outros bytes).
    m = manifest(multi)
    flipped = bytearray(multi)
    flipped[len(multi) - 5] ^= 0x01
    bad("invalid-block-hash", bytes(flipped), "integrity", "um bit trocado no último bloco", man=m)
    # 201 bytes ainda são 4 blocos de 64: o manifesto só difere no tamanho.
    bad("invalid-manifest-size", multi, "integrity", "o manifesto diz um byte a mais", man=dict(m, size=len(multi) + 1))
    bad("invalid-manifest-block-size", multi, "integrity", "um blockSize que não é múltiplo de 4", man=dict(m, blockSize=63, blocks=[hashlib.sha256(multi[i:i + 63]).hexdigest() for i in range(0, len(multi), 63)]))
    bad("invalid-manifest-block-count", multi, "integrity", "um hash de bloco a menos no manifesto", man=dict(m, blocks=m["blocks"][:-1]))
    bad("invalid-manifest-block-too-large", multi, "integrity", "um blockSize acima de 64 MiB (o leitor guardaria o bloco inteiro)",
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
        print(f"Erro: vetores desatualizados: {', '.join(changed)} — Solução: python3 tools/weights-format/vectors.py")
        return 1
    print(f"OK: {len(index)} vetores em {OUT.relative_to(ROOT)}" + ("" if check else f" ({len(changed)} arquivo(s) escrito(s))"))
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true", help="só confere que os vetores no disco são os deste código")
    sys.exit(write(parser.parse_args().check))
