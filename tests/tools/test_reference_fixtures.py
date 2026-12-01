"""The golden corpus and the oracle fixtures of activity P-04, checked without PyTorch.

The fixtures come from tools/reference/run.py; this test checks what the activity promises:
>= 300 requests, every question type, choice with 2 to 16 options, score with 3 to 10 levels,
sequences from 8 to 1,024 tokens, Portuguese and English, characters outside the BMP, the 156
bench questions, and that each fixture is the one the manifest names (SHA-256).
"""

from __future__ import annotations

import hashlib
import json
import math
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "reference"))

from common import compile_question, decide, probabilities  # noqa: E402

FIXTURES = ROOT / "tests" / "fixtures" / "ts-ettin-17m"


def load(name: str):
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


class GoldenCorpus(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.corpus = load("corpus.json")
        cls.reference = load("reference.json")
        cls.manifest = load("MANIFEST.json")
        cls.requests = cls.corpus["requests"]

    def test_manifest_hashes(self):
        for name, digest in self.manifest["files"].items():
            data = (FIXTURES / name).read_bytes()
            self.assertEqual(hashlib.sha256(data).hexdigest(), digest, name)

    def test_size_and_types(self):
        self.assertGreaterEqual(len(self.requests), 300)
        types = {r["question"]["type"] for r in self.requests}
        self.assertEqual(types, {"boolean", "choice", "score"})
        self.assertEqual({r["lang"] for r in self.requests}, {"pt", "en"})

    def test_option_ranges(self):
        choice = {len(r["question"]["options"]) for r in self.requests if r["question"]["type"] == "choice"}
        self.assertTrue(set(range(2, 17)) <= choice, choice)
        score = {len(r["question"].get("options") or []) for r in self.requests if r["question"]["type"] == "score"}
        self.assertTrue(set(range(3, 11)) <= score, score)

    def test_token_range(self):
        lengths = [r["tokens"] for r in self.requests]
        self.assertEqual(min(lengths), 8)
        self.assertEqual(max(lengths), 1024)
        self.assertTrue(all(8 <= n <= 1024 for n in lengths))

    def test_unicode_outside_bmp(self):
        texts = [r["input"] + r["question"]["prompt"] + json.dumps(r["question"].get("options"), ensure_ascii=False) for r in self.requests]
        self.assertGreaterEqual(sum(1 for t in texts if any(ord(c) > 0xFFFF for c in t)), 8)

    def test_bench_questions_contained(self):
        bench = json.loads((ROOT / "bench" / "spike-mobile" / "corpus.json").read_text(encoding="utf-8"))
        expected = {f"bench/{i['id']}/{q['id']}" for i in bench["items"] for q in bench["schemas"][i["schema"]]["questions"]}
        self.assertEqual(len(expected), 156)
        self.assertTrue(expected <= {r["id"] for r in self.requests})

    def test_reference_matches_corpus(self):
        refs = {r["id"]: r for r in self.reference["requests"]}
        self.assertEqual(set(refs), {r["id"] for r in self.requests})
        for r in self.requests:
            ref = refs[r["id"]]
            compiled = compile_question(r["question"])
            self.assertEqual(len(ref["ids"]), r["tokens"], r["id"])
            self.assertEqual(len(ref["positions"]), len(compiled["texts"]), r["id"])
            self.assertEqual(len(ref["logits"]), len(compiled["texts"]), r["id"])
            # The stored probabilities and decision follow from the stored logits.
            p = probabilities(ref["logits"], compiled, self.reference["temperature"])
            for a, b in zip(p, ref["probabilities"]):
                self.assertTrue(math.isclose(a, b, rel_tol=0, abs_tol=1e-12), r["id"])
            self.assertEqual(decide(p, compiled)["label"], ref["decision"]["label"], r["id"])
            self.assertAlmostEqual(sum(ref["probabilities"]), 1.0, places=12)

    def test_near_ties_marked(self):
        marks = [r for r in self.reference["requests"] if r["nearTie"]]
        self.assertTrue(all(r["margin"] < self.reference["nearTieMargin"] for r in marks))
        self.assertGreater(len(marks), 0)


if __name__ == "__main__":
    unittest.main()
