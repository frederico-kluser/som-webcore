"""O Laya sintético de teste (atividade R-01), conferido sem PyTorch e sem o arquivo de 644 MB.

O que ele promete: a arquitetura do Laya multilíngue (encoder mmBERT, cabeça de decisão tipada, as
temperaturas por tipo de pergunta) com pesos aleatórios de semente fixa, no formato de pesos v1 do motor
com o manifesto de blocos; a mesma semente dá os mesmos bytes, em qualquer máquina (os hashes de
tools/synthetic/expected.json); e o modelo nunca entra no catálogo de produto (models/catalog.json).
"""

from __future__ import annotations

import hashlib
import json
import struct
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "synthetic"))
sys.path.insert(0, str(ROOT / "tools" / "convert"))

import generate  # noqa: E402

try:  # the generator needs numpy and tokenizers; the documentation job of the CI installs neither
    import numpy  # noqa: F401
    import tokenizers  # noqa: F401
except ImportError:  # pragma: no cover - depends on the environment
    numpy = tokenizers = None


def load(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def safetensors_header(data: bytes) -> dict:
    (length,) = struct.unpack("<Q", data[:8])
    return json.loads(data[8:8 + length].decode("utf-8"))


@unittest.skipIf(numpy is None or tokenizers is None, "numpy and tokenizers are not installed (the webgpu job installs them)")
class SyntheticModel(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.files = generate.build()
        cls.expected = load(ROOT / "tools" / "synthetic" / "expected.json")

    def test_the_same_seed_gives_the_same_bytes(self):
        again = generate.build()
        self.assertEqual(sorted(again), sorted(self.files))
        for name in self.files:
            self.assertEqual(hashlib.sha256(again[name]).hexdigest(), hashlib.sha256(self.files[name]).hexdigest(), name)

    def test_expected_hashes(self):
        self.assertEqual(self.expected["model"], generate.MODEL_ID)
        self.assertEqual(self.expected["seed"], generate.SEED)
        self.assertEqual(set(self.expected["files"]), set(self.files))
        for name, data in self.files.items():
            pin = self.expected["files"][name]
            self.assertEqual(pin["size"], len(data), name)
            self.assertEqual(pin["sha256"], hashlib.sha256(data).hexdigest(), name)

    def test_architecture_is_laya(self):
        config = json.loads(self.files["config.json"])
        self.assertEqual(config["model_type"], "modernbert")
        self.assertEqual(config["num_hidden_layers"], generate.LAYERS)
        self.assertEqual(config["hidden_size"], generate.H)
        self.assertEqual(config["num_attention_heads"], generate.HEADS)
        self.assertEqual(config["hidden_size"] % config["num_attention_heads"], 0)
        self.assertEqual(config["layer_types"], ["full_attention", "sliding_attention"])
        self.assertFalse(config["norm_bias"] or config["attention_bias"] or config["mlp_bias"])
        self.assertEqual(config["vocab_size"], len(generate.vocabulary()))
        agent = json.loads(self.files["rl_agent_config.json"])
        self.assertEqual(len(agent["temperature"]), 3)
        self.assertTrue(all(t > 0 for t in agent["temperature"]))

    def test_weights_are_the_v1_format_with_the_laya_head(self):
        data = self.files["model.safetensors"]
        header = safetensors_header(data)
        self.assertEqual(header["__metadata__"]["format"], "som-weights")
        self.assertEqual(header["__metadata__"]["variant"], "f16")
        names = set(header) - {"__metadata__"}
        # The encoder (ModernBERT), the head (two transformer layers), the type embedding and the scorer.
        for name in ["encoder.embeddings.tok_embeddings.weight", "encoder.embeddings.norm.weight", "encoder.final_norm.weight",
                     "type_emb.weight", "scorer.0.weight", "scorer.1.weight", "scorer.3.weight"]:
            self.assertIn(name, names)
        for layer in range(generate.LAYERS):
            for name in ["attn.Wqkv.weight", "attn.Wo.weight", "mlp.Wi.weight", "mlp.Wo.weight"]:
                self.assertIn(f"encoder.layers.{layer}.{name}", names)
        for layer in range(generate.HEAD_LAYERS):
            for name in ["linear1.weight", "linear2.weight", "self_attn.in_proj_weight", "self_attn.out_proj.weight", "norm1.weight", "norm2.weight"]:
                self.assertIn(f"head.layers.{layer}.{name}", names)
        # 12 tensors per head layer: four matrices, the biases and the two LayerNorms.
        self.assertEqual(len([n for n in names if n.startswith("head.layers.")]), generate.HEAD_LAYERS * 12)
        for name in names:
            self.assertIn(header[name]["dtype"], ("F16", "F32"), name)
            start, end = header[name]["data_offsets"]
            values = 1
            for size in header[name]["shape"]:
                values *= size
            self.assertEqual(end - start, values * (2 if header[name]["dtype"] == "F16" else 4), name)
            self.assertEqual((end - start) % 4, 0, f"{name}: not a whole number of 4-byte words")

    def test_manifest_describes_the_file_block_by_block(self):
        data = self.files["model.safetensors"]
        manifest = json.loads(self.files["model.manifest.json"])
        self.assertEqual(manifest["format"], "som-weights")
        self.assertEqual(manifest["file"], "model.safetensors")
        self.assertEqual(manifest["size"], len(data))
        self.assertEqual(manifest["sha256"], hashlib.sha256(data).hexdigest())
        self.assertEqual(manifest["blockSize"], 4 * 1024 * 1024)
        self.assertEqual(len(manifest["blocks"]), -(-len(data) // manifest["blockSize"]))
        for i, digest in enumerate(manifest["blocks"]):
            self.assertEqual(hashlib.sha256(data[i * manifest["blockSize"]:(i + 1) * manifest["blockSize"]]).hexdigest(), digest)

    def test_tokenizer_carries_the_specials_and_the_whole_vocabulary(self):
        tokenizer = json.loads(self.files["tokenizer/tokenizer.json"])
        vocab = tokenizer["model"]["vocab"]
        for token in generate.SPECIALS:
            self.assertIn(token, vocab)
        self.assertEqual(len(vocab), len(generate.vocabulary()))
        self.assertEqual(tokenizer["normalizer"]["type"], "Lowercase")
        config = json.loads(self.files["tokenizer/tokenizer_config.json"])
        self.assertEqual(config["model_max_length"], generate.MAX_TOKENS)

    def test_it_never_enters_the_product_catalog(self):
        catalog = load(ROOT / "models" / "catalog.json")
        self.assertNotIn(generate.MODEL_ID, {m["id"] for m in catalog["models"]})
        self.assertNotIn(generate.MODEL_ID, (ROOT / "models" / "catalog.json").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
