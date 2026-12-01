"""The golden corpus of activity P-04, checked without PyTorch.

It is the corpus every oracle answers (tools/reference/laya.py): >= 300 requests, every question type,
choice with 2 to 16 options, score with 3 to 10 explicit levels (RFC-0003: every score question has its
2 to 11 options), sequences from 8 to 1,024 tokens as the checkpoint it was built on counted them (the
tokens of the answers are per model, in tests/fixtures/<model>/), Portuguese and English, characters
outside the BMP, and the 156 bench questions.
"""

from __future__ import annotations

import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

FIXTURES = ROOT / "tests" / "fixtures" / "corpus"


def load(name: str):
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


class GoldenCorpus(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.corpus = load("corpus.json")
        cls.requests = cls.corpus["requests"]

    def test_size_and_types(self):
        self.assertGreaterEqual(len(self.requests), 300)
        types = {r["question"]["type"] for r in self.requests}
        self.assertEqual(types, {"boolean", "choice", "score"})
        self.assertEqual({r["lang"] for r in self.requests}, {"pt", "en"})

    def test_option_ranges(self):
        choice = {len(r["question"]["options"]) for r in self.requests if r["question"]["type"] == "choice"}
        self.assertTrue(set(range(2, 17)) <= choice, choice)
        score = {len(r["question"]["options"]) for r in self.requests if r["question"]["type"] == "score"}
        self.assertTrue(set(range(3, 11)) <= score, score)
        self.assertTrue(all(2 <= n <= 11 for n in score), score)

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

    def test_every_question_is_complete(self):
        for r in self.requests:
            question = r["question"]
            self.assertTrue(question["id"], r["id"])
            self.assertIn(question["type"], ("boolean", "choice", "score"), r["id"])
            self.assertIn(r["lang"], ("pt", "en"), r["id"])
            self.assertEqual(bool(r["apiValid"]), bool((question.get("prompt") or "").strip() and (r["input"] or "").strip()), r["id"])


if __name__ == "__main__":
    unittest.main()
