"""Shared pieces of the oracles (activities P-04 and R-01): the pinned model, the schema side of a
question and Chrome's result decoder.

The schema side is the one fixed in RFC-0003: the result labels in the API's order and the id of each
question — what Chrome's decoder needs. Every "score" question carries its explicit options (2 to 11
levels); there is no default "1"-"5" scale. The model-specific framings live in each oracle
(tools/reference/laya.py: the laya backend's `[CLS] <type> question: …` sequence; tools/reference/crivo.py:
Crivo's `[CLS] instructions [SEP] state [SEP] [OPT] option …`; tools/reference/glide.py: GLiDE's chat prompt
read at the final "("):

  boolean -> labels "true" (the prompt) then "false"
  choice  -> one label per option
  score   -> the explicit option labels

The decoder is Chrome's (RFC-0003): label = the most probable option (the first on ties), confidence =
its probability, score = sum(i * p) over the 0-based positions for score questions (the labels are
display-only). Each oracle applies its own model's temperature before calling it
(tools/reference/laya.py: one per question type, the checkpoint's rl_agent_config.json).

Standard library only, so the unit tests of the corpus run without PyTorch.
"""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CATALOG = ROOT / "models" / "catalog.json"
FIXTURES = ROOT / "tests" / "fixtures"


class OracleError(Exception):
    """An error with the project's message format: what happened and what to do."""

    def __init__(self, what: str, how: str):
        super().__init__(f"Error: {what} — Fix: {how}")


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
    raise OracleError(f"unknown model {model_id}", "use an id from models/catalog.json")


def model_dir(entry: dict, files) -> Path:
    """The pinned revision in the local cache, every file checked by SHA-256 against the catalog."""
    directory = cache_dir() / entry["repo"] / entry["revision"]
    for name in files:
        pin = entry["files"].get(name)
        if pin is None:
            raise OracleError(f"{name} is not in the catalog of {entry['id']}", "add the file and its hash to models/catalog.json")
        path = directory / name
        if not path.exists() or path.stat().st_size != pin["size"] or sha256_file(path) != pin["sha256"]:
            raise OracleError(f"{name} missing or with a different hash in {directory}", f"python3 tools/fetch_model.py {entry['id']}")
    return directory


def catalog_model(model_id: str, catalog: Path = CATALOG) -> dict:
    """One model's entry from a catalog file: models/catalog.json, or a draft with the same layout (the --catalog option
    of tools/reference/crivo.py and glide.py, used while the catalog does not yet have the model)."""
    try:
        data = json.loads(Path(catalog).read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise OracleError(f"unreadable catalog {catalog} ({exc})", "pass --catalog with a catalog file in the models/catalog.json layout")
    for entry in data.get("models", []):
        if entry.get("id") == model_id:
            return entry
    raise OracleError(f"{model_id} is not in {catalog}", "add the model to the catalog or pass --catalog with a catalog that has it")


def pinned_dir(entry: dict, files) -> Path:
    """The pinned revision in the local cache, every file checked by size and SHA-256 against the entry.

    A file is pinned in the entry's `files` or, for a file only an oracle reads (a reference tokenizer, the chat
    template), in its `referenceFiles`: the place a draft catalog keeps them. models/catalog.json lists such files in
    `files` with the role "reference", as it does for Laya's rl_common.py."""
    directory = cache_dir() / entry["repo"] / entry["revision"]
    for name in files:
        pin = entry.get("files", {}).get(name) or entry.get("referenceFiles", {}).get(name)
        if pin is None:
            raise OracleError(f"{name} is not in the catalog of {entry['id']}", "add the file, its size and its SHA-256 to the catalog")
        path = directory / name
        if not path.exists() or path.stat().st_size != pin["size"] or sha256_file(path) != pin["sha256"]:
            raise OracleError(f"{name} missing or with a different hash in {directory}", f"python3 tools/fetch_model.py {entry['id']}")
    return directory


def blank(text) -> bool:
    return not isinstance(text, str) or not text.strip()


def compile_question(question: dict) -> dict:
    """The schema side of one question: the result labels in the API's order (RFC-0003)."""
    kind = question["type"]
    if kind == "boolean":
        labels = ["true", "false"]
    else:
        labels = [o["label"] for o in (question.get("options") or [])]
    return {"id": question["id"], "type": kind, "labels": labels}


def decide(p: list[float], compiled: dict) -> dict:
    """Chrome's decoder over probabilities already in label order (float64, not rounded)."""
    top = 0
    for i in range(1, len(p)):
        if p[i] > p[top]:
            top = i
    decision = {"confidence": p[top]}
    decision["id"] = compiled["id"]
    decision["label"] = compiled["labels"][top]
    decision["probabilities"] = dict(zip(compiled["labels"], p))
    if compiled["type"] == "score":
        # RFC-0003: the expected level over the 0-based positions; the labels are display-only.
        decision["score"] = sum(i * pi for i, pi in enumerate(p))
    return decision


def margin(p: list[float]) -> float:
    """Distance between the two most probable options (0 is a tie)."""
    ordered = sorted(p, reverse=True)
    return ordered[0] - ordered[1] if len(ordered) > 1 else 1.0


def dumps(data) -> str:
    """Deterministic JSON: sorted keys stay as written, floats as Python's shortest round-trip repr."""
    return json.dumps(data, ensure_ascii=False, indent=1, allow_nan=False) + "\n"
