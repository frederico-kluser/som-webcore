# A faixa do aparelho e o modelo pela `preference` (`C-08`)

Atividade `C-08` do [roadmap](../../ROADMAP.md): o mesmo código de aplicação usa o modelo maior só trocando `preference`, dentro da faixa de memória do aparelho. **Feita**, com a [RFC-0004](../rfcs/0004-faixa-do-aparelho.md) para o que muda no esquema do catálogo e no `configure()`. Com `"capability"`, a biblioteca escolhe o maior Laya que cabe na faixa; com `"speed"`, o menor. Medido em 2026-12-01 nesta máquina, no Chrome Canary 160, sob o perfil do iPhone emulado e no Chromium 160 do emulador Android ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Rótulos como na [metodologia](../METHODOLOGY.md#rotulos).

## 1. O que cada modelo ocupa na GPU

[`residency()`](../../packages/engine/src/residency.js) calcula, sem GPU, o que o motor vai alocar para um modelo. Os planos são os do próprio motor (`planWeights`, `planLayaHead`), aplicados à configuração e ao cabeçalho do arquivo de pesos:
- as matrizes, as normas e a cabeça de decisão;
- a tabela de embeddings;
- a arena por token de sequência;
- os buffers fixos.

Os números ficam no [catálogo](../../models/catalog.json) (`memory`, por variante de pesos) e passam ao catálogo de execução.

| Modelo | Pesos sem a tabela | Tabela | Arena por token | Com a tabela fora da GPU (C-03), a 512 tokens |
|---|---|---|---|---|
| TS-Ettin-17M (`q8f16`) | 7,8 MB | 13,7 MB (fica na GPU: menos de 64 MiB) | 11.012 B | 28,0 MB |
| Laya multilíngue | 250,3 MB | 393,2 MB | 35.588 B (+ 1.536 B da linha) | **269,5 MB** |
| Laya em inglês | 739,1 MB | 103,2 MB | 56.580 B (+ 2.048 B da linha) | **769,4 MB** |

**Conferido byte a byte** **[MEDIDO]**:
- no Dawn ([`residency.webgpu.js`](../../packages/engine/test/residency.webgpu.js)): os pesos e a tabela, a arena na capacidade a que cresceu e cada byte vivo, para os três modelos. O teste também confere que o catálogo traz esses números, e o job `webgpu` da CI o roda com o TS-Ettin;
- no navegador: o pico de GPU de cada execução abaixo é exatamente o previsto (769.373.568 B para o Laya em inglês, no Canary e no emulador; 269.533.056 B para o multilíngue; 28.006.544 B para o TS-Ettin).

## 2. A faixa

A faixa é o que um modelo pode ocupar na GPU deste aparelho ([`band.js`](../../packages/core/src/band.js)). Ela é decidida sem alocar nada: o iOS mata a aba que sonda a memória, sem aviso ([C-01](orcamento-memoria.md)).

| Aparelho | Faixa | De onde vem |
|---|---|---|
| iPhone e iPad | **400 MiB** | O iPhone medido na `C-01` morre a ~1,7–2,0 GiB, somando GPU, `ArrayBuffer` e Wasm. A metade disso (~800 MiB) é a faixa daquele aparelho. O navegador não diz qual iPhone é nem quanta RAM tem, e os iPhones mais antigos com WebGPU têm metade da RAM. 400 MiB cabe em qualquer um deles: é a faixa de partida do roadmap **[HIPÓTESE, a medir em mais aparelhos]** |
| Android | um quarto de `navigator.deviceMemory` (512 MiB quando o navegador não diz) | a GPU divide a RAM com o sistema e os outros apps **[HIPÓTESE: não medido num celular]** |
| Computador | metade de `navigator.deviceMemory` (1,5 GiB quando o navegador não diz: Safari e Firefox) | 1,5 GiB é o piso medido no Mac mini (`C-01`) **[HIPÓTESE para as GPUs dedicadas]** |
| Qualquer um | `configure({ memoryBudgetBytes })` | a aplicação que sabe mais diz |

Na escolha (`pickTier`, [`catalog.js`](../../packages/core/src/catalog.js)), um modelo entra se ocupa até a faixa com uma decisão típica (512 tokens). A tabela de embeddings conta fora da GPU onde o navegador tem OPFS (C-03).

**Nunca passa da faixa.** O motor limita uma sequência ao que a faixa deixa de espaço (`bandTokens`), e a arena não cresce além disso. Uma entrada mais longa é um `QuotaExceededError`, como uma entrada acima do limite do modelo.

**Quando a faixa erra**, vale a [`A-04`](recuperacao-de-falhas.md): a carga sem memória, ou a aba que morre carregando, desce um degrau, nesta página ou na seguinte.

**Diagnóstico:** `band` (`bytes`, `rule` e o limite de tokens de cada faixa carregada) nos diagnósticos do motor.

## 3. O mesmo código, só a `preference`

| Onde | `preference` | Faixa | Escolhido | Limite de uma sequência | Pico de GPU | Paridade | Resultado |
|---|---|---|---|---|---|---|---|
| Canary 160, Intel UHD | `"capability"` | 16 GiB (`deviceMemory` 32) | **Laya em inglês** | 8.192 tokens (o do modelo) | 769,4 MB | 80/80, Δp ≤ 2,7e-6 | [`…-c08-capacidade-canary`](../../bench/results/2026-12-01-c08-capacidade-canary.json) |
| Canary, perfil do iPhone emulado | `"capability"` | 400 MiB (`ios`) | **Laya multilíngue** | 4.549 tokens | 269,5 MB, dentro dos 1,74 GB do perfil | 80/80, Δp ≤ 7,1e-6 | [`…-c08-capacidade-perfil-iphone-canary`](../../bench/results/2026-12-01-c08-capacidade-perfil-iphone-canary.json) |
| Chromium 160, emulador Android | `"capability"` | 1 GiB (`deviceMemory` 4) | **Laya em inglês** | 5.703 tokens | 769,4 MB | 80/80, Δp ≤ 4,2e-6 | [`…-c08-capacidade-emulador-chromium160`](../../bench/results/2026-12-01-c08-capacidade-emulador-chromium160.json) |
| Canary 160 | `"speed"` | 16 GiB | TS-Ettin-17M | 8.192 tokens | 28,0 MB | Δp ≤ 0,005 (orçamento da variante: 0,03) | [`…-c08-velocidade-canary`](../../bench/results/2026-12-01-c08-velocidade-canary.json) |

- **Todas as execuções em inglês.** Em português, `"capability"` e `"speed"` dão o Laya multilíngue: é o único que cobre o idioma.
- **`availability()`** responde pelo modelo da faixa: `"available"` quando ele está no OPFS (as três primeiras execuções), `"downloadable"` quando não está (o TS-Ettin, que o perfil não tinha; a execução pediu o gesto e baixou).
- **Sob o perfil do iPhone**, o harness emula também a identidade do aparelho: o *user agent* do Safari do iPhone, nenhum `deviceMemory` e tela de toque. É a regra `ios` da própria biblioteca que escolhe a faixa.
- **Nenhum nome de modelo na superfície:** a aplicação vê só a `preference` e a disponibilidade; o modelo escolhido aparece só nos diagnósticos.

## 4. O que fica para depois

- **A faixa de cada iPhone.** Os 400 MiB são para qualquer iPhone; o aparelho medido aguenta ~800 MiB. Medir mais aparelhos (o laboratório, perfil `memoria`) espera o Mac mini e os aparelhos, que não são usados agora.
- **A faixa do Android num celular de verdade**, para trocar a hipótese de um quarto da RAM por uma medida.
- **O alvo de latência de `"speed"`.** Hoje `"speed"` é o menor modelo da faixa. Com o Laya só, “o menor que cumpre o alvo” é o mesmo, e a latência é medida, não portão ([ADR 0011](../adr/0011-regra-maxima-laya-e-lfm3.md)).
