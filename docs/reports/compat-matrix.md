# Matriz de navegadores (`A-05`)

Atividade `A-05` do [roadmap](../../ROADMAP.md): a biblioteca em cada navegador e GPU que esta máquina alcança ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md); nunca o Mac mini). A suíte em cada combinação é o harness ([`bench/harness/`](../../bench/harness/)) pelo `DecisionModel`: as 66 requisições do corpus da bancada (156 perguntas, inglês e português), comparadas resposta a resposta com o oráculo de cada modelo ([`tests/fixtures/`](../../tests/fixtures/)). Medido em 2026-11-30 e 2026-12-01. Rótulos como na [metodologia](../METHODOLOGY.md#rotulos).

## 1. A matriz

**Paridade com o oráculo e `decide()` quente** (2 a 4 perguntas por decisão; p50) **[MEDIDO]**. Os dois modelos de cada linha são o TS-Ettin-17M (artefato `q8f16`) e o Laya em inglês (o arquivo F16 publicado):

| Navegador | Compilador WGSL / GPU | TS-Ettin-17M: Δp máx., top-1 | TS-Ettin: p50 | Laya: Δp máx., top-1 | Laya: p50 | Resultados |
|---|---|---|---|---|---|---|
| Chrome estável 158, Windows | Tint (Dawn), D3D12, RTX 4070 | 5,19e-3, 155/156 | 6,8 ms | 7,69e-6, 156/156 | 77 ms | [`…-matriz-stable-ts`](../../bench/results/2026-12-01-matriz-stable-ts.json), [`…-matriz-stable-laya`](../../bench/results/2026-12-01-matriz-stable-laya.json) |
| Edge estável 158, Windows | Tint (Dawn), D3D12, Intel UHD | 5,19e-3, 155/156 | 16,5 ms | 1,47e-5, 156/156 | 818 ms | [`…-matriz-edge-ts`](../../bench/results/2026-12-01-matriz-edge-ts.json), [`…-matriz-edge-laya`](../../bench/results/2026-12-01-matriz-edge-laya.json) |
| Chrome Canary 160, Windows | Tint (Dawn), D3D12, RTX 4070 | 5,19e-3, 155/156 | 7,0 ms | 7,69e-6, 156/156 | 77 ms | [`…-canary-rtx4070-core-som-1`](../../bench/results/2026-11-30-harness-chrome-canary-rtx4070-core-som-1.json), [`…-laya-canary-rtx-4070`](../../bench/results/2026-12-01-laya-canary-rtx-4070.json) |
| Chrome Canary 160, Windows | Tint (Dawn), D3D12, Intel UHD | 5,19e-3, 155/156 | 20 ms | 1,47e-5, 156/156 | 746 ms | [`…-canary-intel-core-som-1`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-1.json), [`…-laya-canary-intel-uhd`](../../bench/results/2026-12-01-laya-canary-intel-uhd.json) |
| **Firefox 160, Windows** | **Naga (wgpu), GPU que o Firefox escolheu** | 5,19e-3, 155/156 | 200 ms | **6,5e-6, 156/156** | 1,0 s | [`…-harness-firefox160-intel-core-som`](../../bench/results/2026-12-01-harness-firefox160-intel-core-som.json), [`…-laya-firefox160`](../../bench/results/2026-12-01-laya-firefox160.json) |
| Chromium 160, emulador Android | Tint (Dawn), Vulkan, RTX 4070 do computador | 5,19e-3, 155/156 | 18 ms | 1,37e-5, 156/156 | 77 ms | [`…-emulador-chromium160-core-som-1`](../../bench/results/2026-11-30-harness-emulador-chromium160-core-som-1.json), [`…-laya-emulador-chromium160-partes`](../../bench/results/2026-12-01-laya-emulador-chromium160-partes.json) |
| Canary 160 com o perfil do iPhone emulado | Tint (Dawn), D3D12, Intel UHD | 5,19e-3, 155/156 | 17,5 ms | 1,47e-5, 156/156 | 733 ms | [`…-canary-intel-core-som-perfil-iphone`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-perfil-iphone.json), [`…-laya-perfil-iphone-canary-intel-uhd`](../../bench/results/2026-12-01-laya-perfil-iphone-canary-intel-uhd.json) |

O orçamento de paridade é o da metodologia. Para o F16 do Laya: Δp ≤ 1e-3 e top-1 igual sempre que a margem da referência é ≥ 0,01. Para o artefato de 8 bits do TS-Ettin: Δp ≤ 0,03. **Todas as combinações cumprem.** O top-1 do TS-Ettin que difere (155/156) é um quase-empate, abaixo da margem de 0,01, e todas as perguntas acima dela batem (138/138). O Laya multilíngue tem as suas próprias linhas no [relatório do Laya](laya-no-navegador.md) (Canary, emulador e perfil do iPhone, todas com paridade).

**As respostas dizem qual compilador e qual GPU rodaram.** O Δp do Laya é o mesmo em cada GPU com o Tint do Chrome, do Edge e do Canary: 7,69e-6 na RTX, 1,47e-5 na Intel. No Firefox, que compila o WGSL com o Naga, é outro: 6,5e-6. O mesmo WGSL roda nos dois compiladores, com a paridade intacta.

## 2. Problemas conhecidos, por navegador

- **Firefox 160: ~100 ms por espera da GPU** **[MEDIDO: sonda com um buffer de 256 B]**. Cada `mapAsync` e cada `queue.onSubmittedWorkDone()` leva ~100 ms, contra menos de 1 ms no Chrome. Parece um intervalo de consulta do Firefox. Uma decisão do TS-Ettin com 3 ou 4 perguntas espera duas vezes (a fila de mais de 2 command buffers e a leitura final): daí o piso de 200 ms. O motor só espera a fila a cada 2 command buffers porque o WebKit pode travar com uma fila longa (ROADMAP §6.2, decisão 9); isso não muda por causa do Firefox sem medir o Safari. Correção e memória estão iguais às do Chrome.
- **Firefox antes do 141: sem WebGPU** **[MEDIDO: sonda no Firefox 137]**. `navigator.gpu` não existe, e a biblioteca responde `"unavailable"`, por decisão ([ADR 0010](../adr/0010-da-01-sem-webgpu.md)), não por falha.
- **Firefox não expõe o fornecedor da GPU** (`adapter.info` vazio). A GPU que ele escolheu não fica registrada. A latência do Laya (1,0 s) sugere a Intel UHD **[HIPÓTESE]**.
- **Chrome e Edge no Windows** escolhem a GPU pela preferência do Windows, não pela `powerPreference` da página: o Chrome estável desta máquina está configurado para a RTX, e o Edge e o Canary usam a Intel.
- **Chromium no Android (emulador):** o `Cache.put()` recusa uma entrada do tamanho do Laya, então os arquivos grandes vão em partes de 128 MiB ([relatório do Laya](laya-no-navegador.md)). O WebGPU só existe com as flags do emulador (`--enable-unsafe-webgpu --enable-features=Vulkan`), e a GPU é a do computador.

## 3. Compiladores de WGSL

| Compilador | Onde roda | Estado |
|---|---|---|
| Tint (Dawn) | Chrome, Edge, Canary, o Chromium do Android e a CI (`webgpu` no Node) | todo o WGSL do motor, em cada pipeline dos testes **[MEDIDO]** |
| Naga (wgpu) | Firefox 160 | os kernels do TS-Ettin e do Laya (encoder, cabeça, embeddings em partes) compilam e dão as respostas do oráculo **[MEDIDO]**. Os de 8 bits nas matrizes não foram exercitados, porque nenhum modelo do catálogo os usa |
| WebKit (Safari) | só em aparelhos da Apple | **não medido** nesta máquina |

## 4. O que não foi medido

O Safari (macOS e iOS) e o compilador de WGSL do WebKit; o Chrome do Mac (Metal); Android com GPU de celular; Firefox fora do Windows. Todos pedem aparelhos que esta máquina não tem. Com o laboratório de aparelho, entram quando o dono liberar o Mac mini ou um aparelho.

## 5. Como repetir

```bash
# Chrome, Edge e Canary (Windows): --browser stable | edge | canary
node bench/spike-mobile/run-desktop.mjs --browser edge --no-api --fresh --profile <pasta> --click "#go" \
  --result <nome> --url "http://localhost:8392/harness/?engine=core-som&preference=capability&name=<nome>"

# Firefox, pelo WebDriver BiDi (sem o protocolo do Chrome)
node bench/spike-mobile/run-firefox.mjs --fresh --profile <pasta> --click "#go" \
  --result <nome> --url "http://localhost:8392/harness/?engine=core-som&name=<nome>"
```

A paridade de uma execução contra o oráculo: `python3 bench/harness/parity.py bench/results/<nome>.json ts-ettin-17m` (ou `laya-en`, `laya-multilingual`).
