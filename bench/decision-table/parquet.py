"""A small Parquet reader in pure Python (standard library only) for the decision table's build.

The table's build may use the standard library only, and most of its sources publish Parquet files. This
reader covers what those files use and refuses the rest with a clear error, so that a format it does not
know never turns into wrong data:

- the footer in Thrift's compact protocol (FileMetaData, RowGroup, ColumnChunk, ColumnMetaData);
- data pages v1 and v2 and dictionary pages; PLAIN, PLAIN_DICTIONARY and RLE_DICTIONARY values, with
  definition and repetition levels in the RLE / bit-packed hybrid;
- the physical types BOOLEAN, INT32, INT64, FLOAT, DOUBLE, BYTE_ARRAY and FIXED_LEN_BYTE_ARRAY (strings
  decoded as UTF-8 when the schema says UTF8 or STRING);
- columns at the top level (required or optional) and one-level lists (`list<element>`);
- UNCOMPRESSED, SNAPPY and GZIP pages (ZSTD, BROTLI and LZ4 raise ParquetError).

It reads data only: nothing in a file is ever executed.
"""

from __future__ import annotations

import gzip
import struct
import zlib

TYPES = {0: "BOOLEAN", 1: "INT32", 2: "INT64", 3: "INT96", 4: "FLOAT", 5: "DOUBLE", 6: "BYTE_ARRAY", 7: "FIXED_LEN_BYTE_ARRAY"}
CODECS = {0: "UNCOMPRESSED", 1: "SNAPPY", 2: "GZIP", 3: "LZO", 4: "BROTLI", 5: "LZ4", 6: "ZSTD", 7: "LZ4_RAW"}
ENCODINGS = {0: "PLAIN", 2: "PLAIN_DICTIONARY", 3: "RLE", 4: "BIT_PACKED", 5: "DELTA_BINARY_PACKED",
             6: "DELTA_LENGTH_BYTE_ARRAY", 7: "DELTA_BYTE_ARRAY", 8: "RLE_DICTIONARY", 9: "BYTE_STREAM_SPLIT"}


class ParquetError(Exception):
    pass


# ---------------------------------------------------------------- Thrift compact protocol


class _Thrift:
    """Reads Thrift compact-protocol structs into {field id: value} dicts."""

    def __init__(self, buf: bytes, pos: int = 0):
        self.buf = buf
        self.pos = pos

    def byte(self) -> int:
        b = self.buf[self.pos]
        self.pos += 1
        return b

    def varint(self) -> int:
        shift = result = 0
        while True:
            b = self.byte()
            result |= (b & 0x7F) << shift
            if not b & 0x80:
                return result
            shift += 7

    def zigzag(self) -> int:
        n = self.varint()
        return (n >> 1) ^ -(n & 1)

    def binary(self) -> bytes:
        n = self.varint()
        out = self.buf[self.pos:self.pos + n]
        self.pos += n
        return out

    def value(self, ctype: int):
        if ctype == 1:
            return True
        if ctype == 2:
            return False
        if ctype == 3:
            b = self.byte()
            return b - 256 if b > 127 else b
        if ctype in (4, 5, 6):
            return self.zigzag()
        if ctype == 7:
            (v,) = struct.unpack_from("<d", self.buf, self.pos)
            self.pos += 8
            return v
        if ctype == 8:
            return self.binary()
        if ctype in (9, 10):
            head = self.byte()
            size, etype = head >> 4, head & 0x0F
            if size == 15:
                size = self.varint()
            if etype in (1, 2):  # booleans inside a list are one byte each
                return [self.byte() == 1 for _ in range(size)]
            return [self.value(etype) for _ in range(size)]
        if ctype == 11:
            size = self.varint()
            if not size:
                return {}
            kv = self.byte()
            return {self.value(kv >> 4): self.value(kv & 0x0F) for _ in range(size)}
        if ctype == 12:
            return self.struct()
        raise ParquetError(f"unknown Thrift compact type {ctype}")

    def struct(self) -> dict:
        out = {}
        last = 0
        while True:
            head = self.byte()
            if head == 0:
                return out
            delta, ctype = head >> 4, head & 0x0F
            fid = last + delta if delta else self.zigzag()
            out[fid] = self.value(ctype)
            last = fid


# ---------------------------------------------------------------- codecs


def snappy_decompress(data: bytes) -> bytes:
    """Snappy's raw block format (the one Parquet uses), from its format description."""
    pos = shift = length = 0
    while True:
        b = data[pos]
        pos += 1
        length |= (b & 0x7F) << shift
        if not b & 0x80:
            break
        shift += 7
    out = bytearray()
    n = len(data)
    while pos < n:
        tag = data[pos]
        pos += 1
        kind = tag & 3
        if kind == 0:
            size = tag >> 2
            if size >= 60:
                extra = size - 59
                size = int.from_bytes(data[pos:pos + extra], "little")
                pos += extra
            size += 1
            out += data[pos:pos + size]
            pos += size
            continue
        if kind == 1:
            size = ((tag >> 2) & 7) + 4
            offset = ((tag >> 5) << 8) | data[pos]
            pos += 1
        elif kind == 2:
            size = (tag >> 2) + 1
            offset = data[pos] | (data[pos + 1] << 8)
            pos += 2
        else:
            size = (tag >> 2) + 1
            offset = int.from_bytes(data[pos:pos + 4], "little")
            pos += 4
        if offset <= 0 or offset > len(out):
            raise ParquetError("corrupt Snappy stream (copy offset out of range)")
        start = len(out) - offset
        if offset >= size:
            out += out[start:start + size]
        else:  # an overlapping copy repeats the last `offset` bytes
            while size > 0:
                chunk = out[start:start + min(size, offset)]
                out += chunk
                size -= len(chunk)
    if len(out) != length:
        raise ParquetError(f"corrupt Snappy stream ({len(out)} bytes, {length} declared)")
    return bytes(out)


def decompress(codec: int, data: bytes, size: int) -> bytes:
    if codec == 0:
        return data
    if codec == 1:
        return snappy_decompress(data)
    if codec == 2:
        try:
            return gzip.decompress(data)
        except OSError:
            return zlib.decompress(data)
    raise ParquetError(f"the {CODECS.get(codec, codec)} codec is not supported by this reader")


# ---------------------------------------------------------------- levels and values


def bit_width(max_level: int) -> int:
    return max_level.bit_length()


def rle_hybrid(buf: bytes, pos: int, end: int, width: int, count: int) -> list[int]:
    """The RLE / bit-packed hybrid encoding of levels and dictionary indices."""
    out: list[int] = []
    byte_width = (width + 7) // 8
    mask = (1 << width) - 1
    while len(out) < count and pos < end:
        header = shift = 0
        while True:
            b = buf[pos]
            pos += 1
            header |= (b & 0x7F) << shift
            if not b & 0x80:
                break
            shift += 7
        if header & 1:  # bit-packed groups of 8
            groups = header >> 1
            nbytes = groups * width
            chunk = int.from_bytes(buf[pos:pos + nbytes], "little")
            pos += nbytes
            for i in range(groups * 8):
                out.append((chunk >> (i * width)) & mask)
        else:
            run = header >> 1
            value = int.from_bytes(buf[pos:pos + byte_width], "little") if byte_width else 0
            pos += byte_width
            out.extend([value] * run)
    if len(out) < count:
        raise ParquetError(f"RLE stream ended after {len(out)} of {count} values")
    return out[:count]


def plain(buf: bytes, pos: int, ptype: int, count: int, type_length: int | None) -> tuple[list, int]:
    if ptype == 6:
        out = []
        for _ in range(count):
            (n,) = struct.unpack_from("<I", buf, pos)
            pos += 4
            out.append(bytes(buf[pos:pos + n]))
            pos += n
        return out, pos
    if ptype == 1:
        return list(struct.unpack_from(f"<{count}i", buf, pos)), pos + 4 * count
    if ptype == 2:
        return list(struct.unpack_from(f"<{count}q", buf, pos)), pos + 8 * count
    if ptype == 4:
        return list(struct.unpack_from(f"<{count}f", buf, pos)), pos + 4 * count
    if ptype == 5:
        return list(struct.unpack_from(f"<{count}d", buf, pos)), pos + 8 * count
    if ptype == 0:
        out = [bool((buf[pos + i // 8] >> (i % 8)) & 1) for i in range(count)]
        return out, pos + (count + 7) // 8
    if ptype == 7:
        n = int(type_length or 0)
        return [bytes(buf[pos + i * n:pos + (i + 1) * n]) for i in range(count)], pos + n * count
    raise ParquetError(f"the physical type {TYPES.get(ptype, ptype)} is not supported by this reader")


# ---------------------------------------------------------------- schema


class Column:
    """A leaf column: its path, physical type and maximum definition and repetition levels."""

    def __init__(self, path: tuple[str, ...], element: dict, max_def: int, max_rep: int, rep_def: int | None):
        self.path = path
        self.ptype = element.get(1)
        self.type_length = element.get(2)
        converted = element.get(6)
        logical = element.get(10) or {}
        self.utf8 = converted == 0 or 1 in logical  # UTF8 converted type or STRING logical type
        self.max_def = max_def
        self.max_rep = max_rep
        self.rep_def = rep_def  # the definition level at the repeated node (lists only)


def _leaves(schema: list[dict]) -> list[Column]:
    leaves: list[Column] = []
    pos = 1  # element 0 is the root

    def walk(path: tuple[str, ...], max_def: int, max_rep: int, rep_def: int | None) -> None:
        nonlocal pos
        element = schema[pos]
        pos += 1
        name = element[4].decode("utf-8")
        repetition = element.get(3, 0)
        d = max_def + (1 if repetition in (1, 2) else 0)
        r = max_rep + (1 if repetition == 2 else 0)
        if repetition == 2:
            rep_def = d
        children = element.get(5, 0)
        if children:
            for _ in range(children):
                walk(path + (name,), d, r, rep_def)
        else:
            leaves.append(Column(path + (name,), element, d, r, rep_def))

    root_children = schema[0].get(5, 0)
    for _ in range(root_children):
        walk((), 0, 0, None)
    return leaves


# ---------------------------------------------------------------- reading


class ParquetFile:
    def __init__(self, path):
        with open(path, "rb") as f:
            self.data = f.read()
        if self.data[:4] != b"PAR1" or self.data[-4:] != b"PAR1":
            raise ParquetError(f"{path} is not a Parquet file")
        (footer_len,) = struct.unpack_from("<I", self.data, len(self.data) - 8)
        start = len(self.data) - 8 - footer_len
        self.meta = _Thrift(self.data, start).struct()
        self.columns = _leaves(self.meta[2])
        self.num_rows = self.meta[3]

    @property
    def names(self) -> list[str]:
        return [c.path[0] for c in self.columns]

    @property
    def key_value(self) -> dict[str, str]:
        """The footer's key-value metadata (Hugging Face keeps the dataset's features under "huggingface")."""
        out = {}
        for kv in self.meta.get(5) or []:
            out[kv[1].decode("utf-8")] = kv.get(2, b"").decode("utf-8")
        return out

    def _column_values(self, chunk_meta: dict, col: Column) -> list:
        codec = chunk_meta[4]
        num_values = chunk_meta[5]
        offset = chunk_meta.get(11) or chunk_meta[9]
        if chunk_meta.get(11) is not None and chunk_meta[11] > chunk_meta[9]:
            offset = chunk_meta[9]
        dictionary = None
        values: list = []
        defs: list[int] = []
        reps: list[int] = []
        seen = 0
        pos = offset
        while seen < num_values:
            reader = _Thrift(self.data, pos)
            header = reader.struct()
            pos = reader.pos
            ptype_page = header[1]
            comp_size = header[3]
            raw = self.data[pos:pos + comp_size]
            pos += comp_size
            if ptype_page == 2:  # dictionary page
                page = decompress(codec, raw, header[2])
                dh = header[7]
                dictionary, _ = plain(page, 0, col.ptype, dh[1], col.type_length)
                continue
            if ptype_page == 0:  # data page v1
                dh = header[5]
                n = dh[1]
                encoding = dh[2]
                page = decompress(codec, raw, header[2])
                p = 0
                if col.max_rep:
                    (ln,) = struct.unpack_from("<I", page, p)
                    r = rle_hybrid(page, p + 4, p + 4 + ln, bit_width(col.max_rep), n)
                    p += 4 + ln
                else:
                    r = [0] * n
                if col.max_def:
                    (ln,) = struct.unpack_from("<I", page, p)
                    d = rle_hybrid(page, p + 4, p + 4 + ln, bit_width(col.max_def), n)
                    p += 4 + ln
                else:
                    d = [0] * n
                body, bp = page, p
            elif ptype_page == 3:  # data page v2
                dh = header[8]
                n = dh[1]
                encoding = dh[4]
                dl, rl = dh.get(5, 0), dh.get(6, 0)
                r = rle_hybrid(raw, 0, rl, bit_width(col.max_rep), n) if col.max_rep else [0] * n
                d = rle_hybrid(raw, rl, rl + dl, bit_width(col.max_def), n) if col.max_def else [0] * n
                rest = raw[rl + dl:]
                compressed = dh.get(7, True)
                body = decompress(codec, rest, header[2] - rl - dl) if compressed else rest
                bp = 0
            else:
                continue  # index pages carry no values
            present = sum(1 for x in d if x == col.max_def)
            if encoding == 0:
                vals, _ = plain(body, bp, col.ptype, present, col.type_length)
            elif encoding in (2, 8):
                if dictionary is None:
                    raise ParquetError("dictionary-encoded page without a dictionary page")
                width = body[bp]
                idx = rle_hybrid(body, bp + 1, len(body), width, present) if present else []
                vals = [dictionary[i] for i in idx]
            else:
                raise ParquetError(f"the {ENCODINGS.get(encoding, encoding)} encoding is not supported by this reader")
            values.extend(vals)
            defs.extend(d)
            reps.extend(r)
            seen += n
        if col.ptype in (6, 7) and col.utf8:
            values = [v.decode("utf-8") for v in values]
        return self._assemble(col, values, defs, reps)

    @staticmethod
    def _assemble(col: Column, values: list, defs: list[int], reps: list[int]) -> list:
        if col.max_rep == 0:
            it = iter(values)
            return [next(it) if d == col.max_def else None for d in defs]
        if col.max_rep != 1 or col.rep_def is None:
            raise ParquetError(f"{'.'.join(col.path)}: nested lists are not supported by this reader")
        rows: list = []
        it = iter(values)
        for d, r in zip(defs, reps):
            if r == 0:
                # A new row: a null list (below the list's own level), an empty list (at it) or a list
                # whose first element follows.
                rows.append(None if d < col.rep_def - 1 else [])
            if d >= col.rep_def:
                rows[-1].append(next(it) if d == col.max_def else None)
        return rows

    def read(self, columns: list[str] | None = None) -> list[dict]:
        """The rows as dicts, with only the named top-level columns (default: all)."""
        wanted = [c for c in self.columns if columns is None or c.path[0] in columns]
        missing = set(columns or []) - {c.path[0] for c in wanted}
        if missing:
            raise ParquetError(f"columns not in the file: {sorted(missing)} (has {self.names})")
        out: dict[str, list] = {c.path[0]: [] for c in wanted}
        for group in self.meta[4]:
            for chunk in group[1]:
                cm = chunk[3]
                path = tuple(p.decode("utf-8") for p in cm[3])
                col = next((c for c in wanted if c.path == path), None)
                if col is None:
                    continue
                out[col.path[0]].extend(self._column_values(cm, col))
        lengths = {k: len(v) for k, v in out.items()}
        if any(n != self.num_rows for n in lengths.values()):
            raise ParquetError(f"column lengths {lengths} differ from the {self.num_rows} rows the footer declares")
        keys = list(out)
        return [{k: out[k][i] for k in keys} for i in range(self.num_rows)]


def read_parquet(path, columns: list[str] | None = None) -> list[dict]:
    return ParquetFile(path).read(columns)
