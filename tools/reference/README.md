# Oráculo do Laya (`P-04`, `C-04`, `R-01`)

O primeiro elo da [cadeia de oráculos](../../docs/METHODOLOGY.md#6-paridade-numérica): a rede do Laya — o encoder mmBERT e a cabeça de decisão — reconstruída em PyTorch (FP32, CPU, uma thread, lote de um) a partir dos pesos publicados, enquadrada **exatamente como o backend `laya` do Chrome** enquadra uma pergunta da Decisions API. É a referência contra a qual o motor é comparado.

Dois checkpoints têm fixtures:

| Checkpoint | O que é | Onde |
|---|---|---|
| `laya-multilingual` | o modelo de produto (ADR 0014), 644 MB em F16, revisão fixada | `tests/fixtures/laya-multilingual/` |
| `laya-synthetic` | o modelo de teste da CI (R-01), 1,9 MB, pesos aleatórios de semente fixa, nunca no catálogo | `tests/fixtures/laya-synthetic/` |

## Um comando

```bash
.venv/Scripts/python.exe -I tools/reference/laya.py --model laya-multilingual   # Windows (Linux/macOS: .venv/bin/python)
.venv/Scripts/python.exe -I tools/reference/laya.py --model laya-synthetic      # precisa de tools/synthetic/generate.py
.venv/Scripts/python.exe -I tools/reference/laya.py --check                     # regenera em memória e compara byte a byte
```

O checkpoint de produto é conferido arquivo por arquivo por SHA-256 contra o [`models/catalog.json`](../../models/catalog.json) (baixe antes com `python3 tools/fetch_model.py laya-multilingual`); o sintético, contra os hashes de [`tools/synthetic/expected.json`](../synthetic/expected.json). Cada modelo escreve `tests/fixtures/<modelo>/`:

| Arquivo | Conteúdo |
|---|---|
| `reference.json` | por requisição: ids dos tokens, posições dos `[MASK]`, o tipo da pergunta no Laya (choice 0, score 1, boolean 2), a temperatura aplicada, os logits brutos, as probabilidades (float64) na ordem dos rótulos do Chrome, a decisão do decodificador do Chrome, a margem entre as duas mais prováveis e as marcas de empate (`tie`) e de quase-empate (`nearTie`, margem < 0,01) |
| `layers.json` | para 8 requisições sondadas, por estágio (as camadas do encoder, a norma final, o embedding de tipo, as camadas da cabeça): média, desvio e norma L2 e os primeiros valores da linha do `[CLS]` e de cada marcador — o bastante para achar a primeira camada em que um motor diverge |
| `MANIFEST.json` | revisão e hashes do modelo (ou a semente e o gerador, no sintético), versões das bibliotecas, o comando e o SHA-256 de cada fixture |

## O corpus

O corpus dourado é um só, em [`tests/fixtures/corpus/corpus.json`](../../tests/fixtures/corpus/corpus.json), e todo oráculo o responde. Ele cobre as 156 perguntas do marco T (`bench/`), `choice` de 2 a 16 opções, `score` de 3 a 10 níveis, `boolean` nos dois idiomas, sequências de 8 a 1.024 tokens, caracteres fora do BMP e estado estruturado em JSON. O campo `tokens` de cada requisição é o comprimento que o checkpoint da P-04 montava; as respostas de cada modelo trazem os seus próprios ids.

O enquadramento (Chrome, `laya_query_adapter.cc` e `ai_laya_decision_model.cc`):

    [CLS] <tipo> question: <prompt> [SEP] [MASK] <opção 0> … [MASK] <opção k> [SEP] <entrada> [SEP]

O decodificador é o do Chrome ([RFC-0003](../../docs/rfcs/0003-score-como-no-chrome-160-8195.md)): `label` é a opção mais provável (a primeira no empate), `confidence` é essa probabilidade e `score` é o nível esperado sobre as posições em base 0 da pergunta `score` (os rótulos servem só para exibir). Toda pergunta `score` do corpus tem as suas opções explícitas, de 2 a 11 níveis.

## Conferir

```bash
.venv/Scripts/python.exe -I tools/reference/laya.py --model laya-synthetic --check   # byte a byte
python3 -m unittest discover -s tests/tools -v                                       # o corpus e as fixtures, sem PyTorch (roda na CI)
```
