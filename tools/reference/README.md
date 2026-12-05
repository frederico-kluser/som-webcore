# The reference oracles (`P-04`, `C-04`, `R-01`, ADR 0019)

The first link of the [oracle chain](../../docs/METHODOLOGY.md#6-numeric-parity): each catalog model's network rebuilt in PyTorch (FP32, CPU, one thread, batch of one) from the published weights, and framed exactly as the model's own code frames a question. These oracles are the references the engine is compared against. They read each model's code as a specification and never import it: code downloaded with a model does not run in this project.

| Oracle | Checkpoints | Framing | Fixtures |
|---|---|---|---|
| [`laya.py`](laya.py) | `laya-multilingual` (the product's default model, 644 MB in F16, pinned revision) and `laya-synthetic` (the CI's test model of `R-01`, 1.9 MB, random weights of a fixed seed, never in the catalog) | Chrome's `laya` backend | `tests/fixtures/laya-multilingual/`, `tests/fixtures/laya-synthetic/` |
| [`crivo.py`](crivo.py) | `crivo-17m`, `crivo-68m` (F32, CC BY-NC 4.0) | Crivo's `model.py`: `[CLS] <instructions> [SEP] <state> [SEP] [OPT] <option 0> [OPT] <option 1> …` | `tests/fixtures/crivo-17m/`, `tests/fixtures/crivo-68m/` |
| [`glide.py`](glide.py) | `glide-0.4b` (ModernBERT encoder), `glide-0.8b`, `glide-2b` (Qwen3.5 hybrid decoder); BF16, computed in F32; Fastino Community License | GLiDE's `glide/prompt.py`: one chat prompt that ends in `Answer: (`, read at that final `(` by the 255-way readout | `tests/fixtures/glide-0.4b/`, `tests/fixtures/glide-0.8b/`, `tests/fixtures/glide-2b/`, and the chat wrapper in `tests/fixtures/glide-prompt.json` |
| [`qwen35_tiny.py`](qwen35_tiny.py) | the decoder's tiny random checkpoint (`packages/engine/test/helpers/tiny-qwen35.js`) | transformers' `Qwen3_5TextModel`, run as GLiDE runs it (non-causal full attention) | `tests/fixtures/qwen35-tiny/` |

## One command

```bash
.venv/Scripts/python.exe -I tools/reference/laya.py --model laya-multilingual   # Windows (Linux/macOS: .venv/bin/python)
.venv/Scripts/python.exe -I tools/reference/laya.py --model laya-synthetic      # needs tools/synthetic/generate.py
.venv/Scripts/python.exe -I tools/reference/crivo.py --model crivo-17m          # or crivo-68m
.venv/Scripts/python.exe -I tools/reference/glide.py --model glide-0.4b         # or glide-0.8b, glide-2b
.venv/Scripts/python.exe -I tools/reference/glide.py --prompt                   # the chat wrapper, tests/fixtures/glide-prompt.json
.venv/Scripts/python.exe -I tools/reference/glide.py --model glide-2b --check    # any oracle: regenerates in memory, compares byte by byte
```

Each real checkpoint is checked file by file, by size and SHA-256, against [`models/catalog.json`](../../models/catalog.json). Download it first with `python3 tools/fetch_model.py <id>`. The synthetic one is checked against the hashes in [`tools/synthetic/expected.json`](../synthetic/expected.json). Everything runs offline: no network while answering.

Time on one CPU thread for the whole corpus (2026-12-05, a laptop): Crivo-17M 14 s, Crivo-68M 102 s, GLiDE-0.4B 20 min, GLiDE-0.8B 28 min, GLiDE-2B 65 min. GLiDE-2B keeps its weights in BF16 and widens each tensor to F32 when it is used. It needs about 4 GB while answering and 7.5 GiB at its loading peak.

Each model writes `tests/fixtures/<model>/`:

| File | Content |
|---|---|
| `reference.json` | per request:<br>- the token ids and the positions read (Laya's `[MASK]`s, Crivo's `[OPT]`s, GLiDE's final `(`);<br>- the question type in the model's own terms;<br>- the raw logits and the probabilities (float64) in the order of Chrome's labels;<br>- the decision of the project's contract;<br>- the margin between the two most probable options, and the tie (`tie`) and near-tie (`nearTie`, margin < 0.01) marks.<br>GLiDE's first three requests also keep their rendered prompt text. |
| `layers.json` | for 8 probed requests, per stage (the embeddings, each layer, the final norm and, for Laya and Crivo, the head's layers): mean, standard deviation and L2 norm, and the first values of the first row and of each row read. That is enough to find the first layer where an engine diverges. |
| `MANIFEST.json` | the revision and hashes of the model (or the seed and the generator, for the synthetic one), the library versions, the command, statistics, and the SHA-256 of each fixture |

## The corpus

There is one golden corpus, [`tests/fixtures/corpus/corpus.json`](../../tests/fixtures/corpus/corpus.json), and every oracle answers it. It covers:
- the 156 questions of milestone T (`bench/`);
- `choice` with 2 to 16 options and `score` with 3 to 10 levels;
- `boolean` in both languages;
- sequences of 8 to 1,024 tokens;
- characters outside the BMP and structured JSON state.

The `tokens` field of each request is the length the P-04 checkpoint assembled; each model's answers carry their own ids. Laya answers the 338 requests that are valid for the API. Crivo and GLiDE answer all 344: the six requests that only the model format accepts (`apiValid` false, with empty instructions or input) are included and marked.

**Laya.** The framing comes from Chrome's `laya_query_adapter.cc` and `ai_laya_decision_model.cc`:

    [CLS] <type> question: <prompt> [SEP] [MASK] <option 0> … [MASK] <option k> [SEP] <input> [SEP]

**Crivo.** A boolean becomes Crivo's `noul` type, whose options are "No." then "Yes." (false first).
- A choice keeps its labels and descriptions.
- A score becomes its levels in option order.
- The probabilities are the softmax of one logit per `[OPT]` marker, with no temperature.

**GLiDE.** The question becomes GLiDE's typed question, with the options lettered A, B, ….
- Its probabilities are the softmax of the readout's first *n* logits, at the decision config's temperature (1.0).
- The encoder (0.4B) reads position −2, the `(` before `[SEP]`.
- The decoders (0.8B, 2B) read the last token. Their full-attention layers are non-causal, as `glide/model.py` runs them.

The decoder is Chrome's, for every model ([RFC-0003](../../docs/rfcs/0003-score-como-no-chrome-160-8195.md)):
- `label` is the most probable option (the first on a tie);
- `confidence` is that probability;
- `score` is the expected level over the 0-based positions of the `score` question (the labels serve only for display).

Every `score` question in the corpus has its explicit options, from 2 to 11 levels.

## Checking

```bash
.venv/Scripts/python.exe -I tools/reference/laya.py --model laya-synthetic --check   # byte by byte
python3 -m unittest discover -s tests/tools -v                                       # the corpus and the fixtures, without PyTorch (runs in CI)
```

The CI checks the fixtures without PyTorch and without the weights: [`tests/tools/test_laya_fixtures.py`](../../tests/tools/test_laya_fixtures.py) and [`tests/tools/test_crivo_glide_fixtures.py`](../../tests/tools/test_crivo_glide_fixtures.py). They check:
- the fixtures' hashes and the catalog's pins;
- one answer per corpus request;
- each model's framing;
- the softmax and the decisions.

The engine is compared against these fixtures by [`packages/engine/test/crivo-glide.webgpu.js`](../../packages/engine/test/crivo-glide.webgpu.js) and Laya's parity tests. The report [Crivo and GLiDE in the browser](../../docs/reports/crivo-glide-in-the-browser.md) holds the results.
