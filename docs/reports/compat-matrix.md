# Matriz de navegadores (`A-05` e `R-09`)

Atividades `A-05` e `R-09` do [roadmap](../../ROADMAP.md): a biblioteca em cada navegador e GPU que esta máquina alcança ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)); o Safari do macOS foi medido no **Mac mini M1**, por autorização do dono em 2026-12-02 (a [skill `macmini`](https://github.com/frederico-kluser/macmini) governa a bancada, e a regra anterior de «não usar o Mac mini» fica substituída pela decisão registada no plano de 2026-12-02). A `A-05` mediu o TS-Ettin-17M e o Laya em inglês, antes das ADRs 0014 e 0015; a `R-09` repete a matriz com o **Laya multilíngue**, o único modelo do catálogo e o que o produto entrega. A suíte em cada combinação é o harness ([`bench/harness/`](../../bench/harness/)) pelo `DecisionModel`: as 66 requisições do corpus da bancada (156 perguntas, 80 em inglês e 76 em português), comparadas resposta a resposta com o oráculo de cada modelo ([`tests/fixtures/`](../../tests/fixtures/)). Rótulos como na [metodologia](../METHODOLOGY.md#rotulos).

**Ambiente [MEDIDO]** — Acer Predator PHN16-72 (Windows 11 Home 10.0.26200, Intel i9-14900HX, 32 GB), a máquina da [ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md). As versões e as GPUs saem de cada execução (`environment` do resultado): Chrome estável **158.0.8127.91**, Edge estável **158.0.4370.45**, Chrome Canary **160.0.8174.2**, Firefox **160.0.1** e o Chromium **160.0.8195.0** do emulador Android (Android 16, AVD `jev_playstore_36`, GPU do computador por Vulkan). As GPUs são as do adaptador WebGPU medido: RTX 4070 Laptop (`nvidia`/`lovelace`) no Chrome estável (D3D12) e no emulador (Vulkan); Intel UHD (`intel`/`gen-12lp`) no Edge e no Canary. O Firefox não expõe o fornecedor do adaptador (o WebGL dele diz `Intel, Intel(R) HD Graphics`).

**Ambiente do Safari [MEDIDO]** — Mac mini M1 (`Macmini9,1`), 16 GB, macOS **27.2** (26B123), Safari **27.2** (22625.2.8.11.9), com a WebGPU sobre Metal. A sonda de 2026-12-02 confirma `navigator.gpu` e `requestAdapter()` com adaptador, limites de 2 GB por buffer (`maxBufferSize` 2.147.483.644 B) e as features `shader-f16`, `timestamp-query` e `texture-compression-*`; está em [`bench/results/2026-12-02-a05-sonda-safari-macmini.json`](../../bench/results/2026-12-02-a05-sonda-safari-macmini.json) **[MEDIDO]**.

## 1. A matriz do Laya multilíngue (`R-09`)

**Paridade com o oráculo e `decide()` quente por navegador** **[MEDIDO]**. O modelo é o `laya-multilingual` da revisão `44240c3` (643.835.514 B em F16, fixado por SHA-256 no [catálogo](../../models/catalog.json)); a biblioteca o escolheu em todas as combinações (`tier laya-multilingual/original`, `preference: "capability"`, execução no *worker*). Cada execução fez 200 decisões quentes depois de 3 descartadas, com 2 a 4 perguntas por decisão. Na paridade, Δp é a maior diferença absoluta de probabilidade por opção e o top-1 é contado só onde a margem da referência é ≥ 0,01 (quase-empates não são critério, [metodologia §6](../METHODOLOGY.md#paridade)).

| Navegador | Compilador WGSL / GPU | Δp máx., top-1 (margem ≥ 0,01) | `decide()` quente: p50 / p95 | `availability()` | Resultados |
|---|---|---|---|---|---|
| Chrome estável 158, Windows | Tint (Dawn), D3D12, RTX 4070 | 1,73e-5, 156/156 (153/153) | **38 ms / 67 ms** | `downloadable` → `available` | [`…-chrome-stable-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-chrome-stable-r1.json), [`-r2`](../../bench/results/2026-12-01-r09-laya-multilingue-chrome-stable-r2.json) |
| Edge estável 158, Windows | Tint (Dawn), D3D12, Intel UHD | 1,10e-5, 156/156 (153/153) | **275 ms / 1,13 s** | `downloadable` → `available` | [`…-edge-stable-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-edge-stable-r1.json), [`-r2`](../../bench/results/2026-12-01-r09-laya-multilingue-edge-stable-r2.json), [`-r3`](../../bench/results/2026-12-01-r09-laya-multilingue-edge-stable-r3.json) |
| Chrome Canary 160, Windows | Tint (Dawn), D3D12, Intel UHD | 1,10e-5, 156/156 (153/153) | **293 ms / 1,21 s** | `downloadable` → `available` | [`…-chrome-canary-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-chrome-canary-r1.json), [`-r2`](../../bench/results/2026-12-01-r09-laya-multilingue-chrome-canary-r2.json) |
| Firefox 160, Windows | Naga (wgpu), GPU que o Firefox escolheu | 1,24e-5, 156/156 (153/153) | **402 ms / 1,41 s** | `downloadable` → `available` | [`…-firefox-160-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-firefox-160-r1.json), [`-r2`](../../bench/results/2026-12-01-r09-laya-multilingue-firefox-160-r2.json) |
| Chromium 160.0.8195, emulador Android | Tint (Dawn), Vulkan, RTX 4070 do computador | 1,24e-5, 156/156 (153/153) | **27,6 ms / 62,2 ms** | `downloadable` → `available` | [`…-emulador-chromium160-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-emulador-chromium160-r1.json), [`-r2`](../../bench/results/2026-12-01-r09-laya-multilingue-emulador-chromium160-r2.json) |
| **Safari 27.2, Mac mini M1** | **WebKit (Metal), Apple M1** | **7,22e-6, 156/156 (153/153)** | **198 ms / 757 ms** | `available` (sonda) | [`…-safari-27.2-r1`](../../bench/results/2026-12-02-r09-laya-multilingue-safari-27.2-r1.json), [`-r2`](../../bench/results/2026-12-02-r09-laya-multilingue-safari-27.2-r2.json) |

- **Todas as combinações cumprem a tolerância.** O pior Δp é 1,73e-5, contra Δp ≤ 1e-3 da metodologia para o motor contra o oráculo em F16; o top-1 é 156/156 em todas e 153/153 quando se contam só as perguntas com margem ≥ 0,01 da referência. As três perguntas que ficam fora dessa conta têm margem da referência abaixo de 0,01. **[MEDIDO]**
- **Por idioma:** inglês, 80 perguntas, Δp máximo de 5,90e-6 a 1,24e-5 e top-1 78/78 em todos os navegadores; português, 76 perguntas, Δp máximo de 9,76e-6 a 1,73e-5 e top-1 75/75 em todos. **[MEDIDO]**
- **O que é comparado.** As 156 perguntas do corpus da bancada estão todas nas 338 requisições do oráculo (`tests/fixtures/laya-multilingual/reference.json`): o `parity.py` não deixou nenhuma sem referência. A paridade das 338 requisições inteiras foi medida no Dawn em Node na [`C-04`](laya-no-navegador.md): Δp ≤ 1,73e-5 e top-1 326/326 com o mesmo oráculo. **[MEDIDO]**
- **O Δp máximo depende da GPU e do compilador,** como na matriz antiga: 1,73e-5 na RTX pelo D3D12 do Chrome estável; 1,10e-5 na Intel UHD do Edge e do Canary; 1,24e-5 no Naga do Firefox e no Vulkan do emulador. O mesmo WGSL roda nos dois compiladores com a paridade intacta. **[MEDIDO]**
- **Repetibilidade.** Duas execuções por navegador, a segunda com os pesos já no armazenamento do navegador: coeficiente de variação do p50 de 0,13% (Chrome estável), 7,3% (Edge, em três execuções), 0,50% (Canary), 0% (Firefox) e 0,18% (emulador) — dentro dos 10% da [metodologia](../METHODOLOGY.md#medicao). A tabela usa a primeira execução de cada navegador, a de primeira visita. **[MEDIDO]**
- **Primeira decisão:** 11,7 s no Chrome estável, 12,1 s no Edge, 14,3 s no Canary, 24,9 s no Firefox e 19,2 s no emulador, com os 644 MB vindos do servidor local da bancada (no emulador, em partes de 128 MiB pelo `adb reverse`); com os pesos guardados, 3,0 s, 4,6 s, 6,2 s, 22,2 s e 4,9 s. Nenhuma das cinco combinações teve tarefa longa ou falha; as duas sessões seguidas terminaram em todas. **[MEDIDO]**
- **Onde não há WebGPU, `availability()` responde `"unavailable"`:** controle negativo com o Firefox 160 e `dom.webgpu.enabled=false` — `navigator.gpu` ausente, `availability()` `"unavailable"`, `create()` recusando com `NotSupportedError` e o motivo gravado no resultado ([`…-firefox-160-sem-webgpu`](../../bench/results/2026-12-01-r09-laya-multilingue-firefox-160-sem-webgpu.json)). **[MEDIDO]** É a resposta que a [ADR 0010](../adr/0010-da-01-sem-webgpu.md) manda dar; nenhuma das cinco combinações da lista ficou sem WebGPU nesta máquina.
- **Safari 27.2 no Mac mini:** paridade de **7,22e-6** e top-1 **156/156** (153/153 com margem ≥ 0,01), `decide()` quente **198/198 ms** (p50) e **757/769 ms** (p95) nas duas repetições; as duas sessões seguidas terminaram, sem falhas, com **269,5 MB** de GPU viva e a primeira decisão em **1,38–1,41 s**. A repetição usa os pesos já no OPFS; o coeficiente de variação do p50 é **1,0%**. **[MEDIDO]** Os resultados foram obtidos com o modo de bancada `lab=no-gesture` (a URL fica gravada no resultado), porque o Mac mini não tem a automação WebDriver do Safari autorizada; o caminho de produção com gesto não foi alterado — o modo só dispensa o clique exigido pelo harness, e a biblioteca continua a exigir ativação em uso normal. **[MEDIDO]**
- **O Chromium do emulador só tem WebGPU com as flags** `--enable-unsafe-webgpu --enable-features=Vulkan --ignore-gpu-blocklist` (sem elas `requestAdapter()` devolve `null`; [EMULADOR.md, seção 7](../../bench/spike-mobile/EMULADOR.md#7-webgpu-no-emulador-chromium-x86-64-e-gpu-do-host)). As medições desta tabela usaram-nas. **[MEDIDO]**

## 2. A matriz da `A-05` (registro)

A matriz antiga, com o TS-Ettin-17M (artefato `q8f16`) e o Laya em inglês (o arquivo F16 publicado), mantida como registro: o modelo em inglês saiu do catálogo ([ADR 0014](../adr/0014-so-o-laya-multilingue.md)) e o TS-Ettin saiu com a [ADR 0015](../adr/0015-sem-modelos-pequenos.md). Medida em 2026-11-30 e 2026-12-01.

| Navegador | Compilador WGSL / GPU | TS-Ettin-17M: Δp máx., top-1 | TS-Ettin: p50 | Laya: Δp máx., top-1 | Laya: p50 | Resultados |
|---|---|---|---|---|---|---|
| Chrome estável 158, Windows | Tint (Dawn), D3D12, RTX 4070 | 5,19e-3, 155/156 | 6,8 ms | 7,69e-6, 156/156 | 77 ms | [`…-matriz-stable-ts`](../../bench/results/2026-12-01-matriz-stable-ts.json), [`…-matriz-stable-laya`](../../bench/results/2026-12-01-matriz-stable-laya.json) |
| Edge estável 158, Windows | Tint (Dawn), D3D12, Intel UHD | 5,19e-3, 155/156 | 16,5 ms | 1,47e-5, 156/156 | 818 ms | [`…-matriz-edge-ts`](../../bench/results/2026-12-01-matriz-edge-ts.json), [`…-matriz-edge-laya`](../../bench/results/2026-12-01-matriz-edge-laya.json) |
| Chrome Canary 160, Windows | Tint (Dawn), D3D12, RTX 4070 | 5,19e-3, 155/156 | 7,0 ms | 7,69e-6, 156/156 | 77 ms | [`…-canary-rtx4070-core-som-1`](../../bench/results/2026-11-30-harness-chrome-canary-rtx4070-core-som-1.json), [`…-laya-canary-rtx-4070`](../../bench/results/2026-12-01-laya-canary-rtx-4070.json) |
| Chrome Canary 160, Windows | Tint (Dawn), D3D12, Intel UHD | 5,19e-3, 155/156 | 20 ms | 1,47e-5, 156/156 | 746 ms | [`…-canary-intel-core-som-1`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-1.json), [`…-laya-canary-intel-uhd`](../../bench/results/2026-12-01-laya-canary-intel-uhd.json) |
| **Firefox 160, Windows** | **Naga (wgpu), GPU que o Firefox escolheu** | 5,19e-3, 155/156 | 200 ms | **6,5e-6, 156/156** | 1,0 s | [`…-harness-firefox160-intel-core-som`](../../bench/results/2026-12-01-harness-firefox160-intel-core-som.json), [`…-laya-firefox160`](../../bench/results/2026-12-01-laya-firefox160.json) |
| Chromium 160, emulador Android | Tint (Dawn), Vulkan, RTX 4070 do computador | 5,19e-3, 155/156 | 18 ms | 1,37e-5, 156/156 | 77 ms | [`…-emulador-chromium160-core-som-1`](../../bench/results/2026-11-30-harness-emulador-chromium160-core-som-1.json), [`…-laya-emulador-chromium160-partes`](../../bench/results/2026-12-01-laya-emulador-chromium160-partes.json) |
| Canary 160 com o perfil do iPhone emulado | Tint (Dawn), D3D12, Intel UHD | 5,19e-3, 155/156 | 17,5 ms | 1,47e-5, 156/156 | 733 ms | [`…-canary-intel-core-som-perfil-iphone`](../../bench/results/2026-11-30-harness-chrome-canary-intel-core-som-perfil-iphone.json), [`…-laya-perfil-iphone-canary-intel-uhd`](../../bench/results/2026-12-01-laya-perfil-iphone-canary-intel-uhd.json) |

O orçamento de paridade é o da metodologia. Para o F16 do Laya: Δp ≤ 1e-3 e top-1 igual sempre que a margem da referência é ≥ 0,01. Para o artefato de 8 bits do TS-Ettin: Δp ≤ 0,03. **Todas as combinações cumprem.** O top-1 do TS-Ettin que difere (155/156) é um quase-empate, abaixo da margem de 0,01, e todas as perguntas acima dela batem (138/138).

**As respostas dizem qual compilador e qual GPU rodaram.** No Chrome, no Edge e no Canary com o Tint, o Δp do Laya em inglês é 7,69e-6 na RTX e 1,47e-5 na Intel. No Firefox, que compila o WGSL com o Naga, é outro: 6,5e-6. O mesmo WGSL roda nos dois compiladores, com a paridade intacta.

## 3. Problemas conhecidos, por navegador

- **Firefox 160: ~100 ms por espera da GPU** **[MEDIDO: sonda com um buffer de 256 B]**. Cada `mapAsync` e cada `queue.onSubmittedWorkDone()` leva ~100 ms, contra menos de 1 ms no Chrome. Parece um intervalo de consulta do Firefox. Uma decisão do TS-Ettin com 3 ou 4 perguntas espera duas vezes (a fila de mais de 2 command buffers e a leitura final): daí o piso de 200 ms. O motor só espera a fila a cada 2 command buffers porque o WebKit pode travar com uma fila longa (ROADMAP §6.2, decisão 9); isso não muda por causa do Firefox sem medir o Safari. Correção e memória estão iguais às do Chrome.
- **Firefox não expõe o fornecedor da GPU** (`adapter.info` vazio). A GPU que ele escolheu não fica registrada; nesta máquina o WebGL do Firefox diz `Intel, Intel(R) HD Graphics`, e a latência do Laya multilíngue (402 ms, contra 293 ms do Canary na Intel UHD) é compatível com uma GPU integrada **[HIPÓTESE]**.
- **Firefox antes do 141: sem WebGPU** **[MEDIDO: sonda no Firefox 137]**. `navigator.gpu` não existe, e a biblioteca responde `"unavailable"`, por decisão ([ADR 0010](../adr/0010-da-01-sem-webgpu.md)), não por falha. O controle negativo da seção 1 repete essa resposta no Firefox 160 com a preferência `dom.webgpu.enabled=false` **[MEDIDO]**.
- **Chrome e Edge no Windows** escolhem a GPU pela preferência do Windows, não pela `powerPreference` da página: o Chrome estável desta máquina está configurado para a RTX, e o Edge e o Canary usam a Intel.
- **Chromium no Android (emulador):** o `Cache.put()` recusa uma entrada do tamanho do Laya em inglês, então os arquivos grandes vão em partes de 128 MiB ([relatório do Laya](laya-no-navegador.md)); o multilíngue, com 644 MB, também foi baixado em partes nesta medição. O WebGPU só existe com as flags do emulador (`--enable-unsafe-webgpu --enable-features=Vulkan --ignore-gpu-blocklist`), e a GPU é a do computador, por Vulkan.
- **A matriz depende da máquina compartilhada.** As execuções da `R-09` aconteceram enquanto outros agentes rodavam testes na mesma máquina; o Edge, o mais sensível a isso, teve três execuções para fechar o CV (7,3%). Os resultados guardam o ambiente de cada execução; a repetição descarta a hipótese de deriva do navegador.

## 4. Compiladores de WGSL

| Compilador | Onde roda | Estado |
|---|---|---|
| Tint (Dawn) | Chrome, Edge, Canary, o Chromium do Android e a CI (`webgpu` no Node) | todo o WGSL do motor, em cada pipeline dos testes **[MEDIDO]**; o Laya multilíngue deu a paridade da seção 1 em todas as GPUs **[MEDIDO]** |
| Naga (wgpu) | Firefox 160 | os kernels do TS-Ettin e do Laya (encoder, cabeça, embeddings em partes) compilam e dão as respostas do oráculo; o Laya multilíngue deu paridade de 1,24e-5 e top-1 156/156 **[MEDIDO]**. Os de 8 bits nas matrizes não foram exercitados, porque nenhum modelo do catálogo os usa |
| WebKit (Safari) | Safari 27.2 do Mac mini M1 (Metal) | o Laya multilíngue compila e dá a paridade e os tempos da seção 1 **[MEDIDO]**; o Safari do iOS ainda não tem paridade/tempos (só a execução funcional no iPhone do dono) |

## 5. O que não foi medido

- **Safari do iOS com paridade e tempos:** o iPhone do dono correu o Laya em 2026-12-02 (Safari 26, WebGPU, 678,21 MB servidos e decisão no aparelho), mas sem os números de paridade/p50/p95; a automação do iPhone não está disponível nesta bancada. A execução funcional fica registada em [`iphone-real-2026-12-02.md`](iphone-real-2026-12-02.md) e no plano de 2026-12-02.
- **Chrome do Mac (Metal):** não medido; o Mac mini está disponível para isso numa próxima rodada.
- **Android com GPU de celular:** por decisão do dono, o Android fica no emulador; não haverá aparelho físico neste ciclo.
- **Firefox fora do Windows:** não medido.

## 6. Como repetir

A matriz inteira da `R-09` (dois por navegador, com a paridade de cada execução) está em [`matrix-r09.sh`](../../bench/spike-mobile/matrix-r09.sh); o servidor da bancada serve o cache de modelos em `/models/`:

```bash
# 1. o servidor da bancada, numa janela (porta 8392; sem compressão, como nestas medidas)
cd bench/spike-mobile && node serve.mjs --port 8392 --no-compress

# 2. a matriz: Chrome estável, Edge, Canary e Firefox, duas execuções cada, 200 decisões quentes
bash bench/spike-mobile/matrix-r09.sh --port 8392

#    o Chromium 160 do emulador Android (emulador da android-agent-skill com a GPU do computador;
#    EMULADOR.md, seção 7): sobe-se o aparelho e roda-se só a linha do Android
bash bench/spike-mobile/matrix-r09.sh --browsers android --port 8392

# 3. a paridade de uma execução (o script já a imprime), e um teste rápido de fumaça
python3 bench/harness/parity.py bench/results/<execução>.json laya-multilingual
bash bench/spike-mobile/matrix-r09.sh --browsers stable --warm 20 --reps 1 --port 8392
```

O controle negativo da WebGPU desligada:

```bash
node bench/spike-mobile/run-firefox.mjs --fresh --profile "$TEMP/som-r09-firefox-sem-webgpu" \
  --result 2026-12-01-r09-laya-multilingue-firefox-160-sem-webgpu \
  --url "http://localhost:8392/harness/?engine=core-som&preference=capability&warm=200&name=<nome>" \
  --prefs '{"dom.webgpu.enabled": false}'
```

Para as combinações da `A-05` (registro), os executores são os mesmos:

```bash
# Chrome, Edge e Canary (Windows): --browser stable | edge | canary
node bench/spike-mobile/run-desktop.mjs --browser edge --no-api --fresh --profile <pasta> --click "#go" \
  --result <nome> --url "http://localhost:8392/harness/?engine=core-som&preference=capability&name=<nome>"

# Firefox, pelo WebDriver BiDi (sem o protocolo do Chrome)
node bench/spike-mobile/run-firefox.mjs --fresh --profile <pasta> --click "#go" \
  --result <nome> --url "http://localhost:8392/harness/?engine=core-som&name=<nome>"
```

A paridade de uma execução contra o oráculo: `python3 bench/harness/parity.py bench/results/<nome>.json ts-ettin-17m` (ou `laya-en`, `laya-multilingual`).
