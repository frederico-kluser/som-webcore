# O modelo acima da faixa: execução fora do núcleo (`C-07`)

Atividade `C-07` do [roadmap](../../ROADMAP.md), investigação de prazo fixo: um modelo maior que a faixa do aparelho, com as camadas lidas do armazenamento local a cada decisão. **Feita.** O modo dá as mesmas saídas do modelo inteiro e cabe na faixa do iPhone. A decisão está na [ADR 0013](../adr/0013-c07-fora-do-nucleo.md), e o que muda no catálogo e na escolha, na [RFC-0005](../rfcs/0005-fora-do-nucleo.md). Medido em 2026-12-01 nesta máquina ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Rótulos como na [metodologia](../METHODOLOGY.md#rotulos).

## 1. Como funciona

- **O motor** ([`encoder.js`](../../packages/engine/src/webgpu/encoder.js), opções `layerSource` e `layerSlots`) guarda na GPU uma janela de camadas, em vez de todas. Cada vaga tem as quatro matrizes de uma camada (e as escalas das de 8 bits), alinhadas a 256 B. A cabeça, as normas e a arena ficam como antes.
- **A cada passada**, antes de cada camada rodar, as matrizes dela são lidas do arquivo guardado e escritas na vaga. Depois os passos daquela camada vão numa submissão própria. A fila da GPU mantém a ordem: uma vaga só é reescrita depois do trabalho que a leu. Enquanto a GPU calcula uma camada, o worker já lê a seguinte do arquivo.
- **Os bytes vêm do OPFS** ([A-02](armazenamento-local.md)), pelo mesmo leitor da tabela de embeddings fora da GPU ([C-03](laya-no-navegador.md)), com *sync access handles* no worker. Na carga, os pesos inteiros passam pela conferência bloco a bloco, como sempre. As leituras das passadas não são conferidas de novo; o arquivo é o mesmo que foi conferido, no armazenamento da própria origem.
- **Uma cópia antiga no Cache Storage** (de antes do OPFS) migra para o OPFS na primeira carga, conferida bloco a bloco, sem rede ([`opfs-store.js`](../../packages/core/src/opfs-store.js), `migrate`). Ela é precisa porque o Cache Storage não lê em qualquer posição. Sem ela, a primeira medida na RTX falhou: o perfil tinha o modelo de antes do OPFS.
- **A escolha** ([`catalog.js`](../../packages/core/src/catalog.js), `fitOf`): com `"capability"`, um modelo que não cabe inteiro na faixa (C-08) e cabe com uma vaga roda fora do núcleo. `"auto"` e `"speed"` nunca.

**O que a GPU guarda** (calculado por [`residency()`](../../packages/engine/src/residency.js), com `layer` e `layers`; conferido no Dawn e no navegador):

| Modelo | Uma camada | Inteiro, a 512 tokens (tabela fora da GPU) | Fora do núcleo, uma vaga |
|---|---|---|---|
| Laya em inglês (28 camadas) | 24,5 MB | 769,4 MB | **107,6 MB** |
| Laya multilíngue (22 camadas) | 10,0 MB | 269,5 MB | 59,0 MB |
| TS-Ettin-17M (7 camadas) | 1,1 MB | 28,0 MB | 21,3 MB |

## 2. As saídas são as mesmas

**No Dawn** **[MEDIDO]** ([`stream.webgpu.js`](../../packages/engine/test/stream.webgpu.js)): o TS-Ettin-17M (`q8f16`, com matrizes de 8 bits e escalas) e os dois Laya, com janelas de 1 e 2 vagas. As saídas ficaram **idênticas, bit a bit**, às do modelo inteiro. Os bytes de GPU são os de `residency()`, e cada camada é lida uma vez por sequência. A CI roda o TS-Ettin.

**No navegador** **[MEDIDO]**: a paridade fora do núcleo é a mesma do modelo inteiro, 80/80, com o mesmo Δp máximo, em cada aparelho da seção 3.

## 3. Latência e memória

O Laya em inglês, as 34 respostas e 50 decisões quentes do corpus em inglês. Inteiro, com a faixa do aparelho; fora do núcleo, com a faixa forçada a 400 MiB (`?band=400`, a do iPhone):

| Onde | Inteiro: p50 / pico de GPU | Fora do núcleo: p50 / pico de GPU | p50 fora ÷ inteiro | Paridade | Resultados |
|---|---|---|---|---|---|
| Canary 160, Intel UHD | 750 ms / 769,4 MB | **1.110 ms / 107,6 MB** | 1,5× | 80/80, Δp ≤ 2,7e-6 nos dois | [inteiro](../../bench/results/2026-12-01-c07-inteiro-canary-intel.json), [fora](../../bench/results/2026-12-01-c07-fora-do-nucleo-canary-intel.json) |
| Chrome 158 estável, RTX 4070 | 77 ms / 769,4 MB | **802 ms / 107,6 MB** | 10,4× | 80/80, Δp ≤ 2,4e-6 nos dois | [inteiro](../../bench/results/2026-12-01-c07-inteiro-stable-rtx4070.json), [fora](../../bench/results/2026-12-01-c07-fora-do-nucleo-stable-rtx4070.json) |
| Chromium 160, emulador Android | 85 ms / 769,4 MB | **32,8 s / 107,6 MB** | ~385× | 80/80, Δp ≤ 4,2e-6 nos dois | [inteiro](../../bench/results/2026-12-01-c07-inteiro-emulador-chromium160.json), [fora](../../bench/results/2026-12-01-c07-fora-do-nucleo-emulador-chromium160.json) |

- **A leitura custa a mesma coisa em qualquer GPU; o cálculo, não.** Uma decisão em inglês faz em média 2,35 perguntas, e cada pergunta é uma sequência que lê as 28 camadas: ~1,6 GB por decisão. Na Intel UHD, o cálculo é lento (750 ms), e a leitura quase some atrás dele. Na RTX, o cálculo leva 77 ms, e a leitura (~2,2 GB/s) domina **[HIPÓTESE: a vazão sai da diferença das medianas e da média de perguntas]**.
- **O emulador lê o seu disco a ~50 MB/s** (os ~1,6 GB por decisão em 32,8 s). Ali, a leitura domina tudo. Um celular de verdade lê a sua memória *flash* muito mais rápido. O número do emulador mostra só que o modo funciona lá **[HIPÓTESE sobre os celulares: não medido]**. Fora do núcleo, ele fez 10 decisões quentes; inteiro, 50.
- **O alvo do prompt** era p50 até 10× o do modelo inteiro **[ALVO]**. Na Intel UHD, ficou em 1,5×; na RTX, em 10,4×. Pela regra máxima, a latência é medida, não portão ([ADR 0011](../adr/0011-regra-maxima-laya-e-lfm3.md)): o critério da ADR 0013 é a correção.

## 4. Sob o perfil do iPhone emulado

No Canary (Intel UHD), com o harness emulando a identidade do iPhone (`profile=iphone`: o *user agent* do Safari do iPhone, sem `deviceMemory`, com tela de toque). **Nada foi forçado** **[MEDIDO]**:
- a regra `ios` da biblioteca deu a faixa de 400 MiB;
- `"capability"` em inglês escolheu sozinho o Laya em inglês, fora do núcleo, com sequências até 5.830 tokens;
- pico de GPU de 107,6 MB, dentro dos 1,74 GB do perfil;
- paridade 80/80, Δp ≤ 2,7e-6;
- p50 quente de 1,17 s.

Resultado: [`…-c07-fora-do-nucleo-perfil-iphone-canary`](../../bench/results/2026-12-01-c07-fora-do-nucleo-perfil-iphone-canary.json). Antes da `C-07`, o mesmo perfil escolhia o Laya multilíngue ([C-08](faixa-do-aparelho.md)).

## 5. O que fica para depois

- **O iPhone de verdade:** a latência, e se a leitura do OPFS lá acompanha. O Mac mini e os aparelhos não são usados agora.
- **Decisões em lote:** ler cada camada uma vez para todas as perguntas da decisão. Dividiria a leitura por 2,35 no corpus em inglês.
- **Pesos de 8 bits** fora do núcleo (metade da leitura), com a `A-07`.
