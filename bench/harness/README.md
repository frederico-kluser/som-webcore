# Harness de benchmark (`P-11`)

Uma página e um protocolo para medir **qualquer motor atrás da Decisions API** do mesmo jeito: a biblioteca (`engine=core-som`), o baseline do ONNX Runtime Web (`ort-wasm`, `ort-webgpu`, da `P-12`), os motores do marco T e o `DecisionModel` do próprio navegador (`native`). A página só chama a API (`availability()`, `create()`, `decide()`, `destroy()`); o motor vem de [`bench/spike-mobile/engines/registry.js`](../spike-mobile/engines/registry.js), e sem `?engine=` ela não roda nada.

O relatório segue o esquema [`bench/schema/report.schema.json`](../schema/report.schema.json); `npm run validate:reports` confere todos os relatórios de `bench/results/` contra ele (os da página de teste do marco T passam pelo conversor [`bench/schema/convert.mjs`](../schema/convert.mjs)).

## O que mede

| Medida | Como | Campo |
|---|---|---|
| arranque frio | da navegação até a primeira decisão; cada `create()` | `timings.firstDecisionMs`, `timings.createMs` |
| primeira passada | cada item do corpus uma vez (as respostas ficam para o `compare.py`) | `latency.firstPass`, `answers` |
| latência quente | p50, p95 e p99 de N decisões (padrão 200), em rodízio, depois de 3 de aquecimento | `latency.warm` (com as amostras) |
| pior frame e tarefas longas | intervalos de `requestAnimationFrame` e `PerformanceObserver("longtask")` enquanto decide | `frames` |
| bytes | Resource Timing da página **e do worker do motor** (a linha do tempo da página não vê o que o worker busca): código (`bundleEncoded`), pesos, tokenizer | `bytes` |
| memória | heap JS (`performance.memory`, com `--enable-precise-memory-info`); bytes de GPU vivos do motor (0 sem modelo carregado); no laboratório, os livros-caixa de GPU e Wasm de `lab/hook.js`; PSS no Android (`run-android.mjs`), RSS, bytes privados e memória de GPU por processo no Windows e RSS e *footprint* no macOS (`run-desktop.mjs`) | `memory`, `androidMemory`, `desktopMemory` |
| travas | `sessions` sessões seguidas na mesma aba (`create()` → decisões → `destroy()`) até a primeira falha; `rounds` páginas seguidas na mesma aba (um processo de renderização) | `sessions`, arquivos `-pagina-N` |

## Como rodar

```bash
cd bench/spike-mobile && node serve.mjs --port 8381     # o servidor da bancada serve /harness/

# Chrome no computador (modelo já no armazenamento local)
node bench/spike-mobile/run-desktop.mjs --browser canary --no-api --flags "--enable-precise-memory-info" \
  --result <nome> --url "http://localhost:8381/harness/?engine=core-som&warm=200&sessions=20&name=<nome>"

# primeira visita: perfil limpo e o clique que o download exige (gesto do usuário, como no Chrome)
node bench/spike-mobile/run-desktop.mjs ... --fresh --profile <pasta> --click "#go"

# emulador Android (dados do navegador limpos antes: primeira visita)
node bench/spike-mobile/run-android.mjs --package org.chromium.chrome \
  --flags "--enable-unsafe-webgpu --enable-features=Vulkan --ignore-gpu-blocklist" --port 8381 --click "#go" \
  --result <nome> --path "/harness/?engine=core-som&warm=200&sessions=20&name=<nome>"

# com uma extensão carregada antes da página (o polyfill da Cross-Origin Storage, A-11). O Chrome de marca
# ignora --load-extension desde o 137: o executor a carrega pelo pipe de depuração (Extensions.loadUnpacked)
node bench/spike-mobile/run-desktop.mjs ... --extension <pasta> --extension-storage '{"workerPatchEnabled":true}'

# Firefox, pelo WebDriver BiDi (o Firefox não tem o protocolo do Chrome)
node bench/spike-mobile/run-firefox.mjs --fresh --profile <pasta> --click "#go" --result <nome> --url "http://localhost:8381/harness/?engine=core-som&name=<nome>"

# a matriz de navegadores da R-09 com o Laya multilíngue: Chrome estável, Edge, Canary, Firefox e,
# com --browsers android, o Chromium do emulador; duas execuções por navegador e a paridade de cada
# uma (matrix-r09.sh; o serve.mjs da bancada na 8392, o mesmo das medidas do relatório)
bash bench/spike-mobile/matrix-r09.sh --port 8392

# a paridade de uma execução contra o oráculo dos modelos dela
python3 bench/harness/parity.py bench/results/<nome>.json ts-ettin-17m laya-multilingual

# laboratório de aparelho, perfil harness, no emulador (ADR 0007)
node bench/spike-mobile/lab/run-lab-android.mjs --perfil harness --package org.chromium.chrome --flags "..."
```

Quando o modelo ainda precisa ser baixado, a página posta um relatório parcial (`"waiting": "gesture"`) e mostra o botão `#go`: os executores clicam nele pelo protocolo de depuração depois do primeiro *post* (`--click "#go"`), e no laboratório o dono toca nele. Com o modelo já guardado, não passe `--click`: não há segundo *post*.

Parâmetros: `engine`, `model`, `variant`, `warm` (padrão 200), `warmup` (3), `sessions` (20), `sessionDecisions` (5), `rounds` (1; fora do laboratório), `opt` (nível de otimização do grafo do ONNX Runtime), `frames=0` (sem o laço de frames), `sessionTimeout` (120 s), `profile` e `name` (arquivo do resultado).

**Perfil de aparelho emulado** (`profile=iphone`, [ADR 0007](../../docs/adr/0007-ambiente-de-teste-no-acer.md)): antes de qualquer código do motor, a página aplica as travas medidas no iPhone ([`profiles/iphone.json`](profiles/iphone.json)) — as vagas de memória Wasm (até 3 memórias compartilhadas vivas com máximo grande; a 4ª dá `RangeError: Out of memory`; a vaga volta pela coleta) e um livro-caixa de GPU contra o teto da aba —, registra cada descritor de memória Wasm e o pico de GPU, e reprova a execução que passar do teto. O gesto do download só é esperado com a biblioteca (`core-*`) e com a API nativa; o polyfill do marco T não o pede.

O coeficiente de variação do p50 entre execuções e o resumo de cada relatório saem dos arquivos; os números desta máquina estão no [relatório da P-11](../../docs/reports/harness-de-benchmark.md).
