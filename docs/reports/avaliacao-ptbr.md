# As decisões do Laya em português (`C-09`)

Atividade `C-09` do [roadmap](../../ROADMAP.md): a qualidade das decisões em português do Brasil, num conjunto com gabarito, e as temperaturas que calibram o modelo. **Em curso:** o conjunto e a avaliação estão prontos, e o gabarito espera a revisão do dono. Até lá, todo número aqui é **[MEDIDO, provisório: gabarito não revisado]**. Medido em 2026-12-01 nesta máquina. Rótulos como na [metodologia](../METHODOLOGY.md#rotulos).

**O candidato.** Pela [regra máxima](../adr/0011-regra-maxima-laya-e-lfm3.md), só o Laya, e em português só o multilíngue (mmBERT-base) serve. Os outros candidatos do prompt original (TS-Ettin, moBERTo, tasksource-decider, jev-ettin, Qwen) saíram do roadmap (`C-05` e `C-06` descartadas).

## 1. O conjunto

[`tools/eval-ptbr/`](../../tools/eval-ptbr/):
- **311 decisões tipadas**, escritas para este projeto (licença Apache-2.0):
  - 105 `boolean`;
  - 131 `choice`, de 4 a 8 opções;
  - 75 `score`, de 5 níveis.
- **Quatro temas:** atendimento ao cliente (75), saúde (78), comércio (65) e mensagens informais, com gíria e abreviações (93).
- **Os gabaritos** foram escritos junto com os textos, antes de o modelo rodar, e não foram mudados depois de ver as respostas dele.
- **A revisão** é do dono, sem olhar as respostas do modelo (o [README](../../tools/eval-ptbr/README.md) diz como). Um item ambíguo sai da medida sem sair do arquivo.
- **Na CI**, [`tests/tools/test_eval_ptbr.py`](../../tests/tools/test_eval_ptbr.py) confere o conjunto e os números gravados contra ele.

## 2. O Laya multilíngue

O modelo da revisão fixada, enquadrado como o backend `laya` do Chrome, pela implementação de referência (PyTorch, CPU). As 311 decisões levaram 28 s. Nenhuma entrada passou do limite de tokens. Resultado: [`results/laya-multilingual.json`](../../tools/eval-ptbr/results/laya-multilingual.json), com as respostas de cada item.

| | Acurácia | ECE | NLL | Confiança média |
|---|---|---|---|---|
| **Tudo** (311), temperaturas publicadas | **65,3%** (IC 95%: 59,8–70,4%) | 0,152 (IC 95%: 0,112–0,202) | 1,028 | 0,788 |
| Tudo, temperaturas ajustadas (validação cruzada de 5 partes) | 65,3% | **0,064** (IC 95%: 0,045–0,121) | 0,847 | 0,659 |
| `boolean` (105) | 74,3% | 0,182 | 0,572 | 0,891 |
| `choice` (131) | 72,5% | 0,146 | 0,956 | 0,820 |
| `score` (75) | 40,0% exato; **76,0% a um nível** | 0,225 | 1,794 | 0,587 |

| Tema | Acurácia |
|---|---|
| atendimento (75) | 68,0% |
| mensagens informais (93) | 67,7% |
| saúde (78) | 62,8% |
| comércio (65) | 61,5% |

- **O modelo é superconfiante com as temperaturas publicadas**, que valem 1 nos três tipos: a confiança média é 0,79 para 65% de acerto. Nas `boolean`, ele acerta 74% com 89% de confiança média. O próprio cartão do modelo avisa, nos conjuntos dele: ECE média de 0,314 como publicado e de 0,106 com uma temperatura por (tipo, número de opções) **[REPORTADO]**.
- **Uma temperatura por (tipo, número de opções)** baixa o ECE para 0,064, medido em validação cruzada: ajustada em 4 partes, medida na quinta. A acurácia não muda, porque a temperatura não troca a opção mais provável.
- **Nas `score`**, o nível exato acerta 40%, mas 76% das respostas ficam a um nível do gabarito. O erro médio do nível esperado (Σ i·p) é 0,94.

**As temperaturas do Laya multilíngue**, ajustadas no conjunto inteiro, para usar depois da revisão do dono:

| Tipo / opções | `boolean`/2 | `choice`/4 | `choice`/5 | `choice`/6 | `choice`/7 | `choice`/8 | `score`/5 |
|---|---|---|---|---|---|---|---|
| T | 2,27 | 0,49 | 2,49 | 2,33 | 1,10 | 1,33 | 3,02 |

## 3. O Laya em inglês, para comparar

A biblioteca escolhia o Laya multilíngue quando a aplicação pedia português. Para conferir essa escolha, o Laya em inglês (ModernBERT-large, 28 camadas) respondeu ao mesmo conjunto, pelo mesmo caminho: 86 s na CPU. Resultado: [`results/laya-en.json`](../../tools/eval-ptbr/results/laya-en.json).

| | Acurácia | ECE, temperaturas publicadas | ECE, ajustadas (validação cruzada) | NLL, ajustadas | `boolean` / `choice` / `score` |
|---|---|---|---|---|---|
| **Laya multilíngue** | **65,3%** (59,8–70,4%) | 0,152 | 0,064 (0,045–0,121) | **0,847** | 74,3% / **72,5%** / 40,0% |
| Laya em inglês | 55,6% (49,8–60,8%) | 0,087 (0,062–0,146) | 0,057 (0,051–0,125) | 1,129 | 72,4% / 51,1% / 40,0% |

- **O multilíngue acerta 9,6 pontos a mais nos mesmos itens:** IC 95% de +3,5 a +16,1, por *bootstrap* pareado. Só o multilíngue acerta 72 itens; só o inglês, 42 (teste exato de McNemar, p = 0,006). A diferença está nas `choice`: nas `boolean` e nas `score`, os dois empatam. **A escolha da biblioteca se sustenta.** Depois desta comparação, o dono decidiu ficar só com o multilíngue, em todos os idiomas ([ADR 0014](../adr/0014-so-o-laya-multilingue.md)). As respostas do inglês ficam gravadas, como evidência.
- **O inglês sai menos superconfiante como publicado**, porque as temperaturas dele já são maiores que 1: 1,64 nas `choice`, 1,25 nas `score` e 1,98 nas `boolean`. Depois de ajustar, os dois ficam parecidos, com intervalos que se sobrepõem.
- `python3 tools/eval-ptbr/evaluate.py --compare` refaz a comparação sobre as respostas gravadas.

## 4. O que fica

- **A revisão do gabarito pelo dono.** Os números mudam com ela: `evaluate.py --reuse` mede de novo sem rodar o modelo.
- **Usar as temperaturas na biblioteca.** Hoje a biblioteca, como o Chrome, usa as publicadas. Trocá-las pelas medidas aqui muda as probabilidades que a aplicação vê. Isso pede uma decisão (ADR) depois da revisão, e a comparação com o Chrome fica registrada.
- **A `C-10`**, o relatório de capacidade, junta esta avaliação com a `C-07` e a `C-08`.
