"""The decision table (bench/decision-table): the committed files against MANIFEST.json and the table's
rules, the builder's text helpers and the pure-Python Parquet reader. Standard library only and no
network: rebuilding from the raw sources is `build.py --check`, which needs the dataset cache.
"""

from __future__ import annotations

import gzip
import hashlib
import importlib.util
import json
import random
import re
import struct
import sys
import unittest
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TABLE = ROOT / "bench" / "decision-table"


def _load(name: str, file: str):
    spec = importlib.util.spec_from_file_location(name, TABLE / file)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


parquet = _load("decision_table_parquet", "parquet.py")
build = _load("decision_table_build", "build.py")

LANGS = ("en", "pt-BR")
TYPES = ("choice", "boolean", "score")
ID_RE = re.compile(r"^(en|pt-BR)-(choice|boolean|score)-[a-z0-9]+-\d{3}$")


def canon(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def labels_of(question: dict) -> list[str]:
    return ["true", "false"] if question["type"] == "boolean" else [o["label"] for o in question["options"]]


class TableFiles(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.manifest = json.loads((TABLE / "MANIFEST.json").read_text(encoding="utf-8"))
        cls.sources = json.loads((TABLE / "sources.json").read_text(encoding="utf-8"))
        v = cls.manifest["version"]
        cls.names = {
            "items": [f"table-v{v}.jsonl", f"table-v{v}-sharealike.jsonl"],
            "answers": [f"answers-v{v}.jsonl", f"answers-v{v}-sharealike.jsonl"],
        }
        cls.lines = {}
        for kind, names in cls.names.items():
            for name in names:
                cls.lines[name] = (TABLE / name).read_bytes().decode("utf-8").split("\n")
        cls.items = [json.loads(l) for n in cls.names["items"] for l in cls.lines[n][1:] if l]
        cls.gold = {a["id"]: a["gold"] for n in cls.names["answers"] for a in (json.loads(l) for l in cls.lines[n][1:] if l)}

    def test_every_file_matches_the_manifest(self):
        for name, meta in self.manifest["files"].items():
            data = (TABLE / name).read_bytes()
            self.assertEqual(hashlib.sha256(data).hexdigest(), meta["sha256"], name)
            self.assertEqual(len(data), meta["bytes"], name)
            if "lines" in meta:
                self.assertEqual(data.count(b"\n"), meta["lines"], name)

    def test_jsonl_files_are_canonical_with_a_canary_first(self):
        canary = canon({"canary": self.manifest["canary"]})
        for name, lines in self.lines.items():
            raw = (TABLE / name).read_bytes()
            self.assertFalse(raw.startswith(b"\xef\xbb\xbf"), f"{name}: BOM")
            self.assertNotIn(b"\r", raw, f"{name}: CR")
            self.assertTrue(raw.endswith(b"\n"), f"{name}: no final newline")
            self.assertEqual(lines[0], canary, name)
            self.assertEqual(lines[-1], "", name)
            ids = []
            for line in lines[1:-1]:
                self.assertEqual(canon(json.loads(line)), line, f"{name}: not canonical")
                ids.append(json.loads(line)["id"])
            self.assertEqual(ids, sorted(ids), f"{name}: not in id order")

    def test_three_hundred_items_fifty_per_type_and_language(self):
        self.assertEqual(len(self.items), 300)
        self.assertEqual(len({it["id"] for it in self.items}), 300)
        cells = Counter((it["lang"], it["question"]["type"]) for it in self.items)
        self.assertEqual(cells, Counter({(l, t): 50 for l in LANGS for t in TYPES}))
        counts = self.manifest["counts"]
        self.assertEqual(counts["items"], 300)
        self.assertEqual(counts["public"] + counts["sharealike"], 300)
        self.assertEqual(self.manifest["shortfalls"], [])
        self.assertEqual(set(self.gold), {it["id"] for it in self.items})

    def test_items_follow_the_decision_shape(self):
        sources = {s["id"]: s for s in self.sources["sources"]}
        per_source = Counter()
        for it in self.items:
            with self.subTest(item=it["id"]):
                self.assertEqual(set(it), {"id", "lang", "input", "question", "source", "exposure", "review"})
                m = ID_RE.match(it["id"])
                self.assertIsNotNone(m)
                q = it["question"]
                self.assertEqual((m.group(1), m.group(2)), (it["lang"], q["type"]))
                self.assertTrue(q["id"] and q["prompt"])
                labels = labels_of(q)
                self.assertEqual(len(set(labels)), len(labels))
                if q["type"] == "boolean":
                    self.assertNotIn("options", q)
                elif q["type"] == "choice":
                    self.assertTrue(2 <= len(labels) <= 16)
                else:
                    self.assertTrue(2 <= len(labels) <= 11)
                for o in q.get("options", []):
                    self.assertLessEqual(len(o.get("description", "").split()), 12)
                self.assertIn(self.gold[it["id"]], labels)
                self.assertTrue(build.fits(it["input"], it["lang"]))
                self.assertFalse(build.mojibake(it["input"]))
                src = it["source"]
                self.assertEqual(set(src), {"id", "dataset", "split", "row", "revision", "license", "derivation"})
                self.assertIn(src["id"], sources)
                self.assertEqual(src["license"], sources[src["id"]]["license"])
                self.assertEqual(set(it["exposure"]), {"laya_mix", "bekko_train", "tasksource_jev", "di_public_suite", "post_release"})
                self.assertEqual(it["review"], {"status": "machine-checked", "note": "human double review pending"})
                per_source[(src["id"], it["lang"])] += 1
        self.assertLessEqual(max(per_source.values()), 40)

    def test_sharealike_items_live_in_their_own_files(self):
        sharealike = {s["id"] for s in self.sources["sources"] if s.get("sharealike")}
        self.assertEqual(sharealike, {"told-br"})
        for name in self.names["items"]:
            for line in self.lines[name][1:-1]:
                it = json.loads(line)
                self.assertEqual(it["source"]["id"] in sharealike, "sharealike" in name, it["id"])

    def test_subset_hashes_follow_the_hash_rule(self):
        meta = {it["id"]: (it["lang"], it["question"]["type"]) for it in self.items}
        rows = {
            "items": {it["id"]: canon(it) for it in self.items},
            "answers": {i: canon({"id": i, "gold": g}) for i, g in self.gold.items()},
        }

        def digest(lines, keep):
            return hashlib.sha256("".join(lines[i] + "\n" for i in sorted(lines) if keep(i)).encode("utf-8")).hexdigest()

        for kind, lines in rows.items():
            want = self.manifest["hashes"][kind]
            self.assertEqual(digest(lines, lambda i: True), want["all"], kind)
            for lang in LANGS:
                self.assertEqual(digest(lines, lambda i: meta[i][0] == lang), want["by_language"][lang])
            for t in TYPES:
                self.assertEqual(digest(lines, lambda i: meta[i][1] == t), want["by_type"][t])
                for lang in LANGS:
                    self.assertEqual(digest(lines, lambda i: meta[i] == (lang, t)), want["by_cell"][f"{lang}/{t}"])

    def test_presets_are_table_items(self):
        presets = json.loads((TABLE / "presets.json").read_text(encoding="utf-8"))
        by_id = {it["id"]: it for it in self.items}
        self.assertEqual(len(presets["items"]), 12)
        cells = Counter((p["lang"], p["question"]["type"]) for p in presets["items"])
        self.assertEqual(cells, Counter({(l, t): 2 for l in LANGS for t in TYPES}))
        for p in presets["items"]:
            it = by_id[p["id"]]
            self.assertEqual((p["input"], p["question"], p["gold"]), (it["input"], it["question"], self.gold[p["id"]]))
            # No offensive text: no hate or offense source, and Civil Comments only at its lowest level.
            self.assertNotIn(p["source"], {"measuring-hate-speech", "olid-br", "hatecheck-pt", "tupy", "told-br"})
            if p["source"] == "civil-comments":
                self.assertEqual(p["gold"], "none")

    def test_excluded_ids_are_table_ids(self):
        excluded = json.loads((TABLE / "excluded.json").read_text(encoding="utf-8"))
        ids = {it["id"] for it in self.items}
        for e in excluded["items"]:
            self.assertIn(e["id"], ids)
            self.assertTrue(e["reason"] and e["date"] and e["pr"])

    def test_sources_are_pinned_and_licensed(self):
        quotas = Counter()
        lang_of = {}
        for s in self.sources["sources"]:
            with self.subTest(source=s["id"]):
                for key in ("name", "lang", "license", "license_checked_at", "attribution", "items", "exposure"):
                    self.assertTrue(s.get(key), key)
                self.assertTrue(s.get("revision") or s["id"] == "camara")
                for f in s["files"]:
                    self.assertRegex(f["sha256"], r"^[0-9a-f]{64}$")
                    self.assertGreater(f["bytes"], 0)
                for t, n in s["items"].items():
                    quotas[(s["lang"], t)] += n
                lang_of[s["id"]] = s["lang"]
        self.assertEqual(quotas, Counter({(l, t): 50 for l in LANGS for t in TYPES}))
        for d in self.sources["dropped"]:
            self.assertTrue(d["reason"])
        built = Counter()
        for it in self.items:
            built[(it["source"]["id"], it["question"]["type"])] += 1
        for s in self.sources["sources"]:
            for t, n in s["items"].items():
                self.assertEqual(built[(s["id"], t)], n, f"{s['id']} {t}")

    def test_social_portuguese_items_are_portuguese_with_intact_placeholders(self):
        for it in self.items:
            if it["source"]["id"] in build.SPANISH_CHECK:
                self.assertFalse(build.looks_spanish(it["input"]), it["id"])
            if it["source"]["id"] == "olid-br":
                self.assertTrue(build.olid_placeholders_ok(it["input"]), it["id"])


class BuildHelpers(unittest.TestCase):
    def test_clean_normalizes_and_masks_social_text(self):
        self.assertEqual(build.clean("ﬁne  Ａ\r\nline\x07 two\t\tthree"), "fine A\nline two three")
        self.assertEqual(build.clean("see https://x.example/a?b=1 @someone, mail a@b.com", social=True), "see URL @user, mail a@b.com")
        raw = "Look @Joe_1 at http://t.co/xyz NOW"
        self.assertEqual(build.dkey(build.clean(raw, social=True)), build.dkey(raw))
        self.assertEqual(build.dkey(raw), "look at now")

    def test_text_filters(self):
        self.assertFalse(build.mojibake("será que não? NÃO"))
        self.assertTrue(build.mojibake("ser谩 eterno"))
        self.assertTrue(build.mojibake("cafÃ© com leite"))
        self.assertTrue(build.mojibake("donâ€™t"))
        self.assertTrue(build.looks_spanish("Lo que ha hecho es el ridículo, pero claro"))
        self.assertFalse(build.looks_spanish("receber as contas, analisá-las, consolidá-las e encaminhá-las"))
        self.assertFalse(build.looks_spanish("fui a Los Angeles ontem"))
        self.assertTrue(build.olid_placeholders_ok("USER USER que texto bom"))
        self.assertTrue(build.olid_placeholders_ok("RT USER: que texto bom"))
        self.assertFalse(build.olid_placeholders_ok("o pior cego é aUSERuele"))
        self.assertFalse(build.olid_placeholders_ok("NÃO É USER USER USER"))
        self.assertFalse(build.olid_placeholders_ok("USER USER USER USER texto"))
        self.assertFalse(build.is_english_ticket("[TICKET ID] - A Support Ticket was forwarded to you - Impresoras mal funcionamiento"))
        self.assertTrue(build.is_english_ticket("[TICKET ID] - A Support Ticket was forwarded to your role - Skype not working in Several computers"))
        self.assertEqual(build.humanize("visa_or_mastercard"), "visa or mastercard")

    def test_near_duplicates_are_rejected(self):
        pool = build.Pool()
        pool.add("The quick brown fox jumps over the lazy dog today")
        self.assertFalse(pool.admits("the QUICK brown fox jumps over the lazy dog today"))
        self.assertFalse(pool.admits("The quick brown fox jumps over the lazy dog today again"))  # Jaccard 9/10
        self.assertTrue(pool.admits("A completely different sentence about routing tickets"))

    def test_allocation_is_even_and_seeded(self):
        counts, left = build.allocate(10, {"a": 2, "b": 10, "c": 10}, random.Random("x"))
        self.assertEqual((counts, left), ({"a": 2, "b": 4, "c": 4}, 0))
        counts, left = build.allocate(30, {"a": 2, "b": 3}, random.Random("x"))
        self.assertEqual((counts, left), ({"a": 2, "b": 3}, 25))
        one = build.allocate(7, {"a": 9, "b": 9, "c": 9}, random.Random("s"))
        two = build.allocate(7, {"a": 9, "b": 9, "c": 9}, random.Random("s"))
        self.assertEqual(one, two)

    def test_string_seeds_are_stable(self):
        # The build seeds one generator per source with "<seed>/<source id>"; Python hashes string seeds
        # with SHA-512, so the draws are the same on every platform and version.
        r = random.Random("20261205/wanli")
        xs = list(range(10))
        r.shuffle(xs)
        self.assertEqual(xs, [5, 8, 7, 3, 0, 9, 4, 2, 6, 1])
        self.assertAlmostEqual(r.random(), 0.7658981172727314, places=15)


# A tiny Parquet writer (Thrift compact protocol), enough to exercise the reader end to end.
I32, I64, BIN, LIST, STRUCT = 5, 6, 8, 9, 12


def _varint(n: int) -> bytes:
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def _zigzag(n: int) -> bytes:
    return _varint((n << 1) ^ (n >> 63))


def _encode(ctype, value) -> bytes:
    if ctype in (I32, I64):
        return _zigzag(value)
    if ctype == BIN:
        return _varint(len(value)) + value
    if ctype == STRUCT:
        return value
    etype, items = value
    head = bytes([(len(items) << 4) | etype]) if len(items) < 15 else bytes([0xF0 | etype]) + _varint(len(items))
    return head + b"".join(_encode(etype, x) for x in items)


def _struct(fields) -> bytes:
    out = bytearray()
    last = 0
    for fid, ctype, value in fields:
        t = (1 if value else 2) if ctype == "bool" else ctype
        delta = fid - last
        out += bytes([(delta << 4) | t]) if 0 < delta <= 15 else bytes([t]) + _zigzag(fid)
        if ctype != "bool":
            out += _encode(ctype, value)
        last = fid
    out.append(0)
    return bytes(out)


def _snappy_literal(data: bytes) -> bytes:
    assert 0 < len(data) <= 60
    return _varint(len(data)) + bytes([(len(data) - 1) << 2]) + data


def tiny_parquet() -> bytes:
    """Rows (id, text, score): (1, "olá", 0.5), (2, None, 1.5), (3, "olá", None).

    id: INT32 required, PLAIN, uncompressed, data page v1. text: UTF8 optional, a dictionary page and an
    RLE_DICTIONARY data page v1, both Snappy. score: DOUBLE optional, data page v2, GZIP."""
    data = bytearray(b"PAR1")
    # id
    page = struct.pack("<3i", 1, 2, 3)
    off_id = len(data)
    data += _struct([(1, I32, 0), (2, I32, len(page)), (3, I32, len(page)), (5, STRUCT, _struct([(1, I32, 3), (2, I32, 0), (3, I32, 3), (4, I32, 3)]))]) + page
    size_id = len(data) - off_id
    # text
    word = "olá".encode("utf-8")
    dict_plain = struct.pack("<I", len(word)) + word
    dict_page = _snappy_literal(dict_plain)
    off_dict = len(data)
    data += _struct([(1, I32, 2), (2, I32, len(dict_plain)), (3, I32, len(dict_page)), (7, STRUCT, _struct([(1, I32, 1), (2, I32, 0)]))]) + dict_page
    levels = struct.pack("<I", 2) + bytes([0x03, 0b101])  # bit-packed definition levels 1, 0, 1
    indices = bytes([1, 2 << 1, 0])  # bit width 1, an RLE run of two zeros
    text_plain = levels + indices
    text_page = _snappy_literal(text_plain)
    off_text = len(data)
    data += _struct([(1, I32, 0), (2, I32, len(text_plain)), (3, I32, len(text_page)), (5, STRUCT, _struct([(1, I32, 3), (2, I32, 8), (3, I32, 3), (4, I32, 3)]))]) + text_page
    size_text = len(data) - off_dict
    # score
    v2_levels = bytes([0x03, 0b011])  # definition levels 1, 1, 0 (v2: no length prefix)
    body = gzip.compress(struct.pack("<2d", 0.5, 1.5), mtime=0)
    off_score = len(data)
    header = _struct([(1, I32, 3), (2, I32, len(v2_levels) + 16), (3, I32, len(v2_levels) + len(body)),
                      (8, STRUCT, _struct([(1, I32, 3), (2, I32, 1), (3, I32, 3), (4, I32, 0), (5, I32, len(v2_levels)), (6, I32, 0), (7, "bool", True)]))])
    data += header + v2_levels + body
    size_score = len(data) - off_score

    def chunk(ptype, codec, name, offset, size, encodings, dictionary=None):
        fields = [(1, I32, ptype), (2, LIST, (I32, encodings)), (3, LIST, (BIN, [name])), (4, I32, codec), (5, I64, 3), (6, I64, size), (7, I64, size), (9, I64, offset)]
        if dictionary is not None:
            fields.append((11, I64, dictionary))
        return _struct([(2, I64, dictionary if dictionary is not None else offset), (3, STRUCT, _struct(fields))])

    group = _struct([(1, LIST, (STRUCT, [chunk(1, 0, b"id", off_id, size_id, [0, 3]), chunk(6, 1, b"text", off_text, size_text, [0, 3, 8], off_dict), chunk(5, 2, b"score", off_score, size_score, [0, 3])])), (2, I64, len(data)), (3, I64, 3)])
    schema = [
        _struct([(4, BIN, b"schema"), (5, I32, 3)]),
        _struct([(1, I32, 1), (3, I32, 0), (4, BIN, b"id")]),
        _struct([(1, I32, 6), (3, I32, 1), (4, BIN, b"text"), (6, I32, 0)]),
        _struct([(1, I32, 5), (3, I32, 1), (4, BIN, b"score")]),
    ]
    footer = _struct([(1, I32, 1), (2, LIST, (STRUCT, schema)), (3, I64, 3), (4, LIST, (STRUCT, [group])), (5, LIST, (STRUCT, [_struct([(1, BIN, b"huggingface"), (2, BIN, b'{"info": {}}')])]))])
    data += footer + struct.pack("<I", len(footer)) + b"PAR1"
    return bytes(data)


class ParquetReader(unittest.TestCase):
    def test_snappy_literals_and_overlapping_copies(self):
        self.assertEqual(parquet.snappy_decompress(_snappy_literal(b"hello")), b"hello")
        # "abc", then a copy of 9 bytes from 3 back (kind 1: length - 4 in bits 2-4, offset in the next byte).
        stream = _varint(12) + bytes([2 << 2]) + b"abc" + bytes([((9 - 4) << 2) | 1, 3])
        self.assertEqual(parquet.snappy_decompress(stream), b"abcabcabcabc")
        with self.assertRaises(parquet.ParquetError):
            parquet.snappy_decompress(_varint(5) + bytes([((4 - 4) << 2) | 1, 9]))

    def test_rle_bitpacked_hybrid(self):
        buf = bytes([3 << 1, 2]) + bytes([(1 << 1) | 1, 0b11100100, 0b11100100])
        self.assertEqual(parquet.rle_hybrid(buf, 0, len(buf), 2, 11), [2, 2, 2, 0, 1, 2, 3, 0, 1, 2, 3])
        with self.assertRaises(parquet.ParquetError):
            parquet.rle_hybrid(bytes([2 << 1, 1]), 0, 2, 1, 5)

    def test_reads_a_hand_built_file(self):
        import tempfile

        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "tiny.parquet"
            path.write_bytes(tiny_parquet())
            f = parquet.ParquetFile(path)
            self.assertEqual(f.names, ["id", "text", "score"])
            self.assertEqual(f.num_rows, 3)
            self.assertEqual(f.key_value, {"huggingface": '{"info": {}}'})
            self.assertEqual(f.read(), [
                {"id": 1, "text": "olá", "score": 0.5},
                {"id": 2, "text": None, "score": 1.5},
                {"id": 3, "text": "olá", "score": None},
            ])
            self.assertEqual(parquet.read_parquet(path, ["text"]), [{"text": "olá"}, {"text": None}, {"text": "olá"}])
            with self.assertRaises(parquet.ParquetError):
                f.read(["missing"])
        with self.assertRaises(parquet.ParquetError):
            parquet.decompress(6, b"", 0)  # ZSTD is refused, never misread


if __name__ == "__main__":
    unittest.main()
