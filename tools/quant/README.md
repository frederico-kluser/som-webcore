# Quantização do Laya — a análise da `R-02`

As ferramentas da análise de qual versão do **Laya multilíngue** o aparelho baixa e roda: a comparação
de variantes quantizadas contra o oráculo F16, no corpus dourado (338 requisições) e nos conjuntos de
avaliação — a `C-09` em pt-BR (`tools/eval-ptbr/`) e o inglês da `R-08` (`tools/eval-en/`). O relatório
é [`docs/reports/laya-quantizado.md`](../../docs/reports/laya-quantizado.md) e a decisão, uma ADR em
[`docs/adr/`](../../docs/adr/). Os resultados brutos ficam em [`bench/results/`](../../bench/results/),
em JSON.

Aqui não se escreve peso em disco e não se mexe no oráculo (`tools/reference/`): carrega-se o F16 do
cache, quantiza-se e desarredonda-se cada tensor para F32 e roda-se o mesmo grafo e o mesmo enquadramento
do oráculo. A **candidata (a)** é a prova do caminho de medição: a 1 thread ela reproduz o oráculo bit a
bit, e a 8 threads o piso fica em ~1e-6 — quatro ordens de grandeza abaixo do orçamento de variante
(`Δp ≤ 0,03` e top-1 ≥ 99% com margem ≥ 0,01, [metodologia](../../docs/METHODOLOGY.md#paridade)).

## Como rodar

```bash
# o corpus inteiro, todas as candidatas (precisa dos pesos do Laya no cache: tools/fetch_model.py)
.venv/Scripts/python.exe -I tools/quant/simulate.py

# uma olhada rápida (não é medida: só as N primeiras requisições, sem C-09 nem validações)
.venv/Scripts/python.exe -I tools/quant/simulate.py --limit 12 --candidates a,b

# só o plano de GPU do motor, sobre os cabeçalhos do cache
node tools/quant/residency.mjs --config <cache>/.../multilingual/encoder/config.json \
  a=<cache>/.../multilingual/model.safetensors b=<cache>/derived/.../q8.safetensors
```

O resultado vai para `bench/results/<data>-laya-r02-quantizacao.json`: por candidata, a política de
quantização, o tamanho do download, o plano de GPU, `Δp` (mediana, p99, máximo), top-1 com a margem da
referência ≥ 0,01, acurácia e ECE nos dois conjuntos (pt-BR e inglês), a decisão sobre o orçamento e o
pedido a pedido.
O plano de GPU chama `packages/engine/src/residency.js` sobre o cabeçalho do artefato — a mesma conta de
`models/catalog.json`, que o teste `packages/engine/test/residency.webgpu.js` confere byte a byte contra o
que o encoder aloca no Dawn.

## As candidatas

| id | tabela de embeddings | atenção | MLP | o que é |
|---|---|---|---|---|
| `a` | F16 | F16 | F16 | o arquivo publicado |
| `b` | q8 bloco 32 | q8 bloco 32 | q8 bloco 32 | a grade de `tools/convert/convert.py` |
| `d` | q8 bloco 32 | GPTQ 32 | GPTQ 32 | 8 bits calibrado, dados de calibração próprios |
| `e` | F16 | F16 | q8 bloco 32 | precisão mista |
| `f8` | q8 bloco 32 | F16 | F16 | a tabela fora da GPU (C-03), 8 bits |
| `f4` | q4 bloco 32 | F16 | F16 | a tabela fora da GPU, 4 bits |
| `ep` | F16 | GPTQ 32 | GPTQ 32 | variante extra: menos download e o formato do motor já aceita |

## A calibração

`calibration.json` é o conjunto de calibração do GPTQ: 16 requisições escritas para esta análise, em
português e inglês, no próprio enquadramento do backend `laya` do Chrome. Ele é **separado dos conjuntos
de avaliação**: nem o corpus dourado (`tests/fixtures/corpus/corpus.json`), nem a `C-09`
(`tools/eval-ptbr/`), nem o inglês (`tools/eval-en/`) aparecem nele, e `tests/tools/test_quant.py` confere
que nenhum texto se repete.
`simulate.py` coleta a Gram `Σ x·xᵀ` que cada matriz do encoder recebe, no modelo F16, sobre esse conjunto,
e o GPTQ a usa para compensar o erro de arredondamento nas colunas seguintes.

## O que a análise não mede

- **Latência no navegador** (p50/p95): as candidatas novas não têm artefato nem caminho no motor ainda — isso
  é a `A-07`, que entrega a variante e mede. O relatório diz, por candidata, o que é medido e o que é
  estimativa.
- **O artefato interno do Chrome** (`laya-ml-wint8`): não é publicado como arquivo com SHA-256; o relatório
  registra o que o Chromium documenta como [REPORTADO], com fonte, e por que não foi medido.

## Testes

```bash
python3 -m unittest tests.tools.test_quant -v
```

Só numpy: a grade de 8 bits igual à do conversor, a de 4 bits, o GPTQ (identidade e compensação de erro) e
a separação do conjunto de calibração dos dois conjuntos de avaliação. O resto da análise precisa dos
pesos reais e roda à mão.
