#!/usr/bin/env python3
"""Download a model from the catalog, only from its pinned revision, and check every file by SHA-256.

The catalog is models/catalog.json (repository, revision and the size and SHA-256 of each file); the
schema is models/catalog.schema.json. Weights never enter git: they go to a local cache, outside the
repository.

    python tools/fetch_model.py laya-multilingual                # every file of the model
    python tools/fetch_model.py laya-multilingual --only multilingual/model.safetensors
    python tools/fetch_model.py --check                          # validate the catalog against the schema
    python tools/fetch_model.py --where                          # print the cache directory

Rules:
  - the URL is always <base>/<repo>/resolve/<40-hex revision>/<file>, never a branch;
  - the file is downloaded to a temporary and only enters the cache if its size and SHA-256 match
    the catalog; a different file is deleted and the command fails;
  - a file already in the cache is checked again; if it does not match, it is downloaded again.

Cache: $SOM_MODEL_CACHE, otherwise %LOCALAPPDATA%/som-webcore/models (Windows) or
~/.cache/som-webcore/models. Layout: <cache>/<repo>/<revision>/<file>.

Exit codes: 0 ok · 1 download, hash or invalid catalog · 2 invalid usage.
Standard library only.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import tempfile
import urllib.request
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parent.parent
CATALOG = ROOT / "models" / "catalog.json"
SCHEMA = ROOT / "models" / "catalog.schema.json"
DEFAULT_BASE = "https://huggingface.co"
CHUNK = 1 << 20
REVISION = re.compile(r"^[0-9a-f]{40}$")


# ----------------------------------------------------------------- schema
def validate(instance, schema: dict, root: dict | None = None, path: str = "$") -> list[str]:
    """Minimal JSON Schema validator: the subset that catalog.schema.json uses."""
    root = root if root is not None else schema
    if "$ref" in schema:
        ref = schema["$ref"]
        if not ref.startswith("#/"):
            return [f"{path}: $ref not supported {ref}"]
        target = root
        for part in ref[2:].split("/"):
            target = target[part]
        return validate(instance, target, root, path)
    errors: list[str] = []
    kind = schema.get("type")
    checks = {
        "object": lambda v: isinstance(v, dict),
        "array": lambda v: isinstance(v, list),
        "string": lambda v: isinstance(v, str),
        "integer": lambda v: isinstance(v, int) and not isinstance(v, bool),
        "number": lambda v: isinstance(v, (int, float)) and not isinstance(v, bool),
        "boolean": lambda v: isinstance(v, bool),
    }
    if kind and not checks[kind](instance):
        return [f"{path}: expected {kind}, got {type(instance).__name__}"]
    if "const" in schema and instance != schema["const"]:
        errors.append(f"{path}: expected {schema['const']!r}")
    if "enum" in schema and instance not in schema["enum"]:
        errors.append(f"{path}: {instance!r} outside {schema['enum']}")
    if isinstance(instance, str):
        if len(instance) < schema.get("minLength", 0):
            errors.append(f"{path}: text too short")
        if "pattern" in schema and not re.search(schema["pattern"], instance):
            errors.append(f"{path}: {instance!r} does not match {schema['pattern']}")
    if isinstance(instance, (int, float)) and not isinstance(instance, bool):
        if "minimum" in schema and instance < schema["minimum"]:
            errors.append(f"{path}: {instance} < {schema['minimum']}")
    if isinstance(instance, list):
        if len(instance) < schema.get("minItems", 0):
            errors.append(f"{path}: fewer than {schema['minItems']} items")
        if "items" in schema:
            for i, item in enumerate(instance):
                errors += validate(item, schema["items"], root, f"{path}[{i}]")
    if isinstance(instance, dict):
        if len(instance) < schema.get("minProperties", 0):
            errors.append(f"{path}: fewer than {schema['minProperties']} properties")
        for key in schema.get("required", []):
            if key not in instance:
                errors.append(f"{path}: missing {key!r}")
        props = schema.get("properties", {})
        extra = schema.get("additionalProperties", True)
        for key, value in instance.items():
            if key in props:
                errors += validate(value, props[key], root, f"{path}.{key}")
            elif extra is False:
                errors.append(f"{path}: unexpected property {key!r}")
            elif isinstance(extra, dict):
                errors += validate(value, extra, root, f"{path}[{key!r}]")
    return errors


def check_catalog(catalog: dict, schema: dict) -> list[str]:
    errors = validate(catalog, schema)
    seen = set()
    for model in catalog.get("models", []) if isinstance(catalog, dict) else []:
        if not isinstance(model, dict):
            continue
        if model.get("id") in seen:
            errors.append(f"repeated model: {model.get('id')}")
        seen.add(model.get("id"))
        for name in model.get("files", {}):
            if not safe_name(name):
                errors.append(f"{model.get('id')}: unsafe file name {name!r}")
        if not any(f.get("role") == "weights" for f in model.get("files", {}).values() if isinstance(f, dict)):
            errors.append(f"{model.get('id')}: no weights file")
    return errors


# ----------------------------------------------------------------- download
def cache_dir() -> Path:
    env = os.environ.get("SOM_MODEL_CACHE")
    if env:
        return Path(env)
    if os.name == "nt" and os.environ.get("LOCALAPPDATA"):
        return Path(os.environ["LOCALAPPDATA"]) / "som-webcore" / "models"
    return Path.home() / ".cache" / "som-webcore" / "models"


def safe_name(name: str) -> bool:
    parts = PurePosixPath(name).parts
    return bool(parts) and not PurePosixPath(name).is_absolute() and ".." not in parts and "\\" not in name


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(CHUNK), b""):
            digest.update(block)
    return digest.hexdigest()


def download(url: str, folder: Path) -> Path:
    """Download to a temporary inside `folder` and return its path; nothing reaches the destination here."""
    folder.mkdir(parents=True, exist_ok=True)
    request = urllib.request.Request(url, headers={"User-Agent": "som-webcore-fetch/1"})
    fd, tmp = tempfile.mkstemp(dir=folder, prefix=".part-")
    try:
        with urllib.request.urlopen(request, timeout=120) as response, os.fdopen(fd, "wb") as out:
            for block in iter(lambda: response.read(CHUNK), b""):
                out.write(block)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise
    return Path(tmp)


def fetch(model: dict, only: set[str] | None, base: str, cache: Path) -> list[str]:
    errors: list[str] = []
    revision = model["revision"]
    if not REVISION.match(revision):
        return [f"{model['id']}: revision {revision!r} is not a 40-hex commit"]
    folder = cache / model["repo"] / revision
    for name, pin in model["files"].items():
        if only and name not in only:
            continue
        if not safe_name(name):
            errors.append(f"{model['id']} {name}: unsafe file name")
            continue
        target = folder / name
        if target.exists():
            if target.stat().st_size == pin["size"] and sha256(target) == pin["sha256"]:
                print(f"ok        {model['id']}  {name}")
                continue
            print(f"different {model['id']}  {name}  (in cache, does not match the catalog: downloading again)")
            target.unlink()
        url = f"{base.rstrip('/')}/{model['repo']}/resolve/{revision}/{name}"
        print(f"downloading {model['id']}  {name}  ({pin['size']:,} B)")
        try:
            tmp = download(url, target.parent)
        except Exception as exc:  # network errors are reported, not hidden
            errors.append(f"{model['id']} {name}: download failed ({exc})")
            continue
        size, digest = tmp.stat().st_size, sha256(tmp)
        if size != pin["size"] or digest != pin["sha256"]:
            tmp.unlink(missing_ok=True)
            errors.append(
                f"{model['id']} {name}: refused — expected {pin['size']} B / {pin['sha256']}, got {size} B / {digest}"
            )
            continue
        os.replace(tmp, target)
        print(f"verified  {model['id']}  {name}  sha256={digest}")
    return errors


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("models", nargs="*", help="catalog ids (default: all)")
    parser.add_argument("--only", nargs="+", help="only these files")
    parser.add_argument("--check", action="store_true", help="validate the catalog against the schema and exit")
    parser.add_argument("--where", action="store_true", help="print the cache directory and exit")
    parser.add_argument("--catalog", type=Path, default=CATALOG, help=argparse.SUPPRESS)
    parser.add_argument("--base-url", default=DEFAULT_BASE, help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    if args.where:
        print(cache_dir())
        return 0
    try:
        catalog = json.loads(args.catalog.read_text(encoding="utf-8"))
        schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        print(f"Error: unreadable catalog or schema ({exc}) — Fix: check {args.catalog} and {SCHEMA}", file=sys.stderr)
        return 1
    problems = check_catalog(catalog, schema)
    if problems:
        for problem in problems:
            print(f"Error: invalid catalog: {problem} — Fix: fix {args.catalog}", file=sys.stderr)
        return 1
    if args.check:
        print(f"OK: valid catalog ({len(catalog['models'])} model(s))")
        return 0
    known = {m["id"]: m for m in catalog["models"]}
    unknown = [m for m in args.models if m not in known]
    if unknown:
        print(f"Error: unknown model {unknown} — Fix: use one of {sorted(known)}", file=sys.stderr)
        return 2
    errors: list[str] = []
    for model_id in args.models or list(known):
        errors += fetch(known[model_id], set(args.only) if args.only else None, args.base_url, cache_dir())
    for error in errors:
        print(f"Error: {error} — Fix: check the network and the pinned revision in models/catalog.json", file=sys.stderr)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
