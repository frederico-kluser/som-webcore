# A ferramenta de avaliação dos conjuntos de decisão (`C-09` e `R-08`)

Uma implementação só, `core.py`, para os dois idiomas. Cada idioma tem o seu diretório de dados e um `evaluate.py` fino que declara o `Language` e delega:

| Diretório | O que tem | Atividade |
|---|---|---|
| [`eval-ptbr/`](../eval-ptbr/) | o conjunto em português do Brasil e as respostas gravadas | `C-09` |
| [`eval-en/`](../eval-en/) | o conjunto em inglês e as respostas gravadas | `R-08` |

A separação veio na `R-08`: a lógica (enquadramento do Chrome pelo oráculo, temperaturas publicadas e ajustadas, validação cruzada, *bootstrap*, o `--reuse` e o `--review`) ficou toda em `core.py`, sem cópia. O `evaluate.py` de cada idioma vira declaração de dados — `Language(code, name, activity, kind, directory, models, frozen, bench)` — e a CLI continua a mesma dos dois lados.

**Para acrescentar um idioma:** crie `tools/eval-<idioma>/` com `questions.json` e `decisions/*.json` (na forma que o `core.py` lê), um `evaluate.py` de dez linhas que declare o `Language` e delegue, e o teste em `tests/tools/`. Nenhuma conta nova.

Os resultados gravados ficam em `results/` de cada idioma, no formato `{kind, items, run, metrics}`; as respostas valem pelo par (pergunta, texto), então mudar um gabarito não pede o modelo. Com `--bench`, a medição também grava o resultado bruto datado em `bench/results/`, com o ambiente declarado.
