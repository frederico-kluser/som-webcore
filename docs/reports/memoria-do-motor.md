# Memória do motor: carga sem dupla residência e sessão sem vazamento (`K-03`, `K-04`)

Atividades `K-03` e `K-04` do [roadmap](../../ROADMAP.md#m1), sobre o motor da [K-02](motor-de-decisao.md) ([ADR 0008](../adr/0008-k-02-motor-de-decisao.md)). Modelo `TS-Ettin-17M`, artefato padrão `q8f16` (21.789.172 B, manifesto com SHA-256 por bloco de 4 MiB). Medido em 2026-11-30, nesta máquina ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Rótulos como na [metodologia](../METHODOLOGY.md#rotulos).

## 1. O que o motor faz

- **Carga** (`src/blocks.js`, `src/integrity.js`, `src/webgpu/encoder.js`): o arquivo entra num único bloco de 4 MiB reaproveitado — por um leitor BYOB quando a fonte é um `fetch().body`, de modo que o navegador escreve direto no bloco e nenhum pedaço vira lixo —; cada bloco é conferido por SHA-256 contra o manifesto **antes** de chegar à GPU; cada pedaço de tensor vai do bloco para o seu buffer em escritas de até 1 MiB, com espera pela fila a cada 64 MiB. Um bloco que não confere aborta a carga e libera todos os buffers.
- **Sessão** (`src/webgpu/encoder.js`): plano estático — pipelines e bind groups feitos uma vez; por sequência, uma escrita de uniform, os IDs, as posições e um command buffer, com no máximo dois em voo; volta só `K × H` floats; `destroy()` destrói todo buffer; estatísticas internas (`stats`: bytes vivos, buffers e bind groups criados) para os testes.
- O ciclo de vida à moda do Chrome — um modelo por página, partilhado pelas sessões, descarregado na última sessão, por ociosidade e em `pagehide` — é do `@som-web/core` ([RFC-0001, §2.3](../rfcs/0001-decision-contract.md)); a `K-05` o liga a este motor.

## 2. Carga (`K-03`)

| Ambiente | Cargas | Tempo por carga | Pico do JS acima da base | GPU viva depois de `destroy()` | Falhas | Dados |
|---|---:|---:|---:|---:|---|---|
| Node 22, Dawn sobre D3D12 (RTX 4070), arquivo por `FileHandle.read` | 10 | 123–143 ms | **9,23 MiB** (heap V8 + `ArrayBuffer`) | 0 B nas 10 | nenhuma | `bench/results/2026-11-30-k03-k04-memoria-dawn-d3d12-rtx4070.json` |
| Chrome Canary 160 (D3D12, Intel UHD), perfil do iPhone emulado, `fetch().body` | 30 (10 × 3 páginas na mesma aba) | 54–132 ms | **≤ 9,69 MiB** (`usedJSHeapSize`, memória precisa) | 0 B nas 30 | nenhuma | `bench/results/2026-11-30-k03-k04-chrome-canary-d3d12-iphone-emulado-pagina-{1,2,3}.json` |
| Chromium 160 no emulador Android (Vulkan pela RTX 4070), perfil do iPhone emulado | 30 (10 × 3 páginas) | 499–872 ms | **≤ 9,36 MiB** | 0 B nas 30 | nenhuma | `bench/results/2026-11-30-k03-k04-emulador-chromium160-vulkan-iphone-emulado-pagina-{1,2,3}.json` |

Todos **[MEDIDO]**. O orçamento da `K-03` é de 2 blocos + 16 MiB = **24 MiB** **[ALVO]**: cumpre nos três. No Node, depois de 10 cargas a memória assentada (duas coletas) ficou a **−0,27 MiB** do início: nada retido.

**A primeira medição falhou, e o relatório fica com ela.** Com a primeira versão do carregador, o Node mediu 34,4 MiB de pico e **12,7 MiB retidos** depois de 10 cargas **[MEDIDO]**. Duas causas, ambas corrigidas: os pedaços do stream eram objetos novos a cada leitura (lixo que se acumula até a coleta), e o `device.lost.then(...)` de cada encoder o mantinha vivo junto com o escopo do carregador (o bloco de trabalho de 1 MiB e os tensores da cabeça, ~1,27 MiB por carga). Hoje: leitura num bloco só, alocador num escopo próprio e a perda do dispositivo vigiada uma vez por dispositivo.

**Integridade** **[MEDIDO: testes]**: um byte trocado no fim do arquivo aborta a carga com `IntegrityError` e deixa 0 B de GPU vivos; um arquivo curto ou com bytes a mais também (`test/integrity.test.js`, `test/encoder.webgpu.js`). **Tensores idênticos bit a bit**: os buffers de pesos, lidos de volta da GPU, são iguais aos bytes do arquivo nas três variantes de peso (`test/encoder.webgpu.js`, modelo aleatório pequeno).

## 3. Sessão (`K-04`)

| Ambiente | Decisões | Memória assentada | Bytes de GPU | Buffers / bind groups criados depois do aquecimento | GPU viva depois de `destroy()` | Dados |
|---|---:|---:|---:|---:|---:|---|
| Node 22, Dawn D3D12 (RTX 4070) | 1.000 | **±0,061 MiB** (heap V8 + `ArrayBuffer`) | 28.006.544 B, constantes | 17 → 17 / 64 → 64 | 0 B | `…-memoria-dawn-d3d12-rtx4070.json` |
| Chrome Canary 160, perfil do iPhone | 3 páginas × 5 ciclos × 1.000 | **≤ 0,044 MiB** (`usedJSHeapSize` depois de `gc()`) | constantes | 0 / 0 em todos os ciclos | 0 B nos 15 ciclos | `…-chrome-canary-d3d12-iphone-emulado-pagina-*.json` |
| Chromium 160 no emulador Android, perfil do iPhone | 3 páginas × 5 ciclos × 1.000 | **≤ 0,10 MiB** | constantes | 0 / 0 | 0 B nos 15 ciclos | `…-emulador-chromium160-vulkan-iphone-emulado-pagina-*.json` |

Todos **[MEDIDO]**. Critério da `K-04`: 1.000 decisões com heap em ±1 MiB e bytes de GPU constantes, zero `GPUBuffer` e bind group por decisão, zero bytes vivos depois de `destroy()` — **cumpre** nos três. Cada ciclo é carga → 1.000 decisões do corpus do marco T, pelo caminho inteiro (tokenizador, encoder, cabeça) → `destroy()`; as 3 páginas são navegações na mesma aba, no mesmo processo de renderização. O tempo por decisão no navegador (~16 ms na Intel UHD e ~17 ms no emulador, uma pergunta por decisão, com a volta do `mapAsync`) é **indicativo**; a latência é da `P-11` e da `P-14`.

## 4. O perfil do iPhone emulado

Como a [ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md) definiu (decisão 4): dispositivo pedido sem recurso opcional (o iPhone não tem `subgroups`) e com os limites padrão da WebGPU — todos dentro dos do adaptador do iPhone **[MEDIDO: `bench/results/2026-11-23-iphone-2011-sonda.json`]** —, e um livro-caixa sobre `createBuffer`/`destroy` com o teto de **1.664 MiB** de GPU que a `C-01` mediu: passar dele reprova a execução, como o iPhone mataria a aba. Pico do livro-caixa: **33,6 MB** (dois carregamentos sobrepostos no fim de um ciclo, nunca mais que isso); nenhuma reprovação, nenhum `device.lost`.

## 5. O que não se mediu

- **iPhone real: não medido** (ADR 0007). Os critérios “10 cargas seguidas na mesma aba do iPhone” e “5 ciclos e 3 páginas no mesmo processo do Safari” ficam **cumpridos no perfil emulado** e **não medidos em aparelho**, como pendência externa.
- O `ArrayBuffer` não aparece no `usedJSHeapSize` do Chrome; no navegador, o pico da carga é o do heap do V8. O Node mede os dois e dá o mesmo resultado (9,23 MiB).
- Picos do processo de GPU (o *staging* do `writeBuffer`, que no Safari fica fora da conta da aba) não são visíveis daqui.
