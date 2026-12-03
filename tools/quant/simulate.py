#!/usr/bin/env python3
"""The quantization analysis of activity `R-02`: which version of the multilingual Laya the device downloads and runs.

Compares, with the SAME framing as the oracle (`tools/reference/laya.py`), the probabilities of each
candidate against those of the published F16 (`tests/fixtures/laya-multilingual/reference.json`), on the 338
valid requests of the golden corpus, and measures accuracy and ECE on the evaluation sets: the C-09
(`tools/eval-ptbr/`) and, when it exists in the branch, the English one of R-08 (`tools/eval-en/`). The path is the
Laya report's, section 7: load the F16, quantize and de-round the tensors to F32 and run the
model's F16 path. The fidelity of the simulation is proven by candidate (a): at 1 thread, it reproduces the
oracle bit for bit; at 8 threads, the measurement floor stays at ~2e-5.

    .venv/Scripts/python.exe -I tools/quant/simulate.py                     # every candidate, whole corpus
    .venv/Scripts/python.exe -I tools/quant/simulate.py --limit 12 --candidates a,b   # a quick look
    .venv/Scripts/python.exe -I tools/quant/simulate.py --no-residency      # without the engine's GPU plan

Candidates (`--candidates`):

  a   published F16: the baseline, no quantization; validates the measurement path.
  b   symmetric 8 bits per block of 32: the grid of `tools/convert/convert.py` (table and matrices).
  d   calibrated 8 bits: GPTQ per group of 32 on the matrices and the table on the grid of (b).
  e   mixed precision: embedding table and attention in F16, MLP in 8 bits (b's grid).
  f8  embedding table in 8 bits on the host (outside the GPU, C-03), the rest F16.
  f4  embedding table in 4 bits on the host, the rest F16.
  ep  extra variant: encoder matrices in 8-bit GPTQ and table in F16 — the attempt to fit the
      budget spending less download, and the one the engine's format accepts without change.

Only the report and the ADR decide; this script measures. Nothing here writes weights to disk.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import platform
import subprocess
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "reference"))
sys.path.insert(0, str(ROOT / "tools" / "quant"))
sys.path.insert(0, str(ROOT / "tools" / "eval-ptbr"))

import numpy as np  # noqa: E402

import evaluate as c09  # noqa: E402
import laya as ref  # noqa: E402
import quantize as qz  # noqa: E402

CORPUS = ROOT / "tests" / "fixtures" / "corpus" / "corpus.json"
FIXTURE = ROOT / "tests" / "fixtures" / "laya-multilingual" / "reference.json"
CALIBRATION = ROOT / "tools" / "quant" / "calibration.json"
Q8_PARITY = ROOT / "bench" / "results" / "2026-12-01-laya-multilingue-q8-paridade-dawn-rtx-4070.json"
C09_RESULTS = ROOT / "tools" / "eval-ptbr" / "results" / "laya-multilingual.json"
EN_RESULTS = ROOT / "tools" / "eval-en" / "results" / "laya-multilingual.json"
RESULTS = ROOT / "bench" / "results"
MODEL = "laya-multilingual"
BLOCK = 32          # the block of the engine's q8 format (and of b, d, e, ep)
NEAR_TIE = 0.01     # the margin of the variant budget (METHODOLOGY §6)
BUDGET = {"dpMax": 0.03, "top1Clear": 0.99, "margin": NEAR_TIE}

# The policy of each candidate: what goes in F16, what goes in 8 bits and by which quantization.
#   emb: embedding table; attn: attn.Wqkv and attn.Wo; mlp: mlp.Wi and mlp.Wo, in each layer.
CANDIDATES = {
    "a": {"label": "Published F16 (the baseline)", "emb": "f16", "attn": "f16", "mlp": "f16",
          "about": "the published file, without quantization; validates the measurement path"},
    "b": {"label": "Symmetric 8 bits per block of 32 (the converter)", "emb": "q8", "attn": "q8", "mlp": "q8",
          "about": "the grid of tools/convert/convert.py, already measured in C-04 and in this analysis"},
    "d": {"label": "Calibrated 8-bit GPTQ, group of 32", "emb": "q8", "attn": "gptq", "mlp": "gptq",
          "about": "GPTQ on the matrices, calibrated outside the corpus and C-09; the table stays on the grid of (b)"},
    "e": {"label": "Mixed precision: table and attention in F16, MLP in 8 bits", "emb": "f16", "attn": "f16", "mlp": "q8",
          "about": "the groups C-04 showed to be sensitive in F16, the rest on the grid of (b)"},
    "f8": {"label": "Embedding table in 8 bits on the host, the rest F16", "emb": "q8", "attn": "f16", "mlp": "f16",
           "about": "the table already stays outside the GPU (C-03): it changes the download, not the GPU memory"},
    "f4": {"label": "Embedding table in 4 bits on the host, the rest F16", "emb": "q4", "attn": "f16", "mlp": "f16",
           "about": "like (f8), in 4 bits; the engine's current format does not read I4 (A-07 would have to extend it)"},
    "ep": {"label": "Encoder matrices in 8-bit GPTQ, table in F16 (extra)", "emb": "f16", "attn": "gptq", "mlp": "gptq",
           "about": "the attempt to fit the budget with less download; the engine's format already accepts it"},
}
ORDER = list(CANDIDATES)

EMB = "encoder.embeddings.tok_embeddings.weight"
MATRIX_SUFFIXES = (".attn.Wqkv.weight", ".attn.Wo.weight", ".mlp.Wi.weight", ".mlp.Wo.weight")
LINEARS = {".attn.Wqkv.weight": "attn.Wqkv", ".attn.Wo.weight": "attn.Wo",
           ".mlp.Wi.weight": "mlp.Wi", ".mlp.Wo.weight": "mlp.Wo"}

_CKPT = None
_F16_CATALOG = None


def english_evaluation():
    """The R-08 set (`tools/eval-en/`), when it exists in this branch; the same `core` as pt-BR."""
    import importlib.util

    path = ROOT / "tools" / "eval-en" / "evaluate.py"
    if not path.exists():
        return None
    spec = importlib.util.spec_from_file_location("evaluate_en", path)
    module = importlib.util.module_from_spec(spec)
    sys.modules["evaluate_en"] = module
    spec.loader.exec_module(module)
    return module


def evaluation_sets() -> list[tuple[str, object]]:
    """The measured evaluation sets: `C-09` (pt-BR) and, after R-08, English."""
    sets = [("pt-BR", c09)]
    english = english_evaluation()
    if english is not None:
        sets.append(("en", english))
    return sets


# ----------------------------------------------------------------------------- project data
def load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def ckpt():
    global _CKPT
    if _CKPT is None:
        _CKPT = ref.checkpoint_of(MODEL)
    return _CKPT


def corpus_items(tk, max_seq_len: int) -> list[dict]:
    """The valid requests of the corpus, framed as the oracle frames them."""
    out = []
    for request in load_json(CORPUS)["requests"]:
        if not request.get("apiValid"):
            continue
        question = request["question"]
        prefix, positions = ref.build_prefix(tk, question, max_seq_len)
        ids, truncated = ref.build_sequence(tk, prefix, request["input"], max_seq_len)
        out.append({"id": request["id"], "ids": ids, "positions": positions,
                    "qtype": ref.LAYA_QTYPE[question["type"]], "truncated": truncated})
    return out


def eval_items(module, tk, max_seq_len: int) -> list[dict]:
    """The items of an evaluation set (C-09 or R-08), framed as the tools frame them."""
    out = []
    for item in module.items():
        question = item["question"]
        prefix, positions = ref.build_prefix(tk, question, max_seq_len)
        ids, truncated = ref.build_sequence(tk, prefix, item["input"], max_seq_len)
        out.append({"id": item["id"], "item": item, "ids": ids, "positions": positions,
                    "qtype": ref.LAYA_QTYPE[question["type"]], "truncated": truncated})
    return out


def calibration_items(tk, max_seq_len: int) -> list[dict]:
    """The separate calibration set (outside the corpus and C-09), in the same framing."""
    out = []
    for request in load_json(CALIBRATION)["requests"]:
        question = request["question"]
        prefix, positions = ref.build_prefix(tk, question, max_seq_len)
        ids, truncated = ref.build_sequence(tk, prefix, request["input"], max_seq_len)
        out.append({"id": request["id"], "ids": ids, "positions": positions,
                    "qtype": ref.LAYA_QTYPE[question["type"]], "truncated": truncated})
    return out


def tokenizer():
    from transformers import AutoTokenizer

    return ref.Tokenizer(AutoTokenizer.from_pretrained(str(ckpt().tokenizer)))


# ----------------------------------------------------------------------------- the model
def build_modules(state):
    """The same graph as tools/reference/laya.py: the config's encoder, the head and the scorer from the weights."""
    import torch
    import torch.nn as nn
    from transformers import AutoConfig, AutoModel

    config = AutoConfig.from_pretrained(str(ckpt().config.parent))
    config.reference_compile = False
    encoder = AutoModel.from_config(config, attn_implementation="eager")
    part = lambda prefix: {k[len(prefix):]: v for k, v in state.items() if k.startswith(prefix)}  # noqa: E731
    encoder.load_state_dict(part("encoder."), strict=True)
    d = config.hidden_size
    layer = nn.TransformerEncoderLayer(d, max(1, d // 64), 4 * d, 0.0, batch_first=True, norm_first=True)
    head = nn.TransformerEncoder(layer, 2, enable_nested_tensor=False)
    head.load_state_dict(part("head."), strict=True)
    type_emb = nn.Embedding(3, d)
    type_emb.load_state_dict(part("type_emb."), strict=True)
    scorer = nn.Sequential(nn.LayerNorm(d), nn.Linear(d, d), nn.GELU(), nn.Linear(d, 1))
    scorer.load_state_dict(part("scorer."), strict=True)
    for module in (encoder, head, type_emb, scorer):
        module.eval()
    return encoder, head, type_emb, scorer


def f16_state():
    """The published weights in F16, as torch tensors (no F32 copy: the memory stays for the model)."""
    from safetensors.torch import load_file

    return load_file(str(ckpt().weights))


def f16_catalog() -> dict:
    """Name, shape and dtype of every tensor of the published file, without loading the body."""
    global _F16_CATALOG
    if _F16_CATALOG is None:
        from safetensors import safe_open

        catalog = {}
        with safe_open(str(ckpt().weights), framework="np") as handle:
            for name in handle.keys():
                entry = handle.get_slice(name)
                catalog[name] = {"shape": tuple(entry.get_shape()), "dtype": entry.get_dtype()}
        _F16_CATALOG = catalog
    return _F16_CATALOG


# ----------------------------------------------------------------------------- the measurement
def logits_of(modules, item: dict) -> list[float]:
    """One request: the same path as the oracle (encoder, type embedding, head, scorer)."""
    import torch

    encoder, head, type_emb, scorer = modules
    ids = torch.tensor([item["ids"]])
    h = encoder(input_ids=ids, attention_mask=torch.ones_like(ids)).last_hidden_state
    h = h + type_emb(torch.tensor([item["qtype"]]))[:, None, :]
    for layer in head.layers:
        h = layer(h)
    return [float(x) for x in scorer(h[0, item["positions"], :]).squeeze(-1).tolist()]


def predict(modules, items: list[dict], progress: str = "") -> list[dict]:
    """The probabilities of each item, with the published temperature (rl_agent_config.json)."""
    temperatures = [max(float(t), 1e-3) for t in load_json(ckpt().agent)["temperature"]]
    out = []
    started = time.time()
    for n, item in enumerate(items):
        logits = logits_of(modules, item)
        z = [v / temperatures[item["qtype"]] for v in logits]
        top = max(z)
        e = [math.exp(v - top) for v in z]
        out.append({"id": item["id"], "probs": [v / sum(e) for v in e], "logits": logits,
                    "tokens": len(item["ids"]), "truncated": item["truncated"]})
        if progress and (n + 1) % 100 == 0:
            print(f"  {progress} {n + 1}/{len(items)} ({time.time() - started:.0f} s)", file=sys.stderr, flush=True)
    return out


def corpus_metrics(predictions: list[dict]) -> tuple[dict, list[dict]]:
    """Δp against the F16 oracle per request and top-1 with the reference margin ≥ 0.01."""
    fixture = {r["id"]: r for r in load_json(FIXTURE)["requests"]}
    rows = []
    for prediction in predictions:
        oracle = fixture[prediction["id"]]
        ref_p = oracle["probabilities"]
        cand_p = prediction["probs"]
        labels = list(oracle["decision"]["probabilities"])  # the options, in the API order
        dp = max(abs(a - b) for a, b in zip(cand_p, ref_p))
        ref_top = max(range(len(ref_p)), key=lambda i: (ref_p[i], -i))
        cand_top = max(range(len(cand_p)), key=lambda i: (cand_p[i], -i))
        rows.append({"id": prediction["id"], "dp": dp, "agree": cand_top == ref_top,
                     "refMargin": oracle["margin"], "refLabel": oracle["decision"]["label"],
                     "refTopLabel": labels[ref_top], "candTopLabel": labels[cand_top]})
    dps = np.array([r["dp"] for r in rows], dtype=np.float64)
    clear = [r for r in rows if r["refMargin"] >= NEAR_TIE]
    top1_clear = [r for r in clear if r["agree"]]
    summary = {
        "n": len(rows),
        "dp": {"median": float(np.percentile(dps, 50, method="linear")),
               "p99": float(np.percentile(dps, 99, method="linear")),
               "max": float(dps.max())},
        "worst": rows[int(dps.argmax())]["id"],
        "overBudget": int((dps > BUDGET["dpMax"]).sum()),
        "clear": len(clear),
        "top1Clear": len(top1_clear),
        "top1ClearFraction": len(top1_clear) / len(clear) if clear else None,
        "top1All": sum(1 for r in rows if r["agree"]) / len(rows),
    }
    return summary, rows


def eval_metrics(module, predictions: list[dict], items: list[dict]) -> dict:
    """Accuracy and ECE on an evaluation set, by the evaluation itself (bootstrap, ECE, cross-validation)."""
    run = {
        "model": MODEL, "revision": ckpt().provenance.get("revision", ""),
        "weightsSha256": ckpt().provenance.get("weightsSha256", ""),
        "temperature": [float(t) for t in load_json(ckpt().agent)["temperature"]],
        "maxSeqLen": ckpt().max_seq_len,
        "rows": [{"key": item["item"]["key"], "id": item["id"], "tokens": pred["tokens"],
                  "truncated": pred["truncated"], "qtype": item["qtype"], "logits": pred["logits"]}
                 for item, pred in zip(items, predictions)],
    }
    dataset = module.items()
    result = module.evaluate(dataset, run)
    return {"items": len(dataset), "reviewed": result["reviewed"], "ambiguous": result["ambiguous"],
            "truncated": result["truncated"], "published": result["published"],
            "crossValidated": result["crossValidated"], "byType": result["byType"],
            "score": result.get("score")}


# ----------------------------------------------------------------------------- the quantization
def hessians_of(modules, items: list[dict]) -> dict:
    """The Gram Σ x·xᵀ that each encoder matrix received on the calibration set (F16 model)."""
    import torch

    encoder = modules[0]
    totals, counts, handles = {}, {}, []

    def hook(name):
        def capture(_module, inputs):
            x = inputs[0].detach().to(torch.float64).reshape(-1, inputs[0].shape[-1]).numpy()
            totals[name] = totals.get(name, 0) + x.T @ x
            counts[name] = counts.get(name, 0) + x.shape[0]
        return capture

    for layer in range(len(encoder.layers)):
        for suffix, attribute in LINEARS.items():
            module = encoder.layers[layer]
            for part in attribute.split("."):
                module = getattr(module, part)
            handles.append(module.register_forward_pre_hook(hook(f"encoder.layers.{layer}{suffix}")))
    with torch.no_grad():
        for item in items:
            ids = torch.tensor([item["ids"]])
            encoder(input_ids=ids, attention_mask=torch.ones_like(ids))
    for handle in handles:
        handle.remove()
    return {name: (totals[name] / counts[name]).astype(np.float32) for name in totals}


def quantize_state(state, policy: dict, hessians: dict | None, cache: dict | None = None) -> tuple[dict, dict]:
    """Applies the policy to a copy of the F16 state and returns the quantized and de-rounded state in F32."""
    import torch

    out = dict(state)  # shallow copy: the tensors that stay in F16 are not touched
    meta = {"method": {group: policy[group] for group in ("emb", "attn", "mlp")},
            "blocks": {}, "seconds": 0.0}
    started = time.time()
    cache = {} if cache is None else cache

    def apply(name: str, method: str):
        if method == "f16":
            return
        weight = out[name].numpy()
        if method == "gptq" and name in cache:
            out[name] = torch.from_numpy(cache[name])
        elif method == "gptq":
            cache[name] = qz.dequantized(weight, method, hessians[name], BLOCK)
            out[name] = torch.from_numpy(cache[name])
        else:
            out[name] = torch.from_numpy(qz.dequantized(weight, method, None, BLOCK))
        meta["blocks"][name] = method

    if policy["emb"] != "f16":
        out[EMB] = torch.from_numpy(qz.dequantized(out[EMB].numpy(), policy["emb"], None, BLOCK))
        meta["blocks"][EMB] = policy["emb"]
    layers = sorted({int(name.split(".")[2]) for name in out if name.startswith("encoder.layers.")})
    for layer in layers:
        for suffix in MATRIX_SUFFIXES:
            group = "attn" if ".attn." in suffix else "mlp"
            apply(f"encoder.layers.{layer}{suffix}", policy[group])
    meta["seconds"] = round(time.time() - started, 1)
    return out, meta


# ----------------------------------------------------------------------------- artifact size
def params(shape) -> int:
    return int(np.prod(shape)) if shape else 1


def is_matrix(name: str) -> bool:
    return name.startswith("encoder.layers.") and name.endswith(MATRIX_SUFFIXES)


def artifact_sizes(policy: dict) -> dict:
    """Sum of the bytes of the tensors the candidate's artifact would have, as the converter writes them."""
    groups = {"table": 0, "tableScales": 0, "matrices": 0, "matrixScales": 0, "head": 0, "vectors": 0}
    for name, info in f16_catalog().items():
        if name.startswith("confidence."):
            continue
        count = params(info["shape"])
        if name == EMB:
            if policy["emb"] == "f16":
                groups["table"] += 2 * count
            else:
                groups["table"] += count if policy["emb"] == "q8" else count // 2
                groups["tableScales"] += (count // BLOCK) * 2
            continue
        if is_matrix(name) and info["dtype"] == "F16":
            method, group = policy["attn" if ".attn." in name else "mlp"], None
            if method == "f16":
                groups["matrices"] += 2 * count
            else:
                groups["matrices"] += count
                groups["matrixScales"] += (count // BLOCK) * 2
            continue
        if len(info["shape"]) >= 2:
            groups["head"] += 2 * count
        else:
            groups["vectors"] += 4 * count
    total = sum(groups.values())
    return {"tensorBytes": total, "breakdown": groups}


def artifact_file_size() -> dict:
    """The size of the published file and that of the converter's q8 artifact, when they are in the cache."""
    sizes = {}
    catalog = load_json(ROOT / "models" / "catalog.json")
    weights = next(name for name in catalog["models"][0]["files"] if name.endswith("model.safetensors"))
    sizes["a"] = catalog["models"][0]["files"][weights]["size"]
    from common import cache_dir, catalog_entry

    entry = catalog_entry(MODEL)
    manifest = cache_dir() / "derived" / entry["repo"] / entry["revision"] / "som" / MODEL / "q8.manifest.json"
    if manifest.exists():
        sizes["b"] = load_json(manifest)["size"]
        sizes["d"] = sizes["b"]  # same shape and same dtypes as (b); only the values change
    return sizes


# ----------------------------------------------------------------------------- the engine's GPU plan
def candidate_header(policy: dict) -> dict:
    """A safetensors header with the shape the candidate's artifact would have (for the engine's plan)."""
    metadata = {"format": "som-weights", "formatVersion": "0", "variant": "sim", "model": MODEL,
                "repo": ckpt().provenance.get("repo", ""), "revision": ckpt().provenance.get("revision", ""),
                "sourceSha256": ckpt().provenance.get("weightsSha256", ""), "q8Block": str(BLOCK)}
    entries, offset = {}, 0
    for name in sorted(f16_catalog()):
        info = f16_catalog()[name]
        shape = list(info["shape"])
        method = None
        if name == EMB:
            method = policy["emb"]
        elif is_matrix(name):
            method = policy["attn" if ".attn." in name else "mlp"]
        if method in ("q8", "q4"):
            entries[name] = {"dtype": "I8", "shape": shape, "data_offsets": [offset, offset + params(shape)]}
            offset += params(shape)
            scale_shape = [shape[0], shape[1] // BLOCK]
            entries[name + "_scale"] = {"dtype": "F16", "shape": scale_shape,
                                        "data_offsets": [offset, offset + 2 * params(scale_shape)]}
            offset += 2 * params(scale_shape)
            continue
        if method == "gptq":
            entries[name] = {"dtype": "I8", "shape": shape, "data_offsets": [offset, offset + params(shape)]}
            offset += params(shape)
            scale_shape = [shape[0], shape[1] // BLOCK]
            entries[name + "_scale"] = {"dtype": "F16", "shape": scale_shape,
                                        "data_offsets": [offset, offset + 2 * params(scale_shape)]}
            offset += 2 * params(scale_shape)
            continue
        # The rest as the converter writes it: matrices in F16 and vectors in F32.
        if len(shape) >= 2:
            entries[name] = {"dtype": "F16", "shape": shape, "data_offsets": [offset, offset + 2 * params(shape)]}
            offset += 2 * params(shape)
        else:
            entries[name] = {"dtype": "F32", "shape": shape, "data_offsets": [offset, offset + 4 * params(shape)]}
            offset += 4 * params(shape)
    entries["__metadata__"] = metadata
    return entries


def gpu_plan(workdir: Path) -> dict:
    """The residency planned by the engine (packages/engine/src/residency.js) for each header."""
    from common import cache_dir, catalog_entry

    paths = {"a": ckpt().weights}
    entry = catalog_entry(MODEL)
    q8 = cache_dir() / "derived" / entry["repo"] / entry["revision"] / "som" / MODEL / "q8.safetensors"
    if q8.exists():
        paths["b"] = q8
        paths["d"] = q8  # same header as (b): the GPU plan is the same
    for key in ("f8", "ep"):
        if key in CANDIDATES:
            target = workdir / f"header-{key}.json"
            target.write_text(json.dumps(candidate_header(CANDIDATES[key])), encoding="utf-8")
            paths[key] = target
    args = ["node", str(ROOT / "tools" / "quant" / "residency.mjs"), "--config", str(ckpt().config)]
    args += [f"{key}={path}" for key, path in paths.items()]
    try:
        done = subprocess.run(args, capture_output=True, text=True, timeout=300, check=False)
    except (OSError, subprocess.SubprocessError) as error:
        return {"error": f"node did not run the GPU plan: {error}"}
    if done.returncode != 0:
        return {"error": (done.stderr or done.stdout).strip()[:2000]}
    return json.loads(done.stdout)


# ----------------------------------------------------------------------------- validations
def validation(state, args, candidates: dict) -> dict:
    """The proofs that the measurement path is right: (a) against the oracle and (b) against C-04."""
    import torch

    out = {}
    tk = tokenizer()
    corpus = corpus_items(tk, ckpt().max_seq_len)
    if args.limit:
        out["skipped"] = "quick mode (--limit): the validation runs with the whole corpus"
        return out
    f16_floor = candidates["a"]["corpus"]["dp"]["max"] if "a" in candidates else None
    out["f16Threads"] = {"threads": args.threads, "maxDp": f16_floor,
                         "note": "floor of the measurement path on this machine; 4 orders of magnitude below the budget"}
    if not args.no_threads1:
        started = time.time()
        torch.set_num_threads(1)
        modules = build_modules(state)
        predictions = predict(modules, corpus, "validation at 1 thread")
        summary, _ = corpus_metrics(predictions)
        del modules
        torch.set_num_threads(args.threads)
        out["f16Threads1"] = {"threads": 1, "maxDp": summary["dp"]["max"],
                              "dp": summary["dp"], "top1Clear": summary["top1Clear"], "clear": summary["clear"],
                              "seconds": round(time.time() - started, 1),
                              "note": "the F16 simulation reproduces the oracle; it is the proof of the measurement path"}
    if Q8_PARITY.exists():
        record = load_json(Q8_PARITY)
        out["q8EngineC04"] = {"source": Q8_PARITY.relative_to(ROOT).as_posix(),
                              "engineMaxDp": record["summary"]["maxDp"],
                              "engineTop1": record["summary"]["top1"],
                              "note": "measured on the engine with the q8 artifact (Dawn, RTX 4070); the simulation of (b) has to come close"}
        if "b" in candidates:
            out["q8EngineC04"]["simulatedMaxDp"] = candidates["b"]["corpus"]["dp"]["max"]
            out["q8EngineC04"]["difference"] = abs(record["summary"]["maxDp"] - candidates["b"]["corpus"]["dp"]["max"])
    for name, source, recorded in (("pt-BR", C09_RESULTS, "C-09"), ("en", EN_RESULTS, "R-08")):
        if not source.exists() or "a" not in candidates or name not in candidates["a"].get("eval", {}):
            continue
        record = load_json(source)["metrics"]["published"]
        ours = candidates["a"]["eval"][name]["published"]
        out[f"evalBaseline:{name}"] = {"source": source.relative_to(ROOT).as_posix(),
                                       "recordedAccuracy": record["accuracy"], "simulatedAccuracy": ours["accuracy"],
                                       "recordedEce": record["ece"], "simulatedEce": ours["ece"],
                                       "note": f"the simulated F16 has to repeat the recorded evaluation ({recorded})"}
    return out


# ----------------------------------------------------------------------------- the run
def run(args) -> dict:
    import torch

    torch.set_grad_enabled(False)
    torch.set_num_threads(args.threads)
    tk = tokenizer()
    max_seq_len = ckpt().max_seq_len
    corpus = corpus_items(tk, max_seq_len)
    evaluations = [{"name": name, "module": module, "items": eval_items(module, tk, max_seq_len)}
                   for name, module in evaluation_sets()]
    calibration = calibration_items(tk, max_seq_len)
    if args.limit:
        corpus = corpus[: args.limit]
    print(f"corpus: {len(corpus)} requests · "
          + " · ".join(f"{e['name']}: {len(e['items'])} items" for e in evaluations)
          + f" · calibration: {len(calibration)} "
          f"requests ({sum(len(i['ids']) for i in calibration)} tokens)", file=sys.stderr)

    state = f16_state()
    hessians = None
    if any(CANDIDATES[key][group] == "gptq" for key in args.candidates for group in ("attn", "mlp")):
        started = time.time()
        modules = build_modules(state)
        hessians = hessians_of(modules, calibration)
        del modules
        print(f"calibration: Hessians of {len(hessians)} matrices in {time.time() - started:.0f} s", file=sys.stderr)

    sizes = {key: artifact_sizes(CANDIDATES[key]) for key in args.candidates}
    files = artifact_file_size()
    gptq_cache = {}  # GPTQ's matrices are the same in d and ep: quantize only once
    results = {}
    for key in args.candidates:
        started = time.time()
        print(f"\n[{key}] {CANDIDATES[key]['label']}", file=sys.stderr)
        quantized, meta = quantize_state(state, CANDIDATES[key], hessians, gptq_cache)
        modules = build_modules(quantized)
        del quantized
        loading = time.time() - started
        predictions = predict(modules, corpus, f"{key} corpus")
        summary, rows = corpus_metrics(predictions)
        evaluation_metrics = {}
        seconds_eval = 0.0
        if args.limit:
            evaluation_metrics = {name: {"skipped": "quick mode (--limit)"} for name, _ in evaluation_sets()}
        else:
            for evaluation in evaluations:
                started_eval = time.time()
                eval_predictions = predict(modules, evaluation["items"], f"{key} {evaluation['name']}")
                evaluation_metrics[evaluation["name"]] = eval_metrics(evaluation["module"], eval_predictions,
                                                                      evaluation["items"])
                seconds_eval += time.time() - started_eval
        del modules
        size = sizes[key]
        budget = {"within": summary["dp"]["max"] <= BUDGET["dpMax"]
                  and (summary["top1ClearFraction"] or 0) >= BUDGET["top1Clear"],
                  "dpMax": summary["dp"]["max"], "dpBudget": BUDGET["dpMax"],
                  "top1ClearFraction": summary["top1ClearFraction"], "top1Budget": BUDGET["top1Clear"]}
        artifact = dict(size)
        artifact["downloadBytes"] = files.get(key, size["tensorBytes"])
        artifact["downloadBasis"] = ("the published file" if key == "a" else
                                     "the converter's artifact in the cache" if key in files else
                                     "sum of the artifact tensors (the file was not generated yet)")
        results[key] = {"label": CANDIDATES[key]["label"], "about": CANDIDATES[key]["about"],
                        "policy": {group: CANDIDATES[key][group] for group in ("emb", "attn", "mlp")},
                        "artifact": artifact, "gpu": {}, "corpus": summary, "corpusPerRequest": rows,
                        "eval": evaluation_metrics, "budget": budget,
                        "seconds": {"load": round(loading, 1), "corpus": round(time.time() - started - loading, 1),
                                    "eval": round(seconds_eval, 1),
                                    "total": round(time.time() - started, 1)},
                        "quantization": meta}
        pt = evaluation_metrics.get("pt-BR", {}).get("published", {})
        en = evaluation_metrics.get("en", {}).get("published", {})
        print(f"  Δp median {summary['dp']['median']:.4g} · p99 {summary['dp']['p99']:.4g} · "
              f"max {summary['dp']['max']:.4g} · top-1 (margin ≥ 0.01) {summary['top1Clear']}/{summary['clear']} "
              f"({100 * (summary['top1ClearFraction'] or 0):.2f}%) · "
              f"pt-BR {pt.get('accuracy', float('nan')):.3f}/{pt.get('ece', float('nan')):.3f} · "
              f"English {en.get('accuracy', float('nan')):.3f}/{en.get('ece', float('nan')):.3f} · "
              f"within budget: {budget['within']}", file=sys.stderr)

    result = {"kind": "laya-quantizacao", "schemaVersion": 1, "date": args.date,
              "model": MODEL, "revision": ckpt().provenance.get("revision", ""),
              "weightsSha256": ckpt().provenance.get("weightsSha256", ""),
              "corpus": CORPUS.relative_to(ROOT).as_posix(), "reference": FIXTURE.relative_to(ROOT).as_posix(),
              "corpusRequests": len(corpus), "nearTieMargin": NEAR_TIE, "budget": BUDGET,
              "evaluations": [{"name": evaluation["name"], "items": len(evaluation["items"]),
                               "activity": "C-09" if evaluation["name"] == "pt-BR" else "R-08",
                               "directory": (ROOT / "tools" / ("eval-en" if evaluation["name"] == "en" else "eval-ptbr"))
                               .relative_to(ROOT).as_posix()} for evaluation in evaluations],
              "calibration": {"file": CALIBRATION.relative_to(ROOT).as_posix(),
                              "requests": len(calibration),
                              "tokens": sum(len(item["ids"]) for item in calibration),
                              "heldOut": ["tests/fixtures/corpus/corpus.json", "tools/eval-ptbr/decisions/",
                                          "tools/eval-en/decisions/"],
                              "method": "Gram of the encoder matrix activations in the F16 model; "
                                        "GPTQ without feedback between layers"},
              "candidates": results, "verdict": {key: results[key]["budget"]["within"] for key in args.candidates}}
    if not args.limit:
        result["validation"] = validation(state, args, results)
    return result


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--candidates", default=",".join(ORDER), help=f"which to measure (default: {','.join(ORDER)})")
    parser.add_argument("--threads", type=int, default=8, help="PyTorch threads (default: 8)")
    parser.add_argument("--limit", type=int, help="only the first N requests of the corpus (a look, not the measurement)")
    parser.add_argument("--date", default=dt.date.today().isoformat(), help="date of the result (default: today)")
    parser.add_argument("--out", type=Path, help="output file (default: bench/results/<date>-laya-r02-quantizacao.json)")
    parser.add_argument("--no-residency", action="store_true", help="does not call the engine's GPU plan")
    parser.add_argument("--no-threads1", action="store_true", help="does not run the F16 validation at 1 thread")
    args = parser.parse_args(argv)
    args.candidates = [c.strip() for c in args.candidates.split(",") if c.strip()]
    for key in args.candidates:
        if key not in CANDIDATES:
            print(f"Error: unknown candidate {key} — Fix: use {', '.join(ORDER)}", file=sys.stderr)
            return 2

    import torch

    torch.set_grad_enabled(False)
    started = time.time()
    result = run(args)
    result["environment"] = {"python": platform.python_version(), "torch": torch.__version__,
                             "numpy": np.__version__, "transformers": __import__("transformers").__version__,
                             "machine": platform.node(), "system": platform.platform(),
                             "processor": platform.processor(), "threads": args.threads,
                             "note": "CPU simulation (PyTorch F32); it is not the browser's latency"}
    result["command"] = " ".join([".venv/Scripts/python.exe", "-I", "tools/quant/simulate.py"] + argv)
    if not args.no_residency:
        with TemporaryDirectory() as tmp:
            plan = gpu_plan(Path(tmp))
        result["gpuPlan"] = plan
        for key, candidate in result["candidates"].items():
            planned = plan.get(key) if isinstance(plan, dict) else None
            if isinstance(planned, dict) and "weights" in planned:
                candidate["gpu"] = {"planned": planned,
                                    "source": "packages/engine/src/residency.js (head laya), over the candidate's header"}
            elif isinstance(planned, dict) and "error" in planned:
                candidate["gpu"] = {"error": planned["error"],
                                    "source": "packages/engine/src/residency.js (head laya)"}
            elif key in ("e", "f4"):
                size = result["candidates"][key]["artifact"]["breakdown"]
                candidate["gpu"] = {"estimatedWeightsBytes": size["matrices"] + size["matrixScales"]
                                                          + size["head"] + size["vectors"],
                                    "note": "the engine's planner rejects this format (mixed dtypes or I4); "
                                            "estimate from the sum of the tensors that would stay on the GPU, with the table outside (C-03)",
                                    "source": "sum of the tensors; A-07 measures when the format exists"}
    result["seconds"] = round(time.time() - started, 1)
    out = args.out or (RESULTS / f"{args.date}-laya-r02-quantizacao.json")
    out.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(result, ensure_ascii=False, indent=1, allow_nan=False) + "\n"
    out.write_text(text, encoding="utf-8", newline="\n")
    shown = out.relative_to(ROOT).as_posix() if out.resolve().is_relative_to(ROOT) else str(out)
    print(f"\n{shown}: {len(text) / 1024:.0f} kB, {result['seconds']:.0f} s", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
