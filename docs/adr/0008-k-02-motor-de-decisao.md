# ADR 0008 — K-02: o motor de decisão é um executor de plano estático, derivado do fork

- **Data:** 2026-11-30
- **Estado:** aceita
- **Atividade:** `K-02` do [roadmap](../../ROADMAP.md#m1) — o fork enxuto e o formato de pesos.
- **Decidido por delegação do dono** ([ADR 0007](0007-ambiente-de-teste-no-acer.md), decisão 6).
- **Substitui em parte:** a [ADR 0006](0006-k-01-base-do-fork.md), decisões 2 (o que fica) e 5 (acompanhar o upstream), e a alternativa que ela recusou (“reescrever os kernels já na K-02”). A própria ADR 0006 previa este caso: “se a K-02 mostrar que o formato de pesos ou a memória não cabem no fork”, nova ADR.
- **Evidência:** [relatório da K-02](../reports/motor-de-decisao.md); o código do upstream lido em `bench/spike-mobile/node_modules/@johnhenry/*/src/` (versões da [K-01](../reports/base-do-fork.md#4-o-estado-do-upstream)).

## Contexto

A `K-02` pede pesos em FP16 com aritmética em f32, embeddings em 8 bits, nenhum recurso opcional da WebGPU (§6.2, decisões 2 e 10). A `K-04` pede nenhum `GPUBuffer` nem bind group por decisão, readback só de `K × H`, uma passada por command buffer e pool limitado à arena; a `C-03`, a máscara de janela calculada no kernel. O código do `@johnhenry` não chega lá sem ser reescrito por dentro **[MEDIDO: leitura do código]**:

- o `Runtime` aloca um tensor por operação, de um pool por classe de tamanho (`backend-webgpu/src/runtime.ts:167–184`), e guarda bind groups num cache de 4.096 entradas indexado pela identidade dos buffers (`runtime.ts:311–320`): o número de buffers e de bind groups depende das formas vistas, não de um plano;
- pesos guardados em f16 exigem `enable f16` — o recurso opcional `shader-f16` — em todo kernel que os lê (`kernels.ts`, `needsF16`), e o caminho `f16` grava as ativações em f16, o que a bancada mediu fora da tolerância (1,5e-3 a 1,7e-3, [K-01, trava 5](../reports/base-do-fork.md#3-auditoria-de-memória)); no caminho quantizado, as escalas em f16 também exigem `enable f16`;
- as máscaras de atenção são densas, `[B, 1, L, L]`, montadas no host a cada passada (`modernbert/src/index.ts:240–259`).

## Decisão

1. **Executor de plano estático** para o encoder ModernBERT de decisão (`packages/engine/src/webgpu/encoder.js`): pipelines e bind groups feitos uma vez; uma arena que só cresce quando chega uma sequência mais longa do que qualquer anterior (em potências de dois, até o limite do modelo); por sequência, uma escrita de uniform, os IDs e as posições, e **um** command buffer; volta só `K × H` floats, já com a norma final aplicada na GPU.
2. **Kernels escritos para o caminho de decisão**, só com WGSL core (`src/webgpu/kernels.js`): aritmética em f32; pesos em f32, em FP16 empacotado em `u32` (`unpack2x16float`) ou em 8 bits com escala FP16 por bloco de 32 (`extractBits`); atenção com softmax incremental e a janela calculada no kernel (sem máscara densa, qualquer comprimento); no máximo 256 invocações e 8 KiB de memória de *workgroup* — dentro dos limites padrão de qualquer adaptador.
3. **Formato de pesos:** safetensors como contêiner (padrão, com o cabeçalho na frente, lido em streaming), em três variantes geradas por `tools/convert/convert.py` a partir do `model.safetensors` fixado — `f32`, `f16` e `q8f16` (a padrão) —, com um manifesto de SHA-256 por bloco de 4 MiB para a `K-03`. O formato v1 continua sendo da `A-06` (RFC-0002).
4. **Carga em streaming:** o arquivo passa por um único bloco de trabalho de 1 MiB e vai direto ao buffer da GPU, no offset certo, com espera pela fila a cada 64 MiB; nunca fica inteiro na memória do JS.
5. **Cabeça e calibração no host**, em f64; **embeddings na GPU** em 8 bits na PoC (21,5 MB de pesos na GPU) — passá-los ao host ou ao OPFS é da `C-03`, para vocabulários grandes.
6. **Cadeia de oráculos:** PyTorch FP32 → a referência em CPU deste pacote (`src/cpu.js`, f64, sobre os mesmos pesos do artefato) → kernels WGSL. O `backend-cpu` do upstream sai da cadeia.
7. **Do upstream fica só o que foi copiado ou adaptado, com registro:** o polinômio de `erf`/GELU em WGSL, copiado, e o kernel de atenção, adaptado do `sdpaFastKernel` (MIT) — o perfil mostrou que a atenção escrita aqui primeiro custava 64 de 81 ms por passada de 512 tokens na Intel UHD, e a adaptação a levou para 9 ms ([relatório, seção 4](../reports/motor-de-decisao.md#4-os-kernels-o-perfil-por-kernel-e-o-que-mudou)). Os dois estão em [`packages/engine/ORIGIN.md`](../../packages/engine/ORIGIN.md) e no `NOTICE`. O plano de acompanhar o upstream da ADR 0006 (decisão 5) vale para esses kernels: uma correção no `sdpaFastKernel` do upstream é comparada e trazida; o runtime não tem código dele.

## Resultado (K-02)

Medido nesta máquina, no Dawn do Node sobre D3D12 (RTX 4070 e Intel UHD), nas 344 requisições do corpus dourado da `P-04` **[MEDIDO: [relatório](../reports/motor-de-decisao.md)]**: pesos FP32 com máx. |Δp| de 1,5e-6 a 3,7e-6; FP16 com 7,6e-4 e top-1 de 100%; o artefato padrão com 9,1e-3 e top-1 de 99,42% — as tolerâncias de G1. Primeira visita com o artefato padrão: 20,64 MB com brotli (25,49 MB brutos).

## Alternativas consideradas

| Alternativa | Por que não |
|---|---|
| O `Runtime` do upstream com remendos (teto do pool, readback mínimo) | continua alocando por operação; pesos em FP16 só com `shader-f16`; o critério “nenhum buffer nem bind group por decisão” dependeria das formas vistas |
| Trazer os pacotes do upstream só como referência | nenhum uso no produto; a referência em CPU deste pacote cobre o elo, sobre os mesmos pesos do artefato |
| Motor do zero em Rust e `wasm32` (`DP-01`, ramo b) | continua descartado: a memória do Wasm fica presa no iPhone **[MEDIDO]** |

## Consequências

- A `K-03` e a `K-04` partem do que já está aqui (streaming e plano estático) e acrescentam a integridade por bloco e as medições de memória.
- A metodologia (seção 6) troca o elo “backend CPU do fork” por “referência em CPU do motor”, com os mesmos limiares.
- O motor é deste projeto (Apache-2.0); a linhagem e o trecho copiado ficam registrados em `ORIGIN.md` e no `NOTICE`.

## Como reverter

Se o motor não cumprir o portão `G1` em desempenho, vale o pivô previsto no próprio G1 (motor de terceiros, mantendo contrato, catálogo e trilha C). O `Runtime` do upstream continua no npm, na versão registrada pela K-01.
