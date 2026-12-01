"""Laya's oracle fixtures (tools/reference/laya.py) and its committed weights manifests
(tools/convert/manifest.py), checked without PyTorch and without the 644 MB file.

Two checkpoints carry fixtures: the catalog's `laya-multilingual` (the product model, measured on this
machine, `bench/results/`) and `laya-synthetic`, the CI's test model of activity R-01
(tools/synthetic/generate.py). What they promise: one answer per valid request of the golden corpus
(tests/fixtures/corpus/corpus.json), framed as Chrome's laya backend frames it ([CLS] … [MASK] option …
[SEP] input [SEP], booleans as [true, false]), with probabilities that are softmax(logits / T[type]) and
the decision of the project's contract; each fixture is the one the manifest names (SHA-256); and the
weights manifest describes exactly the pinned file of models/catalog.json, block by block.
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
sys.path.insert(0, str(ROOT / "tools" / "synthetic"))

from common import compile_question, decide  # noqa: E402

CORPUS = ROOT / "tests" / "fixtures" / "corpus" / "corpus.json"
QTYPE = {"choice": 0, "score": 1, "boolean": 2}
# [CLS], [SEP] and [MASK] of each checkpoint's tokenizer: mmBERT's (<bos>, <eos>, <mask>) and the
# synthetic model's ([CLS], [SEP], [MASK]). The English checkpoint left the catalog (ADR 0014).
SPECIAL = {"laya-multilingual": (2, 1, 4), "laya-synthetic": (2, 3, 4)}


def load(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def entry(model_id):
    return next(m for m in load(ROOT / "models" / "catalog.json")["models"] if m["id"] == model_id)


def folder(pin):
    name = next(n for n in pin["files"] if n.endswith("rl_agent_config.json"))
    return name[: -len("rl_agent_config.json")]


class LayaFixtures(unittest.TestCase):
    MODEL = "laya-multilingual"

    def setUp(self):
        fixtures = ROOT / "tests" / "fixtures" / self.MODEL
        self.fixtures = fixtures
        self.reference = load(fixtures / "reference.json")
        self.manifest = load(fixtures / "MANIFEST.json")
        self.corpus = {r["id"]: r for r in load(CORPUS)["requests"]}
        self.pin = entry(self.MODEL)

    def test_manifest_names_the_files_and_the_pinned_model(self):
        for name, digest in self.manifest["files"].items():
            self.assertEqual(hashlib.sha256((self.fixtures / name).read_bytes()).hexdigest(), digest, name)
        pin, f = self.pin, folder(self.pin)
        self.assertEqual(self.manifest["model"], self.MODEL)
        self.assertEqual(self.manifest["revision"], pin["revision"])
        self.assertEqual(self.manifest["weightsSha256"], pin["files"][f + "model.safetensors"]["sha256"])
        self.assertEqual(self.manifest["tokenizerSha256"], pin["files"][f + "tokenizer/tokenizer.json"]["sha256"])

    def test_every_valid_corpus_request_has_an_answer(self):
        valid = [r for r in self.corpus.values() if r.get("apiValid")]
        self.assertEqual(len(self.reference["requests"]), len(valid))
        self.assertEqual(self.manifest["stats"]["requests"], len(valid))
        self.assertEqual(self.reference["maxSeqLen"], self.pin["architecture"]["maxTokens"])

    def test_chrome_framing(self):
        CLS, SEP, MASK = SPECIAL[self.MODEL]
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


class LayaSyntheticFixtures(LayaFixtures):
    """The CI's test model (R-01): the same promises over the synthetic checkpoint, whose folder is the
    generator's output — the model itself is not in the product catalog."""

    MODEL = "laya-synthetic"

    def setUp(self):
        fixtures = ROOT / "tests" / "fixtures" / self.MODEL
        self.fixtures = fixtures
        self.reference = load(fixtures / "reference.json")
        self.manifest = load(fixtures / "MANIFEST.json")
        self.corpus = {r["id"]: r for r in load(CORPUS)["requests"]}
        self.synthetic = load(ROOT / "tools" / "synthetic" / "expected.json")

    def test_manifest_names_the_files_and_the_pinned_model(self):
        """Overrides the catalog check: the synthetic model is not in the catalog; its pin is expected.json."""
        for name, digest in self.manifest["files"].items():
            self.assertEqual(hashlib.sha256((self.fixtures / name).read_bytes()).hexdigest(), digest, name)
        self.assertEqual(self.manifest["model"], self.MODEL)
        self.assertEqual(self.manifest["synthetic"], True)
        self.assertEqual(self.manifest["seed"], self.synthetic["seed"])
        self.assertEqual(self.manifest["weightsSha256"], self.synthetic["files"]["model.safetensors"]["sha256"])
        self.assertEqual(self.manifest["tokenizerSha256"], self.synthetic["files"]["tokenizer/tokenizer.json"]["sha256"])
        self.assertEqual(self.manifest["generator"], "tools/synthetic/generate.py")

    def test_every_valid_corpus_request_has_an_answer(self):
        valid = [r for r in self.corpus.values() if r.get("apiValid")]
        self.assertEqual(len(self.reference["requests"]), len(valid))
        self.assertEqual(self.manifest["stats"]["requests"], len(valid))
        self.assertEqual(self.reference["maxSeqLen"], self.synthetic["architecture"]["maxTokens"])

    def test_enough_requests_are_decisive(self):
        """Random weights of a fixed seed: most requests must still have a margin above the near-tie line,
        or the parity test would only compare ties."""
        margins = [r["margin"] for r in self.reference["requests"]]
        self.assertGreaterEqual(sum(1 for m in margins if m >= self.reference["nearTieMargin"]), len(margins) // 2)
        self.assertGreaterEqual(max(margins), 0.1)


class LayaWeightsManifest(unittest.TestCase):
    def test_the_committed_manifests_describe_the_pinned_files(self):
        for model_id in ("laya-multilingual",):
            pin = entry(model_id)
            name = folder(pin) + "model.safetensors"
            path = ROOT / "models" / "manifests" / pin["id"] / pin["revision"] / "original.manifest.json"
            manifest = load(path)
            weights = pin["files"][name]
            self.assertEqual(manifest["size"], weights["size"])
            self.assertEqual(manifest["sha256"], weights["sha256"])
            self.assertEqual(manifest["source"], {"repo": pin["repo"], "revision": pin["revision"], "file": name, "sha256": weights["sha256"]})
            self._blocks(manifest)

    def _blocks(self, manifest):
        self.assertEqual(manifest["blockSize"], 4 * 1024 * 1024)
        self.assertEqual(len(manifest["blocks"]), math.ceil(manifest["size"] / manifest["blockSize"]))
        self.assertTrue(all(len(b) == 64 and int(b, 16) >= 0 for b in manifest["blocks"]))


if __name__ == "__main__":
    unittest.main()
