# Origem do código do motor

O motor de decisão (`packages/engine`) é deste projeto, sob Apache-2.0, e nasceu do fork do motor leve `@johnhenry` ([ADR 0004](../../docs/adr/0004-dp-01-fork-do-motor-leve.md), [ADR 0006](../../docs/adr/0006-k-01-base-do-fork.md)). A [ADR 0008](../../docs/adr/0008-k-02-motor-de-decisao.md) registra por que o runtime e os kernels foram reescritos para o caminho de decisão em vez de trazidos inteiros. Este arquivo diz, trecho a trecho, o que veio de fora e sob que licença — a obrigação da [K-01](../../docs/reports/base-do-fork.md#1-licença-lida-na-fonte).

## Código copiado

| Trecho | Onde está | De onde veio | Licença |
|---|---|---|---|
| polinômio de `erf_` e `gelu_` em WGSL (`ERF_WGSL`) | [`src/webgpu/kernels.js`](src/webgpu/kernels.js) | `@johnhenry/backend-webgpu` 0.6.0, `src/kernels.ts` (`HELPERS`), repositório `johnhenry/laya-js`, tag `@johnhenry/backend-webgpu@0.6.0`, commit `8c4d3bdafc30` (2026-10-02); pacote npm conferido pelo `bench/spike-mobile/package-lock.json` | MIT, Copyright (c) 2026 John Henry — texto em [`LICENSE-MIT-johnhenry`](LICENSE-MIT-johnhenry) |

| o kernel de atenção (`attentionKernel`): *flash attention* com blocos em registradores — pontuações 2×2 por thread em `vec4`, softmax incremental com 4 faixas por linha, `P·V` com 2 linhas × 2 `vec4` por thread | [`src/webgpu/kernels.js`](src/webgpu/kernels.js) | adaptado de `sdpaFastKernel` no mesmo arquivo e versão do upstream; **modificado** por este projeto em 2026-11-30: 16 consultas e 64 threads por workgroup (em vez de 32 e 128), para caber nos 16 KiB padrão de memória de workgroup; Q, K e V lidos direto do buffer `qkv`; sem buffer de máscara — a janela é calculada e os blocos de chaves fora dela não são visitados | MIT, Copyright (c) 2026 John Henry |

O `erf` foi copiado sem mudança; a atenção, adaptada como descrito. O cabeçalho do arquivo e o comentário de cada trecho apontam para cá.

## Código escrito a partir de outra fonte (comportamento, não texto)

| O quê | Fonte do comportamento | Licença da fonte |
|---|---|---|
| a passada do ModernBERT (norma pré-camada, RoPE “rotate half” com `inv_freq` em float32, atenção global e por janela inclusiva `|i − j| ≤ local_attention / 2`, GeGLU `act(input) · gate`) | `transformers` 5.24.0, `models/modernbert/modeling_modernbert.py` e `masking_utils.py` (a implementação de referência que o `rl_common.py` do Laya usa); o grafo do `@johnhenry/modernbert` 0.3.1 segue a mesma conta | Apache-2.0 |
| a cabeça de decisão do Laya e a tradução das perguntas | `rl_common.py` da revisão fixada (`convaiinnovations/laya`) e o enquadramento do backend `laya` do Chromium (`laya_query_adapter.cc`, `ai_laya_decision_model.cc`), lidos na fonte | Apache-2.0 |
| o leitor de safetensors | a especificação do formato (`huggingface/safetensors`) | Apache-2.0 |

## O que do upstream não veio

O `Runtime`, os geradores de kernels, o `tensor-backend`, o `backend-cpu` e o `modernbert` do `@johnhenry` **não** estão aqui: o runtime genérico aloca por operação e os kernels só guardam pesos em f16 com o recurso opcional `shader-f16` (ADR 0008). A cadeia de oráculos passa a ser PyTorch FP32 → a referência em CPU deste pacote (`src/cpu.js`, f64) → os kernels WGSL.
