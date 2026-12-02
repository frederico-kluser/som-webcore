#!/usr/bin/env python3
"""Verificação do gabarito revisado dos conjuntos de avaliação (C-09 e R-08).

Confere os dados como estão em `tools/eval-<idioma>/decisions/*.json`, sem rodar o modelo e sem
gravar nada:

- cada item aponta uma pergunta existente e o `gold` é uma das opções declaradas;
- todo item foi conferido (`"revisado": true`);
- os textos são únicos no conjunto e não vazios;
- o resumo do conjunto: total, revisados, `"ambiguo": true` (fora da medida) e a distribuição por
  tipo.

Com `--metrics`, mede de novo a acurácia e a calibração sobre as respostas gravadas em `results/` —
os mesmos números que `evaluate.py --reuse` gravaria, mas sem reescrever nenhum arquivo; é a
conferência do efeito da revisão do gabarito.

    python3 tools/eval/review_check.py
    python3 tools/eval/review_check.py --metrics

Exit codes: 0 gabarito revisado e válido · 1 item inválido ou sem revisão · 2 uso inválido.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LANGS = ("ptbr", "en")


def load(lang: str):
    """Carrega tools/eval-<lang>/evaluate.py como módulo; ele importa tools/eval/core.py."""
    path = ROOT / "tools" / f"eval-{lang}" / "evaluate.py"
    spec = importlib.util.spec_from_file_location(f"review_check_{lang}", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def summary(ev, lang: str) -> list[str]:
    """As invariantes do gabarito revisado; devolve a lista de problemas encontrados."""
    problems = []
    try:
        dataset = ev.items()
    except KeyError as error:
        return [f"{lang}: pergunta desconhecida em decisions/*.json ({error})"]
    by_type: dict[str, int] = {}
    seen: dict[str, list[str]] = {}
    for it in dataset:
        if it["gold"] not in ev.labels_of(it["question"]):
            problems.append(f"{lang}: {it['id']} tem gold {it['gold']!r} fora das opções")
        if not it["input"].strip():
            problems.append(f"{lang}: {it['id']} tem input vazio")
        if not it["revisado"]:
            problems.append(f"{lang}: {it['id']} não foi revisado (falta \"revisado\": true)")
        by_type[it["question"]["type"]] = by_type.get(it["question"]["type"], 0) + 1
        seen.setdefault(it["key"], []).append(it["id"])
    for ids in seen.values():
        if len(ids) > 1:
            problems.append(f"{lang}: texto repetido em {', '.join(ids)}")
    measured = sum(1 for it in dataset if not it["ambiguo"])
    revisited = sum(1 for it in dataset if it["revisado"])
    print(f"== {ev.LANG.name} ({ev.LANG.code}, {ev.LANG.activity})")
    ambiguous_count = len(dataset) - measured
    print(f"   {len(dataset)} itens · {revisited} revisados · {ambiguous_count} "
          f"ambíguo{'s' if ambiguous_count != 1 else ''} (medidos: {measured})")
    print("   por tipo: " + ", ".join(f"{tipo} {n}" for tipo, n in sorted(by_type.items())))
    ambiguous = [it["id"] for it in dataset if it["ambiguo"]]
    if ambiguous:
        print("   ambíguos (fora da medida): " + ", ".join(ambiguous))
    return problems


def metrics(ev, lang: str) -> list[str]:
    """Mede de novo sobre as respostas gravadas, sem reescrever results/."""
    problems = []
    dataset = ev.items()
    for model in ev.MODELS:
        path = ev.out_of(model)
        if not path.exists():
            problems.append(f"{lang}: faltam as respostas gravadas de {model}")
            continue
        run = json.loads(path.read_text(encoding="utf-8"))["run"]
        try:
            result = ev.evaluate(dataset, run)
        except ev.EvalError as error:
            problems.append(f"{lang}: {error}")
            continue
        published, cross = result["published"], result["crossValidated"]
        print(f"   {model}: {published['n']} medidas · acurácia {published['accuracy']:.3f} "
              f"[{published['accuracyCI95'][0]:.3f}, {published['accuracyCI95'][1]:.3f}] · "
              f"ECE {published['ece']:.3f} publicado, {cross['ece']:.3f} em validação cruzada")
    return problems


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        description="Verifica o gabarito revisado dos conjuntos de avaliação e, com --metrics, "
                    "mede de novo sobre as respostas gravadas (sem gravar results/).")
    parser.add_argument("--metrics", action="store_true",
                        help="mede acurácia e calibração sobre as respostas gravadas, sem gravar nada")
    args = parser.parse_args(argv)
    problems: list[str] = []
    for lang in LANGS:
        ev = load(lang)
        problems += summary(ev, lang)
        if args.metrics:
            problems += metrics(ev, lang)
    if problems:
        for problem in problems:
            print(f"Erro: {problem} — Solução: conferir o item em decisions/*.json e marcar "
                  f"revisado de novo", file=sys.stderr)
        return 1
    print("OK: gabarito revisado e válido nos dois idiomas")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
