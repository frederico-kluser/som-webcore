# RFC-0004 — A faixa do aparelho: a memória de cada modelo no catálogo e `memoryBudgetBytes`

- **Estado:** aceita em 2026-12-01 pelo dono, único mantenedor, que encerrou antes do prazo o período de comentários aberto no PR #71 (iria até 2026-12-08) para integrar o trabalho pendente. Nenhuma objeção tinha sido registrada. Com um único mantenedor, ele decide e registra o motivo ([governança](../../GOVERNANCE.md)); a decisão pode ser reaberta com evidência nova.
- **Atividade:** `C-08` do [roadmap](../../ROADMAP.md).
- **Implementação de referência:** o mesmo PR. O motor tem [`residency.js`](../../packages/engine/src/residency.js). A biblioteca tem [`band.js`](../../packages/core/src/band.js), [`catalog.js`](../../packages/core/src/catalog.js) e `config.js`. O catálogo ganha [`catalog.schema.json`](../../models/catalog.schema.json) e [`catalog.json`](../../models/catalog.json). Medidas: [relatório](../reports/faixa-do-aparelho.md).
- **Superfície da Decisions API:** nenhum nome novo ([`decisions-api-surface.md`](../spec/decisions-api-surface.md)). O que muda está fora dela: o esquema do catálogo e o `configure()` da biblioteca (RFC-0001, seção 2.5). Por isso esta RFC.

## 1. Motivação

Com `preference: "capability"`, a aplicação pede o modelo mais forte que o aparelho comporta (RFC-0001). Para isso, a biblioteca precisa saber duas coisas antes de baixar ou carregar qualquer coisa:
- quanto cada modelo ocupa na GPU;
- quanto este aparelho comporta.

Hoje ela não sabe nenhuma das duas. No iPhone, o Laya em inglês (~770 MB na GPU) passaria do que a aba aguenta, e a aba morreria sem aviso ([C-01](../reports/orcamento-memoria.md)). Sondar alocando não serve: no iOS, a sonda é o que mata a aba. A [`A-04`](../reports/recuperacao-de-falhas.md) recupera depois da queda; esta RFC evita a queda.

## 2. Proposta

### 2.1 A memória de cada modelo, no catálogo

Um campo **opcional** `memory` por modelo no esquema do catálogo, por variante de pesos. Os números são bytes, como o motor aloca:

| Campo | O que é |
|---|---|
| `weights` | as matrizes, as normas e a cabeça de decisão, sem a tabela de embeddings |
| `table` | a tabela de embeddings (e as suas escalas), na GPU a menos que fique fora dela (C-03) |
| `token` | a arena por token de sequência, com a tabela na GPU |
| `row` | por token a mais, com a tabela fora da GPU (as linhas da sequência) |
| `fixed` | os buffers feitos uma vez |

```json
"memory": {
  "variants": {
    "original": { "weights": 250323712, "table": 393216000, "token": 35588, "row": 1536, "fixed": 201856 }
  },
  "source": "calculado por packages/engine/src/residency.js …; conferido byte a byte no Dawn …"
}
```

O catálogo de execução (o que a biblioteca baixa, `scripts/runtime-catalog.mjs`) leva o `memory` da variante servida, sem `variants`. Os números saem dos planos do próprio motor (`residency()`) e são conferidos byte a byte contra o que o encoder aloca: no Dawn, num teste que a CI roda, e no pico de GPU medido no navegador.

### 2.2 A faixa do aparelho

A faixa é o que um modelo pode ocupar na GPU deste aparelho. Ela é decidida **sem alocar nada**:

| Aparelho | Faixa |
|---|---|
| iPhone e iPad | 400 MiB |
| Android | um quarto de `navigator.deviceMemory` (512 MiB sem ele) |
| Computador | metade de `navigator.deviceMemory` (1,5 GiB sem ele) |

As justificativas, com os rótulos de evidência, estão no [relatório](../reports/faixa-do-aparelho.md), seção 2.

### 2.3 `configure({ memoryBudgetBytes })`

Uma chave **opcional** no ponto de configuração da biblioteca (RFC-0001, seção 2.5): os bytes de GPU que um modelo pode ocupar. Ela vale no lugar da faixa do aparelho, para a aplicação que sabe mais (um aplicativo instalado num aparelho conhecido, um teste). Valor inválido é `RangeError`, como as outras chaves.

```js
configure({ memoryBudgetBytes: 800 * 1024 * 1024 }); // este iPhone aguenta ~1,7 GiB na aba (C-01)
```

### 2.4 O comportamento

- **A escolha** (`preference`) considera só os modelos que cabem na faixa com uma decisão típica (512 tokens). A tabela de embeddings conta fora da GPU onde o navegador tem OPFS. Um modelo sem `memory` no catálogo não é limitado pela faixa.
- **`availability()`** responde pelo modelo da faixa: `"available"` só com ele verificado no armazenamento local; `"unavailable"` se nenhum couber.
- **Uma sequência** fica limitada ao que a faixa deixa de espaço. Uma entrada mais longa é `QuotaExceededError`, como uma entrada acima do limite do modelo: a arena nunca leva o modelo além da faixa.
- **Nenhum nome de modelo** aparece na superfície. O modelo escolhido e a faixa aparecem só nos diagnósticos (`band`).

## 3. Exemplos

Os mesmos três modelos do catálogo, o mesmo código de aplicação ([relatório](../reports/faixa-do-aparelho.md), seção 3):

| Aparelho | `preference: "capability"`, em inglês | `"speed"` |
|---|---|---|
| Computador (Canary, `deviceMemory` 32) | Laya em inglês | TS-Ettin-17M |
| iPhone (perfil emulado) | Laya multilíngue, até 4.549 tokens | TS-Ettin-17M |
| Android (emulador, `deviceMemory` 4) | Laya em inglês, até 5.703 tokens | TS-Ettin-17M |

## 4. Alternativas

- **Sondar alocando.** No iOS, a sonda mata a aba, sem `GPUOutOfMemoryError` e sem `device.lost` ([C-01](../reports/orcamento-memoria.md)). Recusada.
- **Medir na primeira carga e lembrar.** Também mata a aba na primeira vez. A `A-04` já faz isso como recuperação; não serve como regra.
- **Calcular a memória na biblioteca, a partir da configuração e do cabeçalho dos pesos.** Isso exige baixar o cabeçalho antes de escolher. `availability()` não faz rede. Recusada.
- **Só o tamanho do arquivo de pesos.** Erra por quase metade no Laya multilíngue, cuja tabela (393 MB) fica fora da GPU, e ignora a arena, que cresce com a sequência.
- **Um teto fixo de tokens.** A faixa varia de 400 MiB a vários GiB; um teto fixo ou desperdiça o computador, ou não protege o iPhone.

## 5. Compatibilidade e padronização

- **Aditiva.** Catálogos sem `memory` continuam válidos (`fetch_model.py --check`), e os seus modelos não são limitados pela faixa. A aplicação sem `configure()` não muda uma linha.
- **O que muda no comportamento é o objetivo:** num aparelho pequeno, `"capability"` passa a escolher um modelo menor, em vez de um que derrubaria a aba.
- **Padronização:** o explainer da Decisions API deixa a escolha do modelo ao navegador. Esta RFC é como a biblioteca faz essa escolha, sem nada novo na superfície.

## 6. Questões em aberto

- **A faixa de cada iPhone.** Os 400 MiB valem para qualquer iPhone; o aparelho medido aguenta ~800 MiB. Medir mais aparelhos espera o laboratório no Mac mini e os aparelhos, que não são usados agora.
- **A faixa do Android num celular de verdade**, para trocar a hipótese de um quarto da RAM por uma medida.
- **512 tokens como a decisão típica da escolha.** Vem do corpus de paridade. Um corpus de produção pode pedir outro número.
