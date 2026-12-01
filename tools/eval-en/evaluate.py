#!/usr/bin/env python3
"""A avaliação em inglês (R-08): o Laya multilíngue sobre as decisões de tools/eval-en/decisions/.

A implementação é a mesma do pt-BR — `tools/eval/core.py` —, extraída na R-08 para os dois idiomas
compartilharem um só código. Este arquivo declara o conjunto em inglês e delega. As medidas, o
enquadramento do Chrome e as regras são as do módulo comum:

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

    .venv/Scripts/python.exe -I tools/eval-en/evaluate.py            # roda o Laya multilíngue e mede
    python3 tools/eval-en/evaluate.py --reuse                        # mede de novo sobre as respostas gravadas
    python3 tools/eval-en/evaluate.py --review > revisao-en.md       # o conjunto para revisar, sem as respostas
"""
from __future__ import annotations

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "eval"))

import core  # noqa: E402

# O multilíngue é o único Laya do catálogo (ADR 0014); não há um segundo modelo para comparar aqui.
LANG = core.Language(code="en", name="inglês", activity="R-08", kind="eval-en", directory=HERE,
                     models=("laya-multilingual",), bench="avaliacao-en")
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


def review(dataset: list[dict]) -> str:
    return core.review(LANG, dataset)


def main(argv: list[str]) -> int:
    return core.main(LANG, argv)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
