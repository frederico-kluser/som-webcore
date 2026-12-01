# ADR 0013 — O Laya mais forte acima da faixa: execução fora do núcleo (`C-07`)

- **Data:** 2026-12-01
- **Estado:** aceita, com a [RFC-0005](../rfcs/0005-fora-do-nucleo.md) para o que muda no esquema do catálogo e na escolha
- **Atividade:** `C-07` do [roadmap](../../ROADMAP.md), investigação de prazo fixo; medidas no [relatório](../reports/fora-do-nucleo.md).

## Contexto

A [`C-08`](../reports/faixa-do-aparelho.md) dá a cada aparelho uma faixa de memória de GPU. No iPhone, ela é de 400 MiB. Lá, o Laya em inglês não cabe inteiro (769 MB com uma decisão típica), e `"capability"` escolhia o multilíngue. A [regra máxima](0011-regra-maxima-laya-e-lfm3.md) manda o contrário: rodar o modelo mais forte, mesmo mais devagar. “Nunca descarte, rebaixe nem adie um modelo mais forte […] por ser mais lento.”

A `C-07` investigou o caminho: ler as camadas do armazenamento local (OPFS) a cada passada, mantendo na GPU só uma janela delas. O prompt da atividade previa um alvo: o modo entraria se o p50 ficasse até 10× o do modelo inteiro na GPU **[ALVO]**. Esse alvo é de latência, e a regra máxima, posterior a ele, diz que a latência é medida e não portão.

## O que se mediu

O modo fora do núcleo do motor guarda na GPU uma janela de uma camada (as quatro matrizes, 24,5 MB no Laya em inglês), a cabeça, as normas e a arena. A cada passada, antes de cada camada rodar, as matrizes dela são lidas do arquivo guardado e escritas na janela. Medido em 2026-12-01:
- **As saídas são as mesmas, bit a bit**, que as do modelo inteiro, no Dawn (TS-Ettin, os dois Laya, janelas de 1 e 2 camadas) e no navegador (paridade 80/80, o mesmo Δp);
- **o pico de GPU do Laya em inglês cai de 769 MB para 107,6 MB**, dentro dos 400 MiB do iPhone;
- **a latência quente** sobe 1,5× na Intel UHD (750 → 1.110 ms) e 10,4× na RTX 4070 (77 → 802 ms). A RTX calcula tão rápido que a leitura de ~686 MB por sequência domina.

## Decisão

1. **O modo entra, só com `preference: "capability"`.** Quando o modelo mais forte não cabe inteiro na faixa e cabe com uma janela de uma camada, a biblioteca o escolhe e o roda fora do núcleo. É preciso também que os pesos estejam no OPFS, de onde as camadas são lidas.
2. **O critério é a correção, não a latência.** O alvo de 10× do prompt cede à regra máxima: a latência é medida e publicada, nunca portão. A correção é a mesma do modelo inteiro (saídas idênticas).
3. **`"auto"` e `"speed"` nunca vão fora do núcleo**: escolhem só entre os modelos que cabem inteiros.
4. **Uma janela de uma camada.** Numa só fila de GPU, mais vagas não aceleram: a cópia de uma camada e o cálculo da anterior já se sobrepõem, porque a leitura do arquivo segue enquanto a GPU calcula.
5. **Uma cópia antiga no Cache Storage** (de antes do OPFS, `A-02`) migra para o OPFS na primeira carga, conferida bloco a bloco, sem rede. Se a migração não couber, a carga falha como falta de memória, e a sessão desce um degrau (`A-04`).

## Alternativas consideradas

- **Acima da faixa, `availability()` responde `"unavailable"`** (o outro ramo do prompt). Recusada: deixaria o iPhone sem o Laya em inglês, contra a regra máxima.
- **Uma faixa maior no iPhone.** Recusada: a aba morre sem aviso, e os 400 MiB valem para qualquer iPhone ([C-08](../reports/faixa-do-aparelho.md)).
- **Decisões em lote:** ler cada camada uma vez para todas as perguntas de uma decisão. Dividiria o custo da leitura pelo número de perguntas (2,35 em média no corpus). Fica para depois: exige uma arena por sequência em voo.
- **Pesos de 8 bits fora do núcleo:** metade da leitura. Fica com a `A-07`; o q8 do Laya ainda está fora do orçamento de qualidade.

## Consequências

- **No iPhone**, `"capability"` em inglês passa a rodar o Laya em inglês, a ~1–2 s por decisão estimados pela medida na Intel UHD **[HIPÓTESE: o iPhone não foi medido; o Mac mini e os aparelhos não são usados agora]**.
- **O catálogo** ganha `layer` e `layers` em `memory` ([RFC-0005](../rfcs/0005-fora-do-nucleo.md)).
- **O armazenamento** migra as cópias antigas para o OPFS. Isso também liga a tabela de embeddings fora da GPU (`C-03`) para elas.

## Como reverter

`fitOf` em [`catalog.js`](../../packages/core/src/catalog.js) volta a devolver `null` acima da faixa, e o modo fica no motor sem uso. Nenhum formato de arquivo muda.
