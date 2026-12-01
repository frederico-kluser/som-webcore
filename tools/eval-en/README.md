# Avaliação em inglês (`R-08`)

O conjunto de decisões em inglês e a avaliação do Laya multilíngue sobre ele. O relatório está em [`docs/reports/avaliacao-en.md`](../../docs/reports/avaliacao-en.md). A implementação é a mesma do pt-BR — [`tools/eval/core.py`](../eval/core.py) —, extraída nesta atividade para os dois idiomas compartilharem um só código.

## O conjunto

- **311 decisões tipadas**: 105 `boolean`, 131 `choice` (4 a 8 opções) e 75 `score` (5 níveis), em quatro temas:
  - atendimento ao cliente (`support`, 75);
  - saúde (triagem e agendamento) (`health`, 78);
  - comércio (avaliações de produtos) (`commerce`, 65);
  - mensagens informais, com gíria e abreviações (`informal`, 93).
- As perguntas espelham as da [avaliação em pt-BR](../eval-ptbr/) (`C-09`), com os mesmos temas e os mesmos números de itens por pergunta, para as duas línguas serem comparáveis em desenho; os textos são escritos diretamente em inglês, não são tradução do conjunto em português.
- [`questions.json`](questions.json) traz as perguntas, no formato da Decisions API ([RFC-0001](../../docs/rfcs/0001-decision-contract.md)), e mais os campos `language`, `license` e `origin`. [`decisions/`](decisions/) traz os textos e os gabaritos, um arquivo por tema, cada um com `license` e `origin` também.
- **Escrito para este projeto**, sem textos de terceiros e sem corpus de domínio público: nenhum texto de outra fonte entrou. Licença: Apache-2.0, como o repositório.

## A revisão do dono

O gabarito só vale depois da revisão do dono (`ROADMAP.md`, `R-08`). Até lá, os números do relatório são **provisórios**. Para revisar:
1. gere a folha de revisão, que traz o conjunto sem as respostas do modelo. Saber o que o modelo disse puxaria a revisão para ele, por isso não abra o arquivo de resultados antes de terminar:

   ```bash
   python3 tools/eval-en/evaluate.py --review > revisao-en.md
   ```

2. em `decisions/*.json`, corrija o `gold` quando o gabarito estiver errado;
3. marque `"ambiguo": true` num item ambíguo. **Não apague o item**: os números dos itens (`commerce-013`) são a posição deles no arquivo;
4. marque `"revisado": true` em cada item conferido;
5. meça de novo sobre as respostas gravadas, sem rodar o modelo:

   ```bash
   python3 tools/eval-en/evaluate.py --reuse
   ```

Cada resposta gravada vale pelo par (pergunta, texto). Mudar um gabarito não pede o modelo; mudar um texto ou acrescentar um item pede rodar sem `--reuse`. O teste [`tests/tools/test_eval_en.py`](../../tests/tools/test_eval_en.py) roda na CI e confere:
- o conjunto: número de decisões e tipos, quatro temas, gabaritos entre as opções, textos sem repetição, perguntas válidas, licença declarada;
- os números gravados, contra o conjunto e as respostas;
- que os dois idiomas usam a mesma implementação, `tools/eval/core.py`.

## A avaliação

```bash
.venv/Scripts/python.exe -I tools/eval-en/evaluate.py               # o Laya multilíngue (CPU, ~30 s)
.venv/Scripts/python.exe -I tools/eval-en/evaluate.py --bench       # e grava os brutos datados em bench/results/
python3 tools/eval-en/evaluate.py --reuse                           # mede de novo sobre as respostas gravadas
```

As medidas são as do módulo comum: acurácia, ECE, NLL e Brier com as temperaturas publicadas; ECE com as temperaturas ajustadas por (tipo, número de opções) em validação cruzada de 5 partes; IC 95% por *bootstrap*. As respostas e as medidas ficam em [`results/`](results/), e os resultados brutos datados, com o ambiente declarado, em [`bench/results/`](../../bench/results/).

Cada item é enquadrado como o backend `laya` do Chrome enquadra uma pergunta, pela implementação de referência ([`tools/reference/laya.py`](../reference/laya.py)). Os pesos vêm da revisão fixada, conferidos por SHA-256. O modelo é o `laya-multilingual`, o único Laya do catálogo ([ADR 0014](../../docs/adr/0014-so-o-laya-multilingue.md)).
