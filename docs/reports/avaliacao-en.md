# As decisões do Laya multilíngue em inglês (`R-08`)

Atividade `R-08` do [roadmap](../../ROADMAP.md): a qualidade das decisões em inglês do Laya multilíngue, num conjunto com gabarito, e as temperaturas que calibram o modelo nesse idioma. **Em curso:** o conjunto e a avaliação estão prontos, e o gabarito espera a revisão do dono. Até lá, todo número aqui é **[MEDIDO, provisório: gabarito não revisado]**. Medido em 2026-12-01 nesta máquina. Rótulos como na [metodologia](../METHODOLOGY.md#rotulos).

**O candidato.** Pela [regra máxima](../adr/0011-regra-maxima-laya-e-lfm3.md), só o Laya, e em todos os idiomas só o multilíngue ([ADR 0014](../adr/0014-so-o-laya-multilingue.md)). O Laya em inglês saiu do catálogo e não é medido aqui: as respostas dele no conjunto em português ficam gravadas como evidência da [avaliação da `C-09`](avaliacao-ptbr.md).

## 1. O conjunto

[`tools/eval-en/`](../../tools/eval-en/):
- **311 decisões tipadas**, escritas para este projeto (licença Apache-2.0, declarada no cabeçalho de [`questions.json`](../../tools/eval-en/questions.json) e de cada arquivo de tema):
  - 105 `boolean`;
  - 131 `choice`, de 4 a 8 opções;
  - 75 `score`, de 5 níveis.
- **Quatro temas:** atendimento ao cliente (75), saúde (78), comércio (65) e mensagens informais, com gíria e abreviações (93).
- **Os mesmos temas e os mesmos números de itens por pergunta da `C-09`**, para as duas línguas serem comparáveis em desenho. Os textos são escritos diretamente em inglês, não são tradução do conjunto em português: nenhum texto de terceiros entrou, e não há corpus de domínio público.
- **Os gabaritos** foram escritos junto com os textos, antes de o modelo rodar, e não foram mudados depois de ver as respostas dele.
- **A revisão** é do dono, sem olhar as respostas do modelo (o [README](../../tools/eval-en/README.md) diz como). Um item ambíguo sai da medida sem sair do arquivo.
- **Na CI**, [`tests/tools/test_eval_en.py`](../../tests/tools/test_eval_en.py) confere o conjunto, a licença declarada e os números gravados contra ele.

## 2. O modelo e a medição

O modelo da revisão fixada (`laya-multilingual`, revisão `44240c3`), enquadrado como o backend `laya` do Chrome, pela implementação de referência (PyTorch, CPU, FP32). Os pesos são conferidos por SHA-256 contra o catálogo (`9d628fd9…`). As 311 decisões levaram 31,1 s. Nenhuma entrada passou do limite de tokens (a maior tem 99 tokens, contra 8.192 do modelo). Resultado: [`results/laya-multilingual.json`](../../tools/eval-en/results/laya-multilingual.json), com as respostas de cada item; os resultados brutos datados, com o ambiente declarado, em [`bench/results/2026-12-01-avaliacao-en.json`](../../bench/results/2026-12-01-avaliacao-en.json).

A medição é a da `C-09`, agora numa implementação só para os dois idiomas ([`tools/eval/core.py`](../../tools/eval/core.py), extraído nesta atividade): acurácia, ECE em 10 faixas de confiança, NLL e Brier com as temperaturas publicadas; temperaturas ajustadas por (tipo, número de opções) em validação cruzada de 5 partes, para não medir no que se ajustou; IC 95% por *bootstrap* (1.000 reamostragens). O `evaluate.py` do pt-BR continua igual e devolve os mesmos números gravados da `C-09`.

## 3. Os números do inglês

O modelo é superconfiante com as temperaturas publicadas, que valem 1 nos três tipos: a confiança média é 0,790 para 64,0% de acerto. Uma temperatura por (tipo, número de opções) baixa o ECE para 0,053, medido em validação cruzada; a acurácia não muda, porque a temperatura não troca a opção mais provável.

| | Acurácia | ECE | NLL | Confiança média |
|---|---|---|---|---|
| **Tudo** (311), temperaturas publicadas | **64,0%** (IC 95%: 58,8–69,5%) | 0,156 (IC 95%: 0,129–0,219) | 1,097 | 0,790 |
| Tudo, temperaturas ajustadas (validação cruzada de 5 partes) | 64,0% | **0,053** (IC 95%: 0,044–0,114) | 0,890 | 0,639 |

| | n | Acurácia | ECE | NLL | Confiança média |
|---|---|---|---|---|---|
| `boolean` | 105 | 73,3% | 0,168 | 0,685 | 0,894 |
| `choice` (4 a 8 opções) | 131 | 70,2% | 0,155 | 0,901 | 0,812 |
| `score` (5 níveis) | 75 | 40,0% exato; **76,0% a um nível** | 0,237 | 2,018 | 0,608 |

| Tema | n | Acurácia | ECE |
|---|---|---|---|
| informais | 93 | **73,1%** | 0,228 |
| atendimento | 75 | 69,3% | 0,081 |
| saúde | 78 | 60,3% | 0,178 |
| comércio | 65 | 49,2% | 0,315 |

- **Nas `score`**, o nível exato acerta 40,0%, mas 76,0% das respostas ficam a um nível do gabarito. O erro médio do nível esperado (Σ i·p) é 1,00.
- **O tema mais fraco no inglês é o comércio** (49,2%), 12,3 pontos abaixo do mesmo tema em pt-BR. Os conjuntos são diferentes, o gabarito é provisório, e a diferença tanto pode ser do conjunto quanto do modelo: a revisão do dono é que decide. É também o tema com o maior ECE (0,315).

**As temperaturas do Laya multilíngue em inglês**, ajustadas no conjunto inteiro, para usar depois da revisão do dono:

| Tipo / opções | `boolean`/2 | `choice`/4 | `choice`/5 | `choice`/6 | `choice`/7 | `choice`/8 | `score`/5 |
|---|---|---|---|---|---|---|---|
| T | 2,78 | 1,45 | 2,18 | 1,93 | 1,19 | 0,90 | 4,11 |

## 4. A comparação com a `C-09`

A `C-09` mediu o mesmo modelo no conjunto em português, com o mesmo desenho (os mesmos temas e o mesmo número de itens por pergunta) e o mesmo caminho. Como os itens são diferentes, a comparação é descritiva: os intervalos de confiança se sobrepõem, e não há teste pareado possível entre dois conjuntos distintos.

| Conjunto | Acurácia | ECE, temperaturas publicadas | ECE, ajustadas (validação cruzada) | NLL, ajustadas | `boolean` / `choice` / `score` |
|---|---|---|---|---|---|
| pt-BR (`C-09`) | **65,3%** (59,8–70,4%) | 0,152 (0,112–0,202) | 0,064 (0,045–0,121) | **0,847** | 74,3% / 72,5% / 40,0% |
| inglês (`R-08`) | 64,0% (58,8–69,5%) | **0,156** (0,129–0,219) | **0,053** (0,044–0,114) | 0,890 | 73,3% / 70,2% / 40,0% |

| Tipo / opções | `boolean`/2 | `choice`/4 | `choice`/5 | `choice`/6 | `choice`/7 | `choice`/8 | `score`/5 |
|---|---|---|---|---|---|---|---|
| pt-BR (`C-09`) | 2,27 | 0,49 | 2,49 | 2,33 | 1,10 | 1,33 | 3,02 |
| inglês (`R-08`) | 2,78 | 1,45 | 2,18 | 1,93 | 1,19 | 0,90 | 4,11 |

- **A acurácia é a mesma dentro do intervalo:** 65,3% em pt-BR contra 64,0% em inglês, com IC que se sobrepõem em quase toda a faixa. O que muda é o tema mais fraco de cada conjunto (comércio em inglês, 49,2%; saúde em pt-BR, 62,8%).
- **O ajuste de temperatura é parecido nos dois idiomas**, na mesma ordem de grandeza, e o `score` pede a maior temperatura nos dois — o tipo mais superconfiante como publicado. O inglês pede temperatura maior nas `boolean` e nas `choice`/4; o pt-BR, nas `choice`/6, `choice`/8 e `score`.
- O próprio cartão do modelo avisa, nos conjuntos dele, ECE média de 0,314 como publicado e 0,106 com uma temperatura por (tipo, número de opções) **[REPORTADO: cartão do modelo na revisão fixada, consultado em 2026-12-01](https://huggingface.co/convaiinnovations/laya/blob/44240c3b14f06c5559c20adeb61eb6aa89fa2007/README.md)**. Aqui, no conjunto do projeto, foram 0,156 e 0,053. Números de conjuntos diferentes não se comparam (metodologia, seção 2): o cartão é contexto, não meta.

## 5. O que fica

- **A revisão do gabarito pelo dono.** Os números mudam com ela: `evaluate.py --reuse` mede de novo sem rodar o modelo. Até a revisão, todo número deste relatório é provisório.
- **Usar as temperaturas na biblioteca.** Hoje a biblioteca, como o Chrome, usa as publicadas. Trocá-las pelas medidas na `C-09` e aqui é decisão da [`R-11`](../../ROADMAP.md#o-que-falta), com ADR: a comparação com o Chrome, que usa as publicadas, fica registrada.
- **Outros idiomas.** A `X-02` reaproveita a ferramenta generalizada nesta atividade: um diretório de dados por idioma e o mesmo `tools/eval/core.py`, sem duplicar código.
- **A `C-10`**, o relatório de capacidade, junta esta avaliação com a `C-07` e a `C-08`.
