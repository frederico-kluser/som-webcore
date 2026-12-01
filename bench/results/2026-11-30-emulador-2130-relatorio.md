# Laboratório de aparelho — sessão `2026-11-30-emulador-2130`

> Gerado por `bench/spike-mobile/lab/analyze.py` a partir dos arquivos da sessão em `bench/results/`. Aparelho: **emulador**; perfil `harness`; modo `local-http`; início 2026-12-01T00:30:18.224Z; fim 2026-12-01T00:32:16.882Z. Tudo **[MEDIDO no aparelho]**; os limites do portão GT são **[ALVO]** do roadmap.

## Aparelho e navegador

| Item | Valor |
|---|---|
| Navegador | `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.0.0 Mobile Safari/537.36` |
| Tela | 412×915 @2.625x; núcleos lógicos 4; `deviceMemory` 4 |
| Contexto seguro | True; isolado (sonda com COOP/COEP): — |
| WebAssembly | SIMD True; SIMD relaxado True; JSPI True; threads False (isolado: —) |
| WebGPU | `navigator.gpu` True; adaptador True {"vendor": "nvidia", "architecture": "lovelace", "device": "", "description": "", "isFallbackAdapter": false, "subgroupMinSize": 32, "subgroupMaxSize": 32}; dispositivo True  |
| Teste de computação WebGPU | 1048576 floats, 125 ms, 0 divergências; `shader-f16`: True (compilação: []) |
| WebGL | ANGLE (NVIDIA, Vulkan 1.3.0 (NVIDIA NVIDIA GeForce RTX 4070 Laptop GPU (0x00002860)), NVIDIA) (WebGL 1.0 (OpenGL ES 2.0 Chromium)) |
| Armazenamento | quota 8,590 MB; OPFS True; IndexedDB True |
| APIs presentes | LanguageDetector, navigator.gpu, wakeLock, caches, serviceWorker, Worker, OffscreenCanvas, Atomics.waitAsync, Float16Array, CompressionStream, WebTransport, VideoDecoder (WebCodecs), requestIdleCallback, scheduler.postTask, performance.memory |
| Resolução de `performance.now()` | 0.09999999962747097 ms |

## Etapas

| Etapa | Estado | Processo | Tentativas | Início | Fim | Nota | Tentativas anteriores |
|---|---|---:|---:|---|---|---|---|
| `sonda` | posted (environment-probe) | 0 | 1 | 2026-12-01T00:30:18.224Z | 2026-12-01T00:30:19.868Z | — | — |
| `ambiente` | ok | 0 | 1 | 2026-12-01T00:30:19.886Z | 2026-12-01T00:30:20.622Z | — | — |
| `harness-core-som` | posted (ok) | 0 | 1 | 2026-12-01T00:30:20.631Z | 2026-12-01T00:30:50.768Z | — | — |
| `harness-ort-wasm-q8emb32-f16-17m` | posted (ok) | 0 | 1 | 2026-12-01T00:30:50.786Z | 2026-12-01T00:32:16.856Z | — | — |

## Página de teste

A latência é a do aparelho. Os pesos ficam em cache entre as etapas da sessão (`cache=1`), então o tempo até a primeira resposta não é o de uma primeira visita.

| Execução | Motor | Variante | Modelo | Estado | 1ª resposta (ms) | 1ª passada p50 (ms) | Quente p50 / p95 / p99 (ms) | Quente p50 / p95: ≤ 128 tokens · > 128 (ms) | 1ª visita (MB) | Heap JS máx. (MB) | Memória máx. (MB; PSS no Android, RSS no simulador iOS) | máx. \|Δp\| · top-1 | Falha |
|---|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| `2026-11-30-emulador-2130-harness-core-som` | core-som | q8f16 | ts-ettin-17m | ok | — | 32.5 | 42.4 / 52.6 / 65.2 | 40.0 / 51.2 · 52.0 / 70.3 | 22.35 | 12.8 | — | 5.2e-03 · 155/156 | — |
| `2026-11-30-emulador-2130-harness-ort-wasm-q8emb32-f16-17m` | ort-wasm | q8emb32-f16 | ts-ettin-17m | ok | — | 125.5 | 140.7 / 1,108.2 / 1,834.8 | 139.7 / 317.1 · 1,345.8 / 2,015.2 | 26.35 | 39.6 | — | 8.9e-03 · 155/156 | — |

**Paridade e forma**

| Execução | Variante | Contra a referência | Tolerância da variante | Contra o nativo (mesmo arquivo) | Forma |
|---|---|---|---|---|---|
| `harness-core-som` | q8f16 | 5.2e-03 · 155/156 | cumpre (8 bits: Δp ≤ 0,03 e ≥ 99%) | — | igual |
| `harness-ort-wasm-q8emb32-f16-17m` | q8emb32-f16 | 8.9e-03 · 155/156 | cumpre (8 bits: Δp ≤ 0,03 e ≥ 99%) | 1.6e-06 · 156/156 | igual |

## Critérios do portão GT neste aparelho (17M)

| Execução | Acerta igual? | Primeira visita até 25 MB? | p95 quente até 150 ms (iPhone e Android intermediário) **[ALVO]**? | 200 decisões sem falha? |
|---|---|---|---|---|
| `harness-core-som` | cumpre (8 bits: Δp ≤ 0,03 e ≥ 99%) | 22.35 MB — sim | 52.6 ms — sim | 200 quentes; sessões seguidas 20/20 — sim |
| `harness-ort-wasm-q8emb32-f16-17m` | cumpre (8 bits: Δp ≤ 0,03 e ≥ 99%) | 26.35 MB — não | 1108.2 ms — não | 200 quentes; sessões seguidas 20/20 — sim |

## Memória (perfil `memoria`, C-01)

Cada número vem do arquivo citado **[MEDIDO]**, no aparelho e no navegador da sessão. “Morreu” é a aba derrubada pelo sistema (o laboratório viu a recarga, ou a etapa voltou sem resultado); o ponto de queda é o último marcador gravado **antes** do passo que a derrubou.

### Processos do navegador (épocas)

Uma época é um processo do navegador que o laboratório sabe ser novo: o início, cada queda (o Safari recarrega a aba num processo novo) e cada reinício pedido. Reinícios pedidos nesta sessão: **0**.

| Processo | Início | Motivo | Etapas, em ordem |
|---:|---|---|---|
| 0 | 2026-12-01T00:30:18.224Z | início automático (processo não verificado) | `sonda`, `ambiente`, `harness-core-som`, `harness-ort-wasm-q8emb32-f16-17m` |

## Logs

83 entradas. Por tipo e nível: `webgpu`/info 27; `lifecycle`/info 26; `console`/info 13; `ledger`/info 8; `performance`/info 6; `lab`/info 3.

**WebGPU** (eventos distintos):

- `2026-11-30-emulador-2130-sonda` — info: requestAdapter({"powerPreference":"high-performance"}) → {"vendor":"nvidia","architecture":"lovelace","device":"","description":""}
- `2026-11-30-emulador-2130-sonda` — info: requestDevice → ok (device 1); features: core-features-and-limits
- `2026-11-30-emulador-2130-sonda` — info: device lost: destroyed Device was destroyed.
- `2026-11-30-emulador-2130-sonda` — info: requestAdapter({"powerPreference":"low-power"}) → {"vendor":"nvidia","architecture":"lovelace","device":"","description":""}
- `2026-11-30-emulador-2130-sonda` — info: requestDevice → ok (device 2); features: core-features-and-limits
- `lab.html` — info: requestAdapter({"powerPreference":"high-performance"}) → {"vendor":"nvidia","architecture":"lovelace","device":"","description":""}
- `lab.html` — info: requestDevice → ok (device 1); features: core-features-and-limits
- `lab.html` — info: device lost: destroyed Device was destroyed.
- `lab.html` — info: requestAdapter({"powerPreference":"low-power"}) → {"vendor":"nvidia","architecture":"lovelace","device":"","description":""}
- `lab.html` — info: requestDevice → ok (device 2); features: core-features-and-limits
- `lab.html` — info: requestAdapter({}) → {"vendor":"nvidia","architecture":"lovelace","device":"","description":""}
- `lab.html` — info: requestDevice → ok (device 3); features: core-features-and-limits, shader-f16
- `2026-11-30-emulador-2130-harness-core-som` — info: requestAdapter({"powerPreference":"high-performance"}) → {"vendor":"nvidia","architecture":"lovelace","device":"","description":""}
- `2026-11-30-emulador-2130-harness-core-som` — info: requestDevice → ok (device 1); features: core-features-and-limits
- `2026-11-30-emulador-2130-harness-core-som` — info: device lost: destroyed Device was destroyed.
- `2026-11-30-emulador-2130-harness-core-som` — info: requestAdapter({"powerPreference":"low-power"}) → {"vendor":"nvidia","architecture":"lovelace","device":"","description":""}
- `2026-11-30-emulador-2130-harness-core-som` — info: requestDevice → ok (device 2); features: core-features-and-limits
- `2026-11-30-emulador-2130-harness-ort-wasm-q8emb32-f16-17m` — info: requestAdapter({"powerPreference":"high-performance"}) → {"vendor":"nvidia","architecture":"lovelace","device":"","description":""}
- `2026-11-30-emulador-2130-harness-ort-wasm-q8emb32-f16-17m` — info: requestDevice → ok (device 1); features: core-features-and-limits
- `2026-11-30-emulador-2130-harness-ort-wasm-q8emb32-f16-17m` — info: device lost: destroyed Device was destroyed.
- `2026-11-30-emulador-2130-harness-ort-wasm-q8emb32-f16-17m` — info: requestAdapter({"powerPreference":"low-power"}) → {"vendor":"nvidia","architecture":"lovelace","device":"","description":""}
- `2026-11-30-emulador-2130-harness-ort-wasm-q8emb32-f16-17m` — info: requestDevice → ok (device 2); features: core-features-and-limits

**Ciclo de vida:** a página ficou oculta 0 vez(es).

## Rede

123 requisições respondidas; 48.35 MB enviados ao aparelho. As maiores:

| Caminho | Bytes | Tempo (ms) | MB/s |
|---|---:|---:|---:|
| `/models/derived/typestrict/TS-Ettin-17M/026af312e41d24a1126f8d927bb6314fc2d5f592/model_q8e` | 23,368,916 | 710 | 32.9 |
| `/models/derived/typestrict/TS-Ettin-17M/026af312e41d24a1126f8d927bb6314fc2d5f592/som/q8f16` | 21,789,172 | 910 | 23.9 |
| `/node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm` | 2,449,236 | 2 | 1224.6 |
| `/models/typestrict/TS-Ettin-17M/026af312e41d24a1126f8d927bb6314fc2d5f592/tokenizer.json` | 483,304 | 2 | 241.7 |
| `/node_modules/onnxruntime-web/dist/ort.wasm.min.mjs` | 15,409 | 1 | 15.4 |
| `/lab/lab.js?v=2026-11-30-emulador-2130` | 11,135 | 1 | 11.1 |
| `/lab/lab.js?v=2026-11-30-emulador-2130` | 11,135 | 1 | 11.1 |
| `/lab/lab.js?v=2026-11-30-emulador-2130` | 11,135 | 1 | 11.1 |
| `/lab/lab.js?v=2026-11-30-emulador-2130` | 11,135 | 0 | — |
| `/node_modules/@huggingface/tokenizers/dist/tokenizers.min.mjs` | 10,476 | 1 | 10.5 |

Estados HTTP: {200: 123}.

## Conclusões automáticas

- Etapas: {'posted': 3, 'ok': 1} de 4; a sessão terminou.
- WebGPU no aparelho: **disponível** (nvidia lovelace); computação correta.
- Rodaram: `harness-core-som`, `harness-ort-wasm-q8emb32-f16-17m`.

