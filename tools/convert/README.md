# Conversor de pesos (`K-02`, `C-04`, `R-02`, `A-07`)

Gera, a partir do `model.safetensors` fixado no [catálogo](../../models/catalog.json), os artefatos no formato de pesos v1 que o motor lê ([especificação](../../docs/spec/weights-format.md), [ADR 0008](../../docs/adr/0008-k-02-motor-de-decisao.md)). O produto tem um modelo só, o Laya multilíngue ([ADR 0014](../../docs/adr/0014-so-o-laya-multilingue.md), [ADR 0015](../../docs/adr/0015-sem-modelos-pequenos.md)):

```bash
python3 tools/fetch_model.py laya-multilingual                     # o checkpoint fixado, conferido por SHA-256
.venv/Scripts/python.exe -I tools/convert/convert.py --model laya-multilingual   # q8 (precisa de numpy e safetensors)
```

| Variante | Conteúdo |
|---|---|
| `q8` | a tabela e todas as matrizes do encoder em 8 bits, simétrica, uma escala F16 por bloco de 32 valores de cada linha (`round(x / s)`, `s = f16(max\|x\| / 127)`); normas e cabeça em F32 — a única do Laya hoje |

O motor lê o arquivo publicado (F16) como ele é: o conversor só entra quando uma versão quantizada for escolhida pela [R-02](../../ROADMAP.md#p-r-02) e entregue pela [A-07](../../ROADMAP.md#p-a-07). O `q8` já existe porque a R-02 o mede como candidata; nenhuma variante está no catálogo hoje. O manifesto de blocos do arquivo publicado, esse, é gerado por [`manifest.py`](manifest.py).

Saída: `<cache>/derived/<repo>/<revisão>/som/<variante>.safetensors` e `<variante>.manifest.json` (o cache do `fetch_model.py`; pesos nunca entram no git); no Laya, para não misturar dois checkpoints do mesmo repositório, a pasta do artefato ganha o id do modelo (`som/laya-multilingual/`). O manifesto traz o SHA-256 do arquivo e de cada bloco de 4 MiB, para a leitura em streaming conferir bloco a bloco (`K-03`).

O contêiner é safetensors, escrito aqui mesmo para que cada byte seja determinístico (o escritor da biblioteca ordena os metadados por um *hash map*) e conferido de volta pela biblioteca `safetensors`. A cabeça de confiança (`confidence.*`) fica de fora: a Decisions API define `confidence` como a maior probabilidade.

O modelo de teste da CI ([R-01](../../ROADMAP.md#p-r-01)) não passa por aqui: [`tools/synthetic/generate.py`](../synthetic/generate.py) escreve um checkpoint Laya sintético já no formato v1, com o mesmo `serialize()` deste conversor.
