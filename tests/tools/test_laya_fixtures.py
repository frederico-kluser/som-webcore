"""Laya's oracle fixtures (tools/reference/laya.py) and its committed weights manifest
(tools/convert/manifest.py), checked without PyTorch and without the 842 MB file.

What they promise: one answer per valid request of the P-04 golden corpus, framed as Chrome's laya
backend frames it ([CLS] … [MASK] option … [SEP] input [SEP], booleans as [true, false]), with
probabilities that are softmax(logits / T[type]) and the decision of the project's contract; each
fixture is the one the manifest names (SHA-256); and the weights manifest describes exactly the
pinned file of models/catalog.json, block by block.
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

from common import compile_question, decide  # noqa: E402

FIXTURES = ROOT / "tests" / "fixtures" / "laya-en"
CORPUS = ROOT / "tests" / "fixtures" / "ts-ettin-17m" / "corpus.json"
CLS, SEP, MASK = 50281, 50282, 50284
QTYPE = {"choice": 0, "score": 1, "boolean": 2}


def load(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def entry():
    return next(m for m in load(ROOT / "models" / "catalog.json")["models"] if m["id"] == "laya-en")


class LayaFixtures(unittest.TestCase):
    def setUp(self):
        self.reference = load(FIXTURES / "reference.json")
        self.manifest = load(FIXTURES / "MANIFEST.json")
        self.corpus = {r["id"]: r for r in load(CORPUS)["requests"]}

    def test_manifest_names_the_files_and_the_pinned_model(self):
        for name, digest in self.manifest["files"].items():
            self.assertEqual(hashlib.sha256((FIXTURES / name).read_bytes()).hexdigest(), digest, name)
        pin = entry()
        self.assertEqual(self.manifest["revision"], pin["revision"])
        self.assertEqual(self.manifest["weightsSha256"], pin["files"]["model.safetensors"]["sha256"])
        self.assertEqual(self.manifest["tokenizerSha256"], pin["files"]["tokenizer/tokenizer.json"]["sha256"])

    def test_every_valid_corpus_request_has_an_answer(self):
        valid = [r for r in self.corpus.values() if r.get("apiValid")]
        self.assertEqual(len(self.reference["requests"]), len(valid))
        self.assertEqual(self.manifest["stats"]["requests"], len(valid))
        self.assertEqual(self.reference["maxSeqLen"], entry()["architecture"]["maxTokens"])

    def test_chrome_framing(self):
        for r in self.reference["requests"]:
            question = self.corpus[r["id"]]["question"]
            ids, positions = r["ids"], r["positions"]
            self.assertEqual(ids[0], CLS, r["id"])
            self.assertEqual(ids[-1], SEP, r["id"])
            self.assertEqual([ids[p] for p in positions], [MASK] * len(positions), r["id"])
            self.assertEqual(ids.count(MASK), len(positions), f"{r['id']}: a [MASK] outside the option markers")
            self.assertEqual(ids[positions[0] - 1], SEP, f"{r['id']}: the options follow the head's [SEP]")
            self.assertEqual(r["qtype"], QTYPE[question["type"]], r["id"])
            labels = compile_question(question)["labels"]
            self.assertEqual(len(positions), len(labels), r["id"])
            if question["type"] == "boolean":
                self.assertEqual(labels, ["true", "false"])

    def test_probabilities_and_decisions(self):
        temperature = self.reference["temperature"]
        for r in self.reference["requests"]:
            compiled = compile_question(self.corpus[r["id"]]["question"])
            t = max(temperature[r["qtype"]], 1e-3)
            self.assertEqual(r["temperature"], t, r["id"])
            z = [v / t for v in r["logits"]]
            top = max(z)
            e = [math.exp(v - top) for v in z]
            p = [v / sum(e) for v in e]
            for got, want in zip(r["probabilities"], p):
                self.assertAlmostEqual(got, want, delta=1e-12, msg=r["id"])
            self.assertEqual(r["decision"], decide(r["probabilities"], compiled), r["id"])
            self.assertFalse(r["truncated"], r["id"])


class LayaWeightsManifest(unittest.TestCase):
    def test_the_committed_manifest_describes_the_pinned_file(self):
        pin = entry()
        path = ROOT / "models" / "manifests" / pin["id"] / pin["revision"] / "original.manifest.json"
        manifest = load(path)
        weights = pin["files"]["model.safetensors"]
        self.assertEqual(manifest["size"], weights["size"])
        self.assertEqual(manifest["sha256"], weights["sha256"])
        self.assertEqual(manifest["source"], {"repo": pin["repo"], "revision": pin["revision"], "file": "model.safetensors", "sha256": weights["sha256"]})
        self.assertEqual(manifest["blockSize"], 4 * 1024 * 1024)
        self.assertEqual(len(manifest["blocks"]), math.ceil(manifest["size"] / manifest["blockSize"]))
        self.assertTrue(all(len(b) == 64 and int(b, 16) >= 0 for b in manifest["blocks"]))


if __name__ == "__main__":
    unittest.main()
