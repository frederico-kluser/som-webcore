# Avaliação em pt-BR (`C-09`)

O conjunto de decisões em português do Brasil e a avaliação do Laya multilíngue sobre ele. O relatório está em [`docs/reports/avaliacao-ptbr.md`](../../docs/reports/avaliacao-ptbr.md).

A implementação é compartilhada com a avaliação em inglês (`R-08`) em [`tools/eval/core.py`](../eval/core.py); este diretório é o conjunto em pt-BR e o `evaluate.py` daqui só declara os dados e delega. Os comandos e o comportamento são os mesmos da `C-09`.

## O conjunto

- **311 decisões tipadas**: 105 `boolean`, 131 `choice` (4 a 8 opções) e 75 `score` (5 níveis), em quatro temas:
  - atendimento ao cliente;
  - saúde (triagem e agendamento);
  - comércio (avaliações de produtos);
  - mensagens informais.
- [`questions.json`](questions.json) traz as perguntas, no formato da Decisions API ([RFC-0001](../../docs/rfcs/0001-decision-contract.md)). [`decisions/`](decisions/) traz os textos e os gabaritos, um arquivo por tema.
- **Escrito para este projeto**, sem textos de terceiros. Licença: Apache-2.0, como o repositório.

## A revisão do dono

O gabarito só vale depois da revisão do dono (`ROADMAP.md`, `C-09`). Até lá, os números do relatório são **provisórios**. Para revisar:
1. gere a folha de revisão, que traz o conjunto sem as respostas do modelo. Saber o que o modelo disse puxaria a revisão para ele, por isso não abra o arquivo de resultados antes de terminar:

   ```bash
   python3 tools/eval-ptbr/evaluate.py --review > revisao.md
   ```

2. em `decisions/*.json`, corrija o `gold` quando o gabarito estiver errado;
3. marque `"ambiguo": true` num item ambíguo. **Não apague o item**: os números dos itens (`saude-013`) são a posição deles no arquivo;
4. marque `"revisado": true` em cada item conferido;
5. meça de novo os dois Laya sobre as respostas já gravadas, sem rodar o modelo:

   ```bash
   python3 tools/eval-ptbr/evaluate.py --reuse
   python3 tools/eval-ptbr/evaluate.py --model laya-en --reuse
   python3 tools/eval-ptbr/evaluate.py --compare
   ```

Cada resposta gravada vale pelo par (pergunta, texto). Mudar um gabarito não pede o modelo; mudar um texto ou acrescentar um item pede rodar sem `--reuse`. O teste [`tests/tools/test_eval_ptbr.py`](../../tests/tools/test_eval_ptbr.py) roda na CI e confere:
- o conjunto: gabaritos entre as opções, textos sem repetição, perguntas válidas;
- os números gravados, contra o conjunto e as respostas.

## A avaliação

```bash
.venv/Scripts/python.exe -I tools/eval-ptbr/evaluate.py                    # o Laya multilíngue (CPU, ~30 s)
python3 tools/eval-ptbr/evaluate.py --model laya-en --reuse                # o Laya em inglês, das respostas gravadas
python3 tools/eval-ptbr/evaluate.py --compare                              # a diferença de acurácia, nos mesmos itens
```

O Laya em inglês saiu do catálogo depois desta comparação ([ADR 0014](../../docs/adr/0014-so-o-laya-multilingue.md)): as respostas dele ficam gravadas, como evidência, e não se roda mais o modelo.

Cada item é enquadrado como o backend `laya` do Chrome enquadra uma pergunta, pela implementação de referência ([`tools/reference/laya.py`](../reference/laya.py)). Os pesos vêm da revisão fixada, conferidos por SHA-256. As respostas e as medidas ficam em [`results/`](results/), um arquivo por modelo.
