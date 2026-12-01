#!/usr/bin/env python3
"""A avaliação em pt-BR (C-09): o Laya multilíngue sobre as decisões de tools/eval-ptbr/decisions/.

A implementação é uma só para os dois idiomas — `tools/eval/core.py`, extraído na R-08. Este arquivo
declara o conjunto em pt-BR e delega; o inglês (`tools/eval-en/evaluate.py`) faz o mesmo sobre o
conjunto dele. As medidas, o enquadramento do Chrome e as regras são as do módulo comum:

- acurácia (o rótulo mais provável contra o gabarito), no total, por tipo e por tema, com intervalo
  de confiança de 95% por *bootstrap*;
- calibração com as temperaturas publicadas (rl_agent_config.json): ECE em 10 faixas de confiança,
  log-verossimilhança negativa (NLL) e Brier;
- temperaturas ajustadas por (tipo, número de opções), medidas em validação cruzada de 5 partes, para
  não medir no que se ajustou; e as temperaturas ajustadas no conjunto inteiro, para publicar;
- nas perguntas `score`, também o acerto com tolerância de um nível e o erro médio do nível esperado.

O gabarito só vale depois da revisão do dono (campo `revisado` dos itens; `ambiguo` tira um item da
medida). Até lá, os números são provisórios. As respostas gravadas valem pelo texto: cada uma leva a
chave do par (pergunta, texto), e um texto mudado pede rodar o modelo de novo.

    .venv/Scripts/python.exe -I tools/eval-ptbr/evaluate.py                    # roda o Laya multilíngue e mede
    python3 tools/eval-ptbr/evaluate.py --model laya-en --reuse                # o Laya em inglês, só das respostas gravadas
    .venv/Scripts/python.exe -I tools/eval-ptbr/evaluate.py --reuse            # mede de novo sobre as respostas gravadas
    python3 tools/eval-ptbr/evaluate.py --review > revisao.md          # o conjunto para revisar, sem as respostas
"""
from __future__ import annotations

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "eval"))

import core  # noqa: E402

LANG = core.Language(code="pt-br", name="pt-BR", activity="C-09", kind="eval-ptbr", directory=HERE,
                     models=("laya-multilingual", "laya-en"), frozen=("laya-en",))
MODELS = LANG.models
FROZEN = LANG.frozen
EvalError = core.EvalError

key_of = core.key_of
labels_of = core.labels_of
softmax = core.softmax
nll = core.nll
fit_temperature = core.fit_temperature
argmax = core.argmax
metrics = core.metrics
bootstrap = core.bootstrap
run_model = core.run_model


def items() -> list[dict]:
    return core.items(LANG)


def out_of(model: str) -> Path:
    return core.out_of(LANG, model)


def rows_of(dataset: list[dict], run: dict) -> list[dict]:
    return core.rows_of(LANG, dataset, run)


def evaluate(dataset: list[dict], run: dict) -> dict:
    return core.evaluate(LANG, dataset, run)


def compare(dataset: list[dict], a: dict, b: dict) -> dict:
    return core.compare(LANG, dataset, a, b)


def review(dataset: list[dict]) -> str:
    return core.review(LANG, dataset)


def main(argv: list[str]) -> int:
    return core.main(LANG, argv)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
