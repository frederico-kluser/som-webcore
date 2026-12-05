# The decision table: results and evolution

The decision table is the project's versioned test set of System One decisions with gold answers:
[`bench/decision-table/`](../../bench/decision-table/README.md). Version 1.0.0 has 300 items, 150 in English
and 150 in Brazilian Portuguese, with 50 items of each type (`choice`, `boolean`, `score`) per language.
They come from 20 pinned public sources. This report scores the six catalog models on it and keeps
one row per model and release, so the project can follow each model's quality from release to release.

**Content notice.** The table quotes offensive text from its toxicity, hate-speech and offensive-language
sources. This report shows no item text.

Values are **[MEASURED]** as in the [methodology](../METHODOLOGY.md#rotulos). The evolution, quality and
latency rows name their run: the date, the adapter, the engine commit and the weights SHA-256. The gold is machine-checked;
the human double review is pending (see [Caveats](#caveats)).

**Shortcuts:** [Summary](#summary) · [Evolution](#evolution) · [Quality](#quality) · [Per type](#per-type) ·
[Against Laya](#against-laya) · [Per source](#per-source) · [Latency](#latency) ·
[Add a row](#add-a-row) · [Caveats](#caveats) · [Reproduce](#reproduce)

<!-- RESULTS: generated from bench/decision-table/metrics.mjs; edit the summary by hand, the tables by rerunning -->

<a id="summary"></a>
## Summary

**[MEASURED]** on 2026-12-05. Table v1.0.0 (items `4916d7c8e570…`, answers `f9b9d5d528fb…`). Engine
`@som-web/engine` 0.3.0 at commit `7d47860`, unmodified. NVIDIA GeForce RTX 4070 Laptop GPU (driver
32.0.16.2101) through Dawn's D3D12 backend in Node 22, Windows 11 (build 26200), Intel Core i9-14900HX.
One run per model, three timed passes after a discarded warm-up pass. Bootstrap with B = 10,000. Raw
data: `bench/results/2026-12-05-decision-table-v1.0.0-<model>.json` and
`bench/results/2026-12-05-decision-table-v1.0.0-metrics.json`.

| Model | DQI, both languages [95% CI] | DQI en | DQI pt-BR | Accuracy [95% CI] | Δ accuracy vs Laya | Warm p50 / p90 (ms) | Cold first decision (ms) |
|---|---|---|---|---|---|---|---|
| laya-multilingual | 34.9 [28.0, 42.9] | 40.0 | 29.7 | 49.3% [44.0, 54.7] | baseline | 17.1 / 21.3 | 25.4 |
| crivo-17m | 19.6 [12.1, 29.3] | 29.2 | 11.4 | 44.0% [38.7, 49.3] | −5.3 pts ≈ | 1.7 / 2.9 | 10.7 |
| crivo-68m | 32.6 [23.3, 41.8] | 45.4 | 18.1 | 49.3% [44.0, 54.7] | +0.0 pts ≈ | 7.6 / 11.2 | 27.8 |
| glide-0.4b | 54.8 [48.2, 60.8] | 64.9 | 42.1 | 61.3% [56.3, 66.3] | +12.0 pts ▲ | 31.4 / 49.6 | 44.7 |
| glide-0.8b | 57.5 [50.6, 63.9] | 63.9 | 49.9 | 61.0% [56.0, 66.0] | +11.7 pts ▲ | 43.9 / 66.4 | 165.8 |
| glide-2b | 62.7 [56.0, 68.9] | 63.9 | 60.7 | 65.0% [60.0, 70.0] | +15.7 pts ▲ | 91.0 / 158.1 | 306.2 |

- **The three GLiDE models lead.** Their DQI runs from 54.8 to 62.7, against 34.9 for the multilingual
  Laya. On the same items, each GLiDE model beats Laya by 11.7 to 15.7 accuracy points on the whole table
  and by 14.7 to 16.7 in English. Each of these gains is ▲ after Benjamini–Hochberg over the 15
  comparisons. In Portuguese only GLiDE-2B's lead holds (+16.7 points ▲). The +7.3 of GLiDE-0.4B and
  the +8.0 of GLiDE-0.8B are smaller than the 12.8 and 14.2 points the Portuguese half can resolve at
  their discordance, and they read ≈. The GLiDE models' own intervals overlap, and this report does not
  test them against each other.
- **The Crivo models are ≈ Laya.** Crivo-68M ties it on accuracy, with 60 items won each way, and
  Crivo-17M trails by 5.3 points. Neither difference is one the table resolves. Both are much weaker in
  Portuguese than in English (DQI 18.1 against 45.4, and 11.4 against 29.2). Crivo's author states that
  its training and evaluation are in English only, so its Portuguese half is out of domain.
- **`score` is the hardest type for every model.** Linear-weighted κ runs from −0.072 (Laya, English)
  to 0.480 (GLiDE-2B, Portuguese), and exact accuracy from 24% to 44% per language. Laya shows no ordinal
  signal on the English `score` items (κlin −0.072 [−0.190, 0.050]).
- **Calibration.** As shipped, Laya is the most overconfident model. Its ECE is 0.209 on the whole table
  (10 equal-mass bins), and its mean confidence exceeds its accuracy in every type and language (signed
  gap +0.13 to +0.26). One temperature per type and option count, fitted out of fold, brings it to 0.073.
  That is close to the noise floor of a perfectly calibrated model at this size: 0.051 for the shipped
  probabilities and 0.064 for the re-fitted ones. GLiDE-0.8B and GLiDE-2B also gain from a temperature
  (0.148 to 0.059, and 0.136 to 0.052). Crivo-17M ships at its noise floor (0.067 against 0.066), and a
  temperature does not help it (0.089).
- **Latency.** Warm medians run from 1.7 ms (Crivo-17M) to 91.0 ms (GLiDE-2B), and the 90th percentile
  is 158 ms at most. The slowest cold first decision is 306 ms (GLiDE-2B), and loading takes 0.6 to 6.0
  s. Two of Laya's 900 warm decisions took 1.6 and 1.7 s. The same two items took 15 to 21 ms in every
  other pass and in an earlier run, so these point to stalls of the shared machine, not to the items
  (see [Caveats](#caveats)). Latency is published, never a gate. 1 s is a reference line only.
- **Determinism.** Every model gave bit-identical probabilities in its three timed passes (max |Δp| = 0).
- **Unseen items.** The 16 Câmara bills are the only items no model can have trained on. On them, Laya
  is right on 62.5% and both Crivo models on 31.3% (out of domain). The three GLiDE models score 75.0%,
  68.8% and 87.5%. These are 16 items, so the figures are descriptive only.

<a id="evolution"></a>
## Evolution

One row per model and release, both languages together, newest last. The per-language rows are in
[Quality](#quality). The Δ column compares a release with the same model's previous release on the same
table version. The first rows have nothing to compare with.

| Date | Table | Model @ revision | Weights SHA-256 | Engine | Adapter · backend | DQI [95% CI] | `choice` κc | `boolean` AUROC | `score` κlin | Accuracy [95% CI] | NLL shipped / re-fitted | ECE-10 mass shipped / re-fitted | Warm p50 / cold first (ms) | Δ vs previous release |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-05 | v1.0.0 | laya-multilingual @ 44240c3 | 9d628fd971b7… | 0.3.0 (7d47860) | nvidia-geforce-rtx-4070-laptop-gpu · D3D12 (Dawn default) | 34.9 [28.0, 42.9] | 0.411 | 0.808 | 0.022 | 49.3% [44.0, 54.7] | 1.347 / 1.115 | 0.209 / 0.073 | 17.1 / 25.4 | first run |
| 2026-12-05 | v1.0.0 | crivo-17m @ 8e42a0d | f7fa05c95a90… | 0.3.0 (7d47860) | nvidia-geforce-rtx-4070-laptop-gpu · D3D12 (Dawn default) | 19.6 [12.1, 29.3] | 0.399 | 0.572 | 0.047 | 44.0% [38.7, 49.3] | 1.176 / 1.188 | 0.067 / 0.089 | 1.7 / 10.7 | first run |
| 2026-12-05 | v1.0.0 | crivo-68m @ 9c93d5f | b9b8dcf0ddaf… | 0.3.0 (7d47860) | nvidia-geforce-rtx-4070-laptop-gpu · D3D12 (Dawn default) | 32.6 [23.3, 41.8] | 0.411 | 0.666 | 0.237 | 49.3% [44.0, 54.7] | 1.111 / 1.095 | 0.099 / 0.037 | 7.6 / 27.8 | first run |
| 2026-12-05 | v1.0.0 | glide-0.4b @ 16fb9d6 | 4540aa6d168f… | 0.3.0 (7d47860) | nvidia-geforce-rtx-4070-laptop-gpu · D3D12 (Dawn default) | 54.8 [48.2, 60.8] | 0.627 | 0.896 | 0.224 | 61.3% [56.3, 66.3] | 0.940 / 0.859 | 0.070 / 0.053 | 31.4 / 44.7 | first run |
| 2026-12-05 | v1.0.0 | glide-0.8b @ 34f575d | 9c69993e877d… | 0.3.0 (7d47860) | nvidia-geforce-rtx-4070-laptop-gpu · D3D12 (Dawn default) | 57.5 [50.6, 63.9] | 0.615 | 0.904 | 0.303 | 61.0% [56.0, 66.0] | 0.916 / 0.829 | 0.148 / 0.059 | 43.9 / 165.8 | first run |
| 2026-12-05 | v1.0.0 | glide-2b @ 742ba09 | a8cbacded9a4… | 0.3.0 (7d47860) | nvidia-geforce-rtx-4070-laptop-gpu · D3D12 (Dawn default) | 62.7 [56.0, 68.9] | 0.711 | 0.896 | 0.377 | 65.0% [60.0, 70.0] | 0.844 / 0.764 | 0.136 / 0.052 | 91.0 / 306.2 | first run |

<a id="quality"></a>
## Quality by language

Decision table v1.0.0 · items 4916d7c8e570 · answers f9b9d5d528fb · 300 items (0 excluded) · bootstrap B = 10000, seed 20261205, stratified by type × language

Paired MDE at 10% discordant items (δ ≈ 2.80·√(p_disc/n), α = 0.05, 80% power): 50 items 12.5 pts · 100 items 8.9 pts · 150 items 7.2 pts · 300 items 5.1 pts

Quality: one row per release × language. Δ is against the model's previous release on this table version (paired; b/c = items only the previous / only the current release got right; mid-p = McNemar; mark after Benjamini–Hochberg at q = 0.05 over the row and a false-coverage-rate interval).

| Release | Lang | `choice` κc, acc [95% CI] | Δ κc (b/c, mid-p, mark) | `boolean` AUROC [95% CI] | Δ AUROC (b/c, mid-p, mark) | `score` κlin [95% CI] | Δ κlin (b/c, mid-p, mark) | DQI [95% CI] | NLL shipped / re-fitted | ECE-10 equal-mass shipped / re-fitted (floor) | Coverage |
|---|---|---|---|---|---|---|---|---|---|---|---|
| laya-multilingual @ 44240c3 · weights 9d628fd9 · engine 0.3.0 (7d47860) · 2026-12-05 | en | 0.464, 54.0% [0.296, 0.631] | first run | 0.867 [0.753, 0.958] | first run | -0.072 [-0.190, 0.050] | first run | 40.0 [30.6, 48.6] | 1.322 / 1.095 | 0.188 / 0.054 (0.071) | 150/150 |
| laya-multilingual @ 44240c3 · weights 9d628fd9 · engine 0.3.0 (7d47860) · 2026-12-05 | pt-BR | 0.353, 48.0% [0.178, 0.530] | first run | 0.720 [0.565, 0.850] | first run | 0.098 [-0.100, 0.288] | first run | 29.7 [17.6, 42.0] | 1.371 / 1.136 | 0.223 / 0.114 (0.079) | 150/150 |
| laya-multilingual @ 44240c3 · weights 9d628fd9 · engine 0.3.0 (7d47860) · 2026-12-05 | all | 0.411, 51.0% [0.287, 0.532] | first run | 0.808 [0.719, 0.885] | first run | 0.022 [-0.107, 0.150] | first run | 34.9 [28.0, 42.9] | 1.347 / 1.115 | 0.209 / 0.073 (0.051) | 300/300 |
| crivo-17m @ 8e42a0d · weights f7fa05c9 · engine 0.3.0 (7d47860) · 2026-12-05 | en | 0.558, 62.0% [0.387, 0.710] | first run | 0.611 [0.446, 0.763] | first run | 0.095 [-0.115, 0.300] | first run | 29.2 [17.8, 42.3] | 1.054 / 1.064 | 0.068 / 0.067 (0.095) | 150/150 |
| crivo-17m @ 8e42a0d · weights f7fa05c9 · engine 0.3.0 (7d47860) · 2026-12-05 | pt-BR | 0.229, 38.0% [0.058, 0.394] | first run | 0.557 [0.394, 0.721] | first run | -0.006 [-0.192, 0.186] | first run | 11.4 [4.0, 25.3] | 1.298 / 1.313 | 0.087 / 0.124 (0.096) | 150/150 |
| crivo-17m @ 8e42a0d · weights f7fa05c9 · engine 0.3.0 (7d47860) · 2026-12-05 | all | 0.399, 50.0% [0.279, 0.517] | first run | 0.572 [0.457, 0.684] | first run | 0.047 [-0.094, 0.191] | first run | 19.6 [12.1, 29.3] | 1.176 / 1.188 | 0.067 / 0.089 (0.066) | 300/300 |
| crivo-68m @ 9c93d5f · weights b9b8dcf0 · engine 0.3.0 (7d47860) · 2026-12-05 | en | 0.674, 72.0% [0.518, 0.816] | first run | 0.723 [0.568, 0.862] | first run | 0.242 [0.058, 0.413] | first run | 45.4 [32.4, 57.2] | 0.951 / 0.945 | 0.082 / 0.068 (0.080) | 150/150 |
| crivo-68m @ 9c93d5f · weights b9b8dcf0 · engine 0.3.0 (7d47860) · 2026-12-05 | pt-BR | 0.129, 30.0% [-0.033, 0.293] | first run | 0.595 [0.432, 0.750] | first run | 0.223 [0.022, 0.407] | first run | 18.1 [6.5, 31.4] | 1.271 / 1.245 | 0.123 / 0.075 (0.096) | 150/150 |
| crivo-68m @ 9c93d5f · weights b9b8dcf0 · engine 0.3.0 (7d47860) · 2026-12-05 | all | 0.411, 51.0% [0.299, 0.520] | first run | 0.666 [0.555, 0.770] | first run | 0.237 [0.102, 0.364] | first run | 32.6 [23.3, 41.8] | 1.111 / 1.095 | 0.099 / 0.037 (0.063) | 300/300 |
| glide-0.4b @ 16fb9d6 · weights 4540aa6d · engine 0.3.0 (7d47860) · 2026-12-05 | en | 0.814, 84.0% [0.689, 0.930] | first run | 0.947 [0.878, 0.996] | first run | 0.240 [0.093, 0.403] | first run | 64.9 [57.0, 72.3] | 0.821 / 0.683 | 0.085 / 0.087 (0.068) | 150/150 |
| glide-0.4b @ 16fb9d6 · weights 4540aa6d · engine 0.3.0 (7d47860) · 2026-12-05 | pt-BR | 0.428, 54.0% [0.251, 0.598] | first run | 0.814 [0.684, 0.921] | first run | 0.206 [0.069, 0.359] | first run | 42.1 [30.7, 52.6] | 1.059 / 1.034 | 0.071 / 0.074 (0.093) | 150/150 |
| glide-0.4b @ 16fb9d6 · weights 4540aa6d · engine 0.3.0 (7d47860) · 2026-12-05 | all | 0.627, 69.0% [0.520, 0.726] | first run | 0.896 [0.832, 0.950] | first run | 0.224 [0.124, 0.335] | first run | 54.8 [48.2, 60.8] | 0.940 / 0.859 | 0.070 / 0.053 (0.058) | 300/300 |
| glide-0.8b @ 34f575d · weights 9c69993e · engine 0.3.0 (7d47860) · 2026-12-05 | en | 0.744, 78.0% [0.600, 0.864] | first run | 0.955 [0.888, 1.000] | first run | 0.263 [0.104, 0.430] | first run | 63.9 [55.6, 71.5] | 0.833 / 0.723 | 0.114 / 0.057 (0.061) | 150/150 |
| glide-0.8b @ 34f575d · weights 9c69993e · engine 0.3.0 (7d47860) · 2026-12-05 | pt-BR | 0.478, 58.0% [0.306, 0.648] | first run | 0.840 [0.714, 0.940] | first run | 0.339 [0.167, 0.503] | first run | 49.9 [38.3, 60.4] | 0.999 / 0.936 | 0.182 / 0.107 (0.076) | 150/150 |
| glide-0.8b @ 34f575d · weights 9c69993e · engine 0.3.0 (7d47860) · 2026-12-05 | all | 0.615, 68.0% [0.506, 0.722] | first run | 0.904 [0.841, 0.956] | first run | 0.303 [0.187, 0.423] | first run | 57.5 [50.6, 63.9] | 0.916 / 0.829 | 0.148 / 0.059 (0.048) | 300/300 |
| glide-2b @ 742ba09 · weights a8cbacde · engine 0.3.0 (7d47860) · 2026-12-05 | en | 0.744, 78.0% [0.599, 0.865] | first run | 0.952 [0.879, 1.000] | first run | 0.269 [0.126, 0.422] | first run | 63.9 [55.4, 71.5] | 0.892 / 0.726 | 0.164 / 0.082 (0.056) | 150/150 |
| glide-2b @ 742ba09 · weights a8cbacde · engine 0.3.0 (7d47860) · 2026-12-05 | pt-BR | 0.677, 74.0% [0.515, 0.826] | first run | 0.832 [0.708, 0.933] | first run | 0.480 [0.338, 0.618] | first run | 60.7 [49.5, 70.3] | 0.796 / 0.802 | 0.109 / 0.087 (0.073) | 150/150 |
| glide-2b @ 742ba09 · weights a8cbacde · engine 0.3.0 (7d47860) · 2026-12-05 | all | 0.711, 76.0% [0.603, 0.809] | first run | 0.896 [0.829, 0.952] | first run | 0.377 [0.274, 0.486] | first run | 62.7 [56.0, 68.9] | 0.844 / 0.764 | 0.136 / 0.052 (0.046) | 300/300 |

<a id="per-type"></a>
## Per type and language

Per type and language, as shipped unless marked: accuracy with its 95% CI, the type's other metrics, and calibration (NLL, Brier from 0 to 2, ECE, signed gap = mean confidence − accuracy; re-fitted = one temperature per type and option count, five-fold, out of fold; global = one temperature).

| Model | Lang | Type | n | Accuracy [95% CI] | Other metrics | NLL shipped / re-fitted / global | Brier shipped / re-fitted | ECE-10 mass shipped / re-fitted (floor) | ECE-10 width | ECE-15 width | Signed gap shipped / re-fitted |
|---|---|---|---|---|---|---|---|---|---|---|---|
| laya-multilingual | en | choice | 50 | 54.0% [40.0, 68.0] | κc 0.464 (chance 14.1%) | 1.705 / 1.309 / 1.338 | 0.714 / 0.610 | 0.284 / 0.196 (0.100) | 0.318 | 0.333 | +0.261 / +0.023 |
| laya-multilingual | en | boolean | 50 | 76.0% [64.0, 88.0] | AUROC 0.867 · bal. acc 76.0% · true 50.0% | 0.641 / 0.507 / 0.492 | 0.359 / 0.334 | 0.168 / 0.124 (0.077) | 0.192 | 0.183 | +0.128 / -0.034 |
| laya-multilingual | en | score | 50 | 26.0% [14.0, 38.0] | κlin -0.072 · QWK -0.186 · MAE 0.343 · within-one (K ≥ 5, n = 15) 40.0% | 1.620 / 1.468 / 1.474 | 0.844 / 0.773 | 0.191 / 0.169 (0.141) | 0.136 | 0.147 | +0.176 / +0.010 |
| laya-multilingual | pt-BR | choice | 50 | 48.0% [34.0, 62.0] | κc 0.353 (chance 19.6%) | 1.698 / 1.422 / 1.384 | 0.718 / 0.685 | 0.279 / 0.185 (0.134) | 0.269 | 0.299 | +0.204 / -0.023 |
| laya-multilingual | pt-BR | boolean | 50 | 66.0% [52.0, 78.0] | AUROC 0.720 · bal. acc 66.0% · true 50.0% | 0.911 / 0.616 / 0.635 | 0.552 / 0.435 | 0.233 / 0.145 (0.096) | 0.253 | 0.270 | +0.197 / +0.036 |
| laya-multilingual | pt-BR | score | 50 | 26.0% [14.0, 38.0] | κlin 0.098 · QWK 0.164 · MAE 0.315 · within-one (K ≥ 5, n = 0) — | 1.505 / 1.369 / 1.368 | 0.792 / 0.740 | 0.152 / 0.134 (0.136) | 0.118 | 0.146 | +0.232 / +0.042 |
| crivo-17m | en | choice | 50 | 62.0% [48.0, 74.0] | κc 0.558 (chance 14.1%) | 1.009 / 1.032 / 1.047 | 0.479 / 0.488 | 0.153 / 0.175 (0.148) | 0.094 | 0.083 | -0.032 / -0.056 |
| crivo-17m | en | boolean | 50 | 58.0% [44.0, 72.0] | AUROC 0.611 · bal. acc 58.0% · true 50.0% | 0.673 / 0.700 / 0.674 | 0.481 / 0.506 | 0.193 / 0.225 (0.177) | 0.067 | 0.121 | +0.017 / -0.052 |
| crivo-17m | en | score | 50 | 28.0% [16.0, 40.0] | κlin 0.095 · QWK 0.125 · MAE 0.334 · within-one (K ≥ 5, n = 15) 53.3% | 1.479 / 1.460 / 1.469 | 0.774 / 0.768 | 0.176 / 0.177 (0.166) | 0.065 | 0.083 | +0.019 / -0.034 |
| crivo-17m | pt-BR | choice | 50 | 38.0% [24.0, 52.0] | κc 0.229 (chance 19.6%) | 1.761 / 1.772 / 1.733 | 0.757 / 0.768 | 0.188 / 0.165 (0.162) | 0.090 | 0.126 | -0.016 / -0.026 |
| crivo-17m | pt-BR | boolean | 50 | 54.0% [40.0, 68.0] | AUROC 0.557 · bal. acc 54.0% · true 50.0% | 0.728 / 0.766 / 0.715 | 0.529 / 0.566 | 0.211 / 0.210 (0.170) | 0.128 | 0.137 | +0.088 / +0.026 |
| crivo-17m | pt-BR | score | 50 | 24.0% [12.0, 36.0] | κlin -0.006 · QWK 0.013 · MAE 0.337 · within-one (K ≥ 5, n = 0) — | 1.406 / 1.400 / 1.396 | 0.758 / 0.757 | 0.134 / 0.141 (0.156) | 0.051 | 0.074 | +0.095 / +0.041 |
| crivo-68m | en | choice | 50 | 72.0% [60.0, 84.0] | κc 0.674 (chance 14.1%) | 0.795 / 0.747 / 0.744 | 0.383 / 0.367 | 0.121 / 0.189 (0.099) | 0.129 | 0.182 | +0.093 / +0.010 |
| crivo-68m | en | boolean | 50 | 72.0% [60.0, 84.0] | AUROC 0.723 · bal. acc 72.0% · true 50.0% | 0.611 / 0.634 / 0.615 | 0.423 / 0.442 | 0.192 / 0.247 (0.162) | 0.189 | 0.227 | -0.024 / -0.127 |
| crivo-68m | en | score | 50 | 34.0% [20.0, 48.0] | κlin 0.242 · QWK 0.321 · MAE 0.297 · within-one (K ≥ 5, n = 15) 66.7% | 1.445 / 1.454 / 1.424 | 0.763 / 0.765 | 0.172 / 0.180 (0.169) | 0.111 | 0.114 | +0.050 / -0.022 |
| crivo-68m | pt-BR | choice | 50 | 30.0% [18.0, 42.0] | κc 0.129 (chance 19.6%) | 1.669 / 1.637 / 1.634 | 0.766 / 0.756 | 0.203 / 0.119 (0.161) | 0.132 | 0.187 | +0.102 / +0.025 |
| crivo-68m | pt-BR | boolean | 50 | 58.0% [44.0, 72.0] | AUROC 0.595 · bal. acc 58.0% · true 50.0% | 0.778 / 0.723 / 0.721 | 0.544 / 0.517 | 0.261 / 0.153 (0.162) | 0.164 | 0.177 | +0.094 / +0.023 |
| crivo-68m | pt-BR | score | 50 | 30.0% [18.0, 44.0] | κlin 0.223 · QWK 0.365 · MAE 0.307 · within-one (K ≥ 5, n = 0) — | 1.367 / 1.376 / 1.361 | 0.739 / 0.744 | 0.134 / 0.135 (0.151) | 0.100 | 0.119 | +0.072 / +0.018 |
| glide-0.4b | en | choice | 50 | 84.0% [74.0, 94.0] | κc 0.814 (chance 14.1%) | 0.455 / 0.471 / 0.508 | 0.230 / 0.237 | 0.038 / 0.052 (0.096) | 0.091 | 0.091 | -0.022 / -0.024 |
| glide-0.4b | en | boolean | 50 | 86.0% [76.0, 94.0] | AUROC 0.947 · bal. acc 86.0% · true 50.0% | 0.316 / 0.320 / 0.344 | 0.195 / 0.194 | 0.145 / 0.150 (0.105) | 0.116 | 0.106 | -0.003 / +0.004 |
| glide-0.4b | en | score | 50 | 36.0% [22.0, 50.0] | κlin 0.240 · QWK 0.269 · MAE 0.292 · within-one (K ≥ 5, n = 15) 86.7% | 1.691 / 1.260 / 1.497 | 0.851 / 0.687 | 0.181 / 0.149 (0.114) | 0.177 | 0.180 | +0.262 / +0.077 |
| glide-0.4b | pt-BR | choice | 50 | 54.0% [40.0, 68.0] | κc 0.428 (chance 19.6%) | 1.151 / 1.171 / 1.190 | 0.559 / 0.565 | 0.180 / 0.191 (0.159) | 0.129 | 0.131 | +0.038 / +0.039 |
| glide-0.4b | pt-BR | boolean | 50 | 70.0% [58.0, 82.0] | AUROC 0.814 · bal. acc 70.0% · true 50.0% | 0.580 / 0.586 / 0.586 | 0.403 / 0.408 | 0.168 / 0.158 (0.157) | 0.144 | 0.154 | +0.008 / +0.011 |
| glide-0.4b | pt-BR | score | 50 | 38.0% [24.0, 52.0] | κlin 0.206 · QWK 0.239 · MAE 0.301 · within-one (K ≥ 5, n = 0) — | 1.447 / 1.346 / 1.375 | 0.767 / 0.728 | 0.179 / 0.172 (0.140) | 0.159 | 0.168 | +0.120 / -0.068 |
| glide-0.8b | en | choice | 50 | 78.0% [66.0, 88.0] | κc 0.744 (chance 14.1%) | 0.644 / 0.556 / 0.620 | 0.344 / 0.304 | 0.085 / 0.104 (0.077) | 0.102 | 0.129 | +0.069 / +0.004 |
| glide-0.8b | en | boolean | 50 | 90.0% [82.0, 98.0] | AUROC 0.955 · bal. acc 90.0% · true 50.0% | 0.278 / 0.298 / 0.316 | 0.162 / 0.174 | 0.086 / 0.104 (0.088) | 0.102 | 0.133 | -0.028 / -0.063 |
| glide-0.8b | en | score | 50 | 34.0% [22.0, 48.0] | κlin 0.263 · QWK 0.318 · MAE 0.262 · within-one (K ≥ 5, n = 15) 100.0% | 1.578 / 1.314 / 1.368 | 0.817 / 0.709 | 0.185 / 0.154 (0.116) | 0.184 | 0.196 | +0.297 / +0.128 |
| glide-0.8b | pt-BR | choice | 50 | 58.0% [44.0, 72.0] | κc 0.478 (chance 19.6%) | 1.107 / 1.053 / 1.033 | 0.553 / 0.540 | 0.184 / 0.096 (0.131) | 0.179 | 0.222 | +0.167 / +0.033 |
| glide-0.8b | pt-BR | boolean | 50 | 72.0% [60.0, 84.0] | AUROC 0.840 · bal. acc 72.0% · true 50.0% | 0.550 / 0.528 / 0.513 | 0.379 / 0.365 | 0.169 / 0.144 (0.114) | 0.181 | 0.223 | +0.095 / +0.063 |
| glide-0.8b | pt-BR | score | 50 | 34.0% [22.0, 48.0] | κlin 0.339 · QWK 0.488 · MAE 0.251 · within-one (K ≥ 5, n = 0) — | 1.340 / 1.226 / 1.214 | 0.729 / 0.671 | 0.172 / 0.135 (0.112) | 0.161 | 0.179 | +0.273 / +0.067 |
| glide-2b | en | choice | 50 | 78.0% [66.0, 88.0] | κc 0.744 (chance 14.1%) | 0.587 / 0.541 / 0.552 | 0.311 / 0.291 | 0.107 / 0.105 (0.063) | 0.113 | 0.116 | +0.103 / +0.071 |
| glide-2b | en | boolean | 50 | 86.0% [76.0, 94.0] | AUROC 0.952 · bal. acc 86.0% · true 50.0% | 0.295 / 0.305 / 0.307 | 0.180 / 0.178 | 0.099 / 0.123 (0.075) | 0.107 | 0.121 | +0.051 / -0.012 |
| glide-2b | en | score | 50 | 36.0% [24.0, 50.0] | κlin 0.269 · QWK 0.340 · MAE 0.289 · within-one (K ≥ 5, n = 15) 93.3% | 1.794 / 1.330 / 1.474 | 0.880 / 0.732 | 0.204 / 0.179 (0.102) | 0.200 | 0.200 | +0.335 / +0.172 |
| glide-2b | pt-BR | choice | 50 | 74.0% [62.0, 86.0] | κc 0.677 (chance 19.6%) | 0.671 / 0.690 / 0.728 | 0.358 / 0.361 | 0.089 / 0.087 (0.114) | 0.056 | 0.111 | +0.047 / -0.027 |
| glide-2b | pt-BR | boolean | 50 | 72.0% [60.0, 84.0] | AUROC 0.832 · bal. acc 72.0% · true 50.0% | 0.636 / 0.579 / 0.561 | 0.386 / 0.366 | 0.145 / 0.151 (0.102) | 0.158 | 0.195 | +0.110 / +0.043 |
| glide-2b | pt-BR | score | 50 | 44.0% [30.0, 58.0] | κlin 0.480 · QWK 0.658 · MAE 0.190 · within-one (K ≥ 5, n = 0) — | 1.083 / 1.135 / 1.051 | 0.605 / 0.620 | 0.150 / 0.177 (0.114) | 0.132 | 0.154 | +0.170 / -0.034 |

<a id="against-laya"></a>
## Each model against the multilingual Laya

Each model against laya-multilingual on the same items: Δ accuracy (model − laya-multilingual), b/c = items only laya-multilingual / only the model got right, McNemar mid-p, Benjamini–Hochberg over the 15 comparisons, mark with a false-coverage-rate interval.

| Model vs laya-multilingual | Lang | Δ accuracy [95% CI] | b / c | McNemar mid-p | BH q | MDE at this discordance | Mark |
|---|---|---|---|---|---|---|---|
| crivo-17m | en | -2.7 pts [-11.3, +6.0] | 24 / 20 | 0.5515 | 0.5909 | 12.4 pts | ≈ |
| crivo-17m | pt-BR | -8.0 pts [-18.0, +2.0] | 35 / 23 | 0.1175 | 0.1602 | 14.2 pts | ≈ |
| crivo-17m | all | -5.3 pts [-12.0, +1.0] | 59 / 43 | 0.1145 | 0.1602 | 9.4 pts | ≈ |
| crivo-68m | en | +7.3 pts [-2.7, +17.3] | 26 / 37 | 0.1686 | 0.1946 | 14.8 pts | ≈ |
| crivo-68m | pt-BR | -7.3 pts [-16.7, +2.7] | 34 / 23 | 0.1480 | 0.1850 | 14.1 pts | ≈ |
| crivo-68m | all | +0.0 pts [-7.0, +7.0] | 60 / 60 | 1.0000 | 1.0000 | 10.2 pts | ≈ |
| glide-0.4b | en | +16.7 pts [+7.3, +26.0] | 16 / 41 | 0.0009 | 0.0028 | 14.1 pts | ▲ |
| glide-0.4b | pt-BR | +7.3 pts [-1.3, +16.0] | 18 / 29 | 0.1114 | 0.1602 | 12.8 pts | ≈ |
| glide-0.4b | all | +12.0 pts [+5.3, +18.3] | 34 / 70 | 0.0004 | 0.0028 | 9.5 pts | ▲ |
| glide-0.8b | en | +15.3 pts [+6.7, +24.0] | 13 / 36 | 0.0009 | 0.0028 | 13.1 pts | ▲ |
| glide-0.8b | pt-BR | +8.0 pts [-2.0, +18.0] | 23 / 35 | 0.1175 | 0.1602 | 14.2 pts | ≈ |
| glide-0.8b | all | +11.7 pts [+5.0, +18.3] | 36 / 71 | 0.0007 | 0.0028 | 9.7 pts | ▲ |
| glide-2b | en | +14.7 pts [+5.3, +24.0] | 16 / 38 | 0.0027 | 0.0057 | 13.7 pts | ▲ |
| glide-2b | pt-BR | +16.7 pts [+6.7, +26.7] | 18 / 43 | 0.0013 | 0.0032 | 14.6 pts | ▲ |
| glide-2b | all | +15.7 pts [+8.7, +22.3] | 34 / 81 | 0.0000 | 0.0001 | 10.0 pts | ▲ |

<a id="per-source"></a>
## Accuracy per source

Accuracy per source, as shipped (descriptive: 5 to 35 items per cell, so no intervals or marks).

| Lang · type · source | n | laya-multilingual | crivo-17m | crivo-68m | glide-0.4b | glide-0.8b | glide-2b |
|---|---|---|---|---|---|---|---|
| en · boolean · civil-comments | 5 | 80.0% | 60.0% | 80.0% | 100.0% | 100.0% | 100.0% |
| en · boolean · clinc150 | 6 | 66.7% | 83.3% | 50.0% | 83.3% | 100.0% | 100.0% |
| en · boolean · goemotions | 6 | 83.3% | 50.0% | 66.7% | 83.3% | 83.3% | 83.3% |
| en · boolean · support-urgency | 20 | 65.0% | 45.0% | 65.0% | 80.0% | 80.0% | 75.0% |
| en · boolean · wanli | 13 | 92.3% | 69.2% | 92.3% | 92.3% | 100.0% | 92.3% |
| en · choice · banking77 | 8 | 62.5% | 75.0% | 75.0% | 100.0% | 87.5% | 75.0% |
| en · choice · clinc150 | 10 | 80.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| en · choice · it-tickets | 6 | 16.7% | 33.3% | 33.3% | 50.0% | 50.0% | 33.3% |
| en · choice · massive | 10 | 70.0% | 90.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| en · choice · support-routing | 10 | 50.0% | 30.0% | 40.0% | 70.0% | 60.0% | 80.0% |
| en · choice · wanli | 6 | 16.7% | 16.7% | 66.7% | 66.7% | 50.0% | 50.0% |
| en · score · civil-comments | 35 | 28.6% | 31.4% | 31.4% | 31.4% | 25.7% | 28.6% |
| en · score · measuring-hate-speech | 15 | 20.0% | 20.0% | 40.0% | 46.7% | 53.3% | 53.3% |
| pt-BR · boolean · brighter | 6 | 66.7% | 33.3% | 50.0% | 83.3% | 66.7% | 50.0% |
| pt-BR · boolean · faquad-nli | 10 | 60.0% | 50.0% | 70.0% | 90.0% | 80.0% | 90.0% |
| pt-BR · boolean · hatecheck-pt | 10 | 70.0% | 50.0% | 50.0% | 60.0% | 70.0% | 80.0% |
| pt-BR · boolean · olid-br | 14 | 85.7% | 50.0% | 57.1% | 64.3% | 78.6% | 71.4% |
| pt-BR · boolean · tupy | 10 | 40.0% | 80.0% | 60.0% | 60.0% | 60.0% | 60.0% |
| pt-BR · choice · banking77-ptbr | 8 | 37.5% | 37.5% | 37.5% | 50.0% | 50.0% | 75.0% |
| pt-BR · choice · camara | 16 | 62.5% | 31.3% | 31.3% | 75.0% | 68.8% | 87.5% |
| pt-BR · choice · juristcu | 8 | 37.5% | 37.5% | 25.0% | 25.0% | 50.0% | 75.0% |
| pt-BR · choice · olid-br | 8 | 62.5% | 62.5% | 25.0% | 50.0% | 62.5% | 75.0% |
| pt-BR · choice · tjal | 10 | 30.0% | 30.0% | 30.0% | 50.0% | 50.0% | 50.0% |
| pt-BR · score · brighter | 34 | 29.4% | 23.5% | 32.4% | 41.2% | 29.4% | 41.2% |
| pt-BR · score · told-br | 16 | 18.8% | 25.0% | 25.0% | 31.3% | 43.8% | 50.0% |

<a id="latency"></a>
## Latency and disclosure

Latency is measured and published, never a gate; 1,000 ms is a reference line only. Warm: one discarded warm-up pass, then the timed passes; cold: the first decision after loading.

| Model | Adapter | Backend | Load (s) | Cold first decision (ms) | Warm p50 (ms) | Warm p90 (ms) | Warm decisions | Max tokens per sequence | Max Δp across passes | Engine commit | Weights SHA-256 | Date |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| laya-multilingual | nvidia · lovelace · nvidia-geforce-rtx-4070-laptop-gpu · D3D12 driver version 32.0.16.2101 | Dawn default (D3D12 on Windows) | 2.1 | 25.4 | 17.1 | 21.3 | 900 | 8192 | 0.0e+0 | 7d47860 | 9d628fd971b7… | 2026-12-05 |
| crivo-17m | nvidia · lovelace · nvidia-geforce-rtx-4070-laptop-gpu · D3D12 driver version 32.0.16.2101 | Dawn default (D3D12 on Windows) | 0.6 | 10.7 | 1.7 | 2.9 | 900 | 7999 | 0.0e+0 | 7d47860 | f7fa05c95a90… | 2026-12-05 |
| crivo-68m | nvidia · lovelace · nvidia-geforce-rtx-4070-laptop-gpu · D3D12 driver version 32.0.16.2101 | Dawn default (D3D12 on Windows) | 0.7 | 27.8 | 7.6 | 11.2 | 900 | 7999 | 0.0e+0 | 7d47860 | b9b8dcf0ddaf… | 2026-12-05 |
| glide-0.4b | nvidia · lovelace · nvidia-geforce-rtx-4070-laptop-gpu · D3D12 driver version 32.0.16.2101 | Dawn default (D3D12 on Windows) | 1.4 | 44.7 | 31.4 | 49.6 | 900 | 6393 | 0.0e+0 | 7d47860 | 4540aa6d168f… | 2026-12-05 |
| glide-0.8b | nvidia · lovelace · nvidia-geforce-rtx-4070-laptop-gpu · D3D12 driver version 32.0.16.2101 | Dawn default (D3D12 on Windows) | 2.7 | 165.8 | 43.9 | 66.4 | 900 | 5461 | 0.0e+0 | 7d47860 | 9c69993e877d… | 2026-12-05 |
| glide-2b | nvidia · lovelace · nvidia-geforce-rtx-4070-laptop-gpu · D3D12 driver version 32.0.16.2101 | Dawn default (D3D12 on Windows) | 6.0 | 306.2 | 91.0 | 158.1 | 900 | 5461 | 0.0e+0 | 7d47860 | a8cbacded9a4… | 2026-12-05 |

<!-- /RESULTS -->

<a id="add-a-row"></a>
## How to add a row per release

A release adds one row per model it changes: a new engine version (all six models), a new model
revision or new weights (that model), or a new table version (all six, see below).

1. Check out the release commit. Fetch the weights the catalog pins (`python3 tools/fetch_model.py <id>`).
   `run.mjs` checks every block against the committed manifest and downloads nothing.
2. Use the same machine, adapter and backend as the previous row, and keep other GPU work off the
   machine. If the machine changes, say so in the row: latency rows compare only on one machine.
3. Run each model:
   `SOM_WEBGPU_POWER=high-performance node bench/decision-table/run.mjs --model <id>`.
   Each run writes `bench/results/<date>-decision-table-v<version>-<id>.json`.
4. Compute the metrics:
   `node bench/decision-table/metrics.mjs --markdown <scratch>.md --json bench/results/<date>-decision-table-v<version>-metrics.json`.
   For each model, the latest run is the current release and the run before it is the previous one. The
   Δ columns compare the two on the same items. b/c counts the items only the previous or only the
   current release got right. The McNemar mid-p values get Benjamini–Hochberg at q = 0.05 over the
   release row. A Δ is marked ▲ or ▼ only when it survives that correction and its false-coverage-rate
   interval excludes zero; otherwise ≈.
5. Add the rows to the [evolution table](#evolution), newest last. Replace the quality, per-type and
   latency tables with the new output, and keep the old ones in the git history. Commit the run files,
   the metrics file and this report in the release's pull request.
6. Deltas compare runs of one table version only: `metrics.mjs` refuses a run whose table hashes differ
   from the committed `MANIFEST.json`. Retiring an item through `excluded.json` keeps the hashes, and
   every row is recomputed from the per-item probabilities without the retired items. A new table
   version follows the table's own [versioning](../../bench/decision-table/README.md#versioning) and
   changes the hashes, so the previous release is run again on it to get the Δ baseline. A PATCH or
   MINOR version keeps every scored item's text, options and gold, so its rows continue this evolution
   table. A MAJOR version starts a new one, with the rank correlation of the models between the two
   versions in its first row.

About 5 points on the whole table is the smallest change the table resolves, at 10% discordant items
(α = 0.05, 80% power). The figure is 7.2 points per language and 12.5 per type and language.
Smaller differences read as ≈ however large they look.

<a id="caveats"></a>
## Caveats

- **Gold is machine-checked, not yet human-reviewed.** The builder validates shape, options, gold
  membership, lengths, duplicates and the source rules. The AI agent that built the table skimmed every
  item once, and the project's double human review is pending. Third-party labels carry their own error.
  According to the research for this table, a labeling vendor's audit, commercially motivated, judged
  30% of a GoEmotions sample mislabeled
  ([Surge AI](https://surgehq.ai/blog/30-percent-of-googles-reddit-emotions-dataset-is-mislabeled)).
  Northcutt and colleagues put a lower bound of 3.3% label errors on common test sets
  ([arXiv 2103.14749](https://arxiv.org/abs/2103.14749)). Treat single items with caution until the
  review.
- **Exposure.** The multilingual Laya publishes no training data, so its `laya_mix` tag reads "unknown".
  GLiDE publishes none either and has no tag of its own. Crivo's mix (Bekko) and the tasksource typed
  decisions hold the training splits of MASSIVE, CLINC150, BANKING77, GoEmotions and Civil Comments, and
  tasksource also those of WANLI and the IT tickets. The table uses only those sources' held-out splits
  and drops exact training-split duplicates. Measuring Hate Speech is in Bekko too, but none of the
  table's comments is among Bekko's rows. The Jev Decision Index public suite runs the BANKING77 and
  CLINC150 test splits, so those items are the most widely run in the field. Only the 16 Câmara bills
  are certainly unseen. All of them were filed after 2026-11-04T15:37:25Z, the newest weights date among
  the six models (GLiDE-0.4B).
- **Crivo is English-only.** Its Portuguese results are out of domain and shown for completeness.
- **GLiDE's language coverage is undocumented**, so its Portuguese results have no expected baseline.
- **Score gold is built from the sources' labels, not rated for this table.** Civil Comments levels come
  from rater-fraction bands. Measuring Hate Speech uses the median of at least three raters, kept only
  when every rater is within one level of it. BRIGHTER uses its intensity labels, and ToLD-Br the number
  of its three annotators who marked the category. BRIGHTER's Portuguese annotation protocol is
  undocumented, and BRIGHTER supplies 34 of the 50 Portuguese `score` items.
- **Synthetic sources.** Support Routing and Support Urgency (DecisionModelHub) are fictional cases
  drafted with AI assistance. Routing's labels were reviewed by people against its label policy.
  Urgency's were computed from a fact sheet by a three-fact rule and read back by two models, with no
  human review.
- **Latency comes from Node, not a browser.** The runs use the engine's WebGPU kernels through Dawn in
  Node, on Dawn's default backend (D3D12 on Windows). A browser runs the same kernels through its own GPU
  process, so its latency can differ. Latency is published, never a gate, and 1 s is only a reference
  line.
- **The machine was shared.** Other tasks ran GPU jobs on the same laptop that afternoon. Each published
  run started only when none of the project's other GPU jobs was running, and the check was repeated
  after each run. A browser test of another task started during the Laya run. An earlier full run of all
  six models, taken while other GPU jobs ran, is not published. It gave bit-identical probabilities, and
  its warm medians differed from these by up to a quarter. Treat latency differences of that size as
  noise, and compare latency only between rows taken on one machine.
- **Open unknowns carried from the research:** the multilingual Laya's and GLiDE's training data, the
  unread Laya-to-Vega preprint (it may carry calibration or benchmark tables for the multilingual model),
  BRIGHTER's Portuguese protocol and GLiDE's language coverage. The research's other unknown, the
  license of the Portuguese narrative essays, closed with the essays dropped (`sources.json` records why).

<a id="reproduce"></a>
## Reproduce

```bash
python -I bench/decision-table/build.py --check          # rebuilds the table from its pinned sources and compares
                                                          # (downloads missing raw files into the dataset cache)
SOM_WEBGPU_POWER=high-performance node bench/decision-table/run.mjs --model laya-multilingual
node bench/decision-table/metrics.mjs                     # every model's latest run
node --test bench/decision-table/metrics.test.mjs         # the metrics on hand-computed cases
python -m unittest discover -s tests/tools -p "test_decision_table.py"   # the table files against MANIFEST.json
```
