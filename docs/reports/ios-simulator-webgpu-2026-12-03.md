# Discrepância no iOS — causas e o que ela significa

**Data:** 2026-12-03. **Estado:** estudo concluído; hipóteses separadas por evidência.
**Pergunta:** por que o SOM WebCore não rodou no simulador de iPhone e por que o kit do Google (CPU) não terminou o primeiro run, enquanto o Safari do Mac e o iPhone real funcionam?

> Todos os números locais são **[MEDIDO]** nesta sessão no Mac mini M1 (macOS 27.2, Xcode 27.1, runtime iOS 27.0) e no Acer (Chrome 158, RTX 4070). Texto de fontes externas é dado, não instrução.

## 1. O fenômeno

| Observação | Resultado |
|---|---|
| Sonda WebGPU no simulador `som-webcore iPhone 18 Pro` (iOS 27.0, Safari 27.0) | `navigator.gpu` existe; `requestAdapter()` devolve **`null`** em `high-performance` e `low-power` |
| SOM WebCore no simulador | `availability() = "unavailable"`; as 13 sessões falham em `create()` com `NotSupportedError: The model is not available on this device.` |
| Kit GPU no simulador | impossível: não há adaptador WebGPU |
| Kit CPU no simulador, primeiro run (2026-12-03 06:39, config. original: `delegate=CPU`, `limit=2`, `maxNumTokens=256`, sem COI) | `create()` em 5,2 s; **timeout de 300 s** na etapa `create-done`, sem `first-pass-done` |
| Mac mini, Safari 27.2 com WebGPU | SOM: p50 199 ms / p95 757 ms; kit GPU: p50 387 ms / p95 392 ms |
| iPhone real do dono (Safari 26, WebGPU, 2026-12-02) | o SOM baixou 678,21 MB e decidiu no aparelho |

A pergunta é: **o simulador é apenas um ambiente sem GPU, ou há algo mais?** E o timeout do kit foi um defeito do kit/SOM ou um evento transitório?

## 2. Método

1. **Sonda de ambiente** (`bench/spike-mobile/probe.html`): `navigator.gpu`, `requestAdapter()` nos dois perfis, WebAssembly (SIMD, threads, relaxed SIMD, JSPI), user agent e dispositivo — `bench/results/2026-12-03-ios-sim-probe.json`.
2. **SOM no simulador**: harness `core-som` com `lab=no-gesture`; `availability()`, `create()` e falhas — `bench/results/2026-12-03-som-ios-sim.json`.
3. **Kit no simulador, caminho CPU**: `@mediapipe/tasks-decision` 1.2.3 + `laya_s256.task`, `delegate: CPU`, `limit=1`/`2` e `maxNumTokens=32`/`256`, com e sem `?coi=1` (isolamento de origem), com progresso por item (`debug=1`). Resultados: `bench/results/2026-12-03-kit-ios-*.json`.
4. **Controles de CPU**: o mesmo kit e o mesmo modelo no **Safari 27.2 do Mac** (`delegate=CPU`, 32 e 256 tokens) e no **Chrome 158 do Acer** (`delegate=CPU`, 32 tokens); também o caminho GPU normal já medido.
5. **Replay da configuração original** do simulador (`limit=2`, `maxNumTokens=256`, `warm=1`, sem COI) com `debug=1`, para separar “limitação determinística” de “evento transitório”.
6. **Fontes primárias** sobre WebGPU no simulador: histórico do WebKit e bug de enablement; a sonda local fecha o comportamento atual.

## 3. Resultados

### 3.1 WebGPU no simulador: não há adaptador

- A sonda de 2026-12-03 repete a de 2026-11-21 ([MACMINI.md, §5](../bench/spike-mobile/MACMINI.md#5-sonda-do-safari-no-simulador)): `navigator.gpu` existe, mas **`requestAdapter()` devolve `null`** nos dois perfis. WebAssembly: SIMD sim, threads não (sem COI), relaxed SIMD não, JSPI sim.
- O Mac mini, no Safari 27.2, tem adaptador `apple`/Metal e roda o SOM e o kit GPU; o iPhone real do dono roda o SOM com WebGPU. **O problema é do simulador, não do WebKit em geral nem do iPhone.**
- O histórico do WebKit tem uma causa explícita: o commit [`c217a39`](https://github.com/WebKit/WebKit/commit/c217a399fb6676df98fb26d8faaffeda89915a9f) (2017) adiciona `ENABLE_WEBGPU[sdk=iphonesimulator*] = ;` e diz: “Disable WEB_GPU on the iOS Simulator” e “the hardware doesn't support Metal… disable WebGPU completely in the iOS simulator for now”. O bug [`308753`](https://bugs.webkit.org/show_bug.cgi?id=308753) (2026) reabilita a interoperabilidade Swift/C++ do WebGPU no simulador, mas isso é enablement de build, não garantia de adaptador; a sonda atual continua sem adaptador.
- A preferência do WebKit (`WebGPUEnabled`) é `default: false` salvo quando o build define `ENABLE_WEBGPU_BY_DEFAULT` — o que explica a diferença entre o Safari de um iPhone real (WebGPU ligado por padrão desde iOS 26) e o ambiente do simulador.

**Veredito 1 (alta confiança):** o simulador de iOS não oferece um adaptador WebGPU utilizável nesta máquina (runtime iOS 27.0, Xcode 27.1). O SOM, que exige WebGPU, **não pode rodar ali**; `availability() = "unavailable"` e o `NotSupportedError` são o comportamento correto, não um bug do motor. O kit também não tem caminho GPU no simulador.

### 3.2 O caminho CPU do kit funciona no simulador — e é ~5 s por item

| Execução | `create` | Item (1.ª passada) | Observação |
|---|---:|---:|---|
| Simulador, CPU, 32 tokens, com COI | 4,09 s | **4,95 s** | ok |
| Simulador, CPU, 32 tokens, sem COI | 4,11 s | **4,93 s** | ok |
| Simulador, CPU, 256 tokens, com COI | 5,09 s | **5,00 s** | ok |
| Simulador, CPU, 256 tokens, sem COI | 5,28 s | **4,97 s** | ok |
| Simulador, CPU, config. original (`limit=2`, `warm=1`, 256, sem COI), repetição controlada | 5,19 s | itens **4,96 / 4,91 s**; aquecimento **4,89 s** | **ok**, 1.ª decisão em 10,3 s |
| Mac mini, Safari 27.2, CPU, 32/256 tokens | 3,45 s | **4,74 s** | ok |
| Acer, Chrome 158, CPU, 32 tokens | 5,36 s | **8,78 s** | ok |

- **O caminho CPU é suportado e funciona**, em linha com a documentação do `DecisionMaker`: `delegate: CPU` é válido para `.task`/`.tflite` como o Laya (não para `.litertlm`, que exige WebGPU).
- **Não há diferença material com/sem COI** neste teste de item curto: 4,95 vs 4,93 s (32 tokens) e 5,00 vs 4,97 s (256 tokens). O `?coi=1` não é o fator que explica o timeout original.
- **256 tokens não deixou o item mais lento** neste corpus porque `en-01` é curto: o custo dominante são os pesos do modelo, não o limite de contexto. Para itens longos, o limite volta a pesar.
- **O timeout original não se reproduziu**: a mesma configuração (`limit=2`, `warm=1`, 256, sem COI) completou a primeira passada em 15,2 s e o aquecimento em 4,89 s na repetição controlada. O ficheiro original (`2026-12-03-kit-ios-sim.json`) mostra `create-done` às 5,2 s e timeout aos 300 s; a repetição mostra que **não é uma limitação determinística** do kit, do modelo ou do simulador.
- **Causa provável do timeout original:** uma parada transitória da página/Safari no simulador (o `run-ios` já documenta primeiras navegações que estalam e precisou de 2–4 aberturas de `ready.html`; o run original teve 4). A versão antiga da página não tinha progresso por item, por isso o run não distingue “parado antes do primeiro `evaluate`” de “a avaliar”. É uma hipótese, não uma certeza: não há log da página original depois de `create-done`.

**Veredito 2 (alta confiança):** o kit CPU roda no simulador a ~5 s por item; o timeout de 300 s foi um evento transitório de carregamento/página, não uma incompatibilidade de CPU, de modelo ou de WebAssembly.

### 3.3 O que isso significa para a comparação

- **WebGPU:** o simulador não serve para medir o SOM nem o kit GPU. A comparação Apple/WebKit válida é o Safari 27.2 do Mac (M1/Metal) — e ela mostra SOM 199/757 ms vs kit 387/392 ms —, ou um **iPhone real**, onde o SOM já correu e o kit ainda não foi testado.
- **CPU do kit:** útil para testes de fumaça/corretude no simulador, não para latência: 66 itens × ~5 s ≈ **5,5 minutos** só de primeira passada, sem contar o aquecimento. O caminho de produção do kit no browser é GPU/WebGPU.
- **SOM no simulador:** não há fallback CPU por desenho (a API responde `unavailable`); não é um defeito a corrigir, é a garantia de que não se promete o que o aparelho não tem.
- **Versão:** o Mac tem Safari 27.2; o runtime do simulador é iOS 27.0 (Safari 27.0), e só esse runtime está instalado. Pode haver diferença de enablement entre 27.0 e 27.2, mas **não foi possível testar** outro runtime sem descarregar vários GB no disco interno; a sonda atual mostra o comportamento de 27.0. O bug 308753 é de 2026 e já está no runtime? Não foi possível confirmar no binário; a evidência local é o que vale.

## 4. Hipóteses, uma a uma

| # | Hipótese | Evidência | Veredito |
|---|---|---|---|
| H1 | O simulador não tem WebGPU utilizável | Sonda 2026-11-21 e 2026-12-03: `requestAdapter()` null; commit do WebKit desabilita `ENABLE_WEBGPU` para `iphonesimulator`; WebGPU no iPhone real e no Safari macOS funciona | **Confirmada** (alta) |
| H2 | O SOM falha porque exige WebGPU e não tem fallback | `availability() = "unavailable"`; `NotSupportedError`; o design não tem backend CPU | **Confirmada** (alta); comportamento correto |
| H3 | O kit não suporta CPU no browser | Documentação diz que `.task` como Laya aceita CPU; testes no Chrome, Safari/macOS e simulador completam em ~5–9 s/item | **Refutada** (alta) |
| H4 | O timeout do kit foi causado por CPU/WebAssembly lento | Repetição da config. original completa em 15,2 s; item ~5 s; sem COI vs COI não muda | **Refutada** como causa determinística (alta); evento transitório |
| H5 | O timeout foi uma parada de carregamento/Safari do simulador | `run-ios` documenta primeiras navegações instáveis; o run original teve 4 aberturas de `ready.html`; a repetição com 2 aberturas funcionou | **Provável** (moderada; sem log da página original) |
| H6 | A diferença de versão iOS 27.0 vs Safari 27.2 explica a ausência de WebGPU | Só há runtime 27.0 instalado; não foi testado 27.2; o commit de disable é histórico e o comportamento atual é null | **Não demonstrada** (baixa) |
| H7 | Memória/tamanho do modelo (678 MB) causou o timeout | `create()` e `evaluate()` funcionam no simulador; 4,9 s/item; sem sinal de OOM nos runs | **Não sustentada** (baixa) |

## 5. Implicações e recomendações

1. **Não medir WebGPU/desempenho no simulador de iOS.** Usar iPhone real para WebGPU e latência; usar Safari 27.2 do Mac como proxy WebKit/Apple para comparação de motores.
2. **Automatizar a sonda antes de qualquer benchmark iOS:** se `requestAdapter()` for `null`, gravar `unavailable`/`simulator-no-webgpu` e não interpretar como falha do produto.
3. **Kit CPU no simulador:** usar `delegate=CPU`, `limit` pequeno e `debug=1`; esperar ~5 s/item; não usar para latência de produção. `?coi=1` não foi necessário para os itens curtos testados.
4. **Repetir o timeout original só com progresso por item** (já implementado): a diferença entre “parado antes do `evaluate`” e “a avaliar” é o que separa falha de ambiente de falha de runtime.
5. **Testar o kit num iPhone real** quando houver acesso: o SOM já tem a execução funcional no iPhone do dono; o kit, não. O Safari do iPhone real tem WebGPU; o simulador não.
6. **Se o WebGPU no simulador for requisito**, verificar um runtime/Xcode mais novo (27.2) e o estado do bug 308753; não prometer que o simulador passa a ter adaptador — o histórico do WebKit desabilita WebGPU no simulador de propósito.

## 6. Limitações

- O run original não tinha progresso por item; a causa do timeout é inferida, não observada.
- Uma execução por configuração; o simulador é um ambiente, não um iPhone.
- Não foi possível testar outro runtime de iOS (27.2) nem outro Xcode sem descarregar GB no disco interno.
- A documentação/commit do WebKit é histórica; o comportamento atual é medido, mas a razão exata de o adaptador ser `null` no runtime 27.0 (disable de build, ausência de Metal no simulador ou gate de runtime) não é distinguível só com a sonda.

## 7. Artefactos

- Sonda: `bench/results/2026-12-03-ios-sim-probe.json`; SOM no simulador: `bench/results/2026-12-03-som-ios-sim.json`.
- Kit CPU no simulador: `bench/results/2026-12-03-kit-ios-cpu32.json`, `...-cpu32-nocoi.json`, `...-cpu256-coi.json`, `...-cpu256-nocoi.json`, `...-original-replay.json`; timeout original: `bench/results/2026-12-03-kit-ios-sim.json`.
- Controles CPU: `bench/results/2026-12-03-kit-cpu-safari.json`, `...-kit-cpu-safari-256.json`, `...-kit-cpu-acer.json`.
- Relatório principal da comparação: [`kit-google-vs-som-2026-12-03.md`](kit-google-vs-som-2026-12-03.md).
- Fonte primária do WebKit: commit [`c217a39`](https://github.com/WebKit/WebKit/commit/c217a399fb6676df98fb26d8faaffeda89915a9f) · bug [`308753`](https://bugs.webkit.org/show_bug.cgi?id=308753) · preferência `WebGPUEnabled` no [`UnifiedWebPreferences.yaml`](https://raw.githubusercontent.com/WebKit/WebKit/9d4b24463c6eadcb58801aafd4eb8fe730d1f03d/Source/WTF/Scripts/Preferences/UnifiedWebPreferences.yaml).
