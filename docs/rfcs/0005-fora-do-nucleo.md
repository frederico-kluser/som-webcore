# RFC-0005 — O modelo acima da faixa: as camadas no catálogo e a escolha fora do núcleo

- **Estado:** aceita em 2026-12-01 pelo dono, único mantenedor, que encerrou antes do prazo o período de comentários aberto no PR #76 (iria até 2026-12-08) para integrar o trabalho pendente. Nenhuma objeção tinha sido registrada. Com um único mantenedor, ele decide e registra o motivo ([governança](../../GOVERNANCE.md)); a decisão pode ser reaberta com evidência nova.
- **Atividade:** `C-07` do [roadmap](../../ROADMAP.md). A decisão está na [ADR 0013](../adr/0013-c07-fora-do-nucleo.md), e as medidas no [relatório](../reports/fora-do-nucleo.md).
- **Depende da [RFC-0004](0004-faixa-do-aparelho.md)** (a faixa do aparelho e o campo `memory`), aceita no mesmo dia.
- **Superfície da Decisions API:** nenhum nome novo. O que muda está fora dela: o esquema do catálogo e a escolha de `"capability"`.

## 1. Motivação

Com a RFC-0004, um modelo que não cabe inteiro na faixa do aparelho não é escolhido. No iPhone (400 MiB), isso deixa o Laya em inglês de fora, e a [regra máxima](../adr/0011-regra-maxima-laya-e-lfm3.md) manda rodar o modelo mais forte, mesmo mais devagar. A `C-07` mostrou um caminho: o modelo fora do núcleo, uma camada por vez, lida do armazenamento local. Ele dá as mesmas saídas, com 107,6 MB de GPU em vez de 769 MB. Para escolher assim, a biblioteca precisa saber quanto ocupa uma camada.

## 2. Proposta

### 2.1 O catálogo

Dois campos **opcionais** na variante de `memory` (RFC-0004), com as mesmas regras de origem dos outros:

| Campo | O que é |
|---|---|
| `layer` | os bytes das matrizes de uma camada (e das escalas das de 8 bits), como uma vaga da janela as guarda |
| `layers` | quantas camadas |

```json
"original": { "weights": 739088640, "table": 103153664, "token": 56580, "row": 2048, "fixed": 267392, "layer": 24510464, "layers": 28 }
```

`weights` contém `layers` camadas. Fora do núcleo, a GPU guarda só a janela: `weights − (layers − 1) × layer`, com uma camada na janela.

### 2.2 A escolha

- Com `preference: "capability"`, um modelo que não cabe inteiro na faixa (com uma decisão típica, 512 tokens) entra na escolha se cabe com uma janela de uma camada e os pesos estão no OPFS. A biblioteca o carrega fora do núcleo.
- `"auto"` e `"speed"` continuam só com os modelos que cabem inteiros.
- O limite de tokens de uma sequência vem da faixa menos o que a janela ocupa (como na RFC-0004).
- Um modelo sem `layer` no catálogo não vai fora do núcleo.

### 2.3 O comportamento

- **As saídas são as mesmas** do modelo inteiro, bit a bit: os mesmos núcleos e os mesmos pesos, em submissões por camada.
- **A latência sobe:** a cada sequência, as camadas são lidas de novo. Nas medidas, foi 1,5× na Intel UHD e 10,4× na RTX 4070. Pela regra máxima, é medida, não portão.
- **Nenhuma rede na decisão:** as camadas vêm do OPFS.

## 3. Alternativas

As da [ADR 0013](../adr/0013-c07-fora-do-nucleo.md): `"unavailable"` acima da faixa, uma faixa maior no iPhone, decisões em lote (para depois), pesos de 8 bits (`A-07`).

## 4. Compatibilidade e padronização

- **Aditiva.** Catálogos sem `layer` continuam válidos, e os seus modelos não vão fora do núcleo. O código da aplicação não muda.
- **O que muda no comportamento é o objetivo:** num aparelho pequeno, `"capability"` passa a escolher o modelo mais forte, mais lento, em vez de um menor.
- **Padronização:** o explainer deixa a escolha ao navegador. Esta RFC é como a biblioteca a faz.

## 5. Questões em aberto

- **A latência num iPhone de verdade.** Ela espera o aparelho; o Mac mini não é usado agora.
- **Decisões em lote**, para ler cada camada uma vez por decisão em vez de uma vez por pergunta.
