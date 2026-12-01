# Baseline ONNX Runtime Web (`P-12`)

Atividade `P-12` do [roadmap](../../ROADMAP.md#m1): o mesmo checkpoint (TS-Ettin-17M) no ONNX Runtime Web 1.31.1, em Wasm e em WebGPU, pelo [harness da P-11](harness-de-benchmark.md), com o mesmo corpus (66 itens, 156 perguntas do marco T) e as variantes do marco T (`fp32` e `q8emb32-f16`). Medido em 2026-11-30 e 2026-12-01, nesta máquina ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Rótulos como na [metodologia](../METHODOLOGY.md#rotulos). Como rodar: [`bench/baseline-ort/README.md`](../../bench/baseline-ort/README.md).

## 1. O que ficou fixado

[`bench/baseline-ort/lock.json`](../../bench/baseline-ort/lock.json), feito e conferido por [`lock.mjs`](../../bench/baseline-ort/lock.mjs) (`--check` antes de medir) **[MEDIDO]**:

| O quê | Valor |
|---|---|
| pacote | `onnxruntime-web` **1.31.1**, `integrity` do npm `sha512-5GeH+bWQ…` (em `bench/spike-mobile/package-lock.json`) |
| backend `wasm` | `ort.wasm.min.mjs` (53.725 B), `ort-wasm-simd-threaded.mjs` (24.738 B), `ort-wasm-simd-threaded.wasm` (14.848.852 B), cada um com SHA-256 |
| backend `webgpu` | `ort.webgpu.min.mjs` (70.742 B), `ort-wasm-simd-threaded.asyncify.mjs` (53.457 B), `ort-wasm-simd-threaded.asyncify.wasm` (28.747.738 B) |
| grafos | `model_fp32.onnx` (68.381.159 B, SHA-256 `4436653e…`) e `model_q8emb32_f16.onnx` (23.368.916 B, `05e9c448…`), derivados de `typestrict/TS-Ettin-17M@026af312` |

Os relatórios listam cada arquivo baixado: o backend `wasm` buscou exatamente os três do seu lote, e o `webgpu`, os três do dele.

## 2. Resultados no computador

Chrome Canary 160 no Windows, perfil próprio; o mesmo protocolo e os mesmos 66 itens da biblioteca na P-11. Paridade contra a referência do marco T (PyTorch FP32): máx. |Δp| · top-1. Colunas de latência: p50 / p95 / p99 (mín.–máx. de 3 execuções) **[MEDIDO]**:

| Configuração | Execuções | Paridade | 1.ª decisão | Quente | CV p50 | Pior frame · tarefas longas | Sessões | Código · primeira visita | Heap JS |
|---|---|---|---|---|---|---|---|---|---|
| ORT Wasm `fp32` | [1](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-wasm-fp32-1.json) [2](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-wasm-fp32-2.json) [3](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-wasm-fp32-3.json) | **1,61e-6** · 156/156 | 2649 ms | 35,5–35,9 / 292,4–293,6 / 514,8–524,5 ms | 0,5% | 546 ms · 75 | 20/20 | 2,49 · 71,36 MB | 86,5 MB |
| ORT Wasm `q8emb32-f16` | [1](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-wasm-q8emb32-f16-1.json) [2](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-wasm-q8emb32-f16-2.json) [3](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-wasm-q8emb32-f16-3.json) | 8,95e-3 · 155/156 | 2397 ms | 35,5 / 291,8–294,6 / 513,8–520,4 ms | 0,1% | 533 ms · 75 | 20/20 | 2,49 · 26,35 MB | 38,8 MB |
| ORT WebGPU `fp32`, Intel UHD | [1](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-webgpu-fp32-1.json) [2](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-webgpu-fp32-2.json) [3](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-webgpu-fp32-3.json) | 4,76e-2 · 154/156 | 3096 ms | 43,1–44,8 / 188,7–192,1 / 323,7–327,2 ms | 1,8% | 5 ms · 0 | 20/20 | 4,37 · 73,24 MB | 101,1 MB |
| ORT WebGPU `q8emb32-f16`, Intel UHD | [1](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-webgpu-q8emb32-f16-1.json) [2](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-webgpu-q8emb32-f16-2.json) [3](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-webgpu-q8emb32-f16-3.json) | 4,81e-2 · 153/156 | 2861 ms | 43,4–44,7 / 186,3–189,1 / 321,8–347,3 ms | 1,3% | 12 ms · 0 | 20/20 | 4,37 · 28,22 MB | 56,9 MB |
| ORT WebGPU `fp32`, RTX 4070 | [1](../../bench/results/2026-11-30-baseline-chrome-canary-rtx4070-ort-webgpu-fp32-1.json) [2](../../bench/results/2026-11-30-baseline-chrome-canary-rtx4070-ort-webgpu-fp32-2.json) [3](../../bench/results/2026-11-30-baseline-chrome-canary-rtx4070-ort-webgpu-fp32-3.json) | 4,76e-2 · 154/156 | 1480 ms | 35,7–36,2 / 54,6–61,5 / 181,1–187,4 ms | 0,6% | 18 ms · 0 | 20/20 | 4,37 · 73,24 MB | 84,4 MB |
| ORT WebGPU `q8emb32-f16`, RTX 4070 | [1](../../bench/results/2026-11-30-baseline-chrome-canary-rtx4070-ort-webgpu-q8emb32-f16-1.json) [2](../../bench/results/2026-11-30-baseline-chrome-canary-rtx4070-ort-webgpu-q8emb32-f16-2.json) [3](../../bench/results/2026-11-30-baseline-chrome-canary-rtx4070-ort-webgpu-q8emb32-f16-3.json) | 4,81e-2 · 153/156 | 1224 ms | 36,2–36,7 / 55,3–57,7 / 140,9–190,2 ms | 0,6% | 17 ms · 0 | 20/20 | 4,37 · 28,22 MB | 57,8 MB |

O Wasm não depende da GPU: as execuções são as da Intel. Para situar, no mesmo protocolo, a biblioteca (P-11): p50 / p95 de 15,3–16,2 / 58,8–60,0 ms na Intel UHD e 6,8–7,0 / 9,0–9,7 ms na RTX 4070, código de 0,08 MB, pior frame de 4 a 12 ms; a comparação com os critérios de G1 é da `P-14`.

## 3. A paridade do WebGPU do ONNX Runtime

No Wasm, o `fp32` reproduz a referência com máx. |Δp| de **1,61e-6** — o critério da `P-12` (Δp ≤ 1e-3 em FP32) **cumpre-se** **[MEDIDO]**. No provedor WebGPU, o mesmo grafo `fp32` se afasta até **4,76e-2** (2 de 156 perguntas mudam de top-1), igual na Intel UHD e na RTX 4070 e igual com a otimização de grafo `basic` ou desligada ([`…-opt-disabled`](../../bench/results/2026-11-30-baseline-chrome-canary-rtx4070-ort-webgpu-fp32-opt-disabled.json), [`…-opt-basic`](../../bench/results/2026-11-30-baseline-chrome-canary-rtx4070-ort-webgpu-fp32-opt-basic.json)) **[MEDIDO]**. O desvio está em quase todo item (mediana de ~1e-3 nos curtos) e cresce com o texto (4,8e-2 no item `pt-27`, de 1.292 caracteres): é precisão de algum kernel do provedor WebGPU, não uma fusão do grafo nem uma máscara errada **[HIPÓTESE forte]**. O grafo roda inteiro no WebGPU, então o ONNX de operadores padrão que o prompt previa para o caso de não rodar não se aplica; a `P-14` compara o WebGPU do ONNX Runtime com esse desvio declarado.

## 4. As travas do iPhone, no perfil emulado

O iPhone real não foi medido ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). O perfil emulado ([`iphone.json`](../../bench/harness/profiles/iphone.json)) aplica, na página, a regra de vagas Wasm que o laboratório mediu no iPhone (até 3 memórias compartilhadas vivas com máximo de 16.384 páginas ou mais; a 4ª dá `RangeError: Out of memory`; a vaga volta pela coleta e depois da navegação) e o teto de 1.664 MiB de GPU da aba. Cinco páginas seguidas na mesma aba, 20 sessões seguidas em cada (`profile=iphone&rounds=5`), Intel UHD **[MEDIDO]**:

| Motor | Memórias Wasm por página | Vagas ocupadas | GPU da página (pico) | Sessões em cada uma das 5 páginas | Arquivos |
|---|---|---|---|---|---|
| ORT Wasm `q8emb32-f16` | `{0, 0, shared}` (a cola do Emscripten) e `{256, 65536, shared}` | 1 | 0 | 20/20 | [`…-ort-wasm-q8emb32-f16-perfil-iphone-pagina-1`](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-wasm-q8emb32-f16-perfil-iphone-pagina-1.json) a `-5` |
| ORT WebGPU `q8emb32-f16` | as mesmas duas | 1 | 227,5 MB | 20/20 | [`…-ort-webgpu-q8emb32-f16-perfil-iphone-pagina-1`](../../bench/results/2026-11-30-baseline-chrome-canary-intel-ort-webgpu-q8emb32-f16-perfil-iphone-pagina-1.json) a `-5` |
| biblioteca (`core-som`) | **nenhuma** | 0 | 33,6 MB (no worker) | 20/20 | [`…-core-som-perfil-iphone-pagina-1`](../../bench/results/2026-11-30-baseline-chrome-canary-intel-core-som-perfil-iphone-pagina-1.json) a `-5` |

No protocolo do harness, o ONNX Runtime inicializa uma vez por página e as sessões reusam o mesmo módulo: ocupa 1 das 3 vagas e passa. A falha que o laboratório viu no iPhone — a 4ª inicialização num processo cujas memórias antigas ainda não tinham sido coletadas ([relatório forense](forense-iphone-2026-11-22.md)) — depende da coleta do Safari, que o Chromium não reproduz: fica **não medida** aqui. A biblioteca não cria memória Wasm nenhuma (o motor é WebGPU num worker e o tokenizer é JavaScript), então essa trava não a alcança; e sob o teto de GPU ela usa 33,6 MB contra 227,5 MB do ONNX Runtime WebGPU.

## 5. No emulador Android

Chromium 160 no emulador Android (Vulkan pela RTX 4070), uma execução por configuração, perfil limpo na primeira **[MEDIDO]**. A latência do emulador não compara p50 entre execuções ([P-11, seção 5](harness-de-benchmark.md#5-o-que-o-protocolo-fixa)); vale a ordem de grandeza, a paridade, as travas e a memória:

| Configuração | Execução | Paridade | 1.ª decisão | Quente | Pior frame · tarefas longas | Sessões | PSS máx. do Chromium |
|---|---|---|---|---|---|---|---|
| ORT Wasm `fp32` | [1](../../bench/results/2026-11-30-baseline-emulador-chromium160-ort-wasm-fp32.json) | 1,61e-6 · 156/156 | 6720 ms | 139,2 / 1108,3 / 1951,4 ms | 2017 ms · 200 | 20/20 | 793 MiB |
| ORT Wasm `q8emb32-f16` | [1](../../bench/results/2026-11-30-baseline-emulador-chromium160-ort-wasm-q8emb32-f16.json) | 8,95e-3 · 155/156 | 2926 ms | 140,2 / 1107,0 / 1930,3 ms | 2017 ms · 200 | 20/20 | 627 MiB |
| ORT WebGPU `fp32` | [1](../../bench/results/2026-11-30-baseline-emulador-chromium160-ort-webgpu-fp32.json) | 4,76e-2 · 154/156 | 8702 ms | 241,0 / 765,0 / 1409,0 ms | 83 ms · 0 | 20/20 | 1089 MiB |
| ORT WebGPU `q8emb32-f16` | [1](../../bench/results/2026-11-30-baseline-emulador-chromium160-ort-webgpu-q8emb32-f16.json) | 4,81e-2 · 153/156 | 4554 ms | 230,9 / 777,6 / 1502,2 ms | 83 ms · 0 | 20/20 | 912 MiB |

Para situar, a biblioteca no mesmo emulador (P-11): p50 de 16,0 a 28,4 ms, p95 de 38,0 a 48,6 ms, pior frame de 33 a 50 ms sem tarefas longas, PSS de 473 a 490 MiB. A paridade do WebGPU do ONNX Runtime é a mesma do computador: o desvio não depende da GPU.

## 6. O que fica para depois

- A comparação com os critérios de G1, com a biblioteca: `P-14`.
- iPhone real e Android com GPU de celular: **não medidos** ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)).
- O desvio do provedor WebGPU do ONNX Runtime 1.31.1: relatá-lo ao projeto é falar fora do repositório e fica com o dono.
