"""The pt-BR evaluation set (C-09, tools/eval-ptbr/), checked without PyTorch.

What it promises: at least 300 typed decisions, each one a valid Decisions API question with a gold label
among its options and a text that appears once; the committed answers cover every measured item (by the
key of its question and text, so editing a gold label never needs the model, but editing a text does);
and the committed metrics are the ones the committed data and answers give. The fitting and the
calibration error are checked on synthetic answers with a known temperature.
"""

from __future__ import annotations

import importlib.util
import json
import math
import random
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "reference"))

from common import compile_question  # noqa: E402

spec = importlib.util.spec_from_file_location("eval_ptbr", ROOT / "tools" / "eval-ptbr" / "evaluate.py")
ev = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ev)


class DatasetTest(unittest.TestCase):
    def setUp(self):
        self.dataset = ev.items()

    def test_size_and_types(self):
        self.assertGreaterEqual(len(self.dataset), 300)
        kinds = {it["question"]["type"] for it in self.dataset}
        self.assertEqual(kinds, {"boolean", "choice", "score"})
        self.assertGreaterEqual(len({it["tema"] for it in self.dataset}), 4)

    def test_questions_compile_and_gold_is_an_option(self):
        for it in self.dataset:
            compiled = compile_question(it["question"])
            self.assertEqual(compiled["labels"], ev.labels_of(it["question"]), it["id"])
            self.assertIn(it["gold"], compiled["labels"], it["id"])
            self.assertTrue(it["input"].strip(), it["id"])

    def test_texts_are_unique(self):
        keys = [it["key"] for it in self.dataset]
        self.assertEqual(len(keys), len(set(keys)))

    def test_committed_results_match_the_data(self):
        catalog = json.loads((ROOT / "models" / "catalog.json").read_text(encoding="utf-8"))
        self.assertTrue(ev.out_of("laya-multilingual").exists())
        for model in ev.MODELS:
            if not ev.out_of(model).exists():
                continue
            with self.subTest(model=model):
                committed = json.loads(ev.out_of(model).read_text(encoding="utf-8"))
                self.assertEqual(committed["run"]["model"], model)
                entry = next((m for m in catalog["models"] if m["id"] == model), None)
                # A model that left the catalog (ADR 0014) keeps its recorded answers, as evidence.
                self.assertEqual(entry is None, model in ev.FROZEN)
                if entry is not None:
                    self.assertEqual(committed["run"]["revision"], entry["revision"])
                    self.assertEqual(committed["run"]["weightsSha256"],
                                     next(f["sha256"] for n, f in entry["files"].items() if n.endswith("model.safetensors")))
                result = ev.evaluate(self.dataset, committed["run"])  # raises when an item has no recorded answer
                stored = committed["metrics"]
                self.assertEqual(committed["items"], len(self.dataset))
                for block in ("published", "crossValidated"):
                    for name in ("n", "accuracy", "ece", "nll", "brier"):
                        self.assertAlmostEqual(result[block][name], stored[block][name], places=9,
                                               msg=f"{block}.{name}: rode evaluate.py --model {model} --reuse")
                self.assertEqual(result["temperatures"], stored["temperatures"])

    def test_a_changed_text_needs_the_model(self):
        committed = json.loads(ev.out_of("laya-multilingual").read_text(encoding="utf-8"))
        changed = [dict(it) for it in self.dataset]
        changed[0]["key"] = ev.key_of(changed[0]["q"], changed[0]["input"] + " (editado)")
        with self.assertRaises(ev.EvalError):
            ev.evaluate(changed, committed["run"])
        changed[0]["ambiguo"] = True  # an ambiguous item leaves the measure, and needs no answer
        measured = sum(1 for it in self.dataset if not it["ambiguo"])
        self.assertEqual(ev.evaluate(changed, committed["run"])["published"]["n"], measured - 1)


    def test_a_model_against_itself(self):
        run = json.loads(ev.out_of("laya-multilingual").read_text(encoding="utf-8"))["run"]
        c = ev.compare(self.dataset, run, run)
        self.assertEqual((c["difference"], c["onlyA"], c["onlyB"], c["mcnemarP"]), (0.0, 0, 0, 1.0))


class MathTest(unittest.TestCase):
    def test_fit_recovers_a_known_temperature(self):
        rnd = random.Random(3)
        rows = []
        for _ in range(4000):
            logits = [rnd.gauss(0, 3) for _ in range(4)]
            p = ev.softmax(logits, 2.5)
            gold = rnd.choices(range(4), weights=p)[0]
            rows.append({"logits": logits, "gold": gold})
        self.assertAlmostEqual(ev.fit_temperature(rows), 2.5, delta=0.25)

    def test_calibration_error(self):
        sure = [{"logits": [20.0, 0.0], "gold": 0}] * 10
        self.assertLess(ev.metrics(sure, lambda r: 1.0)["ece"], 1e-6)
        wrong = [{"logits": [20.0, 0.0], "gold": 1}] * 10
        m = ev.metrics(wrong, lambda r: 1.0)
        self.assertEqual(m["accuracy"], 0.0)
        self.assertAlmostEqual(m["ece"], 1.0, places=6)
        self.assertTrue(math.isfinite(m["nll"]))


if __name__ == "__main__":
    unittest.main()
