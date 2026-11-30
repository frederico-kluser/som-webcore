# Conversor de pesos (`K-02`)

Gera, a partir do `model.safetensors` fixado no [catálogo](../../models/catalog.json), os artefatos que o motor lê ([ADR 0008](../../docs/adr/0008-k-02-motor-de-decisao.md)):

```bash
python3 tools/fetch_model.py ts-ettin-17m                          # o checkpoint fixado, conferido por SHA-256
.venv/Scripts/python.exe -I tools/convert/convert.py               # f32, f16 e q8f16 (precisa de numpy e safetensors)
.venv/Scripts/python.exe -I tools/convert/convert.py --variant q8f16
```

| Variante | Conteúdo |
|---|---|
| `f32` | tudo em F32, como publicado — a base da paridade |
| `f16` | matrizes e tabela de embeddings em F16; normas e cabeça de decisão em F32 |
| `q8f16` | a padrão: tabela de embeddings em 8 bits, simétrica, uma escala F16 por bloco de 32 valores de cada linha (`round(x / s)`, `s = f16(max\|x\| / 127)`); as outras matrizes em F16; normas e cabeça em F32 |

Saída: `<cache>/derived/<repo>/<revisão>/som/<variante>.safetensors` e `<variante>.manifest.json` (o cache do `fetch_model.py`; pesos nunca entram no git). O manifesto traz o SHA-256 do arquivo e de cada bloco de 4 MiB, para a leitura em streaming conferir bloco a bloco (`K-03`).

O contêiner é safetensors, escrito aqui mesmo para que cada byte seja determinístico (o escritor da biblioteca ordena os metadados por um *hash map*) e conferido de volta pela biblioteca `safetensors`. A cabeça de confiança (`confidence.*`) fica de fora: a Decisions API define `confidence` como a maior probabilidade.
