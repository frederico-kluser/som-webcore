# Crivo and GLiDE in the browser engine (ADR 0019)

The owner's decision of 2026-12-05 ([ADR 0019](../adr/0019-laya-crivo-e-glide.md)) put five models next to the multilingual Laya: **Crivo-17M**, **Crivo-68M**, **GLiDE-0.4B**, **GLiDE-0.8B** and **GLiDE-2B**. The user chooses among the six. Under the top rule, the first question is: **does model X run correctly in the browser?** This report answers it for the engine (`@som-web/engine`, WebGPU) against each model's own PyTorch reference. Latency is measured and published, with 1 s as a reference line, never as a gate.

> **Status of 2026-12-05.** All five models agree with their references on the whole corpus **[MEASURED]**: Crivo-17M, Crivo-68M, GLiDE-0.4B, GLiDE-0.8B and GLiDE-2B.

## 1. The models and their references

| Model | Network in the engine | Head | Weights as published | Reference |
|---|---|---|---|---|
| Crivo-17M, Crivo-68M (`tardellirs`, CC BY-NC 4.0) | ModernBERT (Ettin) encoder, last hidden state at each `[OPT]` marker | question-type embedding and option scorer (LayerNorm → Linear → GELU → Linear), on the CPU in f64 | F32 | [`tools/reference/crivo.py`](../../tools/reference/crivo.py) |
| GLiDE-0.4B (`fastino`, Fastino Community License) | ModernBERT (Ettin-400M) encoder, bidirectional, read at the final `(` (position −2) | 255-way readout, on the CPU in f64 | BF16 | [`tools/reference/glide.py`](../../tools/reference/glide.py) |
| GLiDE-0.8B, GLiDE-2B (`fastino`, Fastino Community License) | Qwen3.5 hybrid decoder: gated DeltaNet layers and gated full-attention layers, three to one, the full attention **non-causal** as GLiDE runs it; read at the last token | 255-way readout, on the CPU in f64 | BF16 | [`tools/reference/glide.py`](../../tools/reference/glide.py) |

- **The references** rebuild each network in PyTorch (FP32, CPU, batch of one) from what the pinned revision publishes. They read the model's own code as a specification and never import it: code downloaded with a model does not run in this project. Every file is checked by the SHA-256 of [`models/catalog.json`](../../models/catalog.json).
- **The framing is each model's own:**
  - Crivo: `[CLS] <instructions> [SEP] <state> [SEP] [OPT] <option 0> [OPT] <option 1> …`. A boolean becomes Crivo's `noul` type, with the options "No." then "Yes.".
  - GLiDE: one chat prompt that ends in `Answer: (`, with the options lettered A, B, … (`quick-empty-think-medium-v1`, [`tests/fixtures/glide-prompt.json`](../../tests/fixtures/glide-prompt.json)).
- **The corpus** is the golden corpus of `P-04` ([`tests/fixtures/corpus/corpus.json`](../../tests/fixtures/corpus/corpus.json)): 344 requests, of which 338 are valid for the API and have an answer, in English and Portuguese, over the three question types. It is the same corpus as Laya's ([Laya in the browser](laya-no-navegador.md)). With each model's framing, a request takes 16 to 1,037 tokens for Crivo, 82 to 1,110 for GLiDE-0.4B and 54 to 1,097 for GLiDE-0.8B and GLiDE-2B, which share one tokenizer and one chat template.
- **The test** is [`packages/engine/test/crivo-glide.webgpu.js`](../../packages/engine/test/crivo-glide.webgpu.js). It covers the whole path: Tokenizers.js, the model's framing, the network on WebGPU, the head on the CPU, then probabilities in the API's label order.
  - The token ids of every request must equal the reference's, and so must the rows read.
  - The weights stream from the model cache and are checked block by block against the committed manifests ([`models/manifests/`](../../models/manifests)).

## 2. What the engine needed

- **BF16 weights**, widened exactly on the GPU (a BF16 value is the top half of an F32).
- **A Qwen3.5 hybrid decoder in WGSL**, within WebGPU's default limits.
  - The full-attention layers attend over the whole prompt; the gated DeltaNet layers keep their recurrence.
  - The embedding table stays off the GPU. Only the rows a prompt uses are read from the stored weights, which is the OPFS reader's role in the browser: GLiDE-0.8B's table (248,320 × 1,024 in BF16, about 509 MB) never reaches the GPU.
  - Its f64 CPU reference ([`@som-web/engine/reference`](../../packages/engine/src/reference.js)) was checked against transformers on a tiny checkpoint. The CI runs that checkpoint on the software adapter.
- **The heads on the CPU, in f64.** Crivo's option scorer and GLiDE's readout read a few rows of the network's output (one per option for Crivo, one for GLiDE), so they cost little there.
- **A WGSL rule learned the hard way.** The decoder's attention declared its per-tile scores inside the key-tile loop, without an initializer. Tint's SPIR-V output, which Dawn uses on Vulkan, does not clear such a variable on each pass. So every input longer than one tile of 64 keys came out wrong (relative error 0.15 at 130 tokens, on the CI's tiny checkpoint). Intel, NVIDIA, SwiftShader and lavapipe all gave the same wrong values under Vulkan; D3D12 gave the exact ones.
  - The fix clears the scores by hand for each tile.
  - [`test/wgsl-rules.test.js`](../../packages/engine/test/wgsl-rules.test.js) now checks the generated WGSL of every kernel for the pattern.
  - Chrome uses Vulkan on Android and Linux.

## 3. Parity with the references

Dawn in Node, one sequence at a time, on an RTX 4070 Laptop (driver 32.0.16.2101), 2026-12-05. Tolerances are those of `G1` ([METHODOLOGY](../METHODOLOGY.md) §6):
- Δp ≤ 1e-3;
- the same top-1 wherever the reference's margin is ≥ 0.01;
- `expectedScore` within 0.01;
- confidence within 1e-3.

| Model | Backend | Requests | Max Δp (worst request) | Top-1 (margin ≥ 0.01) | Max Δ `expectedScore` | Max Δ confidence | Evidence |
|---|---|---:|---:|---:|---:|---:|---|
| Crivo-17M | D3D12 | 338 | 1.58e-6 (`structured/en/listing`) | 319/319 | 3.05e-6 | 1.51e-6 | [`…-crivo-17m-paridade-dawn-rtx-4070`](../../bench/results/2026-12-05-crivo-17m-paridade-dawn-rtx-4070.json) |
| Crivo-68M | D3D12 | 338 | 2.24e-6 (`length/t0768/en`) | 327/327 | 3.85e-6 | 2.24e-6 | [`…-crivo-68m-paridade-dawn-rtx-4070`](../../bench/results/2026-12-05-crivo-68m-paridade-dawn-rtx-4070.json) |
| GLiDE-0.4B | D3D12 | 338 | 4.04e-6 (`length/t0448/en`) | 332/332 | 5.14e-6 | 4.04e-6 | [`…-glide-0.4b-paridade-dawn-rtx-4070`](../../bench/results/2026-12-05-glide-0.4b-paridade-dawn-rtx-4070.json) |
| GLiDE-0.8B | D3D12 | 338 | 8.10e-6 (`length/t1024/en`) | 333/333 | 3.68e-5 | 5.65e-6 | [`…-glide-0.8b-paridade-dawn-rtx-4070`](../../bench/results/2026-12-05-glide-0.8b-paridade-dawn-rtx-4070.json) |
| GLiDE-0.8B | Vulkan | 338 | 7.84e-6 (`length/t1024/en`) | 333/333 | 3.57e-5 | 5.76e-6 | [`…-glide-0.8b-paridade-dawn-vulkan-rtx-4070`](../../bench/results/2026-12-05-glide-0.8b-paridade-dawn-vulkan-rtx-4070.json) |
| GLiDE-2B | D3D12 | 338 | 6.45e-6 (`length/t0896/pt`) | 335/335 | 4.70e-6 | 6.45e-6 | [`…-glide-2b-paridade-dawn-rtx-4070`](../../bench/results/2026-12-05-glide-2b-paridade-dawn-rtx-4070.json) |

- **Every model stays at least two orders of magnitude below the tolerance**, and the top-1 is identical on every request, even below the 0.01 margin.
- The score sums the probability differences over all of a question's levels, so its Δ is larger than any single Δp. The GLiDE decoder's largest (3.7e-5) is still 270 times below the 0.01 tolerance.
- **The Vulkan row is the fix's evidence**: the same 338 requests, on the backend where the decoder had been wrong, now agree with the reference.

## 4. Latency and memory

Per question, in the engine: one sequence, the read back of the result included **[MEASURED]**. Each figure comes from one run. The GLiDE-0.4B and GLiDE-0.8B runs shared the machine with the PyTorch GLiDE-2B reference, which was running on the CPU at the same time; GLiDE-2B ran after it had finished.

| Model | Weights on the GPU | Tokens per sequence at most (default limits) | p50 | p95 | max. | ≤ 128 tokens: p50 | 513–1,024 tokens: p50 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Crivo-17M | 67 MB | 7,999 | 2.0 ms | 4.7 ms | 17.9 ms | 1.9 ms | 5.5 ms |
| Crivo-68M | 273 MB | 7,999 | 8.4 ms | 17.5 ms | 194 ms | 7.7 ms | 21.8 ms |
| GLiDE-0.4B | 790 MB | 6,393 | 28.6 ms | 123 ms | 331 ms | 24.4 ms | 102 ms |
| GLiDE-0.8B (D3D12) | 997 MB | 5,461 | 41.5 ms | 134 ms | 1,188 ms | 39.2 ms | 207 ms |
| GLiDE-0.8B (Vulkan) | 997 MB | 5,461 | 41.9 ms | 132 ms | 936 ms | 40.6 ms | 192 ms |
| GLiDE-2B | 2,748 MB | 5,461 | 162 ms | 672 ms | 1,117 ms | 158 ms | 668 ms |

- **Weights on the GPU, as in this test.** The encoders keep their embedding table on the GPU here: Crivo-17M is 16 MB plus a 52 MB table, Crivo-68M 169 MB plus 103 MB, GLiDE-0.4B 687 MB plus 103 MB. In the browser, with the OPFS, GLiDE-0.4B's table goes off the GPU ([ADR 0019](../adr/0019-laya-crivo-e-glide.md)). The decoders never put theirs there.
- **Every p95 is below the 1 s reference line** on this GPU; GLiDE-2B's is the highest, at 672 ms. GLiDE-2B crosses the line on three long inputs, of 747 to 1,097 tokens (1.00 to 1.12 s).
- **The other maxima are isolated spikes** in the middle of a run, not the first request. GLiDE-0.8B's 1,188 ms on D3D12 is request 196 of 338, with 105 tokens, and the CPU was busy with the PyTorch reference at the time.
- **A slower device will cross the line more often.** That does not stop the model from running: the top rule measures latency, it does not gate on it.
- **The token cap comes from WebGPU's default limits.** The largest activation per token bounds a sequence. Above the cap, the engine refuses the input with `QuotaExceededError` rather than truncating it. GLiDE's own code accepts up to 39,992 tokens; in the browser engine, GLiDE-0.8B takes 5,461.

## 5. Where each test runs

| Where | What | Models |
|---|---|---|
| CI of every PR (`ci.yml`, `webgpu` job, lavapipe) | the synthetic Laya of `R-01` and a tiny Qwen3.5 checkpoint against its f64 reference; the WGSL rule over every kernel | no real weights |
| Scheduled, weekly (`agendado.yml`, `models` job, lavapipe) | each model's parity with its pinned weights (fetched, checked by SHA-256), the oracle's fixtures required, the TAP checked. Each model has a token cap of 128; GLiDE-2B runs an even sample of 120 requests | the five Crivo and GLiDE models, one job each |
| Bench (this report) | the whole corpus, on a GPU | all |

To reproduce on a machine with the model cache (`npm ci` first):

```bash
python3 tools/fetch_model.py crivo-17m glide-0.8b
SOM_WEBGPU_POWER=high-performance SOM_PARITY_MODELS=crivo-17m,glide-0.8b SOM_RESULTS=parity \
  node --test --test-concurrency=1 packages/engine/test/crivo-glide.webgpu.js
# Dawn under Vulkan: SOM_WEBGPU_BACKEND=vulkan (on Windows, the Vulkan loader beside dawn.node)
```

## 6. Limitations

- **Self-measured, one run per environment, one GPU.** This is not independent replication.
- **Dawn in Node, not a browser tab.** The kernels and the library are the same code that Chrome runs. The playground's runs in Chrome, Edge and Safari are the next evidence.
- **Parity, not quality.** Parity says the engine computes what each model computes. How well each model decides is a separate measurement: the definitive decision table, with gold answers, measures that.
- **Licences travel with the models.** Crivo is CC BY-NC 4.0, so it allows no commercial use. GLiDE is under the Fastino Community License: production use by an entity above US$10M of annual revenue needs an agreement with Fastino, and commercial use displays "Built with Fastino GLiDE". The library applies the licence policy before loading any of them ([ADR 0019](../adr/0019-laya-crivo-e-glide.md)).

## 7. Crivo's yes/no reads a statement

Crivo's `noul` type answers the probability that the statement in its instructions is true. Its model card gives the form: `"instructions": "The customer needs a fast response."`. A Decisions API `boolean` prompt is usually a question, and the library passes it to Crivo unchanged. Asked as questions, Crivo-17M answers "false" to 98 of the 105 English yes/no items below, so it misses almost every item whose gold answer is "true".

**Method:**
- the 105 `boolean` items of the English evaluation set (`tools/eval-en`, `R-08`, the owner's reviewed gold answers);
- each item asked twice: with the set's question ("Is the customer asking for their money back?"), and with the same claim written as a statement ("The customer is asking for their money back.");
- the answers come from the PyTorch reference, which the engine matches (section 3);
- the decision is Chrome's: the most probable label.

The measurement is in [`bench/results/2026-12-05-crivo-noul-statements.json`](../../bench/results/2026-12-05-crivo-noul-statements.json), and the script is [`bench/crivo-statements/measure.py`](../../bench/crivo-statements/measure.py) **[MEASURED]**.

| Model | Right with the questions | Right with the statements | Brier, questions → statements |
|---|---:|---:|---:|
| Crivo-17M | 50/105 (47.6%) | 58/105 (55.2%) | 0.247 → 0.236 |
| Crivo-68M | 74/105 (70.5%) | 86/105 (81.9%) | 0.153 → 0.134 |

- **This is how the model reads the prompt, not an error in the engine.** The engine computes what the reference computes. The library does not rewrite the application's prompt: rewriting a question into a statement is generation, which this project does not do.
- **The library's documentation and the public playground say so.** With Crivo and a yes/no question, the playground suggests the statement form. For its own examples it offers the example's statement, and the gold answer stays.
- **A comparison asks every model the same items.** The decision table and the playground's test table ask yes/no items as questions, the form the Decisions API and the other models expect. So Crivo's yes/no figures there are its figures for questions.
