#!/usr/bin/env python3
"""Documentation contract of SOM WebCore.

Validates, with no external dependencies:
  - local links and images (files and anchors);
  - balanced code blocks;
  - Markdown tables with a consistent number of columns;
  - the README's mandatory anchors and sections;
  - presence of the figures and research sources;
  - absence of placeholders and obvious secrets.

Usage:
  python3 scripts/check-docs.py [--strict]

Exit codes: 0 ok · 1 contract failure · 2 invalid usage.
"""

from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parent.parent
README = ROOT / "README.md"

MD_FILES = [
    README,
    ROOT / "ROADMAP.md",
    ROOT / "CONTRIBUTING.md",
    ROOT / "GOVERNANCE.md",
    ROOT / "SECURITY.md",
    ROOT / "CODE_OF_CONDUCT.md",
    ROOT / "CHANGELOG.md",
    ROOT / "docs" / "METHODOLOGY.md",
    ROOT / "docs" / "STRUCTURE.md",
    ROOT / "research" / "ERRATA.md",
]

REQUIRED_FILES = [
    "LICENSE",
    "NOTICE",
    "README.md",
    "ROADMAP.md",
    "CONTRIBUTING.md",
    "GOVERNANCE.md",
    "docs/METHODOLOGY.md",
    "docs/STRUCTURE.md",
    "research/ERRATA.md",
    "scripts/roadmap.py",
    "SECURITY.md",
    "CODE_OF_CONDUCT.md",
    "CODEOWNERS",
    "CHANGELOG.md",
    "docs/assets/banner.svg",
    "research/01-arquitetura-webgpu-wasm32.txt",
    "research/02-runtime-bare-metal-wgpu.txt",
    "docs/figures/fig-01-memoria-roofline.png",
    "docs/figures/fig-02-telemetria-webgpu-2026.png",
    "docs/figures/fig-03-comparativo-motores.png",
    "docs/figures/fig-04-vram-flops.png",
    "docs/figures/fig-05-latencia-d1-omni.png",
]

REQUIRED_ANCHORS = [
    "status", "tldr", "manifesto", "jev", "pilares", "nao-e", "valor", "analise-dispositivo",
    "arquitetura", "diagrama", "caminho", "fisica",
    "especificacao", "armazenamento", "memoria", "shaders", "calibracao",
    "ponte", "carregamento", "modelos", "matriz", "fichas", "escolher",
    "licencas-modelos", "numeros", "roofline", "vram", "latencia", "limites",
    "dispatch", "comparativo", "blueprint", "workspace", "perfis", "sombin",
    "bindgroups", "seis-shaders", "agendador", "api", "erros", "riscos",
    "roadmap", "contribuir", "faq", "glossario", "referencias", "apendices",
    "apendice-a", "apendice-b", "apendice-c", "divergencias", "apendice-e",
]

REQUIRED_PHRASES = [
    "Abstract Conditionals",
    "JEV",
    "WebGPU",
    "Wasm32",
    "micro-readback",
    "Apache-2.0",
]

PLACEHOLDERS = [
    "<PIN_SHA>",
    "PART-2",
    "PART-3",
    "PART-4",
    "PART-5",
    "PART-6",
    "PART-7",
    "PART-8",
    "REFERENCIAS-COMPLETAS",
    "Example entry",
    "TODO:",
    "TBD",
]

LINK_RE = re.compile(r"!?\[[^\]]*\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)")
HTML_SRC_RE = re.compile(r'(?:src|href)="([^"]+)"')
ANCHOR_RE = re.compile(r'<a\s+id="([^"]+)"\s*>')
HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*$")


def read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def strip_fences(text: str) -> str:
    out, in_fence = [], False
    for line in text.splitlines():
        if line.lstrip().startswith("```"):
            in_fence = not in_fence
            out.append("")
            continue
        out.append("" if in_fence else line)
    return "\n".join(out)


def heading_slug(heading: str) -> str:
    # Conservative approximation of GitHub's slug.
    text = re.sub(r"<[^>]+>", "", heading)
    text = re.sub(r"[`*_~]", "", text).strip().lower()
    text = text.replace(" ", "-")
    text = re.sub(r"[^\w\-À-ÿ]", "", text, flags=re.UNICODE)
    return text


def collect_anchors(text: str) -> set[str]:
    anchors = set(ANCHOR_RE.findall(text))
    for line in text.splitlines():
        m = HEADING_RE.match(line)
        if m:
            anchors.add(heading_slug(m.group(2)))
    anchors.add("som-webcore")
    return anchors


def check_fences(text: str, rel: str, errors: list[str]) -> None:
    count = sum(1 for line in text.splitlines() if line.lstrip().startswith("```"))
    if count % 2:
        errors.append(f"{rel}: unbalanced code blocks ({count} fences)")


def check_tables(text: str, rel: str, errors: list[str]) -> None:
    lines = strip_fences(text).splitlines()
    block: list[str] = []

    def flush() -> None:
        if len(block) < 2:
            block.clear()
            return
        counts = [ln.count("|") for ln in block]
        if len(set(counts)) > 1:
            errors.append(
                f"{rel}: table with inconsistent columns in the lines "
                f"{block[0]!r} … (counts: {counts})"
            )
        block.clear()

    for line in lines:
        if line.strip().startswith("|"):
            block.append(line.strip())
        else:
            flush()
    flush()


def check_links(text: str, rel: str, anchors: set[str], errors: list[str]) -> None:
    # Relative links resolve from the document's own folder (as on GitHub),
    # not from the repository root.
    base = (ROOT / rel).parent
    clean = strip_fences(text)
    targets = LINK_RE.findall(clean) + HTML_SRC_RE.findall(clean)
    for raw in targets:
        if raw.startswith(("http://", "https://", "mailto:", "data:", "#")):
            if raw.startswith("#"):
                if raw[1:] and raw[1:] not in anchors:
                    errors.append(f"{rel}: broken internal anchor: {raw}")
            continue
        path_part = unquote(raw.split("#", 1)[0].split("?", 1)[0])
        if not path_part:
            continue
        candidate = (base / path_part).resolve()
        try:
            candidate.relative_to(ROOT)
        except ValueError:
            errors.append(f"{rel}: link escapes the root: {raw}")
            continue
        if not candidate.exists():
            errors.append(f"{rel}: missing local link: {raw}")
            continue
        # Anchor in another Markdown document of the repository: it has to exist there.
        fragment = raw.split("#", 1)[1] if "#" in raw else ""
        if fragment and candidate.suffix.lower() == ".md":
            if fragment not in collect_anchors(read(candidate)):
                errors.append(f"{rel}: missing anchor in {path_part}: #{fragment}")


def check_placeholders(text: str, rel: str, errors: list[str]) -> None:
    for token in PLACEHOLDERS:
        if token in text:
            errors.append(f"{rel}: forbidden placeholder found: {token}")


def check_secrets(text: str, rel: str, errors: list[str]) -> None:
    # Obvious patterns; not an exhaustive scanner.
    patterns = [
        r"ghp_[A-Za-z0-9]{20,}",
        r"github_pat_[A-Za-z0-9_]{20,}",
        r"sk-[A-Za-z0-9]{20,}",
        r"AKIA[0-9A-Z]{16}",
    ]
    for pattern in patterns:
        if re.search(pattern, text):
            errors.append(f"{rel}: possible secret detected (pattern {pattern})")


def check_readme(text: str, errors: list[str]) -> None:
    anchors = collect_anchors(text)
    for anchor in REQUIRED_ANCHORS:
        if anchor not in anchors:
            errors.append(f"README: missing mandatory anchor: #{anchor}")
    for phrase in REQUIRED_PHRASES:
        if phrase not in text:
            errors.append(f"README: missing mandatory phrase: {phrase!r}")
    if len(text) < 80_000:
        errors.append(f"README: suspiciously short content ({len(text)} characters)")
    if text.count("docs/figures/") < 5:
        errors.append("README: fewer than 5 references to the figures")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--strict", action="store_true", help="treat warnings as errors")
    args = parser.parse_args()

    errors: list[str] = []
    warnings: list[str] = []

    for rel in REQUIRED_FILES:
        if not (ROOT / rel).exists():
            errors.append(f"missing mandatory file: {rel}")

    for path in MD_FILES:
        if not path.exists():
            errors.append(f"missing document: {path.relative_to(ROOT)}")
            continue
        text = read(path)
        rel = str(path.relative_to(ROOT))
        anchors = collect_anchors(text)
        check_fences(text, rel, errors)
        check_tables(text, rel, errors)
        check_links(text, rel, anchors, errors)
        check_placeholders(text, rel, errors)
        check_secrets(text, rel, errors)

    if README.exists():
        check_readme(read(README), errors)

    # Minimal symbols and diagrams that the README promises.
    readme = read(README) if README.exists() else ""
    for needle in ["flowchart LR", "sequenceDiagram", "DecisionPacket", "`.sombin`"]:
        if needle not in readme:
            warnings.append(f"README: expected element not found: {needle!r}")

    # The roadmap is a DAG: validate IDs, dependencies, cycles and generated blocks.
    roadmap_check = subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "roadmap.py"), "check"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        check=False,
    )
    print(roadmap_check.stdout.strip())
    if roadmap_check.returncode != 0:
        errors.append("ROADMAP.md: invalid DAG or outdated generated blocks (see messages above)")

    for warning in warnings:
        print(f"WARN  {warning}")
    for error in errors:
        print(f"ERROR {error}")

    if errors or (args.strict and warnings):
        print(f"\nFAILURE: {len(errors)} error(s), {len(warnings)} warning(s)")
        return 1
    print(f"OK: valid documentation ({len(MD_FILES)} files, {len(warnings)} warning(s))")
    return 0


if __name__ == "__main__":
    sys.exit(main())
