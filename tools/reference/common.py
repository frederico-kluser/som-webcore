"""Shared pieces of the TS-Ettin oracle (activity P-04): the pinned model, the Decisions API
translation and Chrome's result decoder.

The translation is the one fixed in RFC-0001, section 3.1, and implemented by the bench
(bench/spike-mobile/engines/ts-ettin.js, bench/spike-mobile/reference/run_reference.py):

  boolean -> dinah "noul" (qtype 0): options ["The statement above is false.", prompt];
             result labels "true" (the prompt option) then "false"
  choice  -> qtype 1; option text = description, or the label when there is none
  score   -> qtype 2; options default to labels "1".."5"; option text = description or label

Probabilities = softmax(logits / T), T = calibration.temperature[qtype][min(max(k, 2), 9) - 2].
The decoder is Chrome's (RFC-0001, section 2.2): label = the most probable option (the first on
ties), confidence = its probability, expectedScore = sum(value * p) for score questions.

Standard library only, so the unit tests of the corpus run without PyTorch.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CATALOG = ROOT / "models" / "catalog.json"
FIXTURES = ROOT / "tests" / "fixtures"

NOUL_FALSE_DEFAULT = "The statement above is false."
DEFAULT_SCORE_LABELS = ["1", "2", "3", "4", "5"]
QTYPE = {"boolean": 0, "choice": 1, "score": 2}
NUMBER = re.compile(r"^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$")
# Files the oracle reads from the pinned revision; each one is checked against the catalog.
REFERENCE_FILES = ("config.json", "model.safetensors", "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json", "dinah.py")


class OracleError(Exception):
    """An error with the project's message format: what happened and what to do."""

    def __init__(self, what: str, how: str):
        super().__init__(f"Erro: {what} — Solução: {how}")


def cache_dir() -> Path:
    """The local model cache shared with tools/fetch_model.py and the bench."""
    if os.environ.get("SOM_MODEL_CACHE"):
        return Path(os.environ["SOM_MODEL_CACHE"])
    if os.name == "nt" and os.environ.get("LOCALAPPDATA"):
        return Path(os.environ["LOCALAPPDATA"]) / "som-webcore" / "models"
    return Path.home() / ".cache" / "som-webcore" / "models"


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def catalog_entry(model_id: str) -> dict:
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    for entry in catalog["models"]:
        if entry["id"] == model_id:
            return entry
    raise OracleError(f"modelo desconhecido {model_id}", "use um id de models/catalog.json")


def model_dir(entry: dict, files=REFERENCE_FILES) -> Path:
    """The pinned revision in the local cache, every file checked by SHA-256 against the catalog."""
    directory = cache_dir() / entry["repo"] / entry["revision"]
    for name in files:
        pin = entry["files"].get(name)
        if pin is None:
            raise OracleError(f"{name} não está no catálogo de {entry['id']}", "acrescente o arquivo e o hash a models/catalog.json")
        path = directory / name
        if not path.exists() or path.stat().st_size != pin["size"] or sha256_file(path) != pin["sha256"]:
            raise OracleError(f"{name} ausente ou com hash diferente em {directory}", f"python3 tools/fetch_model.py {entry['id']}")
    return directory


def blank(text) -> bool:
    return not isinstance(text, str) or not text.strip()


def compile_question(question: dict) -> dict:
    """The schema side of one question: labels, model option texts, model order and score values."""
    kind = question["type"]
    if kind == "boolean":
        labels, texts, to_model = ["true", "false"], [NOUL_FALSE_DEFAULT, question["prompt"]], [1, 0]
    else:
        options = question.get("options") or []
        if kind == "score" and not options:
            options = [{"label": label} for label in DEFAULT_SCORE_LABELS]
        labels = [o["label"] for o in options]
        texts = [o["label"] if blank(o.get("description")) else o["description"] for o in options]
        to_model = list(range(len(labels)))
    values = None
    if kind == "score":
        numbers = [float(label) if NUMBER.match(label) else math.nan for label in labels]
        numeric = all(math.isfinite(n) for n in numbers)
        values = [numbers[i] if numeric else float(i + 1) for i in range(len(labels))]
    return {"id": question["id"], "type": kind, "qtype": QTYPE[kind], "labels": labels, "texts": texts, "toModel": to_model, "values": values}


def temperature_for(temperature, qtype: int, k: int) -> float:
    if temperature is None:
        return 1.0
    return float(temperature[qtype][min(max(k, 2), 9) - 2])


def probabilities(logits_model_order: list[float], compiled: dict, temperature) -> list[float]:
    """softmax(logits / T) in Chrome's label order, in float64."""
    k = len(compiled["labels"])
    t = temperature_for(temperature, compiled["qtype"], k)
    z = [float(logits_model_order[m]) / t for m in compiled["toModel"]]
    top = max(z)
    e = [math.exp(v - top) for v in z]
    total = sum(e)
    return [v / total for v in e]


def decide(p: list[float], compiled: dict) -> dict:
    """Chrome's decoder over probabilities already in label order (float64, not rounded)."""
    top = 0
    for i in range(1, len(p)):
        if p[i] > p[top]:
            top = i
    decision = {"confidence": p[top]}
    if compiled["type"] == "score":
        decision["expectedScore"] = sum(v * pi for v, pi in zip(compiled["values"], p))
    decision["id"] = compiled["id"]
    decision["label"] = compiled["labels"][top]
    decision["probabilities"] = dict(zip(compiled["labels"], p))
    return decision


def margin(p: list[float]) -> float:
    """Distance between the two most probable options (0 is a tie)."""
    ordered = sorted(p, reverse=True)
    return ordered[0] - ordered[1] if len(ordered) > 1 else 1.0


def dumps(data) -> str:
    """Deterministic JSON: sorted keys stay as written, floats as Python's shortest round-trip repr."""
    return json.dumps(data, ensure_ascii=False, indent=1, allow_nan=False) + "\n"
