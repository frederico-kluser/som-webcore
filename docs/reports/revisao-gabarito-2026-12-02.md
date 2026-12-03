# Revisão independente do gabarito — C-09 (pt-BR) e R-08 (inglês)

Revisão cega (sem abrir `tools/eval-*/results/` nem `bench/results/`) dos 622 itens de
[`tools/eval-ptbr/decisions/`](../../tools/eval-ptbr/decisions/) e
[`tools/eval-en/decisions/`](../../tools/eval-en/decisions/), feita em 2026-12-02.
Cada item foi conferido contra a pergunta e as opções declaradas em
[`questions.json`](../../tools/eval-ptbr/questions.json) / [`questions.json`](../../tools/eval-en/questions.json),
olhando só para o texto do `input`.

Método: leitura item a item dos oito arquivos; uma segunda revisão independente e cega por idioma
(dois revisores separados, só leitura) foi conciliada com a primeira; discordâncias de fronteira
estão registradas abaixo. A revisão em si só alterou os oito arquivos `decisions/*.json` (e apenas
as linhas de itens; as demais linhas ficaram byte a byte como estavam): não tocou em
`questions.json`, `results/`, `bench/results/`, testes nem na folha de revisão. A re-medição oficial
e o ajuste das asserções vieram depois, em commit separado (ver [Validação](#validação)).

## Resultado por idioma

| Idioma | Itens revisados | Gold alterados | Itens ambíguos | Gold intocado |
|---|---:|---:|---:|---:|
| pt-BR (`C-09`) | 311 | 1 | 1 | 310 |
| inglês (`R-08`) | 311 | 2 | 1 | 309 |
| **Total** | **622** | **3** | **2** | **619** |

Todos os 622 itens têm `"revisado": true`. "Gold intocado" = item cujo `gold` não foi mudado
(inclui os ambíguos, que mantêm o `gold` e ganham `"ambiguo": true`).

Por tema:

| Idioma | Tema | Itens | Gold alterados | Ambíguos |
|---|---|---:|---:|---:|
| pt-BR | atendimento | 75 | 1 | 0 |
| pt-BR | saúde | 78 | 0 | 0 |
| pt-BR | comércio | 65 | 0 | 1 |
| pt-BR | informal | 93 | 0 | 0 |
| inglês | support | 75 | 1 | 1 |
| inglês | health | 78 | 1 | 0 |
| inglês | commerce | 65 | 0 | 0 |
| inglês | informal | 93 | 0 | 0 |

## Mudanças de `gold`

| Arquivo | Tema | Item | Gold antigo | Gold novo | Motivo |
|---|---|---|---|---|---|
| `tools/eval-ptbr/decisions/atendimento.json` | atendimento | `atendimento-062` | `1` | `2` | É pergunta de disponibilidade sem pressa ("quando der"), igual em natureza às quase idênticas `atendimento-058` ("sem pressa") e `atendimento-071` ("algum dia"), já gabaritadas `2`; o nível `1` fica para elogio/agradecimento/dúvida pura (`056`, `069`, `075`). |
| `tools/eval-en/decisions/support.json` | support | `support-072` | `3` | `2` | O próprio texto baixa a urgência ("It is annoying but I can order by phone meanwhile"): é baixa urgência (`2`); não há nada que sustente "precisa de resposta nos próximos dias" (`3`). |
| `tools/eval-en/decisions/health.json` | health | `health-071` | `3` | `2` | Dor de dente só ao beber algo gelado, que dura alguns minutos e não atrapalha atividade nenhuma: é o desconforto que não atrapalha o dia (`2`); o nível `3` exige dor moderada que atrapalha algumas atividades. |

## Itens ambíguos

| Arquivo | Item | Pergunta | Gold mantido | Por que é ambíguo |
|---|---|---|---|---|
| `tools/eval-ptbr/decisions/comercio.json` | `comercio-060` | `comercio-nota` | `2` | Avaliação mista: "defeito pequeno" + "deu trabalho para trocar" puxam para baixo, mas "o novo funciona" puxa para cima; a pergunta `comercio-nota` não traz descrição para as notas, então `2` e `3` são igualmente defensáveis. |
| `tools/eval-en/decisions/support.json` | `support-069` | `support-urgency` | `4` | "Chegou quebrado e preciso instalado antes do fim de semana": o prazo sustenta `3` ("precisa de resposta nos próximos dias") e o produto quebrado/risco implícito de segurança sustenta `4` ("urgente, o cliente está prejudicado"); o texto não permite desempatar, e o item análogo `support-059` (prazo, sem dano) está em `3`. |

## Itens limítrofes considerados e mantidos (sem alteração)

pt-BR:

- `atendimento-067` (`4` ou `3`): três dias sem água quente por instalação errada — mantive `4`
  (privação contínua, cliente prejudicado).
- `atendimento-072` (`4` ou `5`): preso no aeroporto sem informação — mantive `4` (urgente e
  prejudicado, sem prejuízo grave/risco imediato que exija `5`).
- `atendimento-073` (`3` ou `2`): manual em inglês, pedido simples — mantive `3` por analogia com os
  demais pedidos de correção (`064`, `068`).
- `atendimento-053` (`troca` ou `defeito no produto`): sapato com dois pés iguais — mantive `troca`,
  porque o pedido explícito é de troca; "defeito" descreve o motivo, e o conjunto segue o mesmo
  padrão em `035`, `041` e `047`.
- `saude-dor-068/073/077` (nível `2`): a descrição do nível 1 (`nenhuma dor ou incômodo leve`)
  também admitiria "incômodo leve"; mantive a convenção do conjunto (1 = nenhuma dor; 2 = incômodo
  leve). É problema de redação da régua, não dos itens.
- `informal-tema-071` (`estudos` ou `viagem`): "intercâmbio na faculdade" — mantive `estudos`.
- `saude-especialidade-060` (`cardiologia` ou `clínica geral`): risco cirúrgico do coração antes de
  cirurgia de vesícula — mantive `cardiologia`.

inglês:

- `support-053` (`exchange` ou `product defect`): sapatos com dois pés esquerdos — mantive
  `exchange`, como no equivalente em pt-BR (`atendimento-053`).
- `support-061`, `support-065` e `support-073` (`4` ou `5`): mantive `4` (urgente, cliente
  prejudicado) onde falta o prejuízo grave/risco imediato que a descrição do `5` pede.
- `health-039` (`test preparation` ou `prescription or medication`): "tomar os comprimidos na manhã
  da cirurgia" é preparo de procedimento — mantive `test preparation`.
- `health-064/068/069` (nível `1` ou `2`): mesma sobreposição de régua do pt-BR; mantive a
  convenção do conjunto (1 = sem dor/1-de-5; 2 = incômodo leve).
- `health-emergency-017` (`true`): fratura suspeita exige atendimento urgente e não se encaixa na
  classe dos itens `false` (consulta, receita, exame) — mantive `true`.
- `commerce-rating-054` e `commerce-rating-063` (`2`/`3`): mistos, mas defensáveis nos golds.
- `informal-066` (`football`) e `informal-073` (`other`): leitura principal é a do gabarito.

## Dúvidas não resolvidas

1. **Réguas com níveis sobrepostos.** As descrições dos níveis `1` e `2` de `atendimento-urgencia`
   / `support-urgency` ("pode esperar, é só uma dúvida" × "pouca urgência") e de `saude-dor` /
   `health-pain` ("nenhuma dor ou incômodo leve" × "incômodo que não atrapalha o dia") dizem quase a
   mesma coisa. Vários itens só ficam ambíguos por causa disso; a causa não se corrige nos itens, e
   sim reescrevendo `questions.json` — que esta revisão não podia editar. Recomendo diferenciar as
   descrições: por exemplo, `1` = nenhum incômodo/pura dúvida e `2` = incômodo leve/pedido sem pressa.
2. **`comercio-nota` sem descrições.** A pergunta de nota (1–5 estrelas) não traz descrição por
   nível, então a régua tem de ser inferida. Foi a causa do único ambíguo do pt-BR (`comercio-060`);
   sugiro descrever as notas ou aceitar que a medida desse item é ruído.
3. **Grupo `atendimento-058`/`062`/`071`.** Os três são perguntas sem pressa com golds `2/1/2` no
   material original. Adotei a leitura que o conjunto já usava nos itens com marcador de "sem
   pressa" ("sem pressa", "algum dia") — nível `2` — e alinhei `062` ("quando der") a ela. A leitura
   alternativa ("dúvida pura = `1`") levaria `058` e `071` para `1`; é decisão editorial do dono, e
   a correção correspondente seria em `questions.json`/nos três golds, não só em um.
4. **Assimetria entre os dois conjuntos.** `support-067` (inglês, "gostaria de saber se vão repor a
   versão verde") está em `1`, enquanto o equivalente pt-BR `atendimento-058` está em `2`. Não
   alinhei os dois porque os conjuntos são independentes e os textos diferem (o inglês não tem o
   marcador "sem pressa"); fica registrado para o dono decidir se quer simetria entre idiomas.
## Efeito nos números (gabarito revisado, re-medição oficial)

Medido em 2026-12-02 com `tools/eval/core.py` sobre as respostas já gravadas e regravado em
2026-12-03 com `evaluate.py --reuse` em `tools/eval-*/results/`, sem rodar o modelo:

| Conjunto / modelo | n medido | Acurácia (antes → depois) | ECE publicado (antes → depois) | ECE em validação cruzada (antes → depois) |
|---|---:|---|---|---|
| C-09 / Laya multilíngue | 311 → 310 | 65,3% → 65,5% | 0,152 → 0,150 | 0,064 → 0,066 |
| C-09 / Laya inglês (congelado) | 311 → 310 | 55,6% → 55,5% | 0,087 → 0,085 | 0,057 → 0,057 |
| R-08 / Laya multilíngue | 311 → 310 | 64,0% → 63,9% | 0,156 → 0,162 | 0,053 → 0,073 |

O intervalo de 95% de acurácia do Laya multilíngue fica 60,7–70,7% no pt-BR e 59,0–69,0% no inglês.
A queda de ECE na validação cruzada do inglês (0,053 → 0,073) vem do reajuste das temperaturas por
(tipo, número de opções) com os 3 golds novos e 1 item a menos; é o tipo de variação que a
re-medição oficial deve publicar. O commit da revisão é `b2d6f91`, no ramo `fix/revisao-gabarito-eval`.

## Validação

A verificação automatizada desta revisão é o [`review_check.py`](../../tools/eval/review_check.py):
`python3 tools/eval/review_check.py --metrics` confere golds e marcações e mede de novo as
métricas sem gravar `results/`.

### Script do prompt

O script do prompt foi executado com `python3` (em arquivo temporário, por não haver `bash` para o
heredoc), sobre os dados revisados. Saída:

```text
ptbr 311 itens, todos os gold válidos
en 311 itens, todos os gold válidos
```

### Testes

`python3 -m unittest discover -s tests/tools` — 58 testes, todos verdes (o ruído de download do
modelo sintético de teste foi omitido):

```text
Ran 58 tests in 24.394s

OK
```

As asserções acompanham o estado revisto: `reviewed` é 311 (todos os itens), `ambiguous` é 1 por
idioma, e o teste do texto mudado desconta os ambíguos já existentes (`measured - 1`).

### Re-medição oficial

`python3 tools/eval-<idioma>/evaluate.py --model <modelo> --reuse` regravou as métricas em
`tools/eval-*/results/` a partir das respostas já gravadas, sem rodar o modelo:

```text
laya-multilingual (inglês): 310 decisões medidas de 311 (311 com gabarito revisto, 1 ambíguas)
laya-multilingual (pt-BR): 310 decisões medidas de 311 (311 com gabarito revisto, 1 ambíguas)
laya-en (pt-BR): 310 decisões medidas de 311 (311 com gabarito revisto, 1 ambíguas)
```

`python3 tools/eval/review_check.py --metrics` confirma os mesmos números e a validade dos golds.
