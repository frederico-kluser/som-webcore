# Google MediaPipe Decision Maker vs SOM WebCore — Laya, browser, same corpus

**Data:** 2026-12-03. **Estado:** preliminar — uma execução por ambiente, automedida, sem replicação independente (ver §8). **Modelo:** Laya multilíngue, só decisão (`boolean`/`choice`/`score`), sem LLM.
**Kit comparado:** `@mediapipe/tasks-decision` 1.2.3 + `laya_s256.task` (678 477 844 B, SHA-256 `8cb730b8…64c24e`).
**Motor do projeto:** `@som-web/core` + `@som-web/engine` sobre o Laya multilíngue F16 (643 835 514 B + tokenizer), revisão `44240c3`.
**Pergunta:** rodar o kit do Google no mesmo corpus e comparar com o motor do projeto; decidir se vale parar o projeto e colaborar com o kit.

> Todos os números são **[MEDIDO]** nesta sessão, nesta máquina e no Mac mini, salvo onde indicado. As medições são automedição (o projeto mede o seu próprio motor); não há replicação de terceiros.

## 1. Resumo

- **Mesmo modelo, resultados equivalentes.** Nas 156 decisões de pergunta do corpus, o kit e o SOM WebCore concordam no rótulo em **98,72%** (154/156). As duas discordâncias são empates matemáticos: `is_spam` com P(true) 0,498 vs 0,517 e uma pergunta de `score` com distribuição praticamente uniforme (1,995 vs 2,003 de score). Não há evidência de diferença de qualidade entre os dois nesta amostra.
- **O SOM WebCore é mais rápido no p50 em todas as quatro combinações medidas:** 2,1× no Chrome/RTX 4070, 6,7× no Chrome/Mac M1, 1,95× no Safari/M1 e 2,05× no Chromium do emulador Android. No p95, o SOM ganha em três (1,3× a 1,8×) e **perde no Safari** (757 ms vs 392 ms): o kit tem cauda melhor no WebKit do Mac.
- **O kit usa mais memória:** no Android, PSS de pico **1 614,9 MiB vs 698,5 MiB** (2,3×); no Windows, renderer RSS **1 685 MiB vs 788 MiB** e GPU dedicada **665 MiB vs 602 MiB**; no macOS, renderer footprint **1 568 MiB vs 341 MiB** e GPU footprint **957 MiB vs 337 MiB**.
- **O kit é mais lento a arrancar:** primeira decisão (navegação → primeiro resultado) 21,7 s vs 9,0 s no Windows; 25,2 s vs 8,2 s no Chrome/Mac; 6,5 s vs 3,9 s no Safari; 57,5 s vs 27,0 s no emulador Android. Parte disso é o primeiro `evaluate()` compilar o esquema; em produção, `setSchema`/`classify` pode reduzir o arranque.
- **O kit é a via oficial e multiplataforma; o SOM é a via da API padrão e da medição independente.** O kit roda em Web, Android, iOS, Python e Flutter e tem API própria (multimodal, Jev/JSON Schema, batch, `predictionSet`, `prewarm`). O SOM implementa a superfície `DecisionModel` do Chrome e mede paridade entre motores, com OPFS e sem telemetria. O ponto fraco do kit no browser: WebGPU obrigatório, WebKit só com Laya, GLiNER sem browser, contexto de 256 tokens no bundle `s256` (o corpus tem itens longos) e sem download partilhado entre sites.
- **iPhone simulado: não há WebGPU.** `navigator.gpu` existe, mas `requestAdapter()` devolve `null` (Safari 27.0, iOS 27.0, Xcode 27.1). O motor do SOM **não roda** ali; o kit só tem o caminho CPU (ver §7). A comparação WebKit/Apple útil é o Safari 27.2 do Mac com WebGPU.
- **Recomendação:** **não desligar o projeto; congelar a expansão do motor e transformá-lo em camada de conformidade/benchmark + polyfill, colaborando com o kit.** Se o objetivo for apenas “ter decisões no browser”, o kit já resolve e o motor é dispensável; se o objetivo for a API padrão, a evidência independente e o mobile, o projeto ainda tem valor — mas não deve competir em distribuição com o kit. Detalhe em §9.

## 2. Método

- **Corpus:** o corpus fixo do marco T (`bench/spike-mobile/corpus.json`): 66 entradas, 13 esquemas, 34 em inglês e 32 em português, `boolean`, `choice` de 2 a 8 opções e `score` de 4 a 5 níveis; quatro itens longos (≈300–500 tokens).
- **Protocolo:** uma decisão por item; todos os itens uma vez (first pass); 3 aquecimentos; **100 decisões quentes** em rodízio; estatísticas p50/p95/p99 por interpolação linear; o JSON guarda as respostas para a comparação.
- **SOM:** harness `bench/harness/` com `engine=core-som`, `model=laya-multilingual`, `preference=capability`, `languages=pt,en`; o modelo é servido localmente e guardado no OPFS, verificado bloco a bloco por SHA-256. Nenhuma rede durante `decide()`.
- **Kit:** página `bench/spike-mobile/kit/` com `DecisionMaker.evaluate(input, schema)` por item, `delegate: GPU` (confirmado no relatório), `maxNumTokens: 256`, o mesmo corpus e o mesmo rodízio; o modelo é servido localmente e o page report diz qual delegate foi usado.
- **Máquinas:**
  - Acer Windows 11, Chrome 158.0.8127.91, RTX 4070 Laptop;
  - Mac mini M1 (16 GB), macOS 27.2, Chrome 158.0.8127.107 e Safari 27.2;
  - Chromium 160.0.8195.0 no emulador Android `jev_playstore_36` (Android 16/API 36, GPU do host por Vulkan; não é um telemóvel real).
  - Simulador iPhone 18 Pro (iOS 27.0), Safari 27.0 — sem WebGPU (ver §7).
- **Memória:** no Windows, RSS/privado do processo e contadores `GPU Process Memory` (`desktop-memory.mjs`); no macOS, RSS + `phys_footprint`; no Android, PSS de cada processo do Chrome (`dumpsys meminfo`); no harness, os bytes de GPU vivos do motor; no kit não há API de memória de GPU, por isso a memória do kit é a dos processos do navegador.
- **Comparação de respostas:** rótulo vencedor por pergunta, MAE das probabilidades alinhadas por rótulo e diferença absoluta entre o `score` do harness (Chrome 160, `Σ i·pᵢ`) e o `expectedScore` do kit. `confidence` **não** é comparada: as duas APIs definem-na de forma diferente.

## 3. Latência

Valores em ms; “primeira decisão” = da navegação até a primeira resposta. `p50/p95` = 100 decisões quentes.

| Ambiente | SOM p50 / p95 | Kit p50 / p95 | p50 SOM÷kit | p95 SOM÷kit | 1.ª decisão SOM / kit |
|---|---:|---:|---:|---:|---:|
| Acer, Chrome 158, RTX 4070 | **38,4 / 67,2** | 80,9 / 86,5 | 0,47 | 0,78 | **9,0 s** / 21,7 s |
| Mac mini, Chrome 158, M1/Metal | **118,0 / 438,8** | 789,7 / 797,8 | 0,15 | 0,55 | **8,2 s** / 25,2 s |
| Mac mini, Safari 27.2, M1/WebGPU | **199,0** / 757,0 | 387,0 / **392,1** | 0,51 | 1,93 | **3,9 s** / 6,5 s |
| Acer, Chromium 160 no emulador Android (GPU do host) | **45,4 / 91,3** | 93,3 / 140,0 | 0,49 | 0,65 | **27,0 s** / 57,5 s |
| iPhone simulado (iOS 27.0, sem WebGPU) | não roda (sem adaptador) | ver §7 | — | — | — |

- **Acer:** first pass do SOM 38,5/69,3; kit 79,3/85,0. O kit é mais estável (p95 86,5) do que o SOM (p95 67,2 já é bom; o SOM tem picos até 304 ms no first pass).
- **Mac Chrome:** o kit é ~6,7× mais lento no p50 (790 ms). O Safari do mesmo Mac dá 387 ms, o que torna o resultado do Chrome/Mac o caso mais desfavorável ao kit nesta matriz; não foi possível confirmar no console se houve fallback interno para CPU.
- **Safari:** o SOM é ~2× mais rápido no p50, mas o kit é ~1,9× melhor no p95. O kit tem distribuição bimodal (mín. 128 ms) e cauda curta; o SOM tem cauda longa (p95 757 ms).
- **Android:** o kit é ~2× mais lento no p50 e ~1,5× no p95; o create do kit (32,5 s) inclui o download do bundle de 678 MB por `adb reverse`; o SOM (23,5 s) inclui 644 MB.
- **Primeiro `evaluate`:** no kit, a primeira decisão inclui a compilação do esquema (15,6 s no Acer; 15,7 s no Mac; 2,1 s no Safari; 25,0 s no Android); no SOM, a primeira decisão inclui a primeira passada do motor. Uma integração que fixe o esquema (`setSchema` + `classify`) deve reduzir o arranque do kit; não foi medido.

## 4. Memória

| Ambiente | SOM | Kit | Nota |
|---|---:|---:|---|
| Acer / Chrome | GPU viva **269,5 MB**; renderer RSS **788 MiB**; GPU dedicada **602 MiB** | renderer RSS **1 685 MiB**; GPU dedicada **665 MiB** | O kit mantém o `.task` (678 MB) e o runtime no renderer; o SOM mantém a tabela de embeddings fora da GPU. |
| Mac / Chrome | GPU viva **269,5 MB**; GPU footprint 337 MiB; renderer footprint **341 MiB** | GPU footprint **957 MiB**; renderer footprint **1 568 MiB** | `phys_footprint`; o kit pede ~4,6× mais no renderer. |
| Android / Chromium 160 | PSS pico **698,5 MiB** (mediana 614,6) | PSS pico **1 614,9 MiB** (mediana 1 465,6) | PSS de todos os processos do Chrome; o kit ocupa ~2,3× mais. |
| Mac / Safari | GPU viva **269,5 MB**; heap JS pequeno | sem amostragem de processos | Para o kit no Safari só há o heap JS; a memória de GPU não é exposta. |

- **SOM:** 269,5 MB de GPU viva é o valor do motor em todos os ambientes (tabela fora da GPU), e `destroy()` devolve tudo (0 no fim).
- **Kit:** não expõe memória de GPU; os números são do processo. No Android, o PSS de pico ocorre durante a carga do modelo e a primeira passada; a mediana mostra que o footprint se mantém alto (1,4–1,5 GiB) durante o uso.

## 5. Qualidade (mesmo modelo, mesma pergunta)

156 decisões de pergunta (66 entradas × 1–3 perguntas), idênticas em todos os quatro ambientes:

| Tipo | n | Concordância do rótulo | MAE das probabilidades | \|Δ score\| |
|---|---:|---:|---:|---:|
| Geral | **156** | **98,72%** (154/156) | **0,0739** | **0,2705** |
| `choice` | 72 | **100%** | 0,0203 | — |
| `boolean` | 41 | 97,56% | 0,1425 | — |
| `score` | 43 | 97,67% | 0,0981 | 0,2705 |

- **As duas discordâncias são empates, não erros de qualidade:**
  - `en-33 / is_spam`: SOM `false` com P(true) = **0,4975**; kit `true` com P(true) = **0,5165**. A 2,7 pontos percentuais do limiar.
  - `pt-06 / urgencia`: SOM rótulo `1`, kit rótulo `5`, mas as distribuições são praticamente uniformes (≈0,20 em cada nível) e o score é **1,995 vs 2,003** — o `argmax` muda por ruído de arredondamento, não por uma diferença de julgamento.
- **A concordância é idêntica nas quatro máquinas** (mesmo corpus, mesmos rótulos, mesmas probabilidades), o que confirma que os dois estão a executar a mesma família de modelo e que a comparação é determinística.
- **O que não foi medido:** a qualidade contra um gabarito humano (a `C-09`/`R-08` do projeto mede a acurácia provisória do Laya: 65,3% em pt-BR e 64,0% em inglês). Esta ronda mede **equivalência entre implementações**, não acurácia. O kit não foi comparado com o oráculo PyTorch do projeto; o SOM já tem paridade medida com esse oráculo (Δp ≤ 1,73e-5, top-1 156/156).
- **Contexto:** o bundle do kit é `s256` (256 tokens); quatro itens do corpus têm 300–500 tokens e são truncados pelo kit. O SOM usa a janela de 8192 tokens do catálogo. A concordância alta apesar disso sugere que o truncamento não mudou os rótulos nesta amostra, mas é uma diferença real de contrato: para textos longos, o kit `s256` não é equivalente ao SOM. Existe `laya_s512` (679 MB) para 512 tokens.

## 6. Tudo o mais que separa as duas propostas

| Dimensão | SOM WebCore | MediaPipe Decision Maker |
|---|---|---|
| **API** | `DecisionModel` do Chrome: `availability/create/decide/destroy`, `boolean`/`choice`/`score`, mesmas validações e mensagens; extensões de progresso do RFC-0006 | API própria: `DecisionMaker.evaluateBoolean/Choice/Score`, `evaluate/evaluateBatch/classify`, `setSchema`, `prewarm`, `predictionSet`, Jev e JSON Schema; **não** é a superfície do Chrome |
| **Plataformas** | Navegadores com WebGPU (Chromium, WebKit, Gecko medidos); iPhone real funcional; sem fallback sem GPU (`unavailable`) | Web, Android, iOS, Python e Flutter; no browser exige WebGPU; WebKit só corre Laya; `.litertlm` (EmbeddingGemma 2, Gemma 4) exige WebGPU; GLiNER não corre em browser |
| **Mobile nativo** | Não é o alvo (é uma biblioteca Web) | Sim: MediaPipe nativo em Android/iOS |
| **Contexto** | 8192 tokens (catálogo do Laya) | 256 tokens no bundle `s256`; 512 no `s512` |
| **Armazenamento** | OPFS com verificação bloco a bloco por SHA-256; download partilhado entre sites experimental (Cross-Origin Storage) | Cada site descarrega o modelo; sem partilha entre sites; o cartão do bundle publica SHA-256 e o runtime verifica o ficheiro |
| **Telemetria** | Nenhuma (o projeto declara zero telemetria) | O README do pacote diz que o MediaPipe envia métricas de performance/utilização dos APIs ao Google |
| **Licença** | Apache-2.0 (código e docs); pesos do Laya Apache-2.0 | Pacote Apache-2.0; bundle e modelos Apache-2.0 (mmBERT-base MIT) |
| **Distribuição** | npm alpha pronto, publicação adiada pelo dono (`R-13`); demo pública em GitHub Pages | npm público (`@mediapipe/tasks-decision` 1.2.3), instalável hoje |
| **Manutenção** | Motor próprio, governação do projeto | Equipa Google AI Edge/MediaPipe; actualizações e novos modelos no mesmo pacote |
| **Risco conhecido** | Automedição, sem replicação externa; npm adiado | Issue pública #97: o Laya S256 deu respostas erradas nos demos do Google em 2026-11-12 (não reproduzida nesta amostra); runtime Web ignora `normalizePrior`/`scoringMode` |

## 7. iPhone simulado (Mac mini) e o que ele realmente mede

- **Sonda (2026-12-03):** Safari 27.0 / iOS 27.0, `navigator.gpu` existe, `requestAdapter()` devolve **`null`** nos dois `powerPreference` (high-performance e low-power). WebAssembly: SIMD sim, threads não, relaxed SIMD não, JSPI sim. É o mesmo resultado de 2026-11-21: **o simulador não tem WebGPU** ([MACMINI.md §5](../bench/spike-mobile/MACMINI.md)).
- **SOM:** o motor exige um adaptador WebGPU; no simulador não há. O harness respondeu `availability() = "unavailable"` e todas as 13 sessões falharam em `create()` com `NotSupportedError: The model is not available on this device.` (66 respostas, `status: failed` em `bench/results/2026-12-03-som-ios-sim.json`). Não há número de latência a comparar.
- **Kit:** o caminho `delegate: CPU` foi tentado no simulador com o bundle `.task` (o Laya `.task` aceita CPU na Web, ao contrário de `.litertlm`). O `create()` completou em **5,2 s**, mas o primeiro `evaluate()` **não terminou em 300 s**; o run foi gravado como timeout com a última etapa `create-done` (`bench/results/2026-12-03-kit-ios-sim.json`). O caminho CPU do kit no simulador não é utilizável para esta comparação.
- **Conclusão:** o simulador de iPhone **não serve** para comparar WebGPU; serve para provar que a via WebKit simulada não tem adaptador. A comparação Apple/WebKit válida é o **Safari 27.2 do Mac com WebGPU** (linha “Mac mini / Safari” acima), que mede o motor WebKit da Apple sobre Metal, não o hardware de um iPhone. Para o iPhone real, o SOM já tem a execução funcional de 2026-12-02 (678,21 MB servidos e decisão no aparelho); o kit ainda não foi medido num iPhone real.
- **Causas e reprodução:** o estudo dedicado em [`ios-simulator-webgpu-2026-12-03.md`](ios-simulator-webgpu-2026-12-03.md) mostra por que não há WebGPU no simulador, por que o motor do SOM não roda ali e por que o timeout original do kit (300 s) não se reproduziu (a mesma configuração completa em 2 itens + 1 aquecimento numa repetição controlada).

## 8. Ameaças à validade

- **Automedição:** o SOM mede o seu próprio motor e o harness não é auditado por terceiros; o kit é medido pela página do projeto. Não há benchmark público padronizado de decisões no browser.
- **Emuladores não são telemóveis:** o Android é x86_64 com uma RTX 4070 via Vulkan; o iPhone simulado não tem GPU. Nenhuma latência de smartphone real foi medida nesta ronda.
- **Uma execução por ambiente:** não há repetição/intervalo de confiança nesta matriz; o CV do p50 do mesmo motor no mesmo ambiente já foi medido entre 0,1% e 21% conforme o ambiente ([harness-de-benchmark.md](harness-de-benchmark.md)).
- **O protocolo do kit não é o ótimo do kit:** `evaluate(input, schema)` por item recompila o esquema; uma integração com `setSchema`/`classify` pode ter arranque melhor. A latência quente (p50/p95) já está estabilizada e não deve mudar muito.
- **O kit no Chrome/Mac (790 ms) não foi explicado:** pode ser ineficiência do delegate WebGPU no Metal/D3D, ou fallback interno não reportado; o Safari do mesmo Mac dá 387 ms. Fica como pergunta aberta.
- **Contexto:** o kit `s256` trunca itens longos; o SOM vê 8192 tokens. A qualidade medida é a de textos ≤256 tokens na prática do kit.
- **Memória:** métodos diferentes por plataforma (RSS/privado, footprint, PSS); comparações só dentro da mesma plataforma.
- **Kit e Chrome nativo:** o kit não é a Decisions API; a conclusão “o kit pode substituir o projeto” é sobre a função (decisões no browser), não sobre a compatibilidade de API.

## 9. Decisão: parar o projeto e colaborar?

**Resposta curta: não desligar o projeto; mudar o papel dele.** O kit ganha em distribuição e cobertura de plataformas; o SOM ganha em p50, memória, API padrão e evidência independente. A sobreposição é grande, mas não total.

**O que o kit já resolve melhor (e o projeto não deve tentar duplicar):**
1. **Distribuição:** pacote npm público, equipa Google, Android/iOS nativo, Flutter, Python.
2. **Modelos e modalidades:** EmbeddingGemma 1/2, Laya, GLiNER2.5-Decide, Gemma 4; imagem e áudio; Jev/JSON Schema; batch e `predictionSet`.
3. **Manutenção:** actualizações e novos modelos chegam sem trabalho do projeto.

**O que o SOM ainda tem que o kit não tem:**
1. **A superfície da Decisions API do Chrome**, linha por linha, com paridade e mensagens iguais — é o que permite o código da aplicação rodar sobre o nativo e sobre a biblioteca sem mudar.
2. **Desempenho e memória:** 2,1× (Windows), 2,05× (Android), 1,95× (Safari) e 6,7× (Chrome/Mac) mais rápido no p50; 2,3× menos PSS no Android; menos memória no desktop. No Safari, o kit tem melhor p95.
3. **A medição independente e reprodutível** (paridade 7,2e-6–1,7e-5, matriz Chromium/WebKit/Gecko, iPhone real, OPFS/SHA-256, sem telemetria).

**Recomendação (a decisão que tomo sozinho, como pedido):**
1. **Congelar a expansão do motor** por 30 dias: não adicionar modelos, backends ou optimizações novas; manter correções e segurança.
2. **Passar o kit a ser o caminho de produção recomendado** nos exemplos/documentação onde a distribuição e o mobile nativo importam; manter o SOM como **polyfill/implementação de referência da API do Chrome** e como **benchmark independente**.
3. **Publicar esta comparação e os dados brutos**, e enviá-la ao Jason Mayes e ao time do Chrome Built-in AI/MediaPipe, com três perguntas objectivas: (a) o kit é o caminho recomendado até a Decisions API sair da flag? (b) o suporte mobile/Safari e o `s512` são roadmap? (c) a API do Chrome vai convergir com o esquema do kit?
4. **Contribuir com o que o projeto tem de único:** issue #97 (reprodução/paridade do Laya S256), evidência mobile/WebKit, OPFS/SHA-256 e o corpus comparável; candidatar à Web AI Monthly e ao RFP do Web AI Summit 2027.
5. **Decidir em 30 dias com dados:** se o Google responder e houver colaboração, manter o SOM como camada de conformidade/polyfill (e eventualmente usar o kit como backend). Se não houver resposta e o custo de manter o motor pesar, **arquivar o motor e manter o harness/polyfill** — nesse cenário, “parar o motor” é racional; “parar o projeto inteiro” não é, porque o valor de evidência e de API padrão continuaria a existir.

**Se a única pergunta for “qual escolher para produzir decisões no browser hoje?”:** para cobertura de plataformas e manutenção, **kit**; para desempenho/memória e compatibilidade com a API do Chrome, **SOM WebCore**. Para a missão do projeto (API padrão, mobile primeiro, evidência), **os dois, com papéis diferentes**.

## 10. Como repetir

```bash
# 1. kit (Acer, Chrome): modelo + pacote uma vez
mkdir -p "$LOCALAPPDATA/som-webcore/models/kit"
curl -L -o "$LOCALAPPDATA/som-webcore/models/kit/laya_s256.task" \
  https://huggingface.co/litert-community/MediaPipe-DecisionMaker-Laya/resolve/main/laya_s256.task
npm install --no-save --prefix bench/spike-mobile @mediapipe/tasks-decision@1.2.3

# 2. servidor (Acer: 8381; Mac: 8481 com SOM_MODEL_CACHE do HD externo)
SOM_MODEL_CACHE="$LOCALAPPDATA/som-webcore/models" node bench/spike-mobile/serve.mjs --port 8381

# 3. kit e SOM, mesmo corpus
node bench/spike-mobile/run-desktop.mjs --browser stable --no-api --fresh --timeout 900 \
  --result 2026-12-03-kit-acer \
  --url "http://localhost:8381/kit/index.html?coi=1&warm=100&warmup=3&name=2026-12-03-kit-acer"
node bench/spike-mobile/run-desktop.mjs --browser stable --no-api --fresh --timeout 900 --click "#go" \
  --result 2026-12-03-som-acer \
  --url "http://localhost:8381/harness/?engine=core-som&model=laya-multilingual&preference=capability&languages=pt,en&warm=100&warmup=3&sessions=5&sessionDecisions=2&frames=0&name=2026-12-03-som-acer"

# 4. comparação
python3 bench/spike-mobile/kit/compare.py \
  bench/results/2026-12-03-som-acer.json bench/results/2026-12-03-kit-acer-full.json
```

- Android: ver `bench/spike-mobile/kit/README.md` (§ Android).
- Safari/Mac: ver `bench/spike-mobile/kit/README.md` (§ Mac) e `MACMINI.md`; o harness usa `lab=no-gesture`.
- iOS simulado: `probe.html` (sonda) e `?delegate=CPU&limit=2` no kit; o SOM não roda sem WebGPU.

## 11. Artefactos

- Resultados brutos: `bench/results/2026-12-03-kit-*.json`, `bench/results/2026-12-03-som-*.json`, `bench/results/2026-12-03-ios-sim-probe.json`, `bench/results/2026-12-03-kit-ios-sim.json` e `bench/results/2026-12-03-som-ios-sim.json`.
- Resumo consolidado: `bench/results/2026-12-03-kit-vs-som-summary.json`.
- Comparação de respostas: `bench/results/2026-12-03-kit-vs-som-quality.json` (e `2026-12-03-kit-vs-som-comparison.json`).
- Harness do kit: `bench/spike-mobile/kit/` (`index.html`, `kit.js`, `compare.py`, `README.md`).
- Relatório da sonda do simulador: `bench/results/2026-12-03-ios-sim-probe.json`.
- Estudo das causas da discrepância iOS: [`ios-simulator-webgpu-2026-12-03.md`](ios-simulator-webgpu-2026-12-03.md).
