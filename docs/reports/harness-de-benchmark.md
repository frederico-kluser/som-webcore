# Harness de benchmark (`P-11`)

Atividade `P-11` do [roadmap](../../ROADMAP.md#m1): um protocolo, uma página de medição e um esquema de relatório para qualquer motor atrás da Decisions API, com memória e travas. Medido entre 2026-11-30 e 2026-12-01, nesta máquina ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Rótulos como na [metodologia](../METHODOLOGY.md#rotulos). Como rodar: [`bench/harness/README.md`](../../bench/harness/README.md).

## 1. O que foi feito

| Peça | Onde | O que faz |
|---|---|---|
| página de medição | [`bench/harness/`](../../bench/harness/) | só a Decisions API; arranque frio, primeira passada, latência quente (N = 200), pior frame e tarefas longas, bytes da página **e do worker do motor**, memória, sessões seguidas até a primeira falha (com limite de tempo por sessão: um travamento vira falha, com a etapa em que parou) e páginas seguidas na mesma aba |
| esquema e validação | [`bench/schema/report.schema.json`](../../bench/schema/report.schema.json), [`convert.mjs`](../../bench/schema/convert.mjs), [`scripts/validate-reports.mjs`](../../scripts/validate-reports.mjs) | `npm run validate:reports` (também na CI) confere os relatórios do harness e, pelo conversor, os 128 da página de teste do marco T |
| perfil do iPhone emulado | [`bench/harness/profiles/iphone.json`](../../bench/harness/profiles/iphone.json), feito por [`make-iphone.mjs`](../../bench/harness/profiles/make-iphone.mjs) a partir das medidas do laboratório | o dado versionado que a [ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md) pediu: recursos e limites do adaptador do iPhone, o pedido de dispositivo do motor (só os padrões) e o teto de GPU da aba (o menor das rampas: 1.664 MiB de 1.728, 1.728, 1.792 e 1.664); `?profile=iphone` no harness e no banco de memória da `K-03`/`K-04` (`engine-bench.js`) |
| executores | `run-desktop.mjs`, `run-android.mjs`, [`lab/run-lab-android.mjs`](../../bench/spike-mobile/lab/run-lab-android.mjs) | no Windows, memória de cada processo do navegador: *working set*, bytes privados e memória de GPU dedicada e compartilhada (contadores *GPU Process Memory*); no Android, PSS também depois do clique, o clique na aba certa (um perfil mantido restaura abas antigas) e a permissão de notificação concedida antes (a tela do primeiro uso cobria a página); o laboratório inteiro no emulador |
| laboratório | `lab/lab.js` (perfil `harness`), `lab/analyze.py` | a mesma página como etapa do laboratório; a análise conta os relatórios do harness nos critérios |
| diagnóstico da biblioteca | `packages/core` | fora da Decisions API: onde o motor roda, a faixa carregada, bytes de GPU vivos, o que o worker buscou, leituras retomadas do armazenamento; marcas *User Timing* em cada etapa da carga (`som:load:*`) |

## 2. Os critérios

| Critério | Resultado | Evidência |
|---|---|---|
| arranque frio | primeira visita (download de 22,35 MB com gesto) até a primeira decisão: **2,6 s** (Intel UHD e RTX 4070) e **3,2 a 3,4 s** (emulador); com o modelo guardado: **0,75 a 0,80 s** (Intel), **0,67 a 0,69 s** (RTX), **1,9 a 2,3 s** (emulador) — o primeiro `create()` leva 89 a 122 ms no computador | seção 3 **[MEDIDO]** |
| latência quente, N ≥ 200 | p50 / p95 / p99 de **15,3–16,2 / 58,8–60,0 / 78,4–82,2 ms** (Intel UHD) e **6,8–7,0 / 9,0–9,7 / 10,0–11,0 ms** (RTX 4070) | seção 3 **[MEDIDO]** |
| tamanho do bundle | **79,0 kB** de código na rede (brotli: biblioteca, motor, tokenizer e adaptador); primeira visita inteira **22,35 MB** | Resource Timing da página e do worker **[MEDIDO]** |
| pior frame | **4,4 a 12,2 ms** com a biblioteca no computador (o motor no worker; tela de 240 Hz) e 33,4 a 50,0 ms no emulador, nenhuma tarefa longa; com o ONNX Runtime Wasm na própria página, **2.033 ms** e 200 tarefas longas no emulador | seção 3 **[MEDIDO]** |
| memória | heap JS até **2,7 MB**; GPU do motor **28,0 MB** depois do `create()`, **33,6 MB** depois das decisões (a arena cresceu), **0** depois do `destroy()`; processo de GPU do Chrome com 140–159 MiB dedicados (RTX) ou 155–174 MiB compartilhados (Intel); PSS somado dos processos do Chromium no emulador de **473 a 490 MiB** (515 MiB na etapa do laboratório, 660 MiB com o ONNX Runtime Wasm) | seção 3 **[MEDIDO]** |
| sessões seguidas até a primeira falha | **20 de 20** em todas as execuções finais (`create()` → 5 decisões → `destroy()`, recarregando o modelo do armazenamento): 118–122 ms cada (RTX), 322–804 ms (Intel), ~0,72 s (emulador) | seção 3 **[MEDIDO]**; a seção 4 conta a falha que esta medida achou |
| CV do p50 ≤ 10% entre execuções | **cumpre** no computador: **1,0%** (RTX, 4 execuções), **1,9%** (Intel, as 5 depois da primeira de um perfil novo; com ela, 9,5% em 7). **Não cumpre no emulador** (21% nas 4 finais; de 11% a 26% em todas as séries do dia): a latência de lá não serve para comparar p50 (seção 5) | seção 3 **[MEDIDO]** |
| relatórios validam contra o esquema | todos os de `bench/results/` (os do harness e os convertidos) | `npm run validate:reports`, também na CI **[MEDIDO]** |
| roda pelo laboratório sem mudança | a página do harness, sem alteração, como etapas do perfil `harness` do laboratório, no emulador, com a biblioteca e com o ONNX Runtime Wasm; a análise do laboratório conta os dois | seção 3, sessão `2026-11-30-emulador-2130` **[MEDIDO]** |

## 3. Os números desta máquina

Chrome Canary 160 no Windows, perfil próprio, sem a flag da API; o motor no worker; 66 itens do corpus do marco T em rodízio; o servidor da bancada com brotli. Colunas: disponibilidade no início; navegação até a primeira decisão; primeiro `create()`; latência quente p50 / p95 / p99; pior frame · tarefas longas; sessões seguidas · tempo de cada uma; GPU do motor depois do `create()` → depois das decisões → no fim; heap JS máximo; código · primeira visita na rede; memória dos processos.

**Intel UHD (Xe, `gen-12lp`), D3D12** **[MEDIDO]**:

| Execução | Início | 1.ª decisão | 1.º `create()` | Quente | Frame | Sessões | GPU do motor | Heap | Rede | Processos |
|---|---|---|---|---|---|---|---|---|---|---|
| [`primeira-visita`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-primeira-visita.json) | downloadable | 2568 ms | 248 ms | 15,3 / 58,8 / 78,4 ms | 5,1 ms · 0 | 20/20 · 322 ms | 28,0 → 33,6 → 0,0 MB | 2,7 MB | 79,0 kB · 22,35 MB | GPU proc. privada 311 MiB, GPU compart. 155 MiB; renderer privada 375 MiB |
| [`1`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-1.json) | available | 1516 ms | 121 ms | 20,0 / 67,0 / 88,5 ms | 8,4 ms · 0 | 20/20 · 804 ms | 28,0 → 33,6 → 0,0 MB | 2,5 MB | 79,0 kB | GPU proc. privada 352 MiB, GPU compart. 174 MiB; renderer privada 242 MiB |
| [`2`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-2.json) | available | 802 ms | 121 ms | 15,3 / 59,6 / 80,5 ms | 6,6 ms · 0 | 20/20 · 436 ms | 28,0 → 33,6 → 0,0 MB | 2,5 MB | 79,0 kB | GPU proc. privada 338 MiB, GPU compart. 169 MiB; renderer privada 180 MiB |
| [`3`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-3.json) | available | 769 ms | 122 ms | 15,9 / 60,0 / 79,3 ms | 4,6 ms · 0 | 20/20 · 414 ms | 28,0 → 33,6 → 0,0 MB | 2,5 MB | 79,0 kB | GPU proc. privada 359 MiB, GPU compart. 170 MiB; renderer privada 262 MiB |
| [`4`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-4.json) | available | 794 ms | 122 ms | 15,9 / 59,7 / 82,2 ms | 4,5 ms · 0 | 20/20 · 340 ms | 28,0 → 33,6 → 0,0 MB | 2,5 MB | 79,0 kB | GPU proc. privada 345 MiB, GPU compart. 170 MiB; renderer privada 247 MiB |
| [`5`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-5.json) | available | 748 ms | 117 ms | 16,1 / 59,3 / 80,5 ms | 6,6 ms · 0 | 20/20 · 380 ms | 28,0 → 33,6 → 0,0 MB | 2,5 MB | 79,0 kB | GPU proc. privada 337 MiB, GPU compart. 170 MiB; renderer privada 226 MiB |
| [`6`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-6.json) | available | 771 ms | 119 ms | 15,5 / 58,8 / 79,1 ms | 12,2 ms · 0 | 20/20 · 405 ms | 28,0 → 33,6 → 0,0 MB | 2,5 MB | 79,0 kB | GPU proc. privada 357 MiB, GPU compart. 173 MiB; renderer privada 210 MiB |

A execução `1`, a primeira depois de o perfil ser criado, ficou 30% mais lenta e com sessões duas vezes mais lentas: o navegador ainda fazia o trabalho de fundo de um perfil novo. As cinco seguintes ficaram entre 15,3 e 16,2 ms (CV de 1,9%). Sob o perfil do iPhone emulado (`profile=iphone`), o pico de GPU do motor foi de 33,6 MB contra o teto de 1.664 MiB ([`…-perfil-iphone`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-perfil-iphone.json)).

**NVIDIA RTX 4070 Laptop (`lovelace`), D3D12** — o Chrome usa a GPU que o Windows dá ao executável; para o Canary, a preferência de GPU por aplicativo do Windows foi posta em “alto desempenho” durante estas medidas **[MEDIDO]**:

| Execução | Início | 1.ª decisão | 1.º `create()` | Quente | Frame | Sessões | GPU do motor | Heap | Rede | Processos |
|---|---|---|---|---|---|---|---|---|---|---|
| [`primeira-visita`](../../bench/results/2026-11-30-harness-chrome-canary-rtx4070-core-som-primeira-visita.json) | downloadable | 2652 ms | 226 ms | 6,9 / 9,3 / 10,5 ms | 4,4 ms · 0 | 20/20 · 120 ms | 28,0 → 33,6 → 0,0 MB | 2,2 MB | 79,0 kB · 22,35 MB | GPU proc. privada 629 MiB, dedic. 142 MiB, compart. 90 MiB; renderer privada 361 MiB |
| [`1`](../../bench/results/2026-11-30-harness-chrome-canary-rtx4070-core-som-1.json) | available | 1236 ms | 92 ms | 7,0 / 9,0 / 10,1 ms | 4,7 ms · 0 | 20/20 · 120 ms | 28,0 → 33,6 → 0,0 MB | 2,5 MB | 79,0 kB | GPU proc. privada 700 MiB, dedic. 159 MiB, compart. 90 MiB; renderer privada 318 MiB |
| [`2`](../../bench/results/2026-11-30-harness-chrome-canary-rtx4070-core-som-2.json) | available | 672 ms | 89 ms | 6,9 / 9,1 / 10,0 ms | 7,0 ms · 0 | 20/20 · 118 ms | 28,0 → 33,6 → 0,0 MB | 2,5 MB | 79,0 kB | GPU proc. privada 634 MiB, dedic. 140 MiB, compart. 89 MiB; renderer privada 271 MiB |
| [`3`](../../bench/results/2026-11-30-harness-chrome-canary-rtx4070-core-som-3.json) | available | 692 ms | 99 ms | 6,8 / 9,7 / 11,0 ms | 5,8 ms · 0 | 20/20 · 119 ms | 28,0 → 33,6 → 0,0 MB | 2,5 MB | 79,0 kB | GPU proc. privada 609 MiB, dedic. 146 MiB, compart. 90 MiB; renderer privada 215 MiB |

**Chromium 160 no emulador Android (Vulkan pela RTX 4070)** **[MEDIDO]**:

| Execução | Início | 1.ª decisão | 1.º `create()` | Quente | Frame | Sessões | GPU do motor | Heap | Rede | Processos |
|---|---|---|---|---|---|---|---|---|---|---|
| [`primeira-visita`](../../bench/results/2026-11-30-harness-emulador-chromium160-core-som-primeira-visita.json) | downloadable | 3389 ms | 1755 ms | 33,6 / 54,9 / 64,7 ms | 50,0 ms · 0 | 20/20 · 719 ms | 28,0 → 33,6 → 0,0 MB | 2,5 MB | 79,0 kB · 22,35 MB | PSS do Chromium 484 MiB |
| [`1`](../../bench/results/2026-11-30-harness-emulador-chromium160-core-som-1.json) | available | 2020 ms | 807 ms | 18,5 / 46,9 / 50,8 ms | 33,4 ms · 0 | 20/20 · 748 ms | 28,0 → 33,6 → 0,0 MB | 2,5 MB | 79,0 kB | PSS 478 MiB |
| [`2`](../../bench/results/2026-11-30-harness-emulador-chromium160-core-som-2.json) | available | 1999 ms | 660 ms | 28,4 / 48,6 / 53,1 ms | 33,4 ms · 0 | 20/20 · 700 ms | 28,0 → 33,6 → 0,0 MB | 2,4 MB | 79,0 kB | PSS 490 MiB |
| [`3`](../../bench/results/2026-11-30-harness-emulador-chromium160-core-som-3.json) | available | 2266 ms | 602 ms | 23,1 / 46,9 / 49,4 ms | 33,4 ms · 0 | 20/20 · 664 ms | 28,0 → 33,6 → 0,0 MB | 2,4 MB | 79,0 kB | PSS 473 MiB |
| [`4`](../../bench/results/2026-11-30-harness-emulador-chromium160-core-som-4.json) | available | 1905 ms | 667 ms | 16,0 / 38,0 / 46,5 ms | 33,4 ms · 0 | 20/20 · 656 ms | 28,0 → 33,6 → 0,0 MB | 2,4 MB | 79,0 kB | PSS 473 MiB |

O p50 das quatro execuções com o perfil mantido vai de 16,0 a 28,4 ms (CV de 21%); o p95, de 38,0 a 48,6 ms. O pior frame de 33,4 ms são dois frames de 60 Hz do emulador.

**Laboratório de aparelho no emulador** (sessão `2026-11-30-emulador-2130`, perfil `harness`, dados do navegador limpos antes, o gesto dado pelo executor) **[MEDIDO]** — a página do harness sem nenhuma alteração, como etapa do laboratório, com os livros-caixa e os marcadores do `lab/hook.js`; [relatório da sessão](../../bench/results/2026-11-30-emulador-2130-relatorio.md), feito pelo `analyze.py`:

| Etapa | Contra a referência | Primeira visita | Quente p50 / p95 / p99 | Pior frame · tarefas longas | Sessões | PSS máx. na etapa |
|---|---|---|---|---|---|---|
| [`harness-core-som`](../../bench/results/2026-11-30-emulador-2130-harness-core-som.json) | Δp 5,2e-3, top-1 155/156 — cumpre a tolerância de 8 bits | 22,35 MB | 42,4 / 52,6 / 65,2 ms | 50,0 ms · 0 | 20/20 | 515 MiB |
| [`harness-ort-wasm-q8emb32-f16-17m`](../../bench/results/2026-11-30-emulador-2130-harness-ort-wasm-q8emb32-f16-17m.json) | Δp 8,9e-3, top-1 155/156 — cumpre | 26,35 MB | 140,7 / 1.108,2 / 1.834,8 ms | 2.033 ms · 200 | 20/20 | 660 MiB |

O PSS por etapa vem de [`…-2130-android.json`](../../bench/results/2026-11-30-emulador-2130-android.json).

## 4. Uma falha que o harness achou: a leitura do armazenamento que parava

No emulador, na primeira visita, a segunda das sessões seguidas não terminava: o `create()` esperava para sempre. Com a etapa de cada sessão no relatório e as marcas *User Timing* da carga, o lugar apareceu: na terceira leitura dos pesos guardados, o fluxo do Cache Storage entregou 6 MiB e parou — a leitura seguinte, em modo BYOB, nunca voltou. O dispositivo de GPU estava são (fila, escopos de erro e `mapAsync` respondiam pelo protocolo de depuração), e uma leitura nova da mesma entrada, aberta naquele momento, ia até o fim.

| Configuração (primeira visita no emulador) | Resultado | Arquivo |
|---|---|---|
| leitura BYOB do corpo guardado (o motor como estava) | sessão 2 parada em `create()`, 3 de 3 vezes; também com o cache de shaders da GPU quente | [`…-download-cache-gpu-quente`](../../bench/results/2026-11-30-harness-emulador-chromium160-core-som-download-cache-gpu-quente.json), [`…-experimento-byob`](../../bench/results/2026-11-30-harness-emulador-experimento-byob.json) |
| leitura comum (não BYOB), com a retomada | 20 de 20, **0** paradas, 2 de 2 vezes | [`…-experimento-sem-cancelar`](../../bench/results/2026-11-30-harness-emulador-experimento-sem-cancelar.json), [`…-primeira-visita`](../../bench/results/2026-11-30-harness-emulador-chromium160-core-som-primeira-visita.json) |
| o modelo já guardado antes da página (BYOB) | 20 de 20 | [`…-diag`](../../bench/results/2026-11-30-harness-emulador-chromium160-core-som-diag.json) |

O gatilho medido é a leitura BYOB de um corpo do Cache Storage num contexto que acabou de gravar a entrada, no Chromium 160 para Android **[MEDIDO]**; no Chrome do Windows a primeira visita passou antes e depois da correção (o arquivo de antes foi regravado pela execução final); a causa dentro do navegador não foi isolada **[HIPÓTESE: a ligação entre o leitor BYOB e o *data pipe* do blob]**. A correção, na biblioteca ([`store.js`](../../packages/core/src/store.js)): os arquivos guardados são lidos com um leitor comum, por `resumableBody`, que, se nenhum byte chegar em 10 s, abre a entrada de novo e continua do mesmo byte (até 3 vezes; depois, `TimeoutError` — nunca uma espera sem fim); o corpo que `has()` não lê é cancelado na hora. Cinco testes cobrem a retomada ([`store.test.js`](../../packages/core/test/store.test.js)); um deles achou um erro de ordem na primeira versão. Relatar ao Chromium fica com o dono (falar fora do repositório, [ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)).

## 5. O que o protocolo fixa

- **Uma decisão por tarefa.** O laço volta ao laço de eventos entre duas decisões (`scheduler.yield()`), como uma aplicação que decide em resposta a eventos. Sem isso, um motor cujo `decide()` termina em microtarefas (o ONNX Runtime Wasm na página) rodava o laço inteiro como uma tarefa só, nenhum frame era desenhado e o pior frame saía 0.
- **O pior frame** é o maior intervalo sem *callback* de `requestAnimationFrame` enquanto decide — do início ao primeiro frame, entre frames e do último ao fim; as tarefas longas pendentes são lidas antes de o observador ser desligado.
- **Perfil já usado.** Os números quentes saem de um perfil que já fez a primeira visita; a primeira execução depois de criar o perfil aparece no relatório e fica fora do CV (Intel: 20,0 ms contra 15,3–16,2 ms das cinco seguintes).
- **O emulador não compara p50.** No emulador, a latência por decisão vai de 5 a mais de 50 ms e o p50 varia de 16 a 42 ms entre execuções, com e sem o laço de frames (CV de 11% a 26% nas séries do dia), enquanto o mesmo motor na mesma RTX 4070, pelo Chrome do Windows, varia 1% — a variação é do caminho de GPU virtualizado **[HIPÓTESE forte]**. No emulador valem o funcionamento, as travas, os bytes, a memória e a ordem de grandeza (a biblioteca e o ONNX Runtime Wasm, no mesmo protocolo, ficam a 3 e 21 vezes de distância no p50 e no p95 do laboratório); latência só com muitas execuções e mediana.
- **Gesto.** Com o modelo a baixar, a página posta um relatório parcial e espera o clique em `#go`; os executores clicam pelo protocolo de depuração, e no laboratório o dono toca.

## 6. O que fica para depois

- O baseline do ONNX Runtime Web neste protocolo e a comparação: `P-12` e `P-14`.
- iPhone real e Android com GPU de celular: **não medidos** ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)); o perfil emulado vale como teto, não como medida.
- A preferência de GPU do Canary no Windows volta ao padrão quando as medidas da `P-14` terminarem.
