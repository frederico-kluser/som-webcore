# O `DecisionModel` sobre o motor (`K-05`)

Atividade `K-05` do [roadmap](../../ROADMAP.md#m1): a superfície da Decisions API, com o comportamento do Chrome ([RFC-0001](../rfcs/0001-decision-contract.md)), sobre o motor de decisão ([K-02](motor-de-decisao.md), [K-03 e K-04](memoria-do-motor.md)). Medido em 2026-11-30, nesta máquina ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Rótulos como na [metodologia](../METHODOLOGY.md#rotulos).

## 1. O que foi feito

| Peça | Onde | O que faz |
|---|---|---|
| backend do motor | [`packages/core/src/engine-backend.js`](../../packages/core/src/engine-backend.js) | o `DecisionBackend` da RFC-0001 (§2.6): `availability()` em quatro estados, carga com progresso para o `monitor`, um host por página |
| anfitrião do motor | [`packages/core/src/engine-host.js`](../../packages/core/src/engine-host.js) | um dispositivo de GPU e no máximo um modelo por faixa; compila as perguntas no `create()` (dados simples, que a sessão guarda e que sobrevivem a uma descarga por ociosidade) e decide |
| worker | [`packages/core/src/worker.js`](../../packages/core/src/worker.js) | o anfitrião atrás de mensagens, num *module worker*, onde o navegador expõe WebGPU a workers; recebe os módulos por URL (*import maps* não valem em workers); sem WebGPU no worker, o motor roda na página |
| catálogo de execução | [`packages/core/src/catalog.js`](../../packages/core/src/catalog.js), [`scripts/runtime-catalog.mjs`](../../scripts/runtime-catalog.mjs) | URL, tamanho e SHA-256 de cada arquivo, licença e idiomas; `preference` escolhe a faixa dentro da política de licenças e do orçamento de download (RFC-0001 §2.4) |
| armazenamento local | [`packages/core/src/store.js`](../../packages/core/src/store.js) | Cache Storage: o download vai direto para o disco, com progresso; os arquivos pequenos são conferidos por SHA-256 ao serem lidos e os pesos bloco a bloco contra o manifesto (K-03); arquivo que não confere é descartado. OPFS, retomada e quota ficam para a `A-02` |

O `DecisionModel` exportado continua sendo **o nativo quando existe** (`getNativeDecisionModel`, teste `native.test.js`); só sem ele entra o da biblioteca.

## 2. A mesma API, o mesmo comportamento

A página de conformidade (`bench/spike-mobile/surface.html`), **sem alteração**, sobre a biblioteca inteira (`?engine=core-som`: o `@som-web/core` sobre o motor, com o catálogo local), comparada pelo `compare_surface.py` com a captura nativa do Chrome Canary 160 **[MEDIDO]**:

| Navegador | Validação | Sessão com gesto | Dados |
|---|---|---|---|
| Chrome Canary 160.0.8174.2, Windows (D3D12, Intel UHD), perfil novo, sem a flag da API | 72 comparados, **0 diferenças** | `create()`, `decide()`, entrada vazia, sinal abortado, `destroy()` e `decide()` depois de `destroy()` iguais à sessão nativa; mesma ordem e mesmos tipos de membros; `monitor` de 0 a 1 | [`2026-11-30-surface-acer-core-som-canary-160.json`](../../bench/results/2026-11-30-surface-acer-core-som-canary-160.json) |
| Chromium 160.0.8195.0 no emulador Android (Vulkan pela RTX 4070) | 72 comparados, **0 diferenças** | igual à nativa | [`2026-11-30-surface-emulador-chromium160-core-som.json`](../../bench/results/2026-11-30-surface-emulador-chromium160-core-som.json) |

No Android, o Chrome responde sempre `"unavailable"` à Decisions API nativa **[REPORTADO: a especificação, §5]**; a biblioteca dá ao mesmo código o `DecisionModel` que o celular não tem.

## 3. A página de teste do marco T, sobre a biblioteca

A página de teste (`index.html?engine=core-som`), sem mudar nenhuma chamada, nas 66 perguntas do corpus do marco T, com o modelo já no armazenamento local (`availability()` → `"available"`, `create()` sem gesto, como no Chrome depois do download) **[MEDIDO]**:

| Navegador | Onde o motor rodou | Primeiro `create()` | Latência quente (200 decisões) | Dados |
|---|---|---:|---|---|
| Chrome Canary 160, Windows, Intel UHD | **worker** | 113 ms | p50 15,1 ms · p95 59,1 ms · p99 80,9 ms | [`2026-11-30-acer-chrome-canary-core-som-q8f16.json`](../../bench/results/2026-11-30-acer-chrome-canary-core-som-q8f16.json) |
| Chromium 160 no emulador Android | **worker** | 681 ms | p50 16,1 ms · p95 37,7 ms · p99 47,9 ms | [`2026-11-30-emulador-chromium160-core-som-q8f16.json`](../../bench/results/2026-11-30-emulador-chromium160-core-som-q8f16.json) |

A latência é **indicativa**: GPUs de computador (o emulador usa a RTX 4070) e uma decisão de até três perguntas por vez; a medida que conta para o `G1` é a da `P-14`, contra o baseline. A primeira versão desta página mostrou p95 de 214 ms no Chrome: os itens de 320 a 520 tokens pesavam na atenção, o que levou à reescrita dos kernels registrada no [relatório da K-02, seção 4](motor-de-decisao.md#4-os-kernels-o-perfil-por-kernel-e-o-que-mudou).

## 4. Memória: um modelo para todas as sessões

O fluxo inteiro em Node, com o Dawn e um livro-caixa sobre os buffers de GPU do dispositivo que a biblioteca cria (`packages/core/test/library.webgpu.js`, artefato `q8f16` servido por uma rede falsa a partir do cache local) **[MEDIDO]**:

- **50 `create()` do mesmo esquema: 28.006.544 B de GPU vivos — os mesmos de depois do primeiro.** A memória não cresce com o número de sessões.
- 120 decisões pelo `DecisionModel`, uma pergunta do corpus dourado por sessão (`create()` → `decide()` → `destroy()`): máx. |Δp| de **5,2e-3** contra o oráculo (orçamento do artefato padrão: 0,03), e os bytes de GPU continuaram os mesmos.
- Depois do último `destroy()`: **0 B** de GPU vivos; um `create()` seguinte carrega o modelo de novo.

## 5. Um defeito que a integridade pegou

Na primeira execução no Chrome, o `create()` falhou com `IntegrityError`: o bloco 0 dos pesos tinha 105 bytes. O marcador de “modelo completo” do armazenamento usava um fragmento na URL (`…safetensors#complete-…`), e o Cache Storage **ignora o fragmento** ao comparar URLs: o marcador sobrescreveu os pesos. A conferência por SHA-256 recusou os dados antes de qualquer byte chegar à GPU. O marcador passou a ser um parâmetro de consulta.

## 6. O que fica para depois

- OPFS, download retomável por `Range`, quota e a remoção pelo Safari depois de 7 dias sem interação: `A-02`.
- Fila, cancelamento durante a decisão e recuperação de `device.lost` com recarga do cache: `A-01` e `A-04`.
- A superfície exposta a workers da própria aplicação (o Chrome a tem atrás de outra flag): sem captura nossa, fica como na especificação.
- iPhone real: não medido (ADR 0007).
