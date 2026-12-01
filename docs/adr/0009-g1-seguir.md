# ADR 0009 — G1: seguir com o motor próprio

- **Data:** 2026-12-01
- **Estado:** aceita — 2026-12-01, depois de concluída a `P-14`
- **Bifurcação:** portão `G1` do [roadmap](../../ROADMAP.md#g1) — seguir, iterar ou pivotar
- **Decidido por delegação do dono** ([roadmap, bifurcações](../../ROADMAP.md#bifurcacoes); [ADR 0007](0007-ambiente-de-teste-no-acer.md)).

## Contexto

O `G1` fecha o marco M1 (prova de conceito): o motor próprio em WebGPU, atrás do `DecisionModel` da biblioteca, decide certo, sem prender memória, e é competitivo com o ONNX Runtime Web? Os critérios foram fixados em 2026-11-23 ([ADR 0005](0005-replanejamento-capacidade-e-memoria.md)), antes de qualquer medição da PoC, e não foram afrouxados.

## Evidência

O [relatório da PoC](../reports/poc-v0.1.0.md) traz a conclusão por critério, com os dados brutos em `bench/results/`. Em resumo **[MEDIDO]**:

- **Funcionais:** os três tipos de pergunta, de 2 a 16 opções, até 1.056 tokens, pelo `DecisionModel` no Chrome estável 158; paridade dentro de todas as tolerâncias no corpus dourado de 344 requisições (FP32 1,5e-6; FP16 7,6e-4; o artefato de 8 bits 9,1e-3 com top-1 de 99,42%); a superfície igual à do Chrome em 72 de 72 casos; zero requisições de rede em `decide()`.
- **Memória:** pico de heap na carga ≤ 9,7 MiB (limite 24 MiB); 1.000 decisões dentro de 0,044 MiB, sem buffer novo; GPU a zero depois de `destroy()`; no perfil do iPhone emulado, 5 páginas × 20 sessões sem memória Wasm e com 33,6 MB de GPU contra o teto de 1.664 MiB.
- **Desempenho, contra o ONNX Runtime Web 1.31.1 WebGPU `fp32` na mesma máquina:** p50 de 0,19× (RTX 4070, Chrome estável e Canary) e 0,36× (Intel UHD); código de 0,08 MB contra 4,37 MB (1,8%); primeira decisão com o modelo guardado de 0,54 s contra 1,43 a 1,48 s; pior frame de 4 a 12 ms com o motor num worker.
- **Engenharia:** CI verde nos três sistemas e no adaptador de software; do clone à demo local em 48 s.

**O que não se sabe:** o iPhone real (latência — o critério de p95 ≤ 150 ms —, travas e memória no Safari), o Chrome do Mac (Metal) e um Android com GPU de celular; e quanto o baseline mudaria com outro provedor do ONNX Runtime (o WebGPU da 1.31.1 desvia até 4,8e-2 da referência).

## Ramos

| Ramo | O que seria feito | Esforço | Risco | O que se perde |
|---|---|---|---|---|
| **Seguir** | fechar o M1 com a release `v0.1.0` (`P-15`) e abrir o M2 (ciclo de vida no worker, cache OPFS, formato de pesos v1, o caminho sem WebGPU, a escada de modelos da trilha C) | o do M2, já planejado | a latência e as travas no iPhone real continuam pendentes; uma surpresa lá obriga a revisitar | nada |
| **Iterar** | uma rodada de otimização de até 2 semanas antes de reavaliar | até 2 semanas | nenhum, além do atraso | 2 semanas sem ganho de critério: o p50 já está abaixo de 1× o do baseline |
| **Pivotar** | trocar o motor pelo de terceiros, mantendo contrato, catálogo, trilha C e padronização | refazer o roadmap a partir do `G1` | o motor de terceiros tem 55× o código, 3 a 5× a latência e um desvio de paridade no WebGPU | o motor próprio e a vantagem medida |

## Critério aplicado

As regras de G1: **seguir** exige p50 ≤ 2× o do baseline em WebGPU/FP32 **e** uma vantagem estrutural (bundle ≤ 50% **ou** primeira decisão com pesos em cache ≤ a do baseline); **iterar** vale para p50 entre 2× e 4× com causa corrigível; **pivotar**, se a paridade não fechar ou o p50 continuar acima de 2× depois da iteração. O p50 ficou entre 0,19× e 0,36×, e as duas vantagens estruturais foram medidas; a paridade fechou.

## Decisão

**Seguir.** O `G1` passa a `feito`; o M1 fecha com a `P-15` (release `v0.1.0`); o M2 abre. Não há atividades dos ramos iterar e pivotar no grafo, então nada passa a `descartada`.

## Consequências

- Os critérios do G1 que pedem o iPhone, o Mac ou um Android real ficam registrados como **não medidos**, pendências externas: entram como medida quando houver aparelho ou o Mac mini voltar, por instrução do dono ([ADR 0007](0007-ambiente-de-teste-no-acer.md)), sem reabrir este portão — a menos que o iPhone reprove o p95 de 150 ms, o que reabre a questão.
- O desvio de paridade do provedor WebGPU do ONNX Runtime 1.31.1 fica registrado no [relatório da P-12](../reports/baseline-ort.md#3-a-paridade-do-webgpu-do-onnx-runtime); relatá-lo ao projeto é falar fora do repositório e fica com o dono.
- Os prompts das atividades que o `G1` desbloqueia entram no roadmap, como o protocolo pede.
