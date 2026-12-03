# The Laya oracle (`P-04`, `C-04`, `R-01`)

The first link of the [oracle chain](../../docs/METHODOLOGY.md#6-numeric-parity): the Laya network — the mmBERT encoder and the decision head — rebuilt in PyTorch (FP32, CPU, one thread, batch of one) from the published weights, framed **exactly as Chrome's `laya` backend** frames a Decisions API question. It is the reference against which the engine is compared.

Two checkpoints have fixtures:

| Checkpoint | What it is | Where |
|---|---|---|
| `laya-multilingual` | the product model (ADR 0014), 644 MB in F16, pinned revision | `tests/fixtures/laya-multilingual/` |
| `laya-synthetic` | the CI test model (R-01), 1.9 MB, random weights of a fixed seed, never in the catalog | `tests/fixtures/laya-synthetic/` |

## One command

```bash
.venv/Scripts/python.exe -I tools/reference/laya.py --model laya-multilingual   # Windows (Linux/macOS: .venv/bin/python)
.venv/Scripts/python.exe -I tools/reference/laya.py --model laya-synthetic      # needs tools/synthetic/generate.py
.venv/Scripts/python.exe -I tools/reference/laya.py --check                     # regenerates in memory and compares byte by byte
```

The product checkpoint is checked file by file by SHA-256 against [`models/catalog.json`](../../models/catalog.json) (download it first with `python3 tools/fetch_model.py laya-multilingual`); the synthetic one, against the hashes in [`tools/synthetic/expected.json`](../synthetic/expected.json). Each model writes `tests/fixtures/<model>/`:

| File | Content |
|---|---|
| `reference.json` | per request: token ids, positions of the `[MASK]`s, the question type in Laya (choice 0, score 1, boolean 2), the applied temperature, the raw logits, the probabilities (float64) in the order of Chrome's labels, the Chrome decoder's decision, the margin between the two most probable ones and the tie (`tie`) and near-tie (`nearTie`, margin < 0.01) marks |
| `layers.json` | for 8 probed requests, per stage (the encoder layers, the final norm, the type embedding, the head layers): mean, standard deviation and L2 norm and the first values of the `[CLS]` row and of each marker — enough to find the first layer where an engine diverges |
| `MANIFEST.json` | revision and hashes of the model (or the seed and the generator, for the synthetic one), library versions, the command and the SHA-256 of each fixture |

## The corpus

The golden corpus is a single one, in [`tests/fixtures/corpus/corpus.json`](../../tests/fixtures/corpus/corpus.json), and every oracle answers it. It covers the 156 questions of milestone T (`bench/`), `choice` from 2 to 16 options, `score` from 3 to 10 levels, `boolean` in both languages, sequences from 8 to 1,024 tokens, characters outside the BMP and structured JSON state. The `tokens` field of each request is the length that the P-04 checkpoint assembled; each model's answers carry their own ids.

The framing (Chrome, `laya_query_adapter.cc` and `ai_laya_decision_model.cc`):

    [CLS] <type> question: <prompt> [SEP] [MASK] <option 0> … [MASK] <option k> [SEP] <input> [SEP]

The decoder is Chrome's ([RFC-0003](../../docs/rfcs/0003-score-como-no-chrome-160-8195.md)): `label` is the most probable option (the first on a tie), `confidence` is that probability and `score` is the expected level over the 0-based positions of the `score` question (the labels serve only for display). Every `score` question in the corpus has its explicit options, from 2 to 11 levels.

## Checking

```bash
.venv/Scripts/python.exe -I tools/reference/laya.py --model laya-synthetic --check   # byte by byte
python3 -m unittest discover -s tests/tools -v                                       # the corpus and the fixtures, without PyTorch (runs in CI)
```
