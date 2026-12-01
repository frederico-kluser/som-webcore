#!/usr/bin/env python3
"""Leitor independente do formato de pesos v1 (docs/spec/weights-format.md).

Escrito só a partir da especificação, sem ler o código do motor: confere um arquivo de pesos e, se
houver, o seu manifesto, e devolve os tensores ou o erro, com a classe que a especificação dá a ele:
`FormatError` (o arquivo não segue o formato) ou `IntegrityError` (os bytes não são os do manifesto).

    python3 tools/weights-format/reader.py <arquivo> [--manifest <manifesto.json>]

Só a biblioteca padrão. Sai com 0 (válido), 1 (FormatError) ou 2 (IntegrityError).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import struct
import sys
from pathlib import Path

# Seção 2.3 da especificação: os tipos e os bytes por elemento.
DTYPE_BYTES = {"F32": 4, "F16": 2, "BF16": 2, "I8": 1, "U8": 1, "I32": 4}
# Seção 2.1: o tamanho máximo do cabeçalho.
MAX_HEADER = 1 << 20
# Seção 3: o manifesto.
MANIFEST_FORMAT = "som-weights"
MANIFEST_VERSIONS = (0, 1)
MAX_BLOCK = 64 * 1024 * 1024
SAFE = (1 << 53) - 1


class FormatError(Exception):
    """O arquivo, ou o manifesto, não segue o formato."""


class IntegrityError(Exception):
    """Os bytes não são os que o manifesto diz."""


def _strict_json(raw: bytes):
    try:
        text = raw.decode("utf-8", errors="strict")
    except UnicodeDecodeError as error:
        raise FormatError(f"o cabeçalho não é UTF-8 ({error})") from error

    def no_duplicates(pairs):
        keys = [k for k, _ in pairs]
        if len(keys) != len(set(keys)):
            raise FormatError("o cabeçalho repete um nome")
        return dict(pairs)

    try:
        return json.loads(text, object_pairs_hook=no_duplicates, parse_constant=lambda c: (_ for _ in ()).throw(FormatError(f"valor JSON não permitido: {c}")))
    except FormatError:
        raise
    except (ValueError, RecursionError) as error:
        raise FormatError(f"o cabeçalho não é JSON ({error})") from error


def _safe_int(value) -> bool:
    """Um número JSON de valor inteiro entre 0 e 2⁵³ − 1 (seção 2.2): 2, 2.0 e 2e0 são o mesmo."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    if isinstance(value, float) and not value.is_integer():
        return False
    return 0 <= value <= SAFE


def read(data: bytes) -> dict:
    """Confere um arquivo de pesos inteiro (seção 2) e devolve o cabeçalho lido."""
    if len(data) < 8:
        raise FormatError("o arquivo tem menos de 8 bytes")
    (n,) = struct.unpack("<Q", data[:8])
    if n < 2 or n > MAX_HEADER:
        raise FormatError(f"cabeçalho de {n} bytes, fora de 2 a {MAX_HEADER}")
    if 8 + n > len(data):
        raise FormatError("o arquivo acaba antes do fim do cabeçalho")
    header = _strict_json(data[8:8 + n])
    if not isinstance(header, dict):
        raise FormatError("o cabeçalho não é um objeto")
    metadata = header.pop("__metadata__", {})
    if not isinstance(metadata, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in metadata.items()):
        raise FormatError("__metadata__ precisa ser um objeto de textos")
    tensors = []
    for name, info in header.items():
        if not isinstance(info, dict):
            raise FormatError(f"{name}: a descrição não é um objeto")
        dtype, shape, offsets = info.get("dtype"), info.get("shape"), info.get("data_offsets")
        if dtype not in DTYPE_BYTES:
            raise FormatError(f"{name}: tipo {dtype!r} desconhecido")
        if not isinstance(shape, list) or not all(_safe_int(d) for d in shape):
            raise FormatError(f"{name}: shape inválido")
        if not isinstance(offsets, list) or len(offsets) != 2 or not all(_safe_int(o) for o in offsets) or offsets[0] > offsets[1]:
            raise FormatError(f"{name}: data_offsets inválido")
        shape = [int(d) for d in shape]
        offsets = [int(o) for o in offsets]
        count = 1
        for d in shape:
            count *= d
        nbytes = count * DTYPE_BYTES[dtype]
        if offsets[1] - offsets[0] != nbytes:
            raise FormatError(f"{name}: {offsets[1] - offsets[0]} bytes, {dtype} {shape} pede {nbytes}")
        tensors.append({"name": name, "dtype": dtype, "shape": shape, "begin": offsets[0], "end": offsets[1]})
    tensors.sort(key=lambda t: (t["begin"], t["end"]))
    cursor = 0
    for t in tensors:
        if t["begin"] != cursor:
            raise FormatError(f"{t['name']} começa em {t['begin']}, esperado {cursor} (lacuna ou sobreposição)")
        cursor = t["end"]
    if len(data) != 8 + n + cursor:
        raise FormatError(f"o arquivo tem {len(data)} bytes; o cabeçalho pede {8 + n + cursor}")
    return {"headerBytes": n, "dataOffset": 8 + n, "dataBytes": cursor, "metadata": metadata, "tensors": tensors}


def check_manifest(data: bytes, manifest, *, whole_file: bool = True) -> None:
    """Confere os bytes contra o manifesto (seção 3). Um manifesto que não descreve um arquivo (campos
    inválidos, blockSize que não é múltiplo de 4, número de blocos errado) é erro de integridade, como
    os bytes que não batem (seção 6). `whole_file`: confere também a SHA-256 do arquivo inteiro, o que a
    especificação deixa opcional para quem lê em streaming."""
    if not isinstance(manifest, dict) or manifest.get("format") != MANIFEST_FORMAT or manifest.get("formatVersion") not in MANIFEST_VERSIONS:
        raise IntegrityError("não é um manifesto som-weights")
    size, block, blocks, whole = manifest.get("size"), manifest.get("blockSize"), manifest.get("blocks"), manifest.get("sha256")
    if not _safe_int(size) or not _safe_int(block) or not isinstance(blocks, list) or not isinstance(whole, str):
        raise IntegrityError("manifesto com campos inválidos")
    if block == 0 or block % 4 != 0 or block > MAX_BLOCK:
        raise IntegrityError(f"blockSize {block}: deve ser um múltiplo de 4, de 4 bytes a 64 MiB")
    if any(not isinstance(b, str) or len(b) != 64 for b in blocks):
        raise IntegrityError("manifesto com hashes inválidos")
    if len(blocks) != (size + block - 1) // block:
        raise IntegrityError(f"{len(blocks)} blocos para {size} bytes de {block}")
    if len(data) != size:
        raise IntegrityError(f"o arquivo tem {len(data)} bytes; o manifesto diz {size}")
    for i, expected in enumerate(blocks):
        got = hashlib.sha256(data[i * block:(i + 1) * block]).hexdigest()
        if got != expected:
            raise IntegrityError(f"bloco {i}: SHA-256 {got}, o manifesto diz {expected}")
    if whole_file and hashlib.sha256(data).hexdigest() != whole:
        raise IntegrityError("a SHA-256 do arquivo inteiro não bate")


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
