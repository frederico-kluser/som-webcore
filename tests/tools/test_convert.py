"""The weight converter of activity K-02 (tools/convert/convert.py): the 8-bit quantization and the
deterministic safetensors writer. Needs numpy (and safetensors for the read-back check); skipped
where they are not installed, as in the CI's documentation job.
"""

from __future__ import annotations

import json
import struct
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "convert"))
sys.path.insert(0, str(ROOT / "tools" / "reference"))

try:
    import numpy as np
except ImportError:  # pragma: no cover - depends on the environment
    np = None


@unittest.skipIf(np is None, "numpy is not installed")
class Converter(unittest.TestCase):
    def setUp(self):
        import convert

        self.convert = convert

    def test_q8_blocks_round_trip_within_half_a_step(self):
        rng = np.random.default_rng(0)
        table = rng.normal(0, 0.05, size=(10, 64)).astype(np.float32)
        table[3] = 0  # an all-zero row: scale 0, codes 0
        q, scale = self.convert.quantize_q8(table)
        self.assertEqual(q.dtype, np.int8)
        self.assertEqual(scale.dtype, np.float16)
        self.assertEqual(scale.shape, (10, 2))
        back = q.astype(np.float32).reshape(10, 2, 32) * scale.astype(np.float32)[:, :, None]
        err = np.abs(back.reshape(10, 64) - table)
        step = np.repeat(scale.astype(np.float32), 32, axis=1)
        self.assertTrue(np.all(err <= step / 2 + 1e-7))
        self.assertTrue(np.all(q[3] == 0))
        self.assertLessEqual(int(np.abs(q.astype(np.int32)).max()), 127)

    def test_only_laya_checkpoints_are_converted(self):
        laya = {"id": "laya-multilingual", "files": {"multilingual/rl_agent_config.json": {"role": "config"},
                                                     "multilingual/model.safetensors": {"role": "weights"}}}
        other = {"id": "outro", "files": {"config.json": {"role": "config"}, "model.safetensors": {"role": "weights"}}}
        self.assertTrue(self.convert.is_laya(laya))
        self.assertFalse(self.convert.is_laya(other))
        self.assertEqual(self.convert.weights_file(laya), "multilingual/model.safetensors")
        self.assertEqual(self.convert.weights_file(other), "model.safetensors")
        self.assertEqual(self.convert.VARIANTS, ("q8",))  # the published F16 file needs no conversion
        with self.assertRaises(self.convert.OracleError):
            self.convert.convert(other, "q8")

    def test_writer_is_deterministic_and_valid(self):
        tensors = {"b": np.arange(6, dtype=np.float16).reshape(2, 3), "a": np.ones(4, dtype=np.float32), "c": np.zeros(8, dtype=np.int8)}
        first = self.convert.serialize(tensors, {"z": "1", "a": "2"})
        second = self.convert.serialize(dict(reversed(list(tensors.items()))), {"a": "2", "z": "1"})
        self.assertEqual(first, second)
        n = struct.unpack("<Q", first[:8])[0]
        self.assertEqual(n % 8, 0)
        header = json.loads(first[8:8 + n])
        self.assertEqual(list(header["__metadata__"]), ["a", "z"])
        spans = sorted(v["data_offsets"] for k, v in header.items() if k != "__metadata__")
        self.assertEqual(spans[0][0], 0)
        for (_, end), (begin, _) in zip(spans, spans[1:]):
            self.assertEqual(end, begin)
        self.assertEqual(spans[-1][1], len(first) - 8 - n)
        try:
            from safetensors.numpy import load
        except ImportError:  # pragma: no cover
            return
        back = load(first)
        for name, value in tensors.items():
            self.assertTrue(np.array_equal(back[name], value))


if __name__ == "__main__":
    unittest.main()
