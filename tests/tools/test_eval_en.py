"""The English evaluation set (R-08, tools/eval-en/), checked without PyTorch.

What it promises: at least 300 typed decisions (boolean, choice with 4 to 8 options, score with 5
levels) in four themes, each one a valid Decisions API question with a gold label among its options
and a text that appears once; the declared license of the set and of each theme file; the committed
answers cover every measured item (by the key of its question and text, so editing a gold label never
needs the model, but editing a text does); and the committed metrics are the ones the committed data
and answers give. It also checks that the two languages share one implementation, tools/eval/core.py,
instead of two copies of the evaluation.
"""

from __future__ import annotations

import importlib.util
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "reference"))

from common import compile_question  # noqa: E402


def load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


ev = load("eval_en", ROOT / "tools" / "eval-en" / "evaluate.py")
ptbr = load("eval_ptbr_for_en_test", ROOT / "tools" / "eval-ptbr" / "evaluate.py")


class DatasetTest(unittest.TestCase):
    def setUp(self):
        self.dataset = ev.items()

    def test_size_and_types(self):
        self.assertGreaterEqual(len(self.dataset), 300)
        self.assertEqual(len(self.dataset), 311)
        kinds = {it["question"]["type"] for it in self.dataset}
        self.assertEqual(kinds, {"boolean", "choice", "score"})
        self.assertGreaterEqual(len({it["tema"] for it in self.dataset}), 4)
        self.assertEqual({it["tema"] for it in self.dataset}, {"support", "health", "commerce", "informal"})
        for it in self.dataset:
            options = ev.labels_of(it["question"])
            if it["question"]["type"] == "choice":
                self.assertTrue(2 <= len(options) <= 16, it["id"])
                self.assertTrue(4 <= len(options) <= 8, it["id"])
            if it["question"]["type"] == "score":
                self.assertTrue(3 <= len(options) <= 10, it["id"])
                self.assertEqual(len(options), 5, it["id"])

    def test_questions_compile_and_gold_is_an_option(self):
        for it in self.dataset:
            compiled = compile_question(it["question"])
            self.assertEqual(compiled["labels"], ev.labels_of(it["question"]), it["id"])
            self.assertIn(it["gold"], compiled["labels"], it["id"])
            self.assertTrue(it["input"].strip(), it["id"])

    def test_texts_are_unique(self):
        keys = [it["key"] for it in self.dataset]
        self.assertEqual(len(keys), len(set(keys)))

    def test_license_is_declared(self):
        questions = json.loads((ROOT / "tools" / "eval-en" / "questions.json").read_text(encoding="utf-8"))
        self.assertEqual(questions["language"], "en")
        self.assertEqual(questions["license"], "Apache-2.0")
        self.assertTrue(questions["origin"].strip())
        for path in sorted((ROOT / "tools" / "eval-en" / "decisions").glob("*.json")):
            with self.subTest(tema=path.stem):
                data = json.loads(path.read_text(encoding="utf-8"))
                self.assertEqual(data["license"], "Apache-2.0")
                self.assertTrue(data["origin"].strip())

    def test_committed_results_match_the_data(self):
        catalog = json.loads((ROOT / "models" / "catalog.json").read_text(encoding="utf-8"))
        result_path = ev.out_of("laya-multilingual")
        self.assertTrue(result_path.exists())
        committed = json.loads(result_path.read_text(encoding="utf-8"))
        self.assertEqual(committed["kind"], "eval-en")
        self.assertEqual(committed["items"], len(self.dataset))
        self.assertEqual(committed["run"]["model"], "laya-multilingual")
        entry = next((m for m in catalog["models"] if m["id"] == "laya-multilingual"), None)
        self.assertIsNotNone(entry)
        self.assertEqual(committed["run"]["revision"], entry["revision"])
        self.assertEqual(committed["run"]["weightsSha256"],
                         next(f["sha256"] for n, f in entry["files"].items() if n.endswith("model.safetensors")))
        result = ev.evaluate(self.dataset, committed["run"])  # raises when an item has no recorded answer
        stored = committed["metrics"]
        # The same tolerances as the pt-BR test: the math is the same, but libm (exp/log) changes
        # in the last bits between platforms, and CI runs on Linux.
        for block in ("published", "crossValidated", "byType", "byTema", "score", "temperatures"):
            self.assert_metrics(result[block], stored[block], block)
        self.assertEqual(result["truncated"], 0)
        self.assertEqual(result["reviewed"], len(self.dataset))  # the owner review is done (2026-12-02)
        self.assertEqual(result["ambiguous"], 1)  # one item is out of the measure, by design

    def assert_metrics(self, got, want, where: str) -> None:
        """Compares numbers with 9 decimals and everything else exactly, descending into dictionaries and lists."""
        if isinstance(got, dict):
            self.assertEqual(set(got), set(want), where)
            for key in got:
                self.assert_metrics(got[key], want[key], f"{where}.{key}")
        elif isinstance(got, list):
            self.assertEqual(len(got), len(want), where)
            for i, (a, b) in enumerate(zip(got, want)):
                self.assert_metrics(a, b, f"{where}[{i}]")
        elif isinstance(got, float):
            self.assertAlmostEqual(got, want, places=9, msg=where)
        else:
            self.assertEqual(got, want, where)

    def test_a_changed_text_needs_the_model(self):
        committed = json.loads(ev.out_of("laya-multilingual").read_text(encoding="utf-8"))
        changed = [dict(it) for it in self.dataset]
        changed[0]["key"] = ev.key_of(changed[0]["q"], changed[0]["input"] + " (edited)")
        with self.assertRaises(ev.EvalError):
            ev.evaluate(changed, committed["run"])
        changed[0]["ambiguo"] = True  # an ambiguous item leaves the measure, and needs no answer
        measured = sum(1 for it in self.dataset if not it["ambiguo"])
        self.assertEqual(ev.evaluate(changed, committed["run"])["published"]["n"], measured - 1)

    def test_review_sheet_carries_every_item_and_no_answer(self):
        sheet = ev.review(self.dataset)
        self.assertIn("Ground-truth review in English (R-08)", sheet)
        self.assertNotIn("logits", sheet)
        for it in self.dataset:
            self.assertIn(f"| {it['id']} |", sheet)


class OneImplementationTest(unittest.TestCase):
    def test_both_languages_use_the_same_core(self):
        # Both `evaluate.py` import the same module: the functions are the same objects, not copies.
        self.assertIs(ev.core, ptbr.core)
        self.assertEqual(ev.core.__file__, ptbr.core.__file__)
        for name in ("key_of", "labels_of", "softmax", "nll", "fit_temperature", "argmax", "metrics", "bootstrap", "EvalError"):
            with self.subTest(func=name):
                self.assertIs(getattr(ev, name), getattr(ptbr, name))
        self.assertEqual(ev.core.__file__, str(ROOT / "tools" / "eval" / "core.py"))


if __name__ == "__main__":
    unittest.main()
