#!/usr/bin/env python3
"""The Qwen3.5 oracle on the decoder's tiny test checkpoint (GLiDE-0.8B and 2B, R-01 style): PyTorch FP32
hidden states of transformers' own Qwen3_5TextModel, run as GLiDE runs it (bidirectional full attention:
the mask dict {"full_attention": all true, "linear_attention": None}, positions 0 … T − 1), on the tiny
random checkpoint the engine's tests build (packages/engine/test/helpers/tiny-qwen35.js). The engine's
f64 CPU reference (packages/engine/src/cpu-qwen35.js) is checked against it in CI without PyTorch, and the
WGSL decoder against the CPU reference — the oracle chain of METHODOLOGY §6.

    node packages/engine/scripts/tiny-qwen35.mjs <folder>
    .venv/Scripts/python.exe -I tools/reference/qwen35_tiny.py <folder>          # writes the fixture
    .venv/Scripts/python.exe -I tools/reference/qwen35_tiny.py <folder> --check  # compares with it

The sequences are fixed here (token ids), the weights come from the folder, and the fixture records the
SHA-256 of the checkpoint it was made from.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = ROOT / "tests" / "fixtures" / "qwen35-tiny" / "reference.json"
SEQUENCES = [[5], [1, 2, 3, 4, 5, 6], [(i * 37 + 11) % 300 for i in range(70)], [(i * 101 + 7) % 300 for i in range(130)]]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("folder", type=Path)
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()
    import torch
    from safetensors.torch import load_file
    import transformers
    from transformers.models.qwen3_5.configuration_qwen3_5 import Qwen3_5TextConfig
    from transformers.models.qwen3_5.modeling_qwen3_5 import Qwen3_5TextModel

    torch.manual_seed(0)
    torch.set_num_threads(1)
    weights = args.folder / "model.safetensors"
    if not weights.exists():
        print(f"Error: {weights} does not exist — Fix: node packages/engine/scripts/tiny-qwen35.mjs {args.folder}", file=sys.stderr)
        return 1
    config = Qwen3_5TextConfig(**json.loads((args.folder / "config.json").read_text())["text_config"])
    config._attn_implementation = "eager"
    model = Qwen3_5TextModel(config).float().eval()
    prefix = "model.language_model."
    state = {k[len(prefix):]: v.float() for k, v in load_file(str(weights)).items() if k.startswith(prefix)}
    missing, unexpected = model.load_state_dict(state, strict=False)
    if missing or unexpected:
        print(f"Error: the checkpoint does not match the model (missing {missing}, unexpected {unexpected}) — Fix: regenerate it with the script above", file=sys.stderr)
        return 1
    out = []
    for ids in SEQUENCES:
        T = len(ids)
        mask = {"full_attention": torch.ones(1, 1, 1, T, dtype=torch.bool), "linear_attention": None}
        with torch.no_grad():
            h = model(input_ids=torch.tensor([ids]), attention_mask=mask, position_ids=torch.arange(T)[None], use_cache=False).last_hidden_state[0]
        out.append({"ids": ids, "last": [float(v) for v in h[-1]], "first": [float(v) for v in h[0]]})
    doc = {
        "kind": "qwen35-tiny-reference",
        "weightsSha256": hashlib.sha256(weights.read_bytes()).hexdigest(),
        "torch": torch.__version__,
        "transformers": transformers.__version__,
        "sequences": out,
    }
    text = json.dumps(doc, indent=1) + "\n"
    if args.check:
        if not FIXTURE.exists() or FIXTURE.read_text(encoding="utf-8") != text:
            print(f"Error: {FIXTURE} differs from a fresh run — Fix: rerun without --check and review the diff", file=sys.stderr)
            return 1
        print(f"ok: {FIXTURE} matches")
        return 0
    FIXTURE.parent.mkdir(parents=True, exist_ok=True)
    FIXTURE.write_text(text, encoding="utf-8", newline="\n")
    print(f"wrote {FIXTURE}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
