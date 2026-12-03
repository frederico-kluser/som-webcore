# Independent ground-truth review — C-09 (pt-BR) and R-08 (English)

Blind review (without opening `tools/eval-*/results/` or `bench/results/`) of the 622 items of
[`tools/eval-ptbr/decisions/`](../../tools/eval-ptbr/decisions/) and
[`tools/eval-en/decisions/`](../../tools/eval-en/decisions/), made on 2026-12-02.
Each item was checked against the question and the options declared in
[`questions.json`](../../tools/eval-ptbr/questions.json) / [`questions.json`](../../tools/eval-en/questions.json),
looking only at the `input` text.

Method: an item-by-item reading of the eight files; a second independent and blind review per language
(two separate reviewers, read-only) was reconciled with the first; borderline disagreements
are recorded below. The review itself changed only the eight `decisions/*.json` files (and only
the item lines; the other lines stayed byte for byte as they were): it did not touch
`questions.json`, `results/`, `bench/results/`, tests or the review sheet. The official re-measurement
and the adjustment of the assertions came later, in a separate commit (see [Validation](#validation)).

## Result by language

| Language | Items reviewed | Golds changed | Ambiguous items | Gold untouched |
|---|---:|---:|---:|---:|
| pt-BR (`C-09`) | 311 | 1 | 1 | 310 |
| English (`R-08`) | 311 | 2 | 1 | 309 |
| **Total** | **622** | **3** | **2** | **619** |

All 622 items have `"revisado": true`. "Gold untouched" = an item whose `gold` was not changed
(it includes the ambiguous ones, which keep the `gold` and gain `"ambiguo": true`).

By topic:

| Language | Topic | Items | Golds changed | Ambiguous |
|---|---|---:|---:|---:|
| pt-BR | customer service | 75 | 1 | 0 |
| pt-BR | health | 78 | 0 | 0 |
| pt-BR | commerce | 65 | 0 | 1 |
| pt-BR | informal messages | 93 | 0 | 0 |
| English | support | 75 | 1 | 1 |
| English | health | 78 | 1 | 0 |
| English | commerce | 65 | 0 | 0 |
| English | informal | 93 | 0 | 0 |

## `gold` changes

| File | Topic | Item | Old gold | New gold | Reason |
|---|---|---|---|---|---|
| `tools/eval-ptbr/decisions/atendimento.json` | customer service | `atendimento-062` | `1` | `2` | It is a no-rush availability question ("whenever it works"), equal in nature to the nearly identical `atendimento-058` ("no rush") and `atendimento-071` ("some day"), already ground-truthed `2`; level `1` stays for praise/thanks/pure question (`056`, `069`, `075`). |
| `tools/eval-en/decisions/support.json` | support | `support-072` | `3` | `2` | The text itself lowers the urgency ("It is annoying but I can order by phone meanwhile"): it is low urgency (`2`); there is nothing to support "needs a response in the coming days" (`3`). |
| `tools/eval-en/decisions/health.json` | health | `health-071` | `3` | `2` | Toothache only when drinking something cold, which lasts a few minutes and does not get in the way of any activity: it is the discomfort that does not get in the way of the day (`2`); level `3` requires moderate pain that gets in the way of some activities. |

## Ambiguous items

| File | Item | Question | Gold kept | Why it is ambiguous |
|---|---|---|---|---|
| `tools/eval-ptbr/decisions/comercio.json` | `comercio-060` | `comercio-nota` | `2` | Mixed review: "small defect" + "it was a hassle to exchange" pull it down, but "the new one works" pulls it up; the `comercio-nota` question brings no description for the ratings, so `2` and `3` are equally defensible. |
| `tools/eval-en/decisions/support.json` | `support-069` | `support-urgency` | `4` | "It arrived broken and I need it installed before the weekend": the deadline supports `3` ("needs an answer within the next few days") and the broken product/implicit safety risk supports `4` ("urgent, the customer is being harmed"); the text does not allow a tie-break, and the analogous item `support-059` (deadline, no damage) is in `3`. |

## Borderline items considered and kept (without change)

pt-BR:

- `atendimento-067` (`4` or `3`): three days without hot water due to a wrong installation — I kept `4`
  (continuous deprivation, customer harmed).
- `atendimento-072` (`4` or `5`): stuck at the airport without information — I kept `4` (urgent and
  harmed, without serious harm/immediate risk that would require `5`).
- `atendimento-073` (`3` or `2`): manual in English, simple request — I kept `3` by analogy with the
  other correction requests (`064`, `068`).
- `atendimento-053` (`troca` or `defeito no produto`): a shoe with two identical feet — I kept `troca`,
  because the explicit request is an exchange; "defect" describes the reason, and the set follows the same
  pattern in `035`, `041` and `047`.
- `saude-dor-068/073/077` (level `2`): the level 1 description (`nenhuma dor ou incômodo leve`)
  would also admit "mild discomfort"; I kept the set's convention (1 = no pain; 2 = mild
  discomfort). It is a wording problem of the scale, not of the items.
- `informal-tema-071` (`estudos` or `viagem`): "exchange program at college" — I kept `estudos`.
- `saude-especialidade-060` (`cardiologia` or `clínica geral`): surgical risk of the heart before
  gallbladder surgery — I kept `cardiologia`.

English:

- `support-053` (`exchange` or `product defect`): shoes with two left feet — I kept
  `exchange`, as in the pt-BR equivalent (`atendimento-053`).
- `support-061`, `support-065` and `support-073` (`4` or `5`): I kept `4` (urgent, customer
  harmed) where the serious harm/immediate risk that the `5` description asks for is missing.
- `health-039` (`test preparation` or `prescription or medication`): "taking the pills on the morning
  of the surgery" is procedure preparation — I kept `test preparation`.
- `health-064/068/069` (level `1` or `2`): the same scale overlap as pt-BR; I kept the
  set's convention (1 = no pain/1-of-5; 2 = mild discomfort).
- `health-emergency-017` (`true`): a suspected fracture requires urgent care and does not fit the
  class of the `false` items (appointment, prescription, test) — I kept `true`.
- `commerce-rating-054` and `commerce-rating-063` (`2`/`3`): mixed, but defensible in the golds.
- `informal-066` (`football`) and `informal-073` (`other`): the main reading is the ground truth's.

## Unresolved questions

1. **Scales with overlapping levels.** The descriptions of levels `1` and `2` of `atendimento-urgencia`
   / `support-urgency` ("can wait, it is just a question" × "low urgency") and of `saude-dor` /
   `health-pain` ("no pain or mild discomfort" × "discomfort that does not get in the way of the day") say almost the
   same thing. Several items become ambiguous only because of this; the cause is not fixed in the items, but
   by rewriting `questions.json` — which this review could not edit. I recommend differentiating the
   descriptions: for example, `1` = no discomfort/pure question and `2` = mild discomfort/request with no rush.
2. **`comercio-nota` without descriptions.** The rating question (1–5 stars) brings no description per
   level, so the scale has to be inferred. It was the cause of the only pt-BR ambiguity (`comercio-060`);
   I suggest describing the ratings or accepting that the measurement of that item is noise.
3. **The `atendimento-058`/`062`/`071` group.** The three are no-rush questions with golds `2/1/2` in the
   original material. I adopted the reading the set already used in the items with a "no rush" marker
   ("no rush", "some day") — level `2` — and aligned `062` ("whenever it works") to it. The alternative
   reading ("pure question = `1`") would take `058` and `071` to `1`; it is the owner's editorial decision, and
   the corresponding correction would be in `questions.json`/in the three golds, not only in one.
4. **Asymmetry between the two sets.** `support-067` (English, "I would like to know if you will restock the
   green version") is in `1`, while the pt-BR equivalent `atendimento-058` is in `2`. I did not
   align the two because the sets are independent and the texts differ (English has no "no rush"
   marker); it stays recorded for the owner to decide whether he wants symmetry between languages.
## Effect on the numbers (revised ground truth, official re-measurement)

Measured on 2026-12-02 with `tools/eval/core.py` over the answers already recorded and rewritten on
2026-12-03 with `evaluate.py --reuse` in `tools/eval-*/results/`, without running the model:

| Set / model | n measured | Accuracy (before → after) | Published ECE (before → after) | Cross-validation ECE (before → after) |
|---|---:|---|---|---|
| C-09 / multilingual Laya | 311 → 310 | 65.3% → 65.5% | 0.152 → 0.150 | 0.064 → 0.066 |
| C-09 / English Laya (frozen) | 311 → 310 | 55.6% → 55.5% | 0.087 → 0.085 | 0.057 → 0.057 |
| R-08 / multilingual Laya | 311 → 310 | 64.0% → 63.9% | 0.156 → 0.162 | 0.053 → 0.073 |

The 95% accuracy interval of the multilingual Laya is 60.7–70.7% in pt-BR and 59.0–69.0% in English.
The ECE drop in the English cross-validation (0.053 → 0.073) comes from readjusting the temperatures per
(type, number of options) with the 3 new golds and 1 fewer item; it is the kind of variation that the
official re-measurement should publish. The review commit is `b2d6f91`, on branch `fix/revisao-gabarito-eval`.

## Validation

The automated check of this review is [`review_check.py`](../../tools/eval/review_check.py):
`python3 tools/eval/review_check.py --metrics` checks golds and markings and measures the metrics again
without writing `results/`.

### Prompt script

The prompt script was run with `python3` (in a temporary file, because there was no `bash` for the
heredoc), over the revised data. Output:

```text
ptbr 311 items, all golds valid
en 311 items, all golds valid
```

### Tests

`python3 -m unittest discover -s tests/tools` — 58 tests, all green (the download noise of the synthetic test
model was omitted):

```text
Ran 58 tests in 24.394s

OK
```

The assertions follow the revised state: `reviewed` is 311 (all items), `ambiguous` is 1 per
language, and the changed-text test discounts the already existing ambiguous ones (`measured - 1`).

### Official re-measurement

`python3 tools/eval-<language>/evaluate.py --model <model> --reuse` rewrote the metrics in
`tools/eval-*/results/` from the answers already recorded, without running the model:

```text
laya-multilingual (English): 310 decisions measured out of 311 (311 with a reviewed ground truth, 1 ambiguous)
laya-multilingual (pt-BR): 310 decisions measured out of 311 (311 with a reviewed ground truth, 1 ambiguous)
laya-en (pt-BR): 310 decisions measured out of 311 (311 with a reviewed ground truth, 1 ambiguous)
```

`python3 tools/eval/review_check.py --metrics` confirms the same numbers and the validity of the golds.
