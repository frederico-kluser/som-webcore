"""Crivo's and GLiDE's oracle fixtures (tools/reference/crivo.py and glide.py, ADR 0019), checked without
PyTorch and without the weights: the CI runs this, the weekly routine and the bench run the engine against them
(packages/engine/test/crivo-glide.webgpu.js).

What they promise: one answer per request of the golden corpus (tests/fixtures/corpus/corpus.json), in its order,
the six that only the model format accepts (`apiValid` false) included; each model's own framing (Crivo:
[CLS] instructions [SEP] state [SEP] [OPT] option …; GLiDE: one chat prompt that ends in "Answer: (", read at that
final "("); probabilities that are the float64 softmax of the logits, in the API's label order; the decision of the
project's contract (RFC-0003); and fixtures that are the ones their manifest names (SHA-256), made from the
revision and the files that models/catalog.json pins.
"""

from __future__ import annotations

import hashlib
import json
import math
import string
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "reference"))

import crivo  # noqa: E402  (the oracles import PyTorch only to run the networks)
import glide  # noqa: E402
from common import compile_question, decide, margin  # noqa: E402

CORPUS = ROOT / "tests" / "fixtures" / "corpus" / "corpus.json"
CRIVO = ("crivo-17m", "crivo-68m")
GLIDE = ("glide-0.4b", "glide-0.8b", "glide-2b")
# Token ids the framing puts in place, from each pinned tokenizer: Ettin's [CLS] and [SEP], Crivo's added [OPT],
# and the final "(" that GLiDE reads (Ettin's for the encoder, Qwen's for the decoders), after Qwen's <|im_start|>.
CRIVO_IDS = {"cls": 50281, "sep": 50282, "opt": 50368}
GLIDE_IDS = {"glide-0.4b": {"first": 50281, "last": 50282, "read": 313, "readRow": -2},
             "glide-0.8b": {"first": 248045, "last": 318, "read": 318, "readRow": -1},
             "glide-2b": {"first": 248045, "last": 318, "read": 318, "readRow": -1}}


def load(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def entry(model_id: str) -> dict:
    return next(m for m in load(ROOT / "models" / "catalog.json")["models"] if m["id"] == model_id)


def softmax(logits: list[float], temperature: float = 1.0) -> list[float]:
    z = [v / temperature for v in logits]
    top = max(z)
    e = [math.exp(v - top) for v in z]
    s = sum(e)
    return [v / s for v in e]


class OracleFixtures:
    """The promises shared by both oracles; each subclass names its models and checks its own framing."""

    MODELS: tuple[str, ...] = ()

    def setUp(self):
        self.corpus = load(CORPUS)["requests"]
        self.fixtures = {m: ROOT / "tests" / "fixtures" / m for m in self.MODELS}
        self.reference = {m: load(self.fixtures[m] / "reference.json") for m in self.MODELS}
        self.manifest = {m: load(self.fixtures[m] / "MANIFEST.json") for m in self.MODELS}

    def pinned(self, model_id: str) -> dict:  # the provenance each oracle records, from the catalog
        raise NotImplementedError

    def test_manifest_names_the_files_and_the_pinned_model(self):
        for m in self.MODELS:
            with self.subTest(model=m):
                manifest, pin = self.manifest[m], entry(m)
                self.assertEqual(set(manifest["files"]), {"reference.json", "layers.json"})
                for name, digest in manifest["files"].items():
                    self.assertEqual(hashlib.sha256((self.fixtures[m] / name).read_bytes()).hexdigest(), digest, name)
                self.assertEqual(manifest["model"], m)
                self.assertEqual((manifest["repo"], manifest["revision"]), (pin["repo"], pin["revision"]))
                for key, value in self.pinned(m).items():
                    self.assertEqual(manifest[key], value, key)
                self.assertEqual(manifest["corpus"], "tests/fixtures/corpus/corpus.json")
                self.assertEqual(manifest["dtype"], "float32")
                # The model's own length limit is the catalog's: the library refuses what the model would not read.
                self.assertEqual(self.reference[m]["maxTokens"], pin["architecture"]["maxTokens"])

    def test_every_corpus_request_has_one_answer_in_order(self):
        for m in self.MODELS:
            with self.subTest(model=m):
                answers, stats = self.reference[m]["requests"], self.manifest[m]["stats"]
                self.assertEqual([a["id"] for a in answers], [r["id"] for r in self.corpus])
                self.assertEqual([a["apiValid"] for a in answers], [r["apiValid"] for r in self.corpus])
                self.assertEqual(stats["requests"], len(self.corpus))
                self.assertEqual(stats["apiInvalid"], sum(1 for r in self.corpus if not r["apiValid"]))
                lengths = [len(a["ids"]) for a in answers]
                self.assertEqual(stats["tokens"], [min(lengths), max(lengths)])
                self.assertEqual(stats["truncated"], 0, "no corpus request goes past the model's limit")
                self.assertEqual(stats["byType"], {t: sum(1 for r in self.corpus if r["question"]["type"] == t)
                                                   for t in ("boolean", "choice", "score")})

    def test_probabilities_and_decisions(self):
        for m in self.MODELS:
            with self.subTest(model=m):
                reference = self.reference[m]
                near, peak, ties, near_ties = reference["nearTieMargin"], 0.0, 0, 0
                for r, a in zip(self.corpus, reference["requests"]):
                    compiled = compile_question(r["question"])
                    self.assertFalse(a["truncated"], a["id"])
                    p = self.expected(reference, r, a)
                    self.assertEqual(len(a["probabilities"]), len(compiled["labels"]), a["id"])
                    for got, want in zip(a["probabilities"], p):
                        self.assertAlmostEqual(got, want, delta=1e-12, msg=a["id"])
                    self.assertAlmostEqual(sum(a["probabilities"]), 1.0, delta=1e-12, msg=a["id"])
                    self.assertEqual(a["decision"], decide(a["probabilities"], compiled), a["id"])
                    self.assertEqual(a["margin"], margin(a["probabilities"]), a["id"])
                    self.assertEqual(a["tie"], a["margin"] == 0.0, a["id"])
                    self.assertEqual(a["nearTie"], a["margin"] < near, a["id"])
                    peak = max(peak, max(abs(x) for x in a["logits"]))
                    ties += a["tie"]
                    near_ties += a["nearTie"]
                stats = self.manifest[m]["stats"]
                self.assertEqual((stats["ties"], stats["nearTies"], stats["maxAbsLogit"]), (ties, near_ties, peak))

    def test_probed_layers_are_the_first_requests(self):
        for m in self.MODELS:
            with self.subTest(model=m):
                layers = load(self.fixtures[m] / "layers.json")
                answers = self.reference[m]["requests"]
                self.assertEqual([x["id"] for x in layers["requests"]], [a["id"] for a in answers[: len(layers["requests"])]])
                for x, a in zip(layers["requests"], answers):
                    self.assertEqual((x["tokens"], x["positions"]), (len(a["ids"]), a["positions"]), x["id"])
                    self.assertTrue(x["stages"], x["id"])
                    for stage in x["stages"]:
                        self.assertTrue(all(math.isfinite(stage[k]) for k in ("mean", "std", "l2")), f"{x['id']} {stage['stage']}")


class CrivoFixtures(OracleFixtures, unittest.TestCase):
    MODELS = CRIVO

    def pinned(self, model_id):
        files = entry(model_id)["files"]
        return {"weightsSha256": files["model.safetensors"]["sha256"], "tokenizerSha256": files["tokenizer.json"]["sha256"]}

    def expected(self, reference, request, answer):
        """crivo.py: the softmax of the logits in sequence order, without temperature; a noul's options are
        "No." then "Yes.", so P(true) is the second one's."""
        self.assertEqual(reference["temperature"], 1.0)
        native = softmax(answer["logits"])
        return [native[1], native[0]] if request["question"]["type"] == "boolean" else native

    def test_crivo_framing(self):
        cls, sep, opt = CRIVO_IDS["cls"], CRIVO_IDS["sep"], CRIVO_IDS["opt"]
        for m in self.MODELS:
            with self.subTest(model=m):
                self.assertEqual(self.reference[m]["questionTypes"], {"noul": 0, "choice": 1, "score": 2})
                for r, a in zip(self.corpus, self.reference[m]["requests"]):
                    question = r["question"]
                    qtype, criteria = crivo.native(question)
                    ids, positions = a["ids"], a["positions"]
                    self.assertEqual(a["qtype"], self.reference[m]["questionTypes"][qtype], a["id"])
                    self.assertEqual(a["options"], crivo.option_texts(qtype, criteria), a["id"])
                    if question["type"] == "boolean":
                        self.assertEqual(a["options"], ["No.", "Yes."], f"{a['id']}: Crivo's noul, false first")
                    self.assertEqual(len(positions), len(compile_question(question)["labels"]), a["id"])
                    self.assertEqual(ids[0], cls, a["id"])
                    self.assertEqual(ids[: positions[0]].count(sep), 2, f"{a['id']}: [CLS] instructions [SEP] state [SEP]")
                    self.assertEqual(ids[positions[0] - 1], sep, f"{a['id']}: the options follow the state's [SEP]")
                    self.assertEqual([ids[p] for p in positions], [opt] * len(positions), a["id"])
                    self.assertEqual(ids.count(opt), len(positions), f"{a['id']}: an [OPT] outside the option markers")
                    self.assertEqual(positions, sorted(set(positions)), a["id"])
                    self.assertEqual(len(a["logits"]), len(positions), a["id"])


class GlideFixtures(OracleFixtures, unittest.TestCase):
    MODELS = GLIDE

    def pinned(self, model_id):
        files = entry(model_id)["files"]
        return {"weightsSha256": files["model-00001-of-00001.safetensors"]["sha256"],
                "readoutSha256": files["readout.safetensors"]["sha256"], "tokenizerSha256": files["tokenizer.json"]["sha256"]}

    def expected(self, reference, request, answer):
        """glide/model.py _softmax(): float64, over the question's options, at the decision config's temperature,
        in GLiDE's option order, which is the API's label order (noul: true, false)."""
        return softmax(answer["logits"], reference["temperature"])

    def test_glide_framing(self):
        prompt = load(ROOT / "tests" / "fixtures" / "glide-prompt.json")
        for m in self.MODELS:
            with self.subTest(model=m):
                reference, ids_of = self.reference[m], GLIDE_IDS[m]
                self.assertEqual(reference["promptFormat"], prompt["promptFormat"])
                self.assertEqual(reference["readRow"], ids_of["readRow"])
                self.assertEqual(reference["backbone"], "encoder" if m == "glide-0.4b" else "decoder")
                texts = 0
                for r, a in zip(self.corpus, reference["requests"]):
                    question = r["question"]
                    qtype, criteria = glide.native(question)
                    options = glide.options_for(qtype, criteria)
                    ids = a["ids"]
                    self.assertEqual(a["qtype"], qtype, a["id"])
                    self.assertEqual(a["keys"], [k for k, _ in options], a["id"])
                    if question["type"] == "boolean":
                        self.assertEqual(a["keys"], ["true", "false"], a["id"])
                    self.assertEqual(len(a["logits"]), len(compile_question(question)["labels"]), a["id"])
                    self.assertEqual((ids[0], ids[-1]), (ids_of["first"], ids_of["last"]), a["id"])
                    self.assertEqual(a["positions"], [len(ids) + ids_of["readRow"]], a["id"])
                    self.assertEqual(ids[a["positions"][0]], ids_of["read"], f"{a['id']}: the readout reads the final '('")
                    if "text" in a:  # the first requests keep the rendered prompt
                        texts += 1
                        self.assertLessEqual(len(options), 26, a["id"])
                        body = glide.body(list(string.ascii_uppercase[: len(options)]), r["input"],
                                          glide.as_text(question.get("prompt", "")), options)
                        self.assertEqual(a["text"], prompt["pre"] + body + prompt["post"], a["id"])
                self.assertEqual(texts, glide.PROMPT_TEXTS)

    def test_one_chat_wrapper_for_the_three_sizes(self):
        prompt = load(ROOT / "tests" / "fixtures" / "glide-prompt.json")
        self.assertEqual(prompt["kind"], "glide-prompt")
        self.assertEqual(prompt["promptFormat"], "quick-empty-think-medium-v1")
        self.assertTrue(prompt["identical"])
        self.assertEqual(prompt["pre"], "<|im_start|>user\n")
        self.assertTrue(prompt["post"].endswith("\n</think>\n\n" + prompt["answerCue"]))
        self.assertEqual(prompt["answerCue"], "Answer: (")
        self.assertEqual(set(prompt["sources"]), set(self.MODELS))
        for m, source in prompt["sources"].items():
            with self.subTest(model=m):
                files = entry(m)["files"]
                self.assertEqual((source["pre"], source["post"]), (prompt["pre"], prompt["post"]))
                self.assertEqual(source["tokenizerSha256"], files[source["tokenizer"]]["sha256"])
                if source["chatTemplate"] in files:
                    self.assertEqual(source["chatTemplateSha256"], files[source["chatTemplate"]]["sha256"])


if __name__ == "__main__":
    unittest.main()
