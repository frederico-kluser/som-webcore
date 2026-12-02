"""A quantização da análise R-02 (tools/quant/): a grade de 8 bits do conversor, a de 4 bits e o GPTQ.

Só precisa de numpy, como a cartela do conversor (tests/tools/test_convert.py); a CI instala numpy,
safetensors e tokenizers para os testes das ferramentas. Todo teste é determinístico.
"""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "quant"))
sys.path.insert(0, str(ROOT / "tools" / "convert"))
sys.path.insert(0, str(ROOT / "tools" / "reference"))

try:
    import numpy as np
except ImportError:  # pragma: no cover - depends on the environment
    np = None

CALIBRATION = ROOT / "tools" / "quant" / "calibration.json"
CORPUS = ROOT / "tests" / "fixtures" / "corpus" / "corpus.json"
DECISIONS = ROOT / "tools" / "eval-ptbr" / "decisions"
QUESTIONS = ROOT / "tools" / "eval-ptbr" / "questions.json"
EN_DECISIONS = ROOT / "tools" / "eval-en" / "decisions"
EN_QUESTIONS = ROOT / "tools" / "eval-en" / "questions.json"


class CalibrationSeparation(unittest.TestCase):
    """Os dados de calibração da R-02 não podem vir do corpus nem da C-09: o conjunto decoraria."""

    def setUp(self):
        self.calibration = json.loads(CALIBRATION.read_text(encoding="utf-8"))["requests"]
        corpus = json.loads(CORPUS.read_text(encoding="utf-8"))["requests"]
        self.corpus = [r["input"] for r in corpus] + [r["question"]["prompt"] for r in corpus]
        self.evaluation = []
        for questions_path, decisions in ((QUESTIONS, DECISIONS), (EN_QUESTIONS, EN_DECISIONS)):
            if not questions_path.exists():
                continue  # o inglês chegou depois (R-08); o teste vale para os conjuntos que existirem
            questions = json.loads(questions_path.read_text(encoding="utf-8"))["questions"]
            self.evaluation += [q["prompt"] for q in questions.values()]
            for path in sorted(decisions.glob("*.json")):
                data = json.loads(path.read_text(encoding="utf-8"))
                self.evaluation += [item["input"] for item in data["items"]]

    def test_no_calibration_text_is_an_evaluation_text(self):
        corpus = set(self.corpus)
        evaluation = set(self.evaluation)
        for request in self.calibration:
            with self.subTest(request=request["id"]):
                self.assertNotIn(request["input"], corpus)
                self.assertNotIn(request["input"], evaluation)
                self.assertNotIn(request["question"]["prompt"], corpus)
                self.assertNotIn(request["question"]["prompt"], evaluation)

    def test_the_set_is_big_enough_to_fit_a_hessian(self):
        # A maior matriz do encoder tem 1.152 colunas de entrada; o conjunto tem mais de mil palavras
        # (2.142 tokens com o tokenizador do Laya, registrados no resultado de bench/results/) e a damp
        # do GPTQ cobre a correlação que falta. Sem o tokenizador no repositório, o teste conta palavras.
        self.assertGreater(sum(len(r["input"].split()) for r in self.calibration), 1000)

    def test_every_request_can_be_framed(self):
        for request in self.calibration:
            question = request["question"]
            self.assertIn(question["type"], ("boolean", "choice", "score"))
            options = 2 if question["type"] == "boolean" else len(question.get("options") or [])
            self.assertGreaterEqual(options, 2)
            self.assertLessEqual(options, 16)
            self.assertTrue(request["input"].strip())


@unittest.skipIf(np is None, "numpy is not installed")
class Quantization(unittest.TestCase):
    def setUp(self):
        import quantize

        self.quantize = quantize

    def test_q8_is_the_converter_grid_bit_for_bit(self):
        import convert

        rng = np.random.default_rng(0)
        table = rng.normal(0, 0.05, size=(12, 96)).astype(np.float32)
        table[3] = 0  # linha nula: escala 0, códigos 0
        codes, scale = self.quantize.quantize_q8(table)
        expected, expected_scale = convert.quantize_q8(table)
        self.assertTrue(np.array_equal(codes, expected))
        self.assertTrue(np.array_equal(scale, expected_scale))
        self.assertEqual(codes.dtype, np.int8)
        self.assertEqual(scale.dtype, np.float16)
        self.assertEqual(scale.shape, (12, 3))

    def test_q8_round_trip_within_half_a_step(self):
        rng = np.random.default_rng(1)
        table = rng.normal(0, 0.05, size=(10, 64)).astype(np.float32)
        back = self.quantize.dequantized(table, "q8")
        codes, scale = self.quantize.quantize_q8(table)
        step = np.repeat(scale.astype(np.float32), 32, axis=1)
        error = np.abs(back - table)
        self.assertTrue(np.all(error <= step / 2 + 1e-7))
        self.assertLessEqual(int(np.abs(codes.astype(np.int32)).max()), 127)

    def test_q4_stays_in_the_four_bit_range(self):
        rng = np.random.default_rng(2)
        table = rng.normal(0, 0.05, size=(8, 64)).astype(np.float32)
        codes, scale = self.quantize.quantize_q4(table)
        back = self.quantize.dequantize(codes, scale)
        step = np.repeat(scale.astype(np.float32), 32, axis=1)
        self.assertLessEqual(int(np.abs(codes.astype(np.int32)).max()), 7)
        self.assertTrue(np.all(np.abs(back - table) <= step / 2 + 1e-7))

    def test_gptq_with_the_identity_hessian_is_the_plain_grid(self):
        # Sem correlação entre as colunas, o GPTQ não tem erro a propagar: é a mesma grade de q8.
        rng = np.random.default_rng(3)
        weight = rng.normal(0, 0.02, size=(16, 64)).astype(np.float32)
        gptq = self.quantize.gptq_int8(weight, np.eye(64))
        plain = self.quantize.plain_int8(weight)
        self.assertTrue(np.array_equal(gptq, plain))

    def test_gptq_compensates_the_error_the_activations_see(self):
        # A prova do GPTQ: no erro que as ativações de calibração veem, ele bate a grade simples.
        rng = np.random.default_rng(4)
        weight = rng.normal(0, 0.02, size=(24, 96)).astype(np.float32)
        activations = rng.normal(0, 1, size=(512, 96)).astype(np.float32)
        hessian = (activations.T @ activations / activations.shape[0]).astype(np.float32)
        plain = self.quantize.plain_int8(weight)
        gptq = self.quantize.gptq_int8(weight, hessian, error_feedback=True)
        without = self.quantize.gptq_int8(weight, hessian, error_feedback=False)
        truth = activations @ weight.T
        error = lambda out: float(np.linalg.norm(activations @ out.T - truth))  # noqa: E731
        self.assertAlmostEqual(error(without), error(plain), places=4)
        self.assertLess(error(gptq), error(plain))
        # A saída do GPTQ está na grade: cada valor é um código inteiro vezes a escala F16 do bloco.
        _, scale = self.quantize.quantize_q8(weight)
        cell = np.repeat(scale.astype(np.float32), 32, axis=1)
        on_grid = np.rint(gptq / np.where(cell > 0, cell, 1)) * cell
        self.assertTrue(np.allclose(gptq, on_grid, rtol=1e-5, atol=1e-9))

    def test_blocks_must_divide_the_row(self):
        with self.assertRaises(ValueError):
            self.quantize.quantize_q8(np.zeros((4, 100), dtype=np.float32))


if __name__ == "__main__":
    unittest.main()
