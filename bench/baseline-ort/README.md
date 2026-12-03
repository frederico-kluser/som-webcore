# ONNX Runtime Web baseline (`P-12`)

The same checkpoint (TS-Ettin-17M, `typestrict/TS-Ettin-17M@026af312`) on **ONNX Runtime Web 1.31.1**, in Wasm and in WebGPU, measured by the [P-11 harness](../harness/README.md) with the same protocol as the library: same page, same corpus, same report schema. It is against it that `P-14` compares the engine.

| What | Where |
|---|---|
| the adapter (the published graph includes the decision head) | [`bench/spike-mobile/engines/ort.js`](../spike-mobile/engines/ort.js): `engine=ort-wasm` and `engine=ort-webgpu` (native WebGPU provider; what it does not have runs on the Wasm provider) |
| versions and pinned hashes | [`lock.json`](lock.json), made and checked by [`lock.mjs`](lock.mjs): the npm package (`integrity`), the 3 files that each backend loads and the two measured graphs |
| the graphs | `fp32` (exported from the pinned weights by `bench/spike-mobile/reference/export_onnx.py`) and `q8emb32-f16` (8 bits in the weights, *embeddings* in blocks of 32, FP16 activations; `requantize_onnx.py`) — the milestone T variants; they stay in the model cache, never in git |

The version is 1.31.1 because the ONNX Runtime source repository was down on 2026-11-23 and 1.32 had not been released on npm yet **[REPORTED, 2026-11-23]**.

## How to run

```bash
node bench/baseline-ort/lock.mjs --check        # before measuring: runtime and graphs equal to the lock
cd bench/spike-mobile && node serve.mjs --port 8382

node bench/spike-mobile/run-desktop.mjs --browser canary --no-api --flags "--enable-precise-memory-info" \
  --result <name> --url "http://localhost:8382/harness/?engine=ort-wasm&variant=fp32&warm=200&sessions=20&name=<name>"
```

`engine=ort-webgpu` for WebGPU; `variant=q8emb32-f16` for the 8-bit graph. Parity against the reference comes from the report itself (`bench/spike-mobile/reference/compare.py`).

**The iPhone limits** under the same protocol: `profile=iphone&rounds=5` — five pages in a row in the same tab, under the emulated iPhone profile ([`bench/harness/profiles/iphone.json`](../harness/profiles/iphone.json)): each shared Wasm memory created counts toward the tab, and the fourth fails as in iPhone Safari (`RangeError: Out of memory`, [memory budget](../../docs/reports/orcamento-memoria.md)).

The numbers: [P-12 report](../../docs/reports/baseline-ort.md).
