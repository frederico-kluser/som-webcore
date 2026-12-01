# O Laya sintético de teste (`R-01`)

Um checkpoint Laya **de teste**, minúsculo e determinístico, para a CI não baixar os 644 MB do modelo
de produto a cada PR. Ele tem a arquitetura do Laya multilíngue — o encoder mmBERT (ModernBERT) e a
cabeça de decisão tipada: embedding do tipo de pergunta, duas camadas de transformer, scorer
`LayerNorm → Linear → GELU → Linear`, as temperaturas por tipo de pergunta — com pesos **aleatórios de
semente fixa** e o formato de pesos v1 do motor, com o manifesto de blocos.

Ele **nunca entra no catálogo de produto** (`models/catalog.json`), na demo publicada nem no npm: é
fixture de teste. A CI o gera antes dos testes; os hashes esperados ficam em [`expected.json`](expected.json).

```bash
.venv/Scripts/python.exe -I tools/synthetic/generate.py                 # escreve no cache de modelos
.venv/Scripts/python.exe -I tools/synthetic/generate.py --out DIR       # escreve em DIR
.venv/Scripts/python.exe -I tools/synthetic/generate.py --check         # confere os hashes de expected.json
.venv/Scripts/python.exe -I tools/synthetic/generate.py --update-expected # regrava expected.json (com o motivo no PR)
```

Saída padrão: `<cache>/synthetic/laya-synthetic/2026-12-01/` (o cache de `tools/fetch_model.py`;
`SOM_MODEL_CACHE` muda o lugar):

| Arquivo | O que é |
|---|---|
| `config.json` | o encoder: 2 camadas, H = 128 (2 cabeças de 64), I = 256, vocabulário de [`vocabulary.txt`](vocabulary.txt), 2.048 tokens, RoPE global 160.000 e local 10.000 |
| `rl_agent_config.json` | as temperaturas por tipo de pergunta (1,2 para `choice`, 0,8 para `score`, 1,0 para `boolean`) |
| `tokenizer/tokenizer.json` · `tokenizer_config.json` | o tokenizador reduzido (WordPiece, minúsculas): os especiais, as letras e os dígitos com os seus `##` e as palavras de `vocabulary.txt` |
| `model.safetensors` | os pesos no formato v1 (`som-weights`, variante `f16`): matrizes em F16, vetores em F32, cabeça completa |
| `model.manifest.json` | o manifesto de blocos de 4 MiB, com o SHA-256 de cada um |

A mesma semente dá os mesmos bytes, em qualquer máquina: `expected.json` guarda o tamanho e o SHA-256 de
cada arquivo, e `tests/tools/test_synthetic.py` confere. As fixtures do oráculo para ele ficam em
`tests/fixtures/laya-synthetic/` e são geradas por [`tools/reference/laya.py`](../reference/laya.py)
(`--model laya-synthetic`); o modelo é lido pelo motor e pela biblioteca sem código especial, porque os
nomes e o formato dos tensores são os do checkpoint publicado.

Mudou a arquitetura, o vocabulário ou a semente? Rode `--update-expected` e explique a mudança no PR: os
hashes são o contrato de determinismo do modelo de teste.
