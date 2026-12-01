# Relatório da PoC v0.1.0 (`P-14`)

Atividade `P-14` do [roadmap](../../ROADMAP.md#m1): o motor (a biblioteca sobre o motor próprio, `K-05`) e o baseline (ONNX Runtime Web 1.31.1, `P-12`), medidos pelo mesmo [harness](harness-de-benchmark.md), com uma conclusão explícita contra cada critério de [G1](../../ROADMAP.md#g1). Medido entre 2026-11-30 e 2026-12-01 nesta máquina; todo número vem de um arquivo de `bench/results/` e leva rótulo, como na [metodologia](../METHODOLOGY.md#rotulos).

## 1. Ambientes

| Ambiente | O que é | Para que serve aqui |
|---|---|---|
| Windows 11, **Chrome estável 158.0.8127.38**, NVIDIA RTX 4070 Laptop (`lovelace`), D3D12 | o navegador que o usuário tem; o Chrome estável usa a NVIDIA por padrão nesta máquina | o desktop de referência de G1 |
| Windows 11, Chrome Canary 160, **Intel UHD** (Xe, `gen-12lp`), D3D12 | a GPU integrada, a mais próxima de um aparelho modesto | o segundo ambiente de desktop |
| Windows 11, Chrome Canary 160, RTX 4070, D3D12 | a mesma NVIDIA no Canary (preferência de GPU do Windows por aplicativo) | conferir o estável |
| Chromium 160 no emulador Android, Vulkan pela RTX 4070 | o Chrome para Android de verdade sobre uma GPU de desktop | funcionamento, travas, memória (PSS) e ordem de grandeza — **não** latência de celular |
| perfil do iPhone emulado ([`iphone.json`](../../bench/harness/profiles/iphone.json)) | os limites, as vagas Wasm e o teto de GPU medidos no iPhone do dono, aplicados no Chromium | as travas do iPhone, como teto — **não** é medida de iPhone |

**Não medidos** ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)): o Safari do iPhone, o Chrome do Mac (Metal) — o Mac mini não está disponível por decisão do dono — e um Android com GPU de celular (Adreno, Mali). Ficam como pendências externas em cada critério que os pede.

## 2. Os números, lado a lado

Mesmo protocolo, mesmo corpus (66 itens, 156 perguntas do marco T), mesmo modelo. Latência quente p50 / p95 / p99 (mín.–máx. das execuções); primeira decisão = da navegação até a primeira resposta **[MEDIDO]**:

| Ambiente | Motor | Paridade (máx. Δp · top-1) | Quente | 1.ª decisão, modelo guardado | Código na rede | Pior frame · tarefas longas | Sessões seguidas |
|---|---|---|---|---|---|---|---|
| Chrome estável, RTX 4070 | **biblioteca** ([1](../../bench/results/2026-11-30-p14-chrome-stable-core-som-1.json) [2](../../bench/results/2026-11-30-p14-chrome-stable-core-som-2.json) [3](../../bench/results/2026-11-30-p14-chrome-stable-core-som-3.json)) | 5,2e-3 · 155/156 | **6,8–6,9 / 9,0–9,3 / 10,4–10,9 ms** | **0,54 s** | **0,08 MB** | 4 ms · 0 | 20/20 |
| Chrome estável, RTX 4070 | ORT WebGPU `fp32` ([1](../../bench/results/2026-11-30-p14-chrome-stable-ort-webgpu-fp32-1.json) [2](../../bench/results/2026-11-30-p14-chrome-stable-ort-webgpu-fp32-2.json) [3](../../bench/results/2026-11-30-p14-chrome-stable-ort-webgpu-fp32-3.json)) | 4,8e-2 · 154/156 | 36,0–36,1 / 55,6–57,7 / 148,4–183,5 ms | 1,43–1,48 s ¹ | 4,37 MB | 5 ms · 0 | 20/20 |
| Chrome estável, CPU | ORT Wasm `fp32` ([1](../../bench/results/2026-11-30-p14-chrome-stable-ort-wasm-fp32-1.json)) | 1,6e-6 · 156/156 | 36,1 / 298,8 / 532,5 ms | 0,86 s ¹ | 2,49 MB | 542 ms · 75 | 20/20 |
| Canary, Intel UHD | **biblioteca** ([P-11](harness-de-benchmark.md#3-os-números-desta-máquina), 5 execuções) | 5,2e-3 · 155/156 | **15,3–16,2 / 58,8–60,0 / 79,1–82,2 ms** | **0,75–0,80 s** | **0,08 MB** | 4,5–12,2 ms · 0 | 20/20 |
| Canary, Intel UHD | ORT WebGPU `fp32` ([P-12](baseline-ort.md#2-resultados-no-computador)) | 4,8e-2 · 154/156 | 43,1–44,8 / 188,7–192,1 / 323,7–327,2 ms | 3,1 s ¹ | 4,37 MB | 5 ms · 0 | 20/20 |
| Canary, RTX 4070 | **biblioteca** (P-11) | 5,2e-3 · 155/156 | 6,8–7,0 / 9,0–9,7 / 10,0–11,0 ms | 0,67–0,69 s | 0,08 MB | 4,4–7,0 ms · 0 | 20/20 |
| Canary, RTX 4070 | ORT WebGPU `fp32` (P-12) | 4,8e-2 · 154/156 | 35,7–36,2 / 54,6–61,5 / 181,1–187,4 ms | 1,48 s ¹ | 4,37 MB | 5–18 ms · 0 | 20/20 |
| emulador Android | **biblioteca** (P-11) | 5,2e-3 · 155/156 | 16,0–28,4 / 38,0–48,6 / 46,5–53,1 ms | 1,9–2,3 s | 0,08 MB | 33–50 ms · 0 | 20/20 |
| emulador Android | ORT WebGPU `fp32` (P-12) | 4,8e-2 · 154/156 | 241 / 765 / 1.409 ms | 8,7 s ¹ | 4,37 MB | 83 ms · 0 | 20/20 |

¹ O ONNX Runtime pelo polyfill do marco T baixa o grafo a cada página, do servidor local; com `cache=1` o navegador também não o guardou (68 MB transferidos de novo, [`…-cache-1`](../../bench/results/2026-11-30-p14-chrome-stable-ort-webgpu-fp32-cache-1.json)). A transferência local é de ~0,1 s; só o `create()` da sessão do ONNX Runtime leva **0,95 a 0,97 s** no Chrome estável — mais que a primeira decisão inteira da biblioteca **[MEDIDO]**.

A biblioteca aparece com o artefato padrão (`q8f16`, 8 bits); o baseline em `fp32`, a variante que o critério de G1 nomeia. O ONNX Runtime com o grafo de 8 bits (`q8emb32-f16`) tem a mesma latência que em `fp32` ([P-12](baseline-ort.md)).

## 3. Os critérios de G1

### Funcionais

| Critério | Conclusão | Evidência |
|---|---|---|
| `boolean`, `choice` e `score`, de 2 a 16 opções, até 1.024 tokens, pelo `DecisionModel` da biblioteca, com WebGPU, no Safari do iPhone e no Chrome estável de desktop | **cumpre no Chrome estável**; **não medido** no Safari do iPhone | Chrome estável 158: a demo (o `DecisionModel` da biblioteca) decidiu um texto de 1.056 tokens com perguntas de 2, 4, 5 e 16 opções em 26 ms, distribuições somando 1 ([`2026-11-30-demo-limites-chrome-stable`](../../bench/results/2026-11-30-demo-limites-chrome-stable.json)); os 66 itens do corpus nos três tipos pelo harness; no Dawn, 1.054 tokens com 16, 2, 2 e 5 opções (`packages/core/test/limits.webgpu.js`) **[MEDIDO]** |
| **Paridade** no corpus dourado (≥ 300 requisições) | **cumpre** | 344 requisições: `f32` Δp 1,5e-6 a 3,7e-6, `f16` 7,6e-4 (Δ score ≤ 1,8e-3, Δ confiança ≤ 7,6e-4), `q8f16` 9,1e-3 e top-1 99,42%; top-1 idêntico em 300/300 com margem ≥ 0,01 ([relatório da K-02](motor-de-decisao.md)) **[MEDIDO]** |
| **Forma** igual à do Chrome | **cumpre** | 72 de 72 casos de validação e a sessão iguais à captura nativa do Chrome 160, no Canary e no Chromium do emulador ([relatório da K-05](decisionmodel-no-motor.md)) **[MEDIDO]** |
| **Local:** nenhuma requisição em `decide()`; pesos por SHA-256 | **cumpre** | 0 requisições na página e no worker em 20 decisões ([`2026-11-30-demo-sem-rede-chrome-canary-rtx4070`](../../bench/results/2026-11-30-demo-sem-rede-chrome-canary-rtx4070.json)); SHA-256 por bloco de 4 MiB antes da GPU ([K-03](memoria-do-motor.md)) **[MEDIDO]** |

### Sem travas de memória

| Critério | Conclusão | Evidência |
|---|---|---|
| **Carga:** pico do heap JS ≤ 2 blocos + 16 MiB (24 MiB) | **cumpre** | ≤ 9,69 MiB no Chrome Canary, ≤ 9,36 MiB no emulador, em 30 cargas cada ([K-03/K-04](memoria-do-motor.md)) **[MEDIDO]** |
| **Sessão:** 1.000 decisões sem `device.lost`, memória estável, sem buffer ou bind group por decisão | **cumpre** | 1.000 decisões dentro de 0,021 MiB (Node) e 0,044 MiB (Chrome); buffers 17 → 17, bind groups 64 → 64 ([K-04](memoria-do-motor.md)) **[MEDIDO]** |
| **Liberação:** GPU a zero depois de `destroy()`; 10 ciclos sem acumular | **cumpre** | 0 B depois do último `destroy()` (K-05); 20 ciclos `create()` → 5 decisões → `destroy()` em todos os ambientes, com os mesmos bytes (P-11) **[MEDIDO]** |
| **iPhone:** 10 sessões seguidas e 3 páginas seguidas sem `Out of memory` | **cumpre no perfil emulado**; **não medido** no iPhone | perfil do iPhone: 5 páginas seguidas × 20 sessões, nenhuma memória Wasm, 33,6 MB de GPU contra 1.664 MiB ([P-12, seção 4](baseline-ort.md#4-as-travas-do-iphone-no-perfil-emulado)) **[MEDIDO no perfil]** |

### Desempenho

| Critério | Conclusão | Evidência |
|---|---|---|
| Relatório com p50/p95/p99, arranque frio, bundle e memória, motor e ONNX Runtime, no iPhone e em ≥ 2 desktops | **cumpre em parte**: dois ambientes de desktop (Intel UHD e RTX 4070, Chrome estável e Canary) num mesmo computador Windows; **não medidos** o iPhone e o Mac | seção 2 e os relatórios da [P-11](harness-de-benchmark.md) e da [P-12](baseline-ort.md) |
| **No iPhone:** p95 quente ≤ 150 ms **[ALVO]** | **não medido** | o perfil emulado não mede latência de iPhone (ADR 0007) |
| **Seguir** se p50 ≤ 2× o do baseline em WebGPU/FP32 **e** uma vantagem estrutural | **cumpre** | p50 da biblioteca / p50 do ONNX Runtime WebGPU `fp32`: **0,19** (Chrome estável, RTX 4070), **0,36** (Intel UHD), **0,19** (Canary, RTX 4070); bundle **0,08 MB contra 4,37 MB (1,8%)**, abaixo dos 50%; primeira decisão com o modelo guardado **0,54 s** contra 1,43–1,48 s **[MEDIDO]** |
| **Iterar** / **Pivotar** | não se aplica | a paridade fechou e o p50 ficou abaixo de 1× |

### Responsividade

| Critério | Conclusão | Evidência |
|---|---|---|
| Motor em Worker: pior frame ≤ 33 ms durante as decisões, na máquina de referência | **cumpre** | 4 a 12,2 ms no Chrome estável e no Canary, nas duas GPUs, sem tarefa longa (P-11, seção 2) **[MEDIDO]** |

### Engenharia

| Critério | Conclusão | Evidência |
|---|---|---|
| CI verde: lint, testes de CPU em Node, paridade WebGPU no adaptador de software, WGSL validado, contrato de documentação | **cumpre** | jobs `code` (Linux, macOS, Windows), `webgpu` (lavapipe, Tint, o motor contra o oráculo) e `build` verdes nos PRs desta etapa |
| Todo kernel com teste de paridade; nenhum recurso opcional | **cumpre** | `packages/engine/test/encoder.webgpu.js` (cada kernel contra a CPU); dispositivo pedido só com os padrões ([ADR 0008](../adr/0008-k-02-motor-de-decisao.md)) |
| Do clone à demo local em ≤ 15 minutos, só com o README da demo; fixtures com um comando | **cumpre** | **48 s** do `git clone` à demo decidindo, com o cache de modelos vazio (download do modelo e dos pacotes incluídos), seguindo [`examples/decision-demo/README.md`](../../examples/decision-demo/README.md); fixtures: `tools/reference/run.py` ([P-04](../../tools/reference/README.md)) **[MEDIDO]** |
| Relatório da PoC com dados brutos e números rotulados | **cumpre** | este relatório e `bench/results/` |

## 4. O que não se sabe

- **iPhone real:** latência, travas e memória no Safari — o perfil emulado aplica os tetos medidos, mas não mede o Safari. É a maior lacuna para a decisão de produto.
- **Mac (Metal) e Android com GPU de celular:** não medidos. O emulador mostra que o caminho do Android funciona, não quanto ele leva num aparelho.
- **O desvio do WebGPU do ONNX Runtime 1.31.1** (Δp até 4,8e-2): a comparação de latência usa esse provedor como está; com outro provedor ou versão, o baseline pode mudar.
- O emulador não compara p50 (CV de 11% a 26%, [P-11](harness-de-benchmark.md#5-o-que-o-protocolo-fixa)).

## 5. Conclusão contra G1

Os critérios medidos nesta máquina **cumprem-se todos**; os que pedem o iPhone, o Mac e um Android de verdade ficam **não medidos**, como pendência externa. A regra de “seguir” de G1 está cumprida com folga — a biblioteca decide em 19% a 36% do tempo do ONNX Runtime WebGPU, com 1,8% do código, chega à primeira decisão em menos da metade do tempo e mantém a página fluida com o motor num worker — e a paridade fechou dentro de todas as tolerâncias. A recomendação para o portão G1 é **seguir**; a decisão fica na ADR do portão.
