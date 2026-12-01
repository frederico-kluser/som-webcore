"""Shared pieces of the oracles (activities P-04 and R-01): the pinned model, the schema side of a
question and Chrome's result decoder.

The schema side is the one fixed in RFC-0001: the result labels in the API's order, the score values and
the id of each question — what Chrome's decoder needs. The model-specific framings live in each oracle
(tools/reference/laya.py: the laya backend's `[CLS] <tipo> question: …` sequence):

  boolean -> labels "true" (the prompt) then "false"
  choice  -> one label per option
  score   -> the option labels, "1".."5" when the schema gives none

The decoder is Chrome's (RFC-0001, section 2.2): label = the most probable option (the first on
ties), confidence = its probability, expectedScore = sum(value * p) for score questions. Each oracle
applies its own model's temperature before calling it (tools/reference/laya.py: one per question type,
the checkpoint's rl_agent_config.json).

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

DEFAULT_SCORE_LABELS = ["1", "2", "3", "4", "5"]
NUMBER = re.compile(r"^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$")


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


def model_dir(entry: dict, files) -> Path:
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
    """The schema side of one question: the result labels in the API's order and, for score, the values."""
    kind = question["type"]
    if kind == "boolean":
        labels = ["true", "false"]
    else:
        options = question.get("options") or []
        if kind == "score" and not options:
            options = [{"label": label} for label in DEFAULT_SCORE_LABELS]
        labels = [o["label"] for o in options]
    values = None
    if kind == "score":
        numbers = [float(label) if NUMBER.match(label) else math.nan for label in labels]
        numeric = all(math.isfinite(n) for n in numbers)
        values = [numbers[i] if numeric else float(i + 1) for i in range(len(labels))]
    return {"id": question["id"], "type": kind, "labels": labels, "values": values}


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
