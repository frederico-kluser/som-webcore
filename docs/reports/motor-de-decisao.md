# O motor de decisão (`K-02`)

Atividade `K-02` do [roadmap](../../ROADMAP.md#m1): o motor enxuto para modelos de decisão, o formato de pesos e a paridade com a referência. A arquitetura e o porquê estão na [ADR 0008](../adr/0008-k-02-motor-de-decisao.md); o código, em [`packages/engine`](../../packages/engine).

**Ambiente** (2026-11-30, [ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)): Windows 11 (10.0.26200), Node 22.23.1, Dawn do pacote `webgpu` 0.6.2 sobre D3D12 — NVIDIA GeForce RTX 4070 Laptop (driver 32.0.16.2101) e Intel UHD Graphics (driver 32.0.101.5542). Modelo `typestrict/TS-Ettin-17M`, revisão `026af312e41d24a1126f8d927bb6314fc2d5f592`. Oráculo e corpus: [`tests/fixtures/ts-ettin-17m/`](../../tests/fixtures/ts-ettin-17m/) (`P-04`, 340 requisições). Rótulos como na [metodologia](../METHODOLOGY.md#rotulos).

## 1. O formato de pesos

`tools/convert/convert.py` gera, do `model.safetensors` fixado, três artefatos safetensors determinísticos (duas execuções dão os mesmos bytes) **[MEDIDO]**:

| Variante | O que guarda | Bytes | Brotli 11 | Pesos na GPU |
|---|---|---:|---:|---:|
| `f32` | tudo em F32, como publicado | 67.465.364 | — | 67.190.784 |
| `f16` | matrizes e embeddings em F16; normas e cabeça em F32 | 33.877.620 | — | 33.603.072 |
| `q8f16` (padrão) | embeddings em 8 bits com escala F16 por bloco de 32; matrizes em F16; normas e cabeça em F32 | 21.789.172 | 20.123.899 | 21.514.512 |

A cabeça de confiança (`confidence.*`) fica de fora: a Decisions API define `confidence` como a maior probabilidade ([RFC-0001, seção 3.1](../rfcs/0001-decision-contract.md)). Ao lado de cada artefato, um manifesto com o SHA-256 do arquivo e de cada bloco de 4 MiB.

## 2. Paridade com a referência

O caminho inteiro — Tokenizers.js → a sequência → o encoder → a cabeça de decisão → probabilidades calibradas —, nas 344 requisições, contra o `dinah.py` em PyTorch FP32 **[MEDIDO: `bench/results/2026-11-30-k02-paridade-*.json`]**. Os IDs dos tokens foram idênticos aos do oráculo em 344 de 344.

| Pesos | Adaptador | máx. \|Δp\| | top-1 | top-1 com margem ≥ 0,01 | máx. Δ `expectedScore` | máx. Δ `confidence` | Tolerância de G1 |
|---|---|---:|---:|---:|---:|---:|---|
| `f32` | RTX 4070 | 1,53e-6 | 100% | 300/300 | 2,8e-6 | 1,5e-6 | Δp ≤ 1e-3 |
| `f32` | Intel UHD | 3,74e-6 | 100% | 300/300 | 4,0e-6 | 3,7e-6 | Δp ≤ 1e-3 |
| `f16` | RTX 4070 | 7,63e-4 | 100% | 300/300 | 1,8e-3 | 7,6e-4 | Δp ≤ 1e-3; Δ score ≤ 0,01; Δ confiança ≤ 1e-3 |
| `f16` | Intel UHD | 7,63e-4 | 100% | 300/300 | 1,8e-3 | 7,6e-4 | idem |
| `q8f16` | RTX 4070 | 9,06e-3 | 99,42% | 300/300 | 2,9e-2 | 9,1e-3 | Δp ≤ 0,03; top-1 ≥ 99% |
| `q8f16` | Intel UHD | 9,06e-3 | 99,42% | 300/300 | 2,9e-2 | 9,1e-3 | idem |

As duas falhas de top-1 do artefato padrão (2 em 344) estão em requisições de margem abaixo de 0,01 na referência — quase-empates, que a metodologia exclui do critério de top-1. **Leitura dos critérios de G1:** os limites de `expectedScore` (≤ 0,01) e de `confidence` (≤ 1e-3) acompanham o orçamento de Δp ≤ 1e-3 dos pesos FP32 e FP16; para o artefato padrão, cujo orçamento é Δp ≤ 0,03, a confiança (uma das probabilidades) não pode ficar dentro de 1e-3 por construção. O G1 decide com esta leitura, registrada aqui.

**O elo da CPU** (`src/cpu.js`, f64, sobre os mesmos pesos de cada artefato), contra o mesmo oráculo **[MEDIDO: `packages/engine/test/parity-cpu.test.js`, nesta máquina]**:

| Pesos | Requisições | máx. \|Δp\| | top-1 | Erro por camada (sondas da `P-04`) | Tolerância |
|---|---:|---:|---:|---:|---|
| `f32` | 310 (≤ 256 tokens e as sondas até 512) | 2,89e-6 | 100% | 7,85e-5 | Δp ≤ 1e-5; camada ≤ 1e-4 |
| `f16` | 288 (≤ 128 tokens) | 7,63e-4 | 100% | — | Δp ≤ 1e-3 |
| `q8f16` | 288 (≤ 128 tokens) | 8,16e-3 | 99,31% | — | Δp ≤ 0,03; top-1 ≥ 99% |

**Os kernels contra a CPU**, num modelo aleatório pequeno (duas cabeças de 64, janela de 4, duas bases de RoPE, sequências de 1 a 200 tokens), em cada formato de peso: erro absoluto máximo de 2,2e-6 (`f32`), 2,1e-6 (`f16`) e 1,8e-6 (`q8`), contra a tolerância de 1e-4 **[MEDIDO: `packages/engine/test/encoder.webgpu.js`, nas duas GPUs]**.

**Uma observação:** numa das seis execuções completas de `parity.webgpu.js` na RTX 4070, a variante `f32` falhou com um erro cuja mensagem o filtro da linha de comando não guardou; cinco repetições seguidas, nas mesmas condições, passaram. Fica registrada como não explicada; a CI e as próximas medições dizem se volta.

## 3. Primeira visita

O que uma página baixa para decidir com o artefato padrão: o runtime (`packages/core/src`, `packages/engine/src` e o Tokenizers.js minificado), o tokenizador, o `config.json` e os pesos — brutos e como um servidor estático os envia **[MEDIDO: `bench/results/2026-11-30-k02-primeira-visita-q8f16.json`]**:

| Parte | Bruto | Brotli 11 | gzip 9 |
|---|---:|---:|---:|
| runtime | 115.282 | 34.333 | 38.447 |
| tokenizador (`tokenizer.json`, `tokenizer_config.json`) | 3.583.867 | 483.496 | 636.968 |
| `config.json` | 2.648 | 774 | 876 |
| pesos `q8f16` | 21.789.172 | 20.123.899 | 20.578.484 |
| **total** | **25.490.969** | **20.642.502** | **21.254.775** |

O critério da `K-02` e do `GT` — runtime, pesos e tokenizador até 25 MB na primeira visita — é de bytes baixados: **cumpre**, com 20,6 MB (brotli) ou 21,3 MB (gzip). Os bytes brutos passam dos 25 MB por 0,49 MB, quase todo o tokenizador, que comprime 7,4 vezes. Com a variante `f16`, são 33,7 MB com brotli: não cumpre, e por isso a padrão é a `q8f16`.

## 4. Os kernels: o perfil por kernel e o que mudou

O primeiro kernel de atenção (um workgroup por consulta e cabeça, produto escalar inteiro por thread, chaves lidas da memória global) crescia com L² sem reaproveitar nada. O perfil por kernel (`packages/engine/scripts/profile.mjs`, *timestamp queries*) mostrou o peso: na Intel UHD, com 512 tokens, a atenção era 64 dos 81 ms da passada **[MEDIDO]**. A atenção passou a ser a do `sdpaFastKernel` do upstream, adaptada (blocos em registradores, `vec4`, softmax incremental paralelo; 16 consultas e 64 threads para caber nos 16 KiB padrão — [ORIGIN.md](../../packages/engine/ORIGIN.md)), e a GEMM passou a ler blocos transpostos em `vec4`. Uma passada (`packages/engine/scripts/scaling.mjs`, mediana de 7) **[MEDIDO]**:

| Tokens | Intel UHD antes | Intel UHD depois | RTX 4070 antes | RTX 4070 depois |
|---:|---:|---:|---:|---:|
| 64 | 7,4 ms | 4,4 ms | 1,9 ms | 1,4 ms |
| 512 | 130,3 ms | 26,1 ms | 7,9 ms | 3,2 ms |
| 1.024 | 438,5 ms | 62,7 ms | 17,4 ms | 7,9 ms |

Com 512 tokens, na Intel, a atenção global caiu de 48,0 para 6,4 ms e a por janela de 16,4 para 2,5 ms; as GEMM (≈ 15 ms) passaram a ser o maior custo — a otimização seguinte é da `B-03`.

## 5. Carga

Do disco local para a GPU, num bloco reaproveitado: 148 a 267 ms para 21,5 a 67,2 MB de pesos na GPU **[MEDIDO: diagnóstico de `parity.webgpu.js`, RTX 4070]**. O pico de memória do JS durante a carga, a integridade por bloco e as cargas repetidas são da `K-03`; a memória por decisão e a liberação, da `K-04`.

## 6. O que não se mediu aqui

- Navegador: estas medidas são do Dawn no Node. Os navegadores (Chrome de desktop e o Chromium do emulador Android) entram com a `K-05`, quando o `DecisionModel` estiver sobre o motor.
- Latência: o teste de paridade roda uma requisição por vez, sem aquecimento separado; a medição de latência é da `P-11` e da `P-14`.
- iPhone real: não medido (ADR 0007); o perfil emulado do iPhone entra na `K-03` e na `K-04`.
