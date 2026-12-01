# ADR 0010 — DA-01: sem WebGPU, `availability()` responde `"unavailable"`

- **Data:** 2026-12-01
- **Estado:** aceita — 2026-12-01, depois do portão `G1` ([ADR 0009](0009-g1-seguir.md))
- **Bifurcação:** `DA-01` do [roadmap](../../ROADMAP.md#bifurcacoes) — “o que fazer onde não há WebGPU?”
- **Decidido por delegação do dono** ([roadmap, bifurcações](../../ROADMAP.md#bifurcacoes); [ADR 0007](0007-ambiente-de-teste-no-acer.md)).

## Contexto

A biblioteca roda o modelo na GPU, pela WebGPU. Onde não há WebGPU, hoje ela já responde `"unavailable"` em `availability()` (o anfitrião do motor não acha adaptador), como o Chrome responde onde o seu modelo não roda. A `DA-01` decide se o M2 constrói um caminho alternativo (`A-03`) ou se fica assim.

## Evidência

- **Quem não tem WebGPU.** Navegadores com WebGPU somam cerca de 84% das visualizações de página no mundo, e mais ~3% com suporte parcial **[REPORTADO: análise de dados do Can I Use, 2026-08-24]**. Ficam de fora sobretudo o Chrome no Linux, o Firefox fora do Windows e do macOS em ARM (Linux, Android e Macs Intel “em andamento” **[REPORTADO: web.dev, “WebGPU is now supported in major browsers”; Mozilla, *intent to ship* do macOS, 2025]**), o Safari anterior ao 26 e aparelhos cuja GPU está na lista de bloqueio. A cobertura cresce: o Safari 26 (iOS e macOS) e o Firefox 141+ trouxeram WebGPU.
- **(a) ONNX Runtime Wasm onde não prende memória** **[MEDIDO: [P-12](../reports/baseline-ort.md)]**: paridade exata (Δp 1,6e-6 em `fp32`); p50 de 35,5 ms e p95 de 293 ms no Chrome do computador (uma thread), p95 de 1,1 s no emulador Android; 2,49 MB de runtime e um grafo ONNX à parte por modelo (23 a 68 MB); na thread principal, pior frame de 0,5 a 2 s (num worker isso some). No Safari, a 4ª inicialização num processo falha (vagas de memória compartilhada, [orçamento de memória](../reports/orcamento-memoria.md)) — por isso o ramo o exclui. A 1.31.1 é a última no npm e o repositório-fonte estava fora do ar **[REPORTADO, 2026-11-23]**.
- **(b) backend CPU em JavaScript, otimizado:** no marco T, o backend CPU em JavaScript do `@johnhenry` foi cerca de 6 vezes mais lento que o ONNX Runtime Wasm **[MEDIDO: [relatório do marco T](../reports/teste-mobile.md)]** — p50 na casa de 200 ms num computador, acima do alvo de 150 ms da `A-03` antes mesmo do celular. A referência de CPU do motor (f64, feita para conferir, não para correr) leva ~0,5 s por requisição **[MEDIDO: `packages/engine/test/parity-cpu.test.js`, 310 requisições em 165 s]**.
- **(c) kernels Wasm SIMD próprios, memória de tamanho fixo:** as memórias não compartilhadas escapam do limite de vagas do iPhone **[MEDIDO: orçamento de memória, seção 2]**, então cobriria o Safari antigo; mas exige um toolchain Wasm — o ramo Rust/`wasm32` foi descartado na [ADR 0004](0004-dp-01-fork-do-motor-leve.md) e na [ADR 0005](0005-replanejamento-capacidade-e-memoria.md) — e a latência não foi medida **[HIPÓTESE]**.
- **(d) nenhum:** é o comportamento atual; custo zero; a superfície já trata `"unavailable"` como o Chrome.

## Ramos

| Ramo | Cobre | Runtime a mais | Latência esperada | Risco de trava | Esforço |
|---|---|---|---|---|---|
| (a) ONNX Runtime Wasm, fora do Safari | Chrome no Linux, Firefox fora do Windows, Androids sem WebGPU | 2,49 MB + um ONNX por modelo | p50 ~35 ms, p95 ~0,3 s no computador; ~1 s no celular **[MEDIDO no emulador]** | baixo fora do Safari | M |
| (b) CPU em JavaScript | todos | pequeno | ~6× o do ONNX Runtime Wasm: acima de 150 ms já no computador | baixo | L |
| (c) Wasm SIMD próprio | todos, inclusive o Safari antigo | pequeno | não medida | baixo (memória fixa, não compartilhada) | L a XL, com um toolchain novo |
| (d) `"unavailable"` | — | nenhum | — | nenhum | nenhum |

## Critério aplicado

O alvo da `A-03` (p50 ≤ 150 ms, 17M, 1 thread) elimina o (b) pela evidência. O (a) cobre parte dos ~16% sem WebGPU, mas não o Safari antigo, e acrescenta um runtime de terceiros parado na 1.31.1, um segundo formato de modelo e downloads a mais por modelo. O (c) é o único que cobriria todos, mas sem medida de latência e com o toolchain que o projeto descartou. A fatia sem WebGPU encolhe a cada release dos navegadores. O ramo que a evidência sustenta hoje é o (d), com um gatilho para reabrir.

## Decisão

**(d): sem WebGPU, `availability()` responde `"unavailable"`.** A `A-03` passa a `descartada` (substituída por esta decisão); a seleção automática que ela pedia fica como está: o anfitrião do motor tenta a WebGPU e, sem adaptador, a biblioteca diz `"unavailable"`.

## Sob a regra máxima ([ADR 0011](0011-regra-maxima-laya-e-lfm3.md))

Depois desta decisão, o dono fixou a regra máxima do projeto (2026-11-30): rodar no navegador modelos como o Laya e o LFM3, com até 1 s por decisão. O critério de 150 ms usado acima deixa de decidir — e a decisão continua de pé, mais forte: os modelos da regra não cabem em 1 s sem GPU. O Laya em inglês tem ~370M de parâmetros fora dos embeddings, cerca de 90 vezes os ~4M do TS-Ettin-17M; se a latência crescer na proporção da conta, o p50 de 35,5 ms do ONNX Runtime Wasm (uma thread, computador) vira algo como 3 s, e no celular bem mais **[ESTIMATIVA]**. O LFM3-1.7B fica muito acima disso. Os ramos (a), (b) e (c) não levariam os modelos da regra para onde não há WebGPU; a fatia sem WebGPU segue com `"unavailable"`.

## Consequências

- A documentação da biblioteca diz, no README e nos guias, que ela precisa de WebGPU e o que a aplicação deve fazer com `"unavailable"` (como com o `DecisionModel` do Chrome).
- **Gatilho para reabrir:** se a cobertura de WebGPU ficar abaixo de 90% das visualizações de página por mais de dois trimestres depois de 2027-06, ou se o dono pedir um caminho sem WebGPU, uma nova ADR reavalia o (c) — começando por medir um protótipo de GEMM em Wasm SIMD contra o ONNX Runtime Wasm — e o (a) como ponte.
- A `A-05` (matriz de navegadores) registra os navegadores sem WebGPU como “indisponível por decisão (ADR 0010)”, não como falha.
