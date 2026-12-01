# Baseline ONNX Runtime Web (`P-12`)

O mesmo checkpoint (TS-Ettin-17M, `typestrict/TS-Ettin-17M@026af312`) no **ONNX Runtime Web 1.31.1**, em Wasm e em WebGPU, medido pelo [harness da P-11](../harness/README.md) no mesmo protocolo da biblioteca: mesma página, mesmo corpus, mesmo esquema de relatório. É contra ele que a `P-14` compara o motor.

| O quê | Onde |
|---|---|
| o adaptador (o grafo publicado inclui a cabeça de decisão) | [`bench/spike-mobile/engines/ort.js`](../spike-mobile/engines/ort.js): `engine=ort-wasm` e `engine=ort-webgpu` (provedor WebGPU nativo; o que ele não tem roda no provedor Wasm) |
| versões e hashes fixados | [`lock.json`](lock.json), feito e conferido por [`lock.mjs`](lock.mjs): o pacote do npm (`integrity`), os 3 arquivos que cada backend carrega e os dois grafos medidos |
| os grafos | `fp32` (exportado dos pesos fixados por `bench/spike-mobile/reference/export_onnx.py`) e `q8emb32-f16` (8 bits nos pesos, *embeddings* em blocos de 32, ativações FP16; `requantize_onnx.py`) — as variantes do marco T; ficam no cache de modelos, nunca no git |

A versão é a 1.31.1 porque o repositório-fonte do ONNX Runtime estava fora do ar em 2026-11-23 e a 1.32 não tinha saído no npm **[REPORTADO, 2026-11-23]**.

## Como rodar

```bash
node bench/baseline-ort/lock.mjs --check        # antes de medir: runtime e grafos iguais ao lock
cd bench/spike-mobile && node serve.mjs --port 8382

node bench/spike-mobile/run-desktop.mjs --browser canary --no-api --flags "--enable-precise-memory-info" \
  --result <nome> --url "http://localhost:8382/harness/?engine=ort-wasm&variant=fp32&warm=200&sessions=20&name=<nome>"
```

`engine=ort-webgpu` para o WebGPU; `variant=q8emb32-f16` para o grafo de 8 bits. A paridade contra a referência sai do próprio relatório (`bench/spike-mobile/reference/compare.py`).

**As travas do iPhone** no mesmo protocolo: `profile=iphone&rounds=5` — cinco páginas seguidas na mesma aba, sob o perfil do iPhone emulado ([`bench/harness/profiles/iphone.json`](../harness/profiles/iphone.json)): cada memória Wasm compartilhada criada conta para a aba, e a quarta falha como no Safari do iPhone (`RangeError: Out of memory`, [orçamento de memória](../../docs/reports/orcamento-memoria.md)).

Os números: [relatório da P-12](../../docs/reports/baseline-ort.md).
