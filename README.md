<div align="center">

<img src="docs/assets/banner.svg" alt="SOM WebCore — single-pass inference for Abstract Conditionals (JEV) in the browser" width="100%">

# SOM WebCore

**Intelligent Web and the Era of Abstract Conditionals (JEV)**  
*An open-source single-pass inference infrastructure to democratize decision-making in the browser.*

[![Status](https://img.shields.io/badge/status-v0.3.0%20alpha-22d3ee.svg)](#status)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-WebGPU%20%2B%20Wasm32-7c3aed.svg)](#arquitetura)
[![Language](https://img.shields.io/badge/core-Rust%20%2B%20WGSL-b7410e.svg)](#blueprint)
[![Documentation](https://img.shields.io/badge/docs-English-0ea5e9.svg)](#sumario)
[![PRs](https://img.shields.io/badge/PRs-welcome-22c55e.svg)](CONTRIBUTING.md)

[Top rule](#regra-maxima) · [One download serves all](#um-download) · [Google's API](#origem) · [Manifesto](#manifesto) · [Architecture](#arquitetura) · [Specification](#especificacao) · [Models](#modelos) · [Numbers](#numeros) · [Blueprint](#blueprint) · [Risks](#riscos) · [Roadmap](#roadmap) · [FAQ](#faq) · [References](#referencias)

</div>

<a id="regra-maxima"></a>

> ## The project's top rule
>
> **Run “System One” decision models in the browser — the multilingual Laya, Crivo and GLiDE, chosen by the user — and no LLMs.** A System One model answers questions in a single pass, with probabilities, without generating text. That is what decides what gets built and what gets measured — **not latency: up to 1 second per decision is acceptable, and going past that is no obstacle either — what matters is running the models to validate the idea, even if a decision takes longer than a second.** When model capability and speed compete, capability wins: a stronger model that runs correctly is worth more than a smaller, faster one; latency is measured and published, never used as a gate. Correctness is not relaxed: parity with each model's reference, weights verified by SHA-256, and no network during `decide()`. — *the project owner, 2026-11-30, 2026-12-01 and 2026-12-05 ([ADR 0011](docs/adr/0011-regra-maxima-laya-e-lfm3.md), [ADR 0019](docs/adr/0019-laya-crivo-e-glide.md))*
>
> - **Laya** — the open-weights decision model from ConvAI Innovations (Apache-2.0): a ModernBERT encoder with a typed decision head, in an English version (ModernBERT-large, 421M parameters) and a multilingual one (mmBERT-base, 100+ languages). **Of the two, this project uses only the multilingual one**, for all languages: the owner decided this on 2026-12-01 ([ADR 0014](docs/adr/0014-so-o-laya-multilingue.md)). It is the same model that Google's MediaPipe Decision Maker ships. Chromium adopted it as the `laya` backend of the Decisions API: the same model, repackaged as TFLite with int8 weights, on the computer's CPU (CLs 8600368 and 8797626, from November 2026, read at the source). It is the family that this project's engine already runs.
> - **Crivo and GLiDE** — since 2026-12-05 the catalog also offers **Crivo-17M and Crivo-68M** (tardellirs; Ettin cross-encoders with an option scorer; CC BY-NC 4.0, non-commercial) and **GLiDE-0.4B, GLiDE-0.8B and GLiDE-2B** (Fastino; a 255-way decision readout on an Ettin encoder or on a Qwen3.5 hybrid decoder; Fastino Community License, “Built with Fastino GLiDE”). The user chooses the model, and the library takes the choice with `configure({ model })` ([ADR 0019](docs/adr/0019-laya-crivo-e-glide.md)).
> - **LFM3** — from Liquid AI, what the owner wants is **d1-Omni-2B**: a decision model (System One) on top of LFM3-Omni-2B, [studied here](docs/reports/pesquisa-lfm3-decisao.md) — out of scope for now. LFM3-1.7B, the language model of the same generation, is left out: the project does not run LLMs for now (the owner, 2026-12-01).

<a id="um-download"></a>

> ## One download serves all sites
>
> **If possible, the model lives in browser storage shared across sites: every site that uses the library looks there first and only downloads it if it is not there — the first site that downloads it serves all the others.** With models of 0.6 to 0.8 GB, such as Laya, this is what makes the idea practical. — *the project owner, 2026-12-01 ([ADR 0012](docs/adr/0012-modelo-compartilhado-entre-sites.md))*
>
> - **How:** before downloading, the library looks up each file by its catalog SHA-256 in **Cross-Origin Storage** (`navigator.crossOriginStorage`), the proposed API for sharing large files across origins by hash; after downloading and verifying, it stores them there. Weights read from there go through the same block-by-block verification as those from the network.
> - **Today:** the HTTP cache and regular storage are partitioned by site, to prevent tracking, and Cross-Origin Storage has not shipped in any browser yet (a prototype in Chromium; an extension polyfill for Chrome, Firefox, and Safari; Transformers.js, WebLLM, and wllama already use it as an option) **[REPORTED]**. Without it, the library carries on with its own origin's storage, with no error and no waiting. Activity `A-11` in the [roadmap](ROADMAP.md).

<a id="origem"></a>

> ## The Decisions API is Google's; this project replicates it
>
> **The Decisions API is a Google proposal.** Google Chrome's built-in AI team (Chrome Built-in AI Team) described it in a [public explainer](https://github.com/explainers-by-googlers/decisions-api) and is implementing it in Chromium:
> - in **Chrome Canary**, it runs behind the `chrome://flags/#decisions-api` flag, as a developer preview;
> - Chromium already hooks up Laya as the API's `laya` backend;
> - the explainer itself warns that the proposal has not yet been approved to ship in Chrome.
>
> Sources: the explainer and the Chromium code review, read on 2026-12-01 **[REPORTED]**.
>
> **Who built the Decisions API**, according to the explainer's history and the CLs landed in Chromium up to 2026-12-01 **[REPORTED]**:
> - **Mike Wasserman**: the explainer and the foundation of the implementation, with the interface in Blink, the schema compiler, and the EmbeddingGemma backend;
> - **Robbie McElrath**: the `DecisionModel` interface in Chromium and the `laya` backend;
> - **Jaewon Lee**: the language model backend (Gemma 4), the user gesture to download the model, and the flag;
> - **Mathieu Giroux-Huppe**: the integration with the model loader;
> - **Mustapha Jaber**: the usage metrics;
> - **Devin Cabillo**: the performance scenarios;
> - **Thomas Steiner**: the explainer, with the API's name and the *polyfill* links.
>
> The models are by other authors:
> - **Laya**, by ConvAI Innovations ([`NandhaKishorM/laya`](https://github.com/NandhaKishorM/laya)), based on mmBERT, from the CLSP at Johns Hopkins University;
> - **TS-Ettin**, by typestrict.ai, based on Ettin, from the same CLSP — it was this project's proof-of-concept model until it left with [ADR 0015](docs/adr/0015-sem-modelos-pequenos.md).
>
> **This project is by Frederico Kluser** ([LinkedIn](https://www.linkedin.com/in/frederico-kluser)). It replicates Google's API in open source, for any browser with WebGPU:
> - **The goal** is to encourage the community to adopt and test on-device decision-making, already in the form the web should have.
> - **The definitive version should come from the browsers.** Where the native API exists, the library uses it and becomes a thin *polyfill*.
> - **Why Google's standard:** it is the most relevant proposal, and Chromium is likely to dictate how this new web technology will work. That is why the library reproduces Chromium's behavior, down to the error messages ([calling pattern](ROADMAP.md#padrao-chamada)).
>
> **The shared download is still experimental**, and that lowers the quality of what we wanted to deliver:
> - **the idea** was to keep the model in browser storage shared across sites, so the package would be downloaded only once ([ADR 0012](docs/adr/0012-modelo-compartilhado-entre-sites.md));
> - **the problem:** Cross-Origin Storage, which would make this possible, has not shipped in any browser yet;
> - **the effect:** without it, each site downloads its own copy of the model (644 MB for the multilingual Laya), and the project does not work with the quality we wanted.

<a id="status"></a>

> ### Project status: `v0.3.0` (2026-12-01)
>
> **In one sentence:** the [`@som-web/core`](packages/core/) library gives any page Chrome's Decisions API (`DecisionModel`) and runs the **multilingual Laya** on its own WebGPU engine ([`@som-web/engine`](packages/engine/)). Answers to typed questions (`boolean`, `choice`, `score`) come with probabilities, in a single pass, with no network during `decide()`, and at parity with the model's reference.
>
> **What runs today:**
> - **The same API as Chrome's:** the same surface, the same validations, and the same messages. Where the browser has the native API, the library uses it ([RFC-0001](docs/rfcs/0001-decision-contract.md)).
> - **Six models, chosen by the user** ([ADR 0019](docs/adr/0019-laya-crivo-e-glide.md)):
>   - the **multilingual Laya** (644 MB, 100+ languages, English included), the default under the library's permissive licence policy; the English Laya left with [ADR 0014](docs/adr/0014-so-o-laya-multilingue.md);
>   - **Crivo-17M** and **Crivo-68M** (67 MB and 274 MB, English, non-commercial) and **GLiDE-0.4B**, **GLiDE-0.8B** and **GLiDE-2B** (790 MB, 1.5 GB and 3.8 GB, BF16), each read as published and checked against its own PyTorch oracle; GLiDE 0.8B and 2B run on a new Qwen3.5 hybrid decoder in WGSL;
>   - the model the CI runs is not a product model: it is the **synthetic Laya** of `R-01` ([`tools/synthetic/generate.py`](tools/synthetic/generate.py)), 1.9 MB and deterministic, never in the catalog. The product model's 644 MB run in the scheduled routine (`R-10`), not in every PR.
> - **Device memory decides how the same model runs, not which model:**
>   - the library computes the device's GPU band ([C-08](docs/reports/faixa-do-aparelho.md));
>   - `preference` (`"auto"`, `"speed"`, `"capability"`) does not pick between models — the application names one with `configure({ model })` ([ADR 0019](docs/adr/0019-laya-crivo-e-glide.md)): `"auto"` and `"speed"` run the chosen model whole in the band, and `"capability"` also accepts running it out of core, one layer at a time, when only that fits ([C-07](docs/reports/fora-do-nucleo.md));
>   - the embedding table stays off the GPU, and the multilingual Laya takes up 269.5 MB of GPU memory ([C-03](docs/reports/laya-no-navegador.md));
>   - where it does not fit at all, `availability()` answers `"unavailable"`.
> - **One download serves all sites:**
>   - the weights are kept in the OPFS and verified block by block with SHA-256 ([A-02](docs/reports/armazenamento-local.md));
>   - where the browser has Cross-Origin Storage, the first site that downloads the model serves the others ([A-11](docs/reports/armazenamento-compartilhado.md)).
> - **Robustness:**
>   - the decision survives GPU loss, and, when memory runs short, the same model runs out of core ([A-04](docs/reports/recuperacao-de-falhas.md), [C-07](docs/reports/fora-do-nucleo.md));
>   - the library runs under a strict CSP ([A-09](docs/guides/security.md)).
> - **The v1 weights format:**
>   - a specification and 35 conformance vectors, which an independent reader passes ([A-06](docs/spec/weights-format.md));
>   - one hour of *fuzzing* the reader, with no findings.
> - **Download progress, two methods beyond Google's API** ([RFC-0006](docs/rfcs/0006-progresso-do-download.md), [section 9 of the surface](docs/spec/decisions-api-surface.md#9-library-extensions-accepted-by-rfc)): `downloadProgress()` returns the snapshot (state, fraction, bytes, rate, remaining time) and `watchDownloadProgress()` samples it at an interval, with and without the browser's native `DecisionModel` (`observeDownload()`).
> - **`score` questions as in Chrome 160.0.8195** ([RFC-0003](docs/rfcs/0003-score-como-no-chrome-160-8195.md), `A-12`): 2 to 11 explicit options and `score` = Σ i·pᵢ replacing `expectedScore`.
> - **A local playground:** `npm run playground` serves the demo over HTTP on `localhost` and HTTPS on the LAN with a local CA outside the repository, prints a QR code, and runs the model the user picks among the six, from the local model cache, verified with SHA-256 ([R-05](examples/playground/README.md)); the download states are animated ([R-06](examples/playground/src/download/)). With `v0.3.0` the page is in English and passed an independent UX audit (score **67 → 91**; [the audit](docs/reports/ux-playground.md)); on the owner's **real iPhone** it served the 678 MB model over Wi-Fi and decided on device ([the iPhone report](docs/reports/iphone-real-2026-12-02.md)).
> - **Ready to publish:** the alpha npm package, with examples for Vite, webpack, and Next.js ([A-08](docs/reports/sdk-alpha.md)). Publishing to npm is up to the owner and was **deferred on 2026-12-02** (`R-13`, see the [roadmap](ROADMAP.md#o-que-falta)).
>
> **Measured times for the multilingual Laya** **[MEASURED]**, 2026-12-01, on a computer with an Intel UHD and an RTX 4070. Latency is measured and published, never a gate ([top rule](#regra-maxima)):
>
> | Where | First decision, including model load | Warm `decide()`, p50 / p95 |
> |---|---|---|
> | Chrome Canary 160, Intel UHD (integrated GPU) | 8.2 s | **269 / 809 ms** |
> | Chrome Canary, emulated iPhone profile (400 MiB band) | 3.7 s | **269 / 811 ms** |
> | Chromium 160 on the Android emulator, the computer's GPU via Vulkan | 28 s, with the 644 MB over `adb reverse` | **31 / 51 ms** |
> | Dawn in Node, RTX 4070 | — | **13.5 / 24.7 ms** per question |
> | **Safari 27.2 on the Mac mini M1 (Metal)** | **1.38 s, with the model cached in the OPFS** | **198 / 757 ms** |
>
> - **Sources:** [C-03](docs/reports/laya-no-navegador.md#8-the-embedding-table-out-of-the-gpu-c-03) for the first two rows and [C-04](docs/reports/laya-no-navegador.md) for the last two.
> - **TS-Ettin-17M**, the proof-of-concept model until [ADR 0015](docs/adr/0015-sem-modelos-pequenos.md), decided in 7 to 16 ms on the computer.
> - **Out of core, time goes up:** 1.5× on the Intel UHD and 10.4× on the RTX 4070, measured with the English Laya ([C-07](docs/reports/fora-do-nucleo.md)).
> - **Quality in Portuguese** **[MEASURED, provisional]:** 65.3% accuracy on 311 decisions. ECE drops from 0.152 to 0.064 with fitted temperatures ([C-09](docs/reports/avaliacao-ptbr.md)). The answer key awaits the owner's review.
>
> **The local demo, in English, and on a real iPhone** **[MEASURED]**, 2026-12-02:
>
> - **On a computer** (headless Chrome against the live local server): the English page has one primary action in step 1, the question editor in step 2 and the answers in step 3 — the full-page screenshot below.
> - **On a real iPhone** (Safari with WebGPU, same Wi-Fi): the **678.21 MB** model came from the local server and the decision ran **on the device** ([the run of 2026-12-02](docs/reports/iphone-real-2026-12-02.md)). The measured run of **2026-12-11**, in **Safari and Brave** on the same phone, gives **parity 8.47e-6**, **top-1 156/156**, **205.5 / 897 ms** warm p50/p95 and **269.5 MB** of live GPU ([the iPhone report](docs/reports/iphone-2026-12-11.md)).
>
> ![The local demo in English, desktop, full page](docs/figures/demo-desktop-english.png)
>
> ![The local demo on a phone: the English interface with one primary action](docs/figures/demo-iphone-english.png)
>
> **How we got here (2026-11-18 to 2026-12-01):**
>
> | Date | Milestone |
> |---|---|
> | 11-18 | the open-source foundation and the whitepaper |
> | 11-21 and 11-22 | the research audit and the roadmap as a DAG; milestone T: the Decisions API surface, tests on the Android emulator, on the iOS simulator, and on a real iPhone, and the choice of our own WebGPU engine, starting from a fork of the lightweight engine ([ADR 0003](docs/adr/0003-gt-motor-nosso-em-webgpu.md), [ADR 0004](docs/adr/0004-dp-01-fork-do-motor-leve.md)) |
> | 11-23 | replanning for larger models without memory caps ([ADR 0005](docs/adr/0005-replanejamento-capacidade-e-memoria.md)), the per-device memory budget (`C-01`), TS-Ettin-17M in the catalog, and code CI |
> | 11-30 | the decision contract ([RFC-0001](docs/rfcs/0001-decision-contract.md)), the oracle and the golden corpus, the WebGPU decision engine, `DecisionModel` on top of it, and the public demo |
> | 12-01 | the G1 gate and the top rule, only Laya ([ADR 0011](docs/adr/0011-regra-maxima-laya-e-lfm3.md)); Laya in the browser with parity, and `v0.1.0`; local and shared storage, failure recovery, the alpha npm package, the threat model, the v1 weights format, the device band, out-of-core execution, and the Portuguese evaluation; only the multilingual Laya, and `v0.2.0`; the final stretch and `v0.3.0`: one model with the synthetic Laya in every PR (`R-01`), the quantization analysis that kept the F16 ([ADR 0016](docs/adr/0016-manter-f16-na-r-02.md), `R-02`), the download-progress methods ([RFC-0006](docs/rfcs/0006-progresso-do-download.md), `R-03`/`R-04`), the local playground with the QR code and the download animations (`R-05` to `R-07`), the English evaluation (`R-08`), the Laya browser matrix (`R-09`), the scheduled runs with the real weights and fuzzing (`R-10`), and `score` as in Chrome 160.0.8195 ([RFC-0003](docs/rfcs/0003-score-como-no-chrome-160-8195.md), `A-12`) |
> | 12-02 | the local demo in English after a `uxui-evaluator` audit (67 → 91; [the audit](docs/reports/ux-playground.md)), and the multilingual Laya served to the owner's **real iPhone** over Wi-Fi: 678.21 MB at ~2.5 MB/s in 10 requests, deciding on device ([the iPhone report](docs/reports/iphone-real-2026-12-02.md)); the **Safari 27.2 on the Mac mini M1** measured with parity and warm p50/p95 of 198/757 ms ([compat matrix](docs/reports/compat-matrix.md)); the **G2** gate decided as *follow with caveats* ([ADR 0017](docs/adr/0017-g2-seguir-com-ressalvas.md)) |
>
> **What remains**, with the technical debt from the tests that did not run, is in the [roadmap](ROADMAP.md#o-que-falta). In short:
> - **the final stretch is almost done:** one model with the synthetic Laya in every PR (`R-01`), the download-progress methods ([RFC-0006](docs/rfcs/0006-progresso-do-download.md), `R-03`/`R-04`), the local demo with the QR code and the download animations (`R-05`, `R-06`), the scheduled runs with the real weights and fuzzing (`R-10`), `score` as in Chrome 160 ([RFC-0003](docs/rfcs/0003-score-como-no-chrome-160-8195.md), `A-12`) and the Laya browser matrix (`R-09`) are in `main`; the quantization analysis kept the published F16 ([ADR 0016](docs/adr/0016-manter-f16-na-r-02.md), `R-02`; `A-07` discarded);
> - **the local playground** (`R-07`) is in `main`, now in English with the UX audit (67 → 91);
> - **quality:** the owner's review of the answer keys (`C-09` and `R-08`, whose numbers are provisional) and the calibration decision (`R-11`);
> - **real devices:** the local demo ran end-to-end on the owner's **real iPhone** (Safari, WebGPU): 678.21 MB served from the local cache, decision on device ([the iPhone report](docs/reports/iphone-real-2026-12-02.md)); the **Safari 27.2 of the Mac mini** was measured with parity and warm p50/p95 of 198/757 ms ([compat matrix](docs/reports/compat-matrix.md), [ADR 0018](docs/adr/0018-bancada-mac-mini.md)); a **physical Android device** is out of this cycle by the owner's decision, and the iOS parity/timings are still pending (`C-10`);
> - **`v0.3.0` and the `G2`:** `v0.3.0` released (`R-12`); the `G2` was decided on 2026-12-02 as *follow with caveats* ([ADR 0017](docs/adr/0017-g2-seguir-com-ressalvas.md)), with the npm (`R-13`) deferred by the owner.
>
> The architecture sections below describe the **v1.0.0 target**. What already exists is in the [roadmap](ROADMAP.md) and the [reports](docs/reports/).

<a id="kit-benchmark"></a>

## Compared with Google's own Decision Maker (preliminary)

In a preliminary head-to-head on **the same Laya multilingual model** and the **same 66-item / 13-schema corpus**, on 2026-12-03, SOM WebCore's own WebGPU engine was **1.95× to 6.7× faster at the warm p50** than Google's MediaPipe Decision Maker (`@mediapipe/tasks-decision` 1.2.3 + `laya_s256.task`), used **2.3× less memory on the Android emulator**, and the two implementations agreed on **98.72% of 156 question decisions** (the two disagreements are ties). **[MEASURED, PRELIMINARY]** — self-measured, one run per environment, not independently replicated.

| Environment | SOM WebCore, warm p50 / p95 | MediaPipe kit, warm p50 / p95 |
|---|---:|---:|
| Acer, Chrome 158, RTX 4070 | **38.4 / 67.2 ms** | 80.9 / 86.5 ms |
| Mac mini, Chrome 158, M1 | **118 / 438.8 ms** | 789.7 / 797.8 ms |
| Mac mini, Safari 27.2, M1 | **199** / 757 ms | 387 / **392 ms** |
| Android emulator, Chromium 160 (host GPU) | **45.4 / 91.3 ms** | 93.3 / 140 ms |

The full methodology, memory and quality tables, the iPhone-simulator limitation, the threats to validity and the decision are in **[the full report](docs/reports/kit-google-vs-som-2026-12-03.md)**; the dedicated cause analysis of the iOS simulator is in **[the iOS note](docs/reports/ios-simulator-webgpu-2026-12-03.md)**. The kit is Google's; the measurement is this project's. These numbers do not change the [top rule](#regra-maxima): Laya only, no LLMs, and latency is measured and published, never a gate.

**Try it yourself:** two public pages run in your browser, on your GPU. The **model playground** at **[frederico-kluser.com/som-webcore-playground](https://frederico-kluser.com/som-webcore-playground/)** lets you choose any of the six catalog models (the multilingual Laya, Crivo and GLiDE), accept its licence, and ask your own yes/no, choice or score questions or run the project's [decision table](bench/decision-table/README.md), whose items have gold answers in English and Brazilian Portuguese ([results per model](docs/reports/decision-table.md)). The same comparison as above is a public, interactive page at
**[frederico-kluser.com/som-webcore-benchmark](https://frederico-kluser.com/som-webcore-benchmark/)** — same Laya model, same 311-item public corpus and answer key, a time-budgeted run with each engine in its own page (a tab the browser kills while loading Google's model comes back with SOM WebCore's results and *Try Google again*), a privacy notice and a submission button for community data ([source](examples/benchmark-demo/)).

---

<a id="sumario"></a>
## Contents

- [0. TL;DR — on one screen](#tldr)
- [Compared with Google's own Decision Maker (preliminary)](#kit-benchmark)
- [1. Manifesto: why we exist](#manifesto)
  - [1.1 What Abstract Conditionals (JEV) are](#jev)
  - [1.2 Our pillars](#pilares)
  - [1.3 What this project is — and what it is not](#nao-e)
  - [1.4 Our value: local decision-making as a web standard](#valor)
- [2. The architecture on one page](#arquitetura)
  - [2.1 Layer diagram](#diagrama)
  - [2.2 The path of a decision](#caminho)
  - [2.3 Why a single pass changes the physics](#fisica)
- [3. Technical specification](#especificacao)
  - [3.1 Storage and streaming: OPFS + `.sombin`](#armazenamento)
  - [3.2 Memory: embeddings outside VRAM, slabs, and limits](#memoria)
  - [3.3 High-throughput WGSL shaders](#shaders)
  - [3.4 In-shader calibration and micro-readback](#calibracao)
  - [3.5 The Wasm ↔ WebGPU bridge and segmented execution](#ponte)
  - [3.6 Loading, Core Web Vitals, and fallback](#carregamento)
- [4. SOM model catalog](#modelos)
  - [4.1 Comparison matrix](#matriz)
  - [4.2 Spec sheets](#fichas)
    - [Ettin-150M](#ettin) · [Laya](#laya) · [Von-1.3](#von) · [d1-omni](#d1) · [DeBERTa-v3](#deberta)
  - [4.3 How to choose a model](#escolher)
  - [4.4 Model licenses](#licencas-modelos)
  - [4.5 Device analysis: how the chosen model runs (v1.0.0)](#analise-dispositivo)
- [5. Numbers: what the research measured](#numeros)
  - [5.1 Roofline: compute-bound, not memory-bound](#roofline)
  - [5.2 VRAM footprint by quantization](#vram)
  - [5.3 Latency by device and sequence length](#latencia)
  - [5.4 Limits, extensions, and browser coverage](#limites)
  - [5.5 Dispatch and readback cost](#dispatch)
  - [5.6 Comparison with the 2026 engines](#comparativo)
- [6. Implementation blueprint](#blueprint)
  - [6.1 Workspace structure](#workspace)
  - [6.2 Two runtime profiles](#perfis)
  - [6.3 The `.sombin` binary format](#sombin)
  - [6.4 Bind groups, pipelines, and memory layout](#bindgroups)
  - [6.5 The six WGSL shaders](#seis-shaders)
  - [6.6 Scheduler, chunked submit, and readback ring](#agendador)
  - [6.7 Proposed JavaScript API](#api)
  - [6.8 Errors, recovery, and privacy](#erros)
- [7. Risks, pitfalls, and mitigations](#riscos)
- [8. Roadmap](#roadmap) — summary; the full plan is in [ROADMAP.md](ROADMAP.md)
- [9. How to contribute](#contribuir)
  - [9.1 Now](#contribuir-agora) · [9.2 Code](#contribuir-codigo) · [9.3 Benchmarks](#contribuir-bench) · [9.4 CoALA](#contribuir-coala) · [9.5 Good first issues](#contribuir-issues)
- [10. FAQ](#faq)
- [11. Glossary](#glossario)
- [12. References](#referencias)
- [13. Appendices](#apendices)
  - [13.A Configuration](#apendice-a) · [13.B Equations](#apendice-b) · [13.C Figures](#apendice-c) · [13.D Discrepancies](#divergencias) · [13.E License](#apendice-e) · [13.F Table 3](#apendice-f)

---

<a id="tldr"></a>
## 0. TL;DR — on one screen

| Question | Short answer |
|---|---|
| **What is it?** | An open-source runtime/SDK, in JavaScript + WebGPU (WGSL), for running **System One Models (SOMs)** in the browser, through Chrome's Decisions API. |
| **What does it do?** | It takes a state, a question, and options; it returns a calibrated **typed decision** (`choice`, `score`, `noul`) in **a single non-autoregressive pass**. |
| **What doesn't it do?** | It does not generate text token by token, does not keep a KV-Cache, does not need a server, and does not send user data to the cloud. |
| **Why now?** | WebGPU has reached ~89% coverage; 150M–600M SOM models fit in 80–400 MB; the bottleneck has shifted from memory to **compute and driver stability**. |
| **What is the latency target?** | **[TARGET, not measured yet]** **< 50 ms** per decision on mobile for 150M models on sequences of up to ~240 tokens; 15–40 ms on desktop; 380–395M models are limited to 80–88 tokens under the same p95 target. |
| **How?** | Direct OPFS → VRAM streaming, embeddings off the GPU, Q8_0/Q4_0 quantization, 6 WGSL shaders, in-shader calibration, and a **micro-readback of 64–256 bytes**. |
| **Status?** | **`v0.3.0`, alpha.** `DecisionModel` runs in the browser on our own WebGPU engine, with the multilingual Laya, Crivo and GLiDE, at parity with each model's reference ([status](#status), [ADR 0019](docs/adr/0019-laya-crivo-e-glide.md)). |
| **Where does it start?** | With **milestone T of the [roadmap](ROADMAP.md#mt)**: lock down an API identical to Chrome's Decisions API and test the existing lightweight engine on Android — with the 17M checkpoint used at the time, the TS-Ettin that left the project with [ADR 0015](docs/adr/0015-sem-modelos-pequenos.md) — before deciding whether a WebGPU engine of our own was worth it. **Mobile is the priority.** |
| **And v1.0.0?** | The SDK **analyzes the device** and runs the catalog model the application or its user chooses (the multilingual Laya by default): whole when it fits the device's memory band, out of core when only that fits, and `"unavailable"` where it does not fit at all ([section 4.5](#analise-dispositivo)). |
| **License?** | **Apache-2.0** for the code/documentation. Model weights have their own licenses. |

> **The sentence that sums up the project:** *turn “the site decides” into a local, private, offline, zero-marginal-cost operation — and prove that this can become a web primitive.*

---

<a id="manifesto"></a>
## 1. Manifesto: why do we exist?

The modern web has built an artificial and unsustainable dependence on the cloud for simple cognitive tasks. Today, if a developer wants a site to decide whether a visitor is confused, classify the intent of a text, or personalize a navigation flow, they are forced to:

1. Pay expensive cloud GPU server bills for every click or request.
2. Send the user's private data over the network.
3. Require uninterrupted internet connectivity.
4. Accept latencies of 300 ms to 1,200 ms that break DOM responsiveness.

We do not want to replace ecosystems that seek to squeeze the absolute maximum out of hardware to train or run giant models with hundreds of billions of parameters. Our goal is **to start a movement on the web to enable “Abstract Conditionals (Condicionais Abstratas)” (JEV — Judgment, Choice, and Valuation)**.

<a id="jev"></a>
### 1.1 What are Abstract Conditionals (JEV)?

In traditional code, programmers depend on static, brittle rules:

```javascript
// The past: rigid manual rules
if (user.clicks > 3 && user.timeOnPage > 60 && !user.hasScrolled) { ... }
```

With **Abstract Conditionals**, code starts deciding by semantic similarity, intent, and context in a single pass, with no servers involved:

```javascript
// The future: instant on-device semantic decision via WebGPU
if (await som.eval("user hesitates before completing the form")) { ... }
```

> The snippet above is illustrative. The real call uses `DecisionModel`, the same API as Chrome's — see [6.7](#api).

JEV is the decision contract that gives this idea its shape. Instead of “generating an answer,” the model answers a closed question with one of the three primitives:

| Primitive | Question | Output |
|---|---|---|
| **Choice** | “Which of these options?” | Winning index + calibrated distribution + confidence |
| **Score** | “What rating, on 2 to 10 ordered levels?” | Continuous expected value + distribution |
| **Noul** | “Yes or no?” | Calibrated binary probability, optionally with an abstention band |

> **Independence note:** JEV is inspired by the public contract of System One models (for example, TypeSafe AI's `/v1/systemone` API). **SOM WebCore is not affiliated with, endorsed by, or sponsored by these companies.** The project implements an open runtime for open models and for the `.sombin` format; third-party product names belong to their respective owners.

<a id="pilares"></a>
### 1.2 Our pillars

- **Zero marginal cost.** Personal sites, NGOs, non-monetized projects, and small businesses should be able to use local intelligence without cloud bills.
- **100% offline operation (local-first).** Once the site and the model are stored in the browser, the intelligence works in the middle of the ocean or in airplane mode, with absolute privacy. **Honest caveat:** this holds when `privacy: 'local-only'`; the remote fallback is opt-in, emits an event, and breaks the promise — it is never silent.
- **A catalyst for the web.** Single-pass decisions should be a **standard API built into the browser**, with access to the NPUs and accelerators in the silicon. That proposal already exists — the Decisions API, from Chrome's Built-in AI team, with a prototype in Chromium and a preview in Edge — and our role is to cover what is missing, mobile first: measured evidence, the one model adapted to each device (whole or out of core), and conformance tests ([1.4](#valor)).
- **Honest engineering.** No “AGI in the browser.” The scope is deliberately narrow: typed decisions, compact models, one pass, predictable latency. Whatever does not fit this contract stays out.

<a id="nao-e"></a>
### 1.3 What this project is — and what it is not

| It is | It is not |
|---|---|
| A **decision runtime** for compact SOMs (150M–600M). | A chat or text-generation engine. |
| A **local-first SDK** that runs on Web Worker + WebGPU + OPFS. | A cloud service, an API proxy, or a model marketplace. |
| An **open binary format** (`.sombin`) and a set of WGSL kernels. | A fork of llama.cpp, ONNX Runtime, or transformers.js. |
| An **architecture document** that records evidence, risks, and numbers. | A promise that every number in the reports has been reproduced. |
| An **Apache-2.0** project that accepts contributions. | A project affiliated with TypeSafe AI, Liquid AI, LightOn, JHU, or Convai. |
| A library for local decisions **where the native API does not reach** — mobile first. | The first or the only one: a Decisions API polyfill and `crivo-web` already exist (see [5.6](#comparativo)); it is not a competing standard either. |

<a id="valor"></a>
### 1.4 Our value: local decisions as a web standard

**Deciding is a web primitive — and it should be as easy as `fetch`.** The project exists so that this capability comes built into **every browser engine** and is simple for **every programmer**. Our success is measured by how dispensable we become: the day `decide()` is native in Chromium, WebKit, and Gecko, this library becomes a thin polyfill.

| Value | In practice |
|---|---|
| **Standard before product** | The public API is **identical** to Chrome's Decisions API ([call pattern](ROADMAP.md#padrao-chamada)); nothing locks anyone into our engine or our format. |
| **For every programmer** | One import, one call, a typed response; device, model, and backend stay hidden, but inspectable. |
| **Mobile first** | Mobile is the priority: it is where the native API is not planned and where the least has been measured. From entry-level devices to desktop, with explicit degradation. |
| **Evidence before claims** | Every number is labeled as measured, reported, target, or hypothesis; errors go into the [errata](research/ERRATA.md). |
| **Privacy by design** | The user's state does not leave the device; no telemetry. |
| **Real openness** | Apache-2.0, public [governance](GOVERNANCE.md), a model catalog with declared licenses. |

**Why it needs to be a standard, not just a library:** browser storage is partitioned by origin, so each site downloads its own copy of the model; NPUs and native accelerators are out of WebGPU's reach; the page sees neither temperature nor battery. Only the browser solves all three. The details are in [section 1 of the roadmap](ROADMAP.md#valor).

---

<a id="arquitetura"></a>
## 2. The architecture on one page

> **Target architecture for an engine of our own — conditional on milestone T.** The diagrams and the specification in sections 2, 3, and 6 describe our own engine. It will only be built if testing on real phones shows that an off-the-shelf engine is not good enough ([ROADMAP.md](ROADMAP.md#mt)). The proof of concept implements a simple subset — unfused f32 kernels, head and calibration on the host, a single weight buffer, no per-option mask (see [ROADMAP.md](ROADMAP.md#m1)). Each optimization described here only goes in after it is measured against the baseline.

<a id="diagrama"></a>
### 2.1 Layer diagram

```text
+----------------------------------------------------------------------------------------------------+
|                                   WEB BROWSER (DESKTOP & MOBILE)                                   |
|                                                                                                    |
|  +----------------------------------------------------------------------------------------------+  |
|  | HOST SITE LAYER (DOM / UI Thread)                                                            |  |
|  |  - <script> tag or import @som-web/core (non-blocking Lazy Loading)                          |  |
|  |  - Triggering Abstract Conditionals: som.decide(), som.eval(), som.classify()                |  |
|  +----------------------------------------------------------------------------------------------+  |
|                                                │  (microtasks / without freezing the UI)           |
|                                                ▼                                                   |
|  +----------------------------------------------------------------------------------------------+  |
|  | JAVASCRIPT ENGINE / WEB WORKER & OPFS                                                        |  |
|  |  - OPFS (Origin Private File System): Persistent .sombin weight cache (One-Time Download)    |  |
|  |  - Tokenizer & Embedding Table Offload: Heavy vocabulary resolved on the CPU (saves VRAM)    |  |
|  |  - Sliced Submission (Chunked Submits): Avoids GPU hangs and keeps rendering at 60 FPS       |  |
|  +----------------------------------------------------------------------------------------------+  |
|                                                │                                                   |
|                                                ▼                                                   |
|  +----------------------------------------------------------------------------------------------+  |
|  | BARE-METAL WASM32 CORE (Compiled via Rust + wgpu)                                            |  |
|  |  - Buffer Manager: Mapping in 128 MiB Slabs (WebGPU W3C Compliant)                           |  |
|  |  - Ring Buffer of 4 Readback Buffers (Eliminates asynchronous stalls)                        |  |
|  |  - Continuous Q8_0 / Q4_0 Decoding (Optimized for GEMM arithmetic limits)                    |  |
|  +----------------------------------------------------------------------------------------------+  |
|                                                │                                                   |
|                                                ▼ (WGSL Pipeline)                                   |
|  +----------------------------------------------------------------------------------------------+  |
|  | WEBGPU COMPUTE PIPELINE (WGSL Shaders)                                                       |  |
|  |                                                                                              |  |
|  |    [Active Input] ──► [GEMM Q8_0/Q4_0] ──► [FlashAttention-2] ──► [In-Shader Calibration]    |  |
|  |    (Active Tokens)    (4x4 Sub-tiles)      (Bidirectional)        (Softmax + JEV Decision)   |  |
|  +----------------------------------------------------------------------------------------------+  |
|                                                │                                                   |
|                                                ▼                                                   |
|  +----------------------------------------------------------------------------------------------+  |
|  | MICRO-READBACK (Compact Output)                                                              |  |
|  |  - Reads only 64 to 256 bytes back to the CPU (zero copies of heavy tensors)                 |  |
|  |  - Inference latency delivered in 15 ms to 40 ms                                             |  |
|  +----------------------------------------------------------------------------------------------+  |
|                                                                                                    |
+----------------------------------------------------------------------------------------------------+
```

The same flow, in Mermaid:

```mermaid
flowchart LR
    UI["DOM / UI Thread<br/>som.decide() · som.eval()"] --> W["Web Worker<br/>tokenizer · OPFS · scheduler"]
    W --> F[("OPFS<br/>.sombin in 8 MiB chunks")]
    W --> R["Rust + wgpu<br/>Wasm32"]
    R --> G["WebGPU<br/>3 ComputePasses (chunked)"]
    G --> S1["01 embed_norm_pack"]
    S1 --> S2["02 qkv_rope_quant"]
    S2 --> S3["03 flash_attn_block_diag"]
    S3 --> S4["04 wo_res_mlpnorm"]
    S4 --> S5["05 fused_geglu_ffn"]
    S5 --> S6["06 calibrate_readout"]
    S6 --> RB["DecisionPacket<br/>64–256 bytes"]
    RB --> UI
```

<a id="caminho"></a>
### 2.2 The path of a decision

1. **The page calls the API.** `som.decide({ state, question, options, kind })` returns a `Promise`. No network; no blocking of the DOM thread.
2. **The Web Worker tokenizes and packs.** The state, the question, and the options become a single sequence, without padding, with per-token metadata: `option_id` and `effective_pos_id`.
3. **OPFS delivers the weights.** On the first visit, the `.sombin` is downloaded in 8 MiB chunks, verified with BLAKE3, and written to OPFS. On later visits, the slabs are read from the local disk in tens of milliseconds.
4. **Wasm32 orchestrates.** The Rust crate (wgpu with only the `webgpu` feature) builds a `CommandEncoder` and a `ComputePass`, using pre-allocated bind groups and per-layer dynamic offsets.
5. **The GPU runs six shaders (four kernel families).** Embedding + norm, QKV + RoPE + quantization, bidirectional FlashAttention-2 (global or local), post-attention fusion, fused GeGLU FFN, and, finally, the decision head + calibration.
6. **Only 64–256 bytes come back.** The last shader computes `LogSumExp`, entropy, temperature, softmax, `argmax`, confidence, and the `DecisionPacket`. The CPU reads a single mapped buffer; there is no megabyte-sized logits tensor.
7. **The Promise resolves.** The site receives `{ choice, confidence, probabilities, temperature, latencyMs }` and continues its flow — offline, private, with no bill.

As a sequence:

```mermaid
sequenceDiagram
    autonumber
    participant Page as Page (DOM)
    participant Worker as Web Worker
    participant OPFS as OPFS
    participant Wasm as Rust/Wasm32
    participant GPU as WebGPU
    Page->>Worker: som.decide({state, question, options})
    Worker->>Worker: tokenizes + packs (no padding)
    Worker->>OPFS: reads slabs (FileSystemSyncAccessHandle)
    OPFS-->>Worker: bytes aligned to 256 B
    Worker->>Wasm: sends tokens + metadata
    Wasm->>GPU: one ComputePass, 3 submits (7–8 layers each)
    GPU-->>Wasm: DecisionPacket (64–256 B)
    Wasm-->>Worker: calibrated decision
    Worker-->>Page: Promise resolves
```

<a id="fisica"></a>
### 2.3 Why a single pass changes the physics

An autoregressive LLM, during `decode`, processes **1 token per step** (`S = 1`). The GPU has to read all the weights to perform `2 × N_params` FLOPs: it is **memory-bound**. A SOM processes the state, the question, and the options **all at once** (`S = 128…1,024` in the envelope of this v0.1; `L2048` is a stress test; `S = 64` is the minimum for short states). The linear projections become **dense GEMM**: each block of weights loaded into shared memory is reused `S` times. For `S ≥ 128`, the regime is clearly **compute-bound** (from 64 on, it already tends to be).

| Model (S = 256) | Linear FLOPs | Attention FLOPs | Total | Q4_K intensity (reported) | Q8_0 intensity (reported) | Math-only time (mobile GPU ~1.2 TFLOPS) |
|---|---:|---:|---:|---:|---:|---:|
| Ettin-150M | 57.00 GFLOPs | 3.02 GFLOPs | **60.02 GFLOPs** | 524.1 FLOPs/byte | 352.7 FLOPs/byte | ~50 ms |
| Von-1.3 (395M) | — | — | **180.93 GFLOPs** | 643.3 FLOPs/byte | — | ~151 ms |
| d1-omni-600M (backbone) | — | — | **162.75 GFLOPs** | 680.0 FLOPs/byte | — | ~139–154 ms |

> Roofline ridge point on a mid-range mobile GPU: **~34 FLOPs/byte** (≈1.2 TFLOPS ÷ ≈35 GB/s). Since SOMs operate in the range of **hundreds of FLOPs/byte**, bandwidth is not the bottleneck — the ALU, the registers, and driver stability are. The intensities above are the **reported** ones; recomputing them with the footprints from Table 1 changes the values (see the note in [5.1](#roofline)), but not the thesis. This changes every engineering decision: quantization, tiling, kernel fusion, and submission granularity.

**Practical corollary:** the 50 ms SLA is not a generic promise. It is achievable for ~150M models on sequences of up to ~240 tokens on mid-range mobile GPUs; 380–395M models only fit within the same SLA at ~80–88 tokens. For longer sequences, the product has to degrade explicitly (out of core, CPU fallback, or a “don't decide now” answer).

<a id="especificacao"></a>
## 3. Technical specification

This section is the heart of the document. It describes **what to build**, **why each choice exists** and **what evidence supports it**. The numbers come from the two research reports (Nov/2026) and are marked with the caveat “according to the report”; section [5](#numeros) consolidates the measurements and section [13.D](#divergencias) records the divergences between the sources.

<a id="armazenamento"></a>
### 3.1 Storage and streaming: OPFS + `.sombin`

**The problem.** A compact SOM model is 80–400 MB. Storing that in the browser seems trivial, but the traditional APIs fail exactly in this range:

| API | Limit/behavior | Consequence |
|---|---|---|
| **Cache API** | According to the report, a “silent ~200 MB limit in Chromium” — **not confirmed by a primary source** ([erratum E-25](research/ERRATA.md)); opaque responses inflate the quota | Fine for simple caching; offers neither streaming writes nor synchronous access in the Worker |
| **IndexedDB** | Asynchronous reads, transaction overhead, conservative quota | Slow cold start; hard to stream to the GPU |
| **WebAssembly.Memory** | 4 GiB of linear space; pages never returned to the OS | Doubles RAM use; Jetsam on iOS; OOM on mobile |
| **OPFS** | No per-entry limit (only the origin quota, typically ≥1 GB); synchronous `FileSystemSyncAccessHandle` in the Worker | **Chosen**: cold reads 2–4× faster than IndexedDB, persistent, offline |

**The solution.** `.sombin` is a **zero-parse** binary file, aligned to **256 bytes**, split into two logical sections:

- **Section A — Embeddings (CPU/OPFS).** The `vocab_size × H` table stays out of VRAM, quantized to Q8_0 or F16. For a sequence of `S ≤ 512` tokens, the Worker extracts only the `S` active vectors (e.g., `512 × 768 × 2 B = 768 KB` in f16) and sends that micro-tensor to the GPU at the start of the pass.
- **Section B — Backbone + decision head (VRAM).** The layer weights and the calibration head are loaded into 128 MiB slabs (or a single buffer, when `requiredLimits` allows it).

**Streaming in 8 MiB chunks.** The download uses `ReadableStream` + `response.body.getReader()`. Each chunk is:

1. received into a preallocated `Uint8Array` in **JS** (never in the Wasm heap);
2. verified with **BLAKE3**;
3. written to OPFS via `FileSystemSyncAccessHandle.write()`;
4. sent to the GPU via `queue.writeBuffer()` or `mappedAtCreation`, with no copy into `WebAssembly.Memory`.

**Alignment.** Every tensor starts at a multiple of **256 bytes**, satisfying the W3C specification's `minUniformBufferOffsetAlignment = 256` and `minStorageBufferOffsetAlignment = 256`. This allows per-layer `dynamic offsets` without revalidating bind groups.

**Reference numbers:**

| Model | Typical size | Note |
|---|---:|---|
| TS-Ettin-17M (the proof-of-concept model until [ADR 0015](docs/adr/0015-sem-modelos-pequenos.md)) | **17.2 MB** in int8 (published ONNX) · 67.5 MB in FP32 · ≈ 21 MB in the planned packaging (FP16 backbone + Q8 embeddings) | Decision checkpoint on top of Ettin-17M; the bare encoder decides nothing ([erratum E-04](research/ERRATA.md)) |
| Ettin-150M | **~80–112 MB** | Fits in one 128 MiB slab in Q8_0 without embeddings |
| Laya-Multilingual | **~647 MB** on disk (checkpoint) | 322M parameters; 61.1% are embeddings |
| d1-omni-600M (text) | **240 MB** at 4 bits · **410 MB** at 8 bits (ONNX) | Full multimodal: 670 MB (FP16 vision + Q8 audio + FP16 embeddings) |
| d1-omni-600M (`.sombin` weights) | **314.89 MB** in Q4_K · **594.79 MB** in Q8_0 | Includes trunk + towers; see Table 1 in Appendix A |

> **OPFS pitfall:** Chromium **does not free blocks immediately** after `removeEntry()`; the accounting can take minutes to reflect the deletion. The `.sombin` version-update logic must check `navigator.storage.estimate()` before writing a new file — or use a versioned name and delete the old one afterward.

<a id="memoria"></a>
### 3.2 Memory: embeddings out of VRAM, slabs and limits

**The base specification's limits.** If the application calls `adapter.requestDevice()` without `requiredLimits`, the browser enforces the W3C guaranteed floor, even if the hardware supports much more:

| Limit | W3C default value | Note |
|---|---:|---|
| `maxStorageBufferBindingSize` | **134,217,728 B (128 MiB)** | Ceiling per storage buffer binding |
| `maxBufferSize` | **268,435,456 B (256 MiB)** | Ceiling per individual `GPUBuffer` |
| `maxComputeWorkgroupStorageSize` | **16,384 B (16 KiB)** | `var<workgroup>` per workgroup |
| `maxStorageBuffersPerShaderStage` | **8** | Storage bindings per stage |
| `minStorageBufferOffsetAlignment` | **256 B** | Dynamic offsets must be multiples of it |

**What the hardware actually supports (2026 telemetry, according to the report):**

| Limit | ≥128 MiB | ≥256 MiB | ≥322 MiB | ≥644 MiB | ≥1.25 GiB | ≥2 GiB |
|---|---:|---:|---:|---:|---:|---:|
| `maxStorageBufferBindingSize` | 100% | 98% | **95%** | 93% | 79% | **16%** |
| `maxBufferSize` | 100% | 100% | 100% | 99% | 87% | **78%** |

> **Different thresholds.** The text of report 1 measures `maxBufferSize` at 100% ≥512 MiB, 97% ≥805 MiB and 78% ≥2 GiB; and `maxStorageBufferBindingSize` at 98% ≥256 MiB, 95% ≥322 MiB, 92% ≥805 MiB and 16% ≥2 GiB. Figure 2 uses the 128/256/322/644 MiB/1.25/2 GiB thresholds. The numbers **are not directly comparable** with each other; what both agree on is: 95% at 322 MiB of binding, 78% at 2 GiB of buffer and the 16% cutoff at 2 GiB of binding due to D3D12.

The drop to 16% at `maxStorageBufferBindingSize ≥ 2 GiB` has a physical cause: D3D12 drivers on Windows (NVIDIA/AMD) cap the *Shader Resource Views* of raw buffers just below `INT32_MAX` (~2 GiB), even when `maxBufferSize` is 4 GiB. By architecture:

| Class | Typical binding | Typical buffer |
|---|---|---|
| Dedicated GPU (NVIDIA/AMD) | 2–4 GB | 4 GB+ |
| Apple M-series | 1–2 GB | 4 GB+ |
| Intel Iris Xe/UHD | 256 MB–1 GB | 1–2 GB |
| Qualcomm Adreno | 256–512 MB | 512 MB–1 GB |
| ARM Mali | **128–256 MB** | 256–512 MB |

**Strategy: a slab arena with dynamic offsets.** Instead of one bind group per layer (28 objects validated at every step) or a single buffer that violates the 128 MiB limit, the runtime uses:

1. **2–3 physical slabs.** Each `wgpu::Buffer` has `STORAGE | COPY_DST` and holds a fixed subset of layers. Example for Von-1.3 from a Q4_K source, repacked to Q4_0 (trunk ~184.1 MB): Slab A = layers 0–13 (~92.05 MiB), Slab B = layers 14–27 (~92.05 MiB), static Slab 0 = `embed_norm` + head (~28.2 MiB); embeddings stay in Section A (OPFS). In Q8_0 (401.09 MiB): 3 slabs of ~115 MiB. **128 MiB is a ceiling, not a fixed size.**
2. **Strict 256 B alignment.** Each layer's weight block (`attn_norm`, `Wqkv`, `Wo`, `mlp_norm`, `Wi`, `Wo`) is concatenated and rounded up to the next multiple of 256: `layer_stride_bytes`.
3. **One bind group per slab, with `has_dynamic_offset: true`.** The binding covers `layer_stride_bytes`; `min_binding_size` is `layer_stride_bytes` (e.g., ~6.58 MiB in Q4_0/source Q4_K), far below 128 MiB.
4. **Traversal without swapping descriptors.** For layer `l` in slab `s`, local index `k = l - l_start(s)`:
   `cpass.set_bind_group(1, &slab_bind_groups[s], &[(k * layer_stride_bytes) as u32])`.
   The browser just adds the offset to the base pointer — no allocation and no table revalidation.

**Dynamic negotiation.** In `SomEngine::init`, the runtime queries `adapter.limits.maxStorageBufferBindingSize` and `maxBufferSize`:

- if the backbone fits in a single buffer (95% of devices support ≥322 MiB of binding), it allocates **one monolithic slab** and simplifies the binding;
- if it does not fit (2–5% of ARM Mali GPUs at the 128 MiB floor), it automatically enables **segmentation into 2–3 slabs** with dynamic offsets;
- if `requiredLimits` is not available or the device rejects it, it falls back to the W3C floor without failing.

**Decisions on limits and formats (what changes code):**

| Topic | Evidence | Decision |
|---|---|---|
| `maxComputeWorkgroupStorageSize` | 99% ≥32,766 B (~32 KiB); only 6% ≥48 KiB | Request **32 KiB** in `requiredLimits`; fallback 16 KiB. Shader 03 uses ~8 KiB, but double-buffered GEMM may need more |
| `maxStorageBuffersPerShaderStage` | 100% ≥8; 99% ≥10; 81% ≥16 | Request **16** when available; keep the layout at ≤8 for the floor |
| Unknown limits in Chrome 133+ | An unknown limit can be passed as `undefined` in `requiredLimits` without breaking `requestDevice()` | Do not fail if the browser does not recognize a limit; validate afterward with `adapter.limits` |
| FP8 (E4M3/E5M2) | WGSL v1 only has f32/i32/u32/f16; no FP8 types or matrix instructions | **Drop FP8**; it is not on the execution path |
| K-quant on mobile | Dimensity 7300: **43 tok/s** on prompts with K-quant vs **121 tok/s** with Q4_0 (2.8×); Pooled.run converts K-quant→Q8_0 at load time | Q8_0/Q4_0 in the runtime; Q4_K only as a source |
| Q4_0 repack | Nibbles in contiguous `u32` words + f16 scales: 128-bit coalesced reads per 64-thread span = **2.2×** and **−10%** traffic | Implement the repack in the converter, not in the shader |
| Sensitive tensors | ShortConv, all RMSNorms (`operatorNorm`, `ffnNorm`, `qNorm`, `kNorm`, `embeddingNorm`) and the 2 decision blocks | Keep in **Q8_0/FP16**, never Q4 |
| UMA memory | Tiger Lake: 5.1 GB → **3.2 GB** when writing directly into the `GPUBuffer`, with a ~150 B handle in Wasm | Direct streaming; never materialize weights in the Wasm heap |
| Observable VRAM | The spec **does not expose** total/free VRAM (anti-fingerprinting; `gpuweb#5505` open; `requestAdapterInfo().memoryHeaps[]` experimental) | The table's budgets are **empirical**; `navigator.deviceMemory` is device RAM, not VRAM |
| Relaxed SIMD | Chrome 114+, Edge, Firefox 128+ (incl. Android 154); Safari behind a flag in 2026 | Choose the `relaxed-simd` build on Chrome/Firefox and `simd128` on Safari |
| Autotune | CubeCL/Pooled.run pick `workgroup_size` at startup | Measure 2–3 variants per device on the first run and cache the result |
| Candle | No WebGPU backend; in the browser, CPU Wasm only (2–5 tok/s on an LLM; 50–100 ms on a small BERT) | Not a direct competitor; cite as a limit of the Rust ecosystem |

**The embedding offload, in numbers.** In a single-pass SOM **there is no LM Head** over the whole vocabulary: the embedding table is looked up only once, before layer 0, to convert the `S` IDs into vectors of dimension `H`. Keeping `vocab_size × H` in VRAM is pure waste.

| Model | Vocabulary | Embeddings | % of weights | VRAM saved | Backbone in Q8_0 |
|---|---:|---:|---:|---:|---:|
| Ettin-150M | 50,368 | 38.68M | 25.8% | ~39 MiB | **112.8 MiB** |
| Laya-Multilingual | **256,000** | **196.61M** | **61.1%** | **~199 MiB** | **127.1 MiB** |
| Von-1.3 | 50,368 | 51.58M | 13.1% | ~52 MiB | 348.0 MiB (with head) |
| d1-omni-600M (trunk) | 65,536 | 67.11M | 17.6% | ~68 MiB | 317.8 MiB (with head) |

The transformative effect: **Laya's backbone + head and Ettin's backbone fit in a single 128 MiB slab in Q8_0**, removing the need for Q4_K and preserving calibration. The embedding table **stays in the OPFS/Worker**; only the `S` active vectors are uploaded. For `S ≤ 512`, the micro-tensor is `512 × 768 × 2 B = 768 KB` — noise next to the backbone's 127 MiB. **Mind the margin:** 127.1 MiB = 133.2 MB, only **0.74%** below 128 MiB (134,217,728 B); any 256 B padding per tensor can eat up that slack. Laya is *at the limit*, not comfortable.

> **Units.** The “MB” columns in the footprint tables are **MiB** (1 MiB = 1,048,576 B), unless stated otherwise. The W3C limit is 128 MiB = 134,217,728 B. Where the source says “150.99 MB” for the full Ettin, that is 150.99 MiB; the calculation from 149.01M parameters × 1.0625 B/param gives 158.3 MB = 151.0 MiB. Table 1 ([5.2](#vram)) is the canonical one; Table 2 is read off the figure and differs by ~10% on Ettin's Q4_K (see [13.D](#divergencias)).

**Activation buffers (preallocated, no per-inference allocation; `S_max = 1,024`):**

| Buffer | Size | Use |
|---|---:|---|
| `act_buf_a` | `1,024 × 1,024 × 4 B` = **4 MiB** | Main Transformer residual |
| `act_buf_b` | ditto = **4 MiB** | Normalized output / attention output |
| `qkv_workspace` | `1,024 × 3,072 × 2 B` = **6 MiB** (f16) | Q, K, V rotated by RoPE |
| `decision_gpu_buf` | **1,056 B** (capacity; common 64 B packet) | Full `DecisionPacket` for Choice up to 255 |
| `staging_ring[4]` | **1,056 B each** (~4.2 KiB) | `COPY_DST` + `MAP_READ`; 4 buffers for a readback pipeline |

> **Sequence scope.** The normative `S_max` of this v0.1 is **1,024 tokens** (state + question + options). The buffers above are sized for that. Benchmarks with L2048 are **stress tests outside the envelope** and require an `S_max=2,048` profile (8 + 8 + 12 MiB of activations) or explicit reallocation. The 1,056 B `DecisionPacket` covers the 255 options of the JEV contract; the original blueprint's 256 B ring only covered 56 — this has been fixed.

**VRAM budgets per tab (according to the report):**

| Platform | Observed budget | Risk |
|---|---:|---|
| iOS Safari (WKWebView) | **~1.0–2.0 GB** total; ~1 GB of GPU allocation | Jetsam kills the tab when it crosses the limit |
| Chrome Android | ~1.5–2.0 GB | `device.lost` on rejected allocations (Adreno 6xx, 256 MB contexts) |
| Apple Silicon desktop | ~3–4 GB | System memory pressure |
| NVIDIA RTX 4090 (D3D12) | ~4 GB per buffer | Binding SRV capped at ~2 GiB |
| Snapdragon X Elite | ~2 GB | Shared UMA |

**Golden rule:** the Wasm32 module must keep **< 16 MiB of linear memory** throughout its entire lifecycle. The weights travel from OPFS to the GPU; Wasm holds only handles (~150 bytes per buffer). Any 8 MiB copy into `WebAssembly.Memory` is an architecture bug.

<a id="shaders"></a>
### 3.3 High-throughput WGSL shaders

The engine needs **four kernel families** (materialized as **six WGSL files**; see [6.5](#seis-shaders)):

| Family | File(s) | Where it is used | Core technique |
|---|---|---|---|
| **Embedding + norm** | `01_embed_norm_pack.wgsl` | Layer 0, before the backbone | Embedding gather + `embed_norm` with `subgroupAdd` in f32 |
| **QKV + RoPE + quantization** | `02_qkv_rope_quant.wgsl` | All layers | Tiled GEMM + `dot4I8Packed` + RoPE with `effective_pos_id` |
| **Bidirectional FlashAttention-2** | `03_flash_attn_block_diag.wgsl` | 8–10 global + 14–18 local layers per model | Online softmax in registers, block-diagonal tile skipping |
| **Short convolution + GQA** | `03` (variant) + `04`/`05` | d1-omni (10 ShortConv + 6 GQA) | Fused `LFM2BiShortConv`; GQA `kv_head = q_head >> 1` |
| **GEMM + fusions** | `02`, `04`, `05` | Linear projections and FFN | 64×64 tiling, 4×4/2×4 sub-tiles, epilogue fusion |
| **Decision head** | `06_calibrate_readout.wgsl` | End of the pass | `[MASK]` gather, OptionMarkerScorer, temperature, softmax, `DecisionPacket` |

**Bidirectional FlashAttention-2.** For SOMs, the most efficient implementation in WGSL is FA2 adapted for cooperative tiling in `var<workgroup>` with **online softmax** in registers. Flash-Decoding (Split-K) only makes sense when `L_Q = 1`; in a SOM, `L_Q = S` (128–1,024) × 12–16 heads already produces hundreds of workgroups and saturates the GPU. Classic attention materializes `[B, H, S, S]` in VRAM and, at `S = 512`, wastes ~67 MB of global traffic **per layer**; FA2 avoids that.

Core pseudocode (per Query tile, per head):

```wgsl
// Per-thread state, in f32 registers
var m_i: f32 = -3.402823e+38;   // running maximum
var l_i: f32 = 0.0;              // exponential sum
var acc_o: array<f32, 16>;       // head_dim = 64 / 4 threads = 16

for (var tile_j = 0u; tile_j < num_kv_tiles; tile_j++) {
    // 1. Load K_tile and V_tile into var<workgroup> (16 columns)
    // 2. Compute s_ij = dot(q_i, k_j) * scale
    // 3. Apply mask: block-diagonal + local/global window
    // 4. Online softmax:
    //    m_new = max(m_i, max_j s_ij)
    //    l_i   = exp(m_i - m_new) * l_i + sum_j exp(s_ij - m_new)
    //    acc_o = exp(m_i - m_new) * acc_o + sum_j exp(s_ij - m_new) * v_j
    //    m_i   = m_new
}
// 5. acc_o /= l_i; write to act_buf_b
```

With `head_dim = 64`, the per-thread state needs only ~18 floats (16 output + 2 scalars) in the canonical Q_tile=16/K_tile=16 geometry; if the Query tile also stays in registers, ~34. It fits in registers without *spilling* (versus `array<f32, 1024>` in an FA1 implementation). In d1-omni's GQA layers (16 Q heads / 8 KV), two Q heads share the same KV: `kv_head = q_head >> 1u`.

**Block-diagonal mask (order invariance) — only for models trained with it.** This is Von's `independent_options` option. TS-Ettin and Crivo use joint attention over all options; applying the mask to them produces wrong answers ([erratum E-06](research/ERRATA.md)). When the model's manifest asks for it, each option does not “see” the others:

```wgsl
// opt_i = 0 => State token; opt_i > 0 => option/question i
let diag_visible = (opt_j == 0u) || (opt_i == opt_j);

// Local window: effective distance <= 64 (window of 129 inclusive positions)
let dist = select(pos_j - pos_i, pos_i - pos_j, pos_i >= pos_j);
let win_visible = (is_global_layer == 1u) || (dist <= 64u);

let is_valid = diag_visible && win_visible;
let score = select(-3.402823e+38, raw_dot * scale, is_valid);
```

Even before loading a `K_tile` block from VRAM, the workgroup checks the `[j_start, j_end]` metadata; if the block's `opt_id` range does not intersect the query block's range (`opt_k_max < opt_q_min || opt_k_min > opt_q_max`), it executes `continue;` and **skips 100% of the reads and multiplications** between different options. In `Choice` with 50–255 options, this makes the attention cost **linear in K**, not quadratic.

**Local window W = 128.** In the local layers (14 in ModernBERT-base/Ettin/Laya; 18 in Von-1.3), the loop over K/V is restricted to the tiles that intersect `[q_idx - 64, q_idx + 64]`, cutting **75%–87.5%** of the attention FLOPs at `S = 512–1,024`.

**Bidirectional short 1D convolution (`LFM2BiShortConv`).** Each non-attention layer of d1-omni:

```text
h = operator_norm(x)                       // RMSNorm
[B, C, x_in] = in_proj(h)                  // Linear(H, 3H), no bias
Bx = B * x_in                              // first gate
conv = depthwise_conv1d(Bx, groups=H, kernel=3, padding=1)  // symmetric
y = conv * C                               // second gate
out = out_proj(y) + x                      // residual
```

The WGSL kernel keeps `B`, `C`, `x_in` and the convolution state in `var<workgroup>`; `operatorNorm`, `RMSNorm`, the convolution and the projections are fused to avoid round trips to VRAM.

**64×64 tiled GEMM.** Each `@workgroup_size(16, 16)` workgroup computes a 64×64 block of the output, cooperatively loading `64×16` slices of A and `16×64` slices of B into `var<workgroup>`, synchronized by `workgroupBarrier()`. Each load from shared memory feeds ~16 multiply-accumulates in registers.

- **4×4 or 2×4 sub-tiles**, never 8×8. Benchmarks (posttrainllm, 2026): 4×4 → 8×8 gets worse, from 1.78 ms to 1.96 ms at 1024×1024 and from 10.15 ms to 11.52 ms at 2048×2048, because 64 accumulators blow the register budget on Apple/mobile GPUs, cause *spilling* and require 16 KB of `var<workgroup>` instead of 4 KB. On GPUs where warp occupancy dominates, 2×4 beats 4×4.
- **Named scalar accumulators**, never a variable-indexed `array<f32, 16>`. Variable indexing caused a **3× slowdown** from *spilling* in Pooled.run and is the direct trigger of the `DXGI_ERROR_DEVICE_HUNG` bug on NVIDIA Lovelace under D3D12.
- **128-bit vector loads** (`vec4<f32>`): 1.37× faster than scalar loads on 2048×2048 matrices.

**Subgroups and int8 packing.** With `enable subgroups;` (Chrome 134+), use `subgroupAdd`, `subgroupMax`, `subgroupBroadcastFirst` and `subgroupShuffleXor` for norm/softmax reductions and scale broadcasts; the measured gain is **2.3×–2.9×** on GEMV/reductions compared with implementations without subgroups. To quantize the 32-value activation block into 8 `u32` words, use `pack4xI8Clamp`/`pack4xI8`/`unpack4xI8`; the Q8_0 weights already arrive as 8 `u32` words and the inner loop does 8 `dot4I8Packed` calls, accumulating in `i32` and scaling by `scale_act * scale_weight` in f32. **Never** call `subgroupMax`/`subgroupAdd` on `vec4<f16>` (AMD RDNA1 bug); reduce in-lane to scalar f32 first.

**In-shader decision head and calibration.** The last shader gathers the representations at the positions of the `[MASK]` markers (Laya/Von) or applies the 2 decision blocks (d1-omni), computes each option's logits, divides by the question-type-specific temperature embedded in the `.sombin` metadata, runs the softmax in **strict f32** and writes the final 64–256 bytes.

**Four portability pitfalls across Tint (Chromium), Naga (Firefox/wgpu) and WebKit MSL (Safari):**

1. **Strict access-mode matching.** `var<storage, read>` in the shader with a `buffer: { type: "storage" }` (read-write) layout on the host does **not** raise a validation error in Chromium/Metal; it silently returns corrupted data. The layout must declare `read_only` exactly as the shader does.
2. **No partial writes to `var<workgroup> array<vec4<f32>>` on Metal.** Writing an individual component of a `vec4` in shared memory wipes out neighboring threads' writes on Apple GPUs. Write the full `vec4` or use scalar arrays.
3. **No storage pointers in function arguments.** Passing storage buffer pointers as parameters is unsafe on Safari; generate per-buffer helper functions in the WGSL template.
4. **`enable subgroups;` is not portable.** Native Naga (wgpu) rejects the directive even with `Features::SUBGROUP` enabled; Dawn/Firefox requires the line. The loader removes or keeps the line depending on `cfg!(target_arch = "wasm32")`. Subgroups are an **optional optimization** (69.54% support; Safari does not expose them), never a requirement.

<a id="calibracao"></a>
### 3.4 In-shader calibration and micro-readback

> **Decision from the 2026-11-21 review.** In the proof of concept, the GPU returns the hidden vectors at the option positions (`K × H × 4` bytes — 8 KiB for 8 options of a 17M model) and the head, the softmax and the calibration run on the host, in Rust/Wasm. The readback stays micro, and the calibration — which differs for each model family — becomes testable. The in-shader version described below is an optimization to be validated by measurement (roadmap activity `B-03`).

**The readback problem.** In conventional engines, the GPU transfers the encoder's output tensor (`[N, H] = 1024 × 1024 × 4 = 4 MiB`) to the CPU, which extracts the `[MASK]` vectors, runs the head and applies softmax/calibration. In the browser, `mapAsync` costs **~2 ms per read in Chrome** (up to ~11 ms in unoptimized pipelines) and every transfer crosses the Renderer ↔ GPU IPC. Reading 4 MiB per decision costs **~15 ms** in transfer/IPC alone (report 2) — not viable for the SLA.

**The solution.** All post-processing happens in **shader 06**, dispatched with `dispatch_workgroups(1, 1, 1)` (1 workgroup of 256 threads):

1. **Selective gather.** Reads only `mask_positions: array<u32, 256>` (K ≤ 255) and applies `final_norm` only to the K 1024-dimensional vectors. Ignores the other ~1,000 tokens.
2. **OptionMarkerScorer.** Multiplies the K vectors by the head (`LayerNorm → Linear → GELU → Linear → 1 logit`), producing `K` logits in `var<workgroup> smem_logits: array<f32, 256>`.
3. **LogSumExp + entropy + temperature.** Computes `max_z`, `sum_exp`, `p_raw`, the normalized Shannon entropy `H_norm = H / log(K)` and evaluates the model's temperature equation.
4. **Primitives + `DecisionPacket`.** Applies `softmax(logits / T)`, finds `winning_idx` (argmax) and the runner-up, computes `p1 - p2`, the expected value of `Score` (`Σ m·p_m`) and the `Noul` equation; thread 0 writes the packet.

**64-byte `DecisionPacket`** (up to 8 probabilities; 256 bytes for up to 56; 1,056 bytes for all 255):

| Offset | Field | Type | Meaning |
|---:|---|---|---|
| `0x00` | `winning_option` | `u32` | Winning index for `Choice` (argmax) |
| `0x04` | `num_options` | `u32` | K options evaluated |
| `0x08` | `confidence` | `f32` | `p_top1 - p_top2` (calibrated confidence) |
| `0x0C` | `calibrated_temperature` | `f32` | Temperature T computed in real time |
| `0x10` | `noul_probability` | `f32` | Calibrated P(true), with or without the band |
| `0x14` | `expected_score` | `f32` | `Σ m·p_m` for `Score` |
| `0x18` | `normalized_entropy` | `f32` | Normalized Shannon entropy |
| `0x1C` | `top1_prob` | `f32` | Highest calibrated probability |
| `0x20..0x40` | `top8_probs[8]` | `f32 × 8` | First 8 probabilities (completes the 64 B) |

**Per-model calibration.** Each family has its own rules — and ignoring them destroys the confidence:

- **Von-1.3.** Dynamic temperature conditioned on the input:
  ```text
  H_norm = H(p_raw) / log(K)
  T = clamp(
        bias
        + w_entropy * H_norm
        + w_log_tokens * (log10(state_len) * 0.25)
        + w_n_options * (K * 0.125),
        0.3, 12.0)
  ```
  Factory coefficients: `bias = 2.0151`, `w_entropy = -3.2369`, `w_log_tokens = 11.4916`, `w_n_options = -3.5574`. Confidence = `p1 - p2`. `Noul` applies a piecewise linear band to avoid the 0.2–0.8 abstention range:
  ```text
  if p >= 0.5:  p_out = 0.8 + 0.1 * (p - 0.5)
  if p <  0.5:  p_out = 0.2 - 0.1 * (0.5 - p)
  ```
  With `--noul-decision raw`, it returns the calibrated posterior without the band.
- **Laya.** The temperature of the `choice:11+` bucket ships as **0.1006** and requires `clamp(T, 0.5, 5.0)`; `act_probability` is saturated at 1.0 (issue #185; AUROC 0.30) and must be ignored. The confidence is `p1 - p2`.
- **d1-omni-600M.** Per-bucket temperatures in the official `config.json` (checked on 2026-11-19): `choice:2 = 1.7465`, `choice:3-5 = 1.3999`, `choice:6-10 = 1.1751`, `choice:11+ = 1.3725`; `noul:2 = 1.6663`; `score:3-5 = 1.7301`, `score:6-10 = 1.0`. Report 2 listed only “1.7465 to 1.1751”; the full list is in the config. Applying the correct per-bucket temperature is mandatory; the global average degrades the ECE.
- **TS-Ettin (the proof-of-concept model until [ADR 0015](docs/adr/0015-sem-modelos-pequenos.md)).** Sequence `[CLS] instructions [SEP] state [SEP] [OPT] option₁ [OPT] option₂ …`; one logit per option, read at the `[OPT]` marker; temperature per (question type, 2–9 options); confidence from a 7-feature MLP followed by Platt scaling. **The checkpoints are published without calibration** (temperature 1.0, identity Platt) — the runtime applies what the model ships with; it does not invent calibration. The INT8 reference preserves the decision on TS-Ettin-150M: 0.704 accuracy versus 0.709 in FP32 **[REPORTED by the author]**.

> **Rule:** never use `f16` for dot-product accumulators, RMSNorm or softmax reductions. f16 is for **storage and transfer**; accumulation is **f32**. The Pooled.run team demonstrated that f16 accumulation corrupts the results; d1-omni changes its top answer in 0.8% (text) and 1.7% (audio) just from swapping f16 for bfloat16.

<a id="ponte"></a>
### 3.5 The Wasm ↔ WebGPU bridge and segmented execution

**How much does the bridge cost?** The Wasm→JS crossing itself costs **< 1 µs per call** (< 0.1 ms for 100 calls). The real cost is in the dispatch: Maczan's study (2026, arXiv:2608.08730), across four GPU vendors, three backends and three browsers, measures:

| Operation | Marginal cost | Range |
|---|---:|---:|
| Pure WebGPU dispatch (Vulkan) | **30.0 µs** | 24–36 µs |
| Pure WebGPU dispatch (Metal) | **51.5 µs** | 32–71 µs |
| Framework/host overhead per operation | **65.0 µs** | 59–71 µs |
| Total cost per unfused operation | **95.5 µs** | 95–99 µs |
| Accumulated latency of the 8 translation layers (without unification) | **300.0 µs** | 200–400 µs |

Conclusion: **the dispatch count is a first-order bottleneck**. That is why the engine fuses operators and reduces the graph to ~4 dispatches per layer (~90 in total), instead of 150–250.

**Operator fusion.** Fuse the elementwise operators into the adjacent matrix multiplications:

- accumulate directly into the residual (`y += W * x`) in the attention/convolution output projections and FFN down;
- fuse the `gate` and `up` projections with the GeGLU/SwiGLU activation **before** writing to global memory;
- in the ModernBERT-large FFN (`N=1024`, `I=2624`), materializing `[1024, 5248]` costs **21.5 MB in FP32 / 10.75 MB in FP16 per layer**; the GeGLU+Wo fusion cuts **> 2/3** of the FFN traffic;
- in Pooled.run, this eliminated **128 dispatches per step** and gave a 1.4× speedup on Vulkan.

**Chunked submit in 3 blocks.** Even with fusion, a single `queue.submit()` with ~90 dispatches is dangerous. Split the pass into **3 submissions** (one every 7–8 layers). This fixes three failures at once:

1. **`device.lost` on Metal/UMA.** A massive command buffer during a wide prefill causes device loss; Pooled.run had to split the prefill every 8 layers, and llama.cpp disabled full batching on UMA.
2. **`DXGI_ERROR_DEVICE_HUNG` on D3D12.** A kernel that holds **> 1,652 32-bit integers (6,608 bytes) per thread** in dynamically indexed function-scope/`var<private>` arrays, followed by another dispatch in the same `submit()`, resets the driver on NVIDIA Lovelace GPUs (RTX 4050/4070). Inserting a `queue.submit()` boundary after the heavy kernel prevents the failure 100% of the time.
3. **Compositor starvation.** Batching everything monopolizes the GPU and keeps the compositor from interleaving rendering: the worst frame jumps from **9.40 ms** to **166.60 ms**, freezing scrolling, CSS animations and touch. With 3 submits, the browser draws intermediate frames at 60 FPS.

> **Architecture decision: 3 submits, one `ComputePass` per chunk.** Report 2 describes the overhead ideal as **a single** `CommandEncoder`/`ComputePass`/`queue.submit()` with automatic barriers between dispatches. Report 1 documents three production failures of that model (device lost, D3D12 hang and compositor starvation). This project adopts **3 submissions** (7–8 layers each) and one `ComputePass` per chunk. The extra cost is ~2 × 30–95 µs of dispatch — negligible next to 50–150 ms of math — and it buys stability. The `single-submit` mode may exist as a benchmark opt-in on desktop, **never as the default**. See [13.D](#divergencias).

**Readback ring.** A buffer under `mapAsync()` cannot be reused by the GPU until `unmap()`. The runtime preallocates a **ring of 4 staging buffers of 1,056 bytes** (`COPY_DST | MAP_READ`; the common 64–256 B packet occupies only the prefix), so a new decision can be queued while the previous one is still being read by JavaScript.

**No `createBuffer` at runtime.** Creating/destroying a `GPUBuffer` on every read or frame costs **0.3–1.2 ms per allocation** and causes invisible VRAM leaks that the JS GC does not reclaim until `buffer.destroy()`. Preallocate at startup:

- a static **ping-pong** activation pool (`[S_max, H]`), allocation cost ~0.01 ms;
- a ring of 3–4 staging buffers of 1,056 B;
- immutable weight slabs.

**Upload without touching the Wasm heap.** On the initial load, read each 8 MiB chunk from OPFS directly into a preallocated `Uint8Array` in JS (or use `mappedAtCreation: true` when creating the slab), and call `device.queue.writeBuffer()` without copying the 8 MiB into `WebAssembly.Memory`. On UMA devices, this avoids doubling the footprint and is the difference between running and being killed by Jetsam.

**Recovering from `device.lost`.** Always register a handler on `device.lost`. If the mobile OS reclaims the GPU when the tab is minimized, the SDK:

1. rebuilds the `GPUDevice` when the page returns to the foreground (`visibilitychange`);
2. reloads the slabs from OPFS in a few milliseconds (no new download);
3. recreates pipelines and bind groups;
4. reruns the pending decision, if any.

**Native profile (no browser limits).** On native wgpu, the runtime enables:

- `Features::MAPPABLE_PRIMARY_BUFFERS` on UMA (Apple Silicon, AMD/Intel APUs, Android SoCs) for true zero-copy; disabled on PCIe dGPUs so as not to force reads over the bus;
- `Features::PUSH_CONSTANTS` (128 B) to inject `layer_idx`, `seq_len`, `state_len`, `num_options`, `is_global_layer`, `rope_theta`, `norm_eps`, `weight_base_offset` without a `UniformBuffer` per dispatch;
- `Features::BUFFER_BINDING_ARRAY` / bindless for a monolithic slab;
- `SPIRV_SHADER_PASSTHROUGH` (Vulkan) and MSL kernels (`simdgroup_matrix`) for Tensor Cores/WMMA, when available.

**Cooperative matrix, in concrete terms.** On the Vulkan path, inspect `wgpu::CooperativeMatrixProperties`, compile `mul_mm_cm2.comp` and `flash_attn_cm2.comp` (ported from `ggml-vulkan`) with `glslc` and `GL_KHR_cooperative_matrix`, and load the bytes with `device.create_shader_module_spirv(&ShaderModuleDescriptorSpirV { ... })`. On the Apple path (Apple7+/M1–M5), use `simdgroup_half8x8` and `simdgroup_multiply_accumulate` (as in the `kernel_mul_mm` of `ggml-metal.metal`) to multiply 8×8 submatrices in registers. These paths are **opt-in** and only kick in when `adapter.features()` confirms support; the pure WGSL fallback remains the default.

<a id="carregamento"></a>
### 3.6 Loading, Core Web Vitals and fallback

Loading 80–204 MB on the first visit must not penalize LCP or INP. The loading architecture has four layers of protection:

1. **100% Web Worker execution + zero-byte pre-flight probe.** The entire wgpu instance, WGSL compilation and synchronous OPFS access live in the Worker (`WorkerNavigator.gpu`). On page load, run only a lightweight asynchronous probe:
   `navigator.gpu.requestAdapter()`, `adapter.features.has('shader-f16')`, `adapter.limits.maxStorageBufferBindingSize`, `navigator.deviceMemory`, `navigator.storage.estimate()` — **without triggering any download before LCP**.
2. **Post-LCP network decoupling + asynchronous compilation.** Reserve the initial bandwidth for critical resources (`fetchpriority="high"`); start streaming the `.sombin` only after LCP, in `requestIdleCallback`, with `fetch(url, { priority: 'low' })` in the Worker. Validate each chunk with BLAKE3 before persisting it. Restrict the engine to **6–8 parameterized shaders** and compile with `device.createComputePipelineAsync()` — engines with 20–40 kernels can block the GPU process for seconds in Tint/WebKit.
3. **Progressive enhancement without a smaller model.** There is one model, and it is 644 MB: it streams into OPFS after LCP, and the first decision waits for it. What makes that lighter is the download progress (activities `R-03` and `R-04` of the [roadmap](ROADMAP.md#o-que-falta)) and the storage shared across sites ([ADR 0012](docs/adr/0012-modelo-compartilhado-entre-sites.md)) — not a smaller checkpoint, since the owner ruled those out ([ADR 0015](docs/adr/0015-sem-modelos-pequenos.md)).
4. **Three-level fallback.**
   - **WebGL2: rejected.** It has no compute shaders, no `var<workgroup>` and no group barriers; emulating attention and dequantization in fragment shaders takes dozens of passes and has high CPU overhead.
   - **Wasm32 SIMD128 + Relaxed SIMD multithreaded.** On the ~10–11% of browsers without WebGPU, use `i32x4.relaxed_dot_i8x16_i7x16_add_s` (maps to `sdot` on ARM and AVX-VNNI on x86). With `SharedArrayBuffer` (COOP/COEP), 4 Workers reach **3.2×** over scalar Wasm and run a 150M model in INT8 in **~196 ms**.
   - **Remote API: out of scope until v1.0.0.** The original blueprint called for switching to a remote endpoint. That breaks the local-first promise and requires a service, which this project is not. When no local path works, the SDK returns a typed error and the application decides what to do.

**Core Web Vitals.** The goal is: the host page's LCP and INP **unchanged**; the engine only comes in after LCP; no long tasks on the main thread; the Worker is terminated when the site no longer needs it. The first decision arrives once the model is in OPFS; later visits read it from the disk, with no download ([3.1](#armazenamento)).

**Thermal pressure.** WebGPU exposes neither temperature nor battery. Mitigation: operate in **ephemeral event-driven pulses**, never in a continuous loop. A 15–45 ms pass uses an insignificant fraction of energy; triggering the model on every keystroke without debounce saturates a mobile SoC in ~30 s and **triples the latency** (8 ms → 25 ms). The SDK must offer `debounce`, cancellation of stale requests and an “economy” mode that reduces the decision frequency.

<a id="modelos"></a>
## 4. SOM model catalog

A SOM is not “a BERT with a head.” The families below have different topologies, token layouts, calibrations and licenses. The runtime needs **specialized operators** for each attention pattern — and the loader needs per-model metadata in the `.sombin`.

<a id="matriz"></a>
### 4.1 Comparison matrix

| Model | Total parameters (embeddings / backbone) | Backbone and attention | Decision head / calibration | Status and license |
|---|---:|---|---|---|
| **ModernBERT-base / Ettin-150M** | **149.01M** (38.68M embeddings / 110.33M backbone; +~1M head) | 22 layers · H=768 · I=1,152 (GeGLU) · 12 heads (d_h=64) · RoPE θ=160,000 in all layers (ModernBERT-base uses 10,000 in the local ones) · vocab 50,368 · G-L-L: **8 global** (0,3,6,9,12,15,18,21) + **14 local** W=128 · context 7,999 in Ettin, 8,192 in ModernBERT | `[OPT]` head of the TS-Ettin family: one logit per option at the `[OPT]` marker, for `choice`, `noul`, `score` | **Reference only**: the family was the base of the model ladder, and the TS-Ettin checkpoints left the project with [ADR 0015](docs/adr/0015-sem-modelos-pequenos.md) · Ettin encoders: MIT; ModernBERT, rerankers and TS-Ettin: Apache-2.0 · sizes 17M, 32M, 68M, 150M, 400M, 1B |
| **Crivo-17M / Crivo-68M (Ettin rerankers)** | **16.87M** / **68.41M** | ModernBERT (Ettin) cross-encoders · H=256, 7 layers / H=512, 19 layers · vocab 50,369 (with `[OPT]`) · G-L-L, local W=128 · F32 | `[CLS] instructions [SEP] state [SEP] ([OPT] option)*`: one logit per `[OPT]` from LayerNorm → Linear → GELU → Linear over the row plus a question-type embedding; no temperature fitted | **Active — in the catalog since [ADR 0019](docs/adr/0019-laya-crivo-e-glide.md)** · **CC BY-NC 4.0** (non-commercial) · English |
| **GLiDE-0.4B (Ettin-encoder-400m)** | **0.40B** | ModernBERT (Ettin) encoder · H=1,024 · 28 layers · vocab 50,368 · context 7,999 · BF16 | The question becomes a chat prompt ending in `Answer: (`; a 255-way readout reads the final `(`; temperature 1.0 | **Active — [ADR 0019](docs/adr/0019-laya-crivo-e-glide.md)** · Fastino Community License (custom) |
| **GLiDE-0.8B / GLiDE-2B (Qwen3.5)** | **0.75B** / **1.88B** | Qwen3.5 hybrid decoder · 24 layers: gated DeltaNet linear attention ×3 + gated full attention (GQA 8/2, head 256, partial RoPE), **non-causal** · vocab 248,320 · BF16 | Same prompt and 255-way readout, at the last token; nothing generated | **Active — [ADR 0019](docs/adr/0019-laya-crivo-e-glide.md)** · Fastino Community License (custom) |
| **Laya-Multilingual (mmBERT-base)** | **321.94M** (196.61M / 125.33M) | 22 mmBERT-base layers · H=768 · I=1,152 · G-L-L 8 global / 14 local W=128 · **vocab 256,000** (Gemma 2) · +2 decision Transformer layers | Per-option `[MASK]` markers (`[CLS] question [SEP] [MASK] opt1 … [SEP] state [SEP]`) · `head_max_len=256` · `choice:11+` temperature = 0.1006 → **clamp [0.5, 5.0]** · `act_probability` saturated (issue #185; AUROC 0.30) | **Active — the default model** (the same as Google's MediaPipe Decision Maker) · Apache-2.0 · 100+ languages |
| **Von-1.3 (ModernBERT-large)** | **395.83M** (51.58M / 343.20M; +~1.05M head) | 28 layers · H=1,024 · I=2,624 (GeGLU) · 16 heads (d_h=64) · vocab 50,368 · G-L-L: **10 global** + **18 local** W=128 · **training context 512**; the backbone supports 8,192 | Option-Marker (`[MASK]` before each option) · RLCD dual loss · post-training temperature scaling · entropy-based dynamic calibration | **Discontinued** · weights archived (`wfzyx/von`) · suffers mode collapse out of distribution |
| **LiquidAI d1-omni-600M (backbone)** | **380.73M** in the backbone (67.11M / 313.62M); **587M** with vision+audio | LFM2.5-Encoder-350M · **16 layers** · H=1,024 · SwiGLU with `ff_dim=4608` · vocab 65,536 · context 16,384 · **10 LFM2BiShortConv** + **6 GQA** (8 KV heads) · qNorm/kNorm RMSNorm · 2 decision blocks | 2 dedicated blocks (`lfm2.decision.block_count=2`) · per-bucket temperatures in `config.json`: `choice:2=1.7465`, `choice:3-5=1.3999`, `choice:6-10=1.1751`, `choice:11+=1.3725`; `noul:2=1.6663`; `score:3-5=1.7301`, `score:6-10=1.0` · 0 tokens generated | **Active (multimodal SOTA)** · LFM Open License v1.0 · **does not support bfloat16** on GPU |
| **DeBERTa-v3-base** | **183.83M** (98.77M / 85.06M) | 12 layers · H=768 · I=3,072 (GELU) · 12 heads · **disentangled attention** (c2p+p2c) · SentencePiece vocab 128,100 | Customizable head; relative attention requires gathers for each (i,j) pair | Viable, but **passed over** · MIT · 53.7% of the weights are embeddings |
| **DeBERTa-v3-large** | **434.01M** (131.70M / 302.31M) | 24 layers · H=1,024 · I=4,096 · 16 heads · disentangled attention | ditto | **Passed over** for WebGPU · attention 154.62 GFLOPs (~3× the hybrid one) |
| **Kev-0.8B** | ~0.8B | Qwen3.5-0.8B + LoRA rank-16 + pointer head | Pointer over the option tokens; `T=2.35` | Viable locally (~1.5 GB at reduced precision; ~3.28 GiB in MXFP8) · base model license |
| **Kev 4B / 9B / 27B** | 4B / 9B / 27B | Qwen3.5 + LoRA rank-16 + pointer head | ditto | **Not viable** for the browser: 9B = 19.59 GiB BF16 / 5.6–6.7 GB nvfp4; 27B = 51–55.56 GiB; targets L40S/H100/B200 |
| **Bespoke Nimble 9B/27B** | 9B / 27B | Qwen3.5 + LoRA rank-16 | Single-token codes per option | **Not viable** (9.53 GB in Q8_0; 16 GB+ RAM; ~18 GB BF16; 64 GB of RAM on the Mac for merging) |

> **Note:** “G-L-L” = Global-Local-Local pattern. In ModernBERT, out of every 3 layers, 1 is global and 2 are local. In Von-1.3, 10 global and 18 local. The number of layers varies across sources (22 for base; 28 for large) — the `.sombin` carries `num_layers`, `global_attn_every_n` and the list of global layers, instead of assuming a fixed value.
>
> **Quality, measured by third parties [REPORTED].** On Decision Index 0.4 (public leaderboard, 2026-11-21, “Full” score; the Jev 1.14 reference scores 60.24): Laya 9.21 · Von 1.3 11.65 · d1-omni-600M 11.75 — the same level as **17M** models (Crivo-17M 11.65). In the Ettin family, quality rises with size: Crivo-68M 19.51 · Amber-150M 24.67 · Crivo-400M 23.74 · Crivo-1B 29.25. That was why the v1.0.0 ladder was the Ettin family, and not this matrix; the ladder itself was retired with [ADR 0015](docs/adr/0015-sem-modelos-pequenos.md) ([erratum E-13](research/ERRATA.md)). Since [ADR 0019](docs/adr/0019-laya-crivo-e-glide.md), the catalog has six models, Crivo-17M and Crivo-68M among them.

<a id="fichas"></a>
### 4.2 Model cards

<a id="ettin"></a>
#### 4.2.1 Ettin-150M / ModernBERT-base — the reference encoder family

- **Geometry:** 22 layers, `H=768`, `I=1152` (GeGLU), 12 heads of 64 dimensions, vocabulary 50,368, context 7,999 (8,192 in ModernBERT), RoPE with θ = 160,000 in the global **and local** layers (in ModernBERT-base, 10,000 in the local ones).
- **Attention:** 8 global layers (0, 3, 6, 9, 12, 15, 18, 21) and 14 local ones with window W=128 (a token sees at most 129 positions, inclusive, ±64).
- **Implementation detail:** ModernBERT uses **Pre-Norm**, but **layer 0 omits the pre-attention normalization** (`layer_0.attn_norm = None`), because the tensor already comes out normalized from `embed_norm(tok_embeddings(ids))`. In layers 1–21: `h = h + Attn(attn_norm(h))`; `h = h + MLP(mlp_norm(h))`; at the top, `final_norm(h)`.
- **FFN:** `mlp.Wi` projects from 768 to 2×1152 = 2304 channels, splits them into `x_val` and `gate` of 1152, computes `GeGLU(x_val, gate) = GELU(x_val) * gate` and projects back to 768 via `mlp.Wo`.
- **Why it was the standard:** the 111.32M-parameter backbone takes up **112.8 MiB in Q8_0** — it fits whole in a 128 MiB slab, without Q4_K, preserving calibration and maximizing prefill. The Ettin family covers 17M/32M/68M/150M/400M/1B with the same recipe, and it was the base of the model ladder until [ADR 0015](docs/adr/0015-sem-modelos-pequenos.md) retired the ladder and the small checkpoints with it.
- **Quality:** the Ettin suite (trained on **2 trillion tokens of open data** by Johns Hopkins CLSP) beats ModernBERT on GLUE (88.9 vs. 88.4 for Base; 90.8 vs. 90.4 for Large) and already serves as the base for open SOMs (`openjev-flash`, `mola-150m`).
- **Risk:** the bare encoder (`jhu-clsp/ettin-encoder-*`) decides nothing; the decision comes from a checkpoint with a head, such as the `typestrict/TS-Ettin-*` family (Apache-2.0), whose `model.safetensors` already includes the encoder, type embedding, head and confidence MLP. These checkpoints are published **without calibration** and with modest quality at the small sizes.

<a id="laya"></a>
#### 4.2.2 Laya-Multilingual — the embedding offload case study

- **Checkpoints:** `laya` (English, 421M, ~808 MB on disk), `laya-typed-decisions` (English + RLCD, 421M) and `laya-multilingual` (100+ languages, 322M, ~647 MB on disk). Apache-2.0 license.
- **Head (English):** ModernBERT-large backbone (395M) + a **26M** head built from scratch: `type_emb` for `choice`/`score`/`noul`, **2 decision Transformer layers** (FFN with ReLU, inherited from `nn.TransformerEncoderLayer`), `OptionMarkerScorer` and `act_head`, which consumes 4 features: Top-1 probability, Top-1 − Top-2 margin, normalized entropy and number of options K.
- **Multilingual:** swaps the backbone for **mmBERT-base** (22 layers, H=768, vocab 256,000, context 8,192 via RoPE) and is **2.2× faster** (32.8 ms on a T4; 7.4–13.4 ms on an M3 Max via Metal).
- **The problem:** 256,000 × 768 = **196.61M** parameters in embeddings alone = **61.1%** of the model. In VRAM, that is ~199 MiB to read a few hundred rows per inference. With offload to OPFS/Worker, the backbone + head (125.39M) fits in **127.1 MiB in Q8_0** — a single slab.
- **Calibration trap:** the temperature of the `choice:11+` bucket is **0.1006**; without `clamp(T, 0.5, 5.0)`, the softmax turns into an almost hard argmax and the confidence can no longer be calibrated. `act_probability` is saturated at 1.0 (issue #185; AUROC 0.30) and must be ignored.
- **Token layout:** `[CLS] question [SEP] [MASK] opt1 … [SEP] state [SEP]`; the 1,024-token window is split into `head_max_len=256` for the question/options and the rest for the state.
- **Long states:** for > 8,192 tokens, `laya_mlx` truncates to **60% head / 40% tail** (`laya_mlx/common.py`); the same pattern exists in Von. Without it, behavior above `max_seq_len` is undefined.

<a id="von"></a>
#### 4.2.3 Von-1.3 — the historical reference (and why it left the matrix)

- **Geometry:** 28 layers, H=1024, I=2624 (GeGLU), 16 heads of 64, vocabulary 50,368, training context **512** (`max_position_embeddings`); the ModernBERT backbone supports up to 8,192, but the checkpoint was trained at 512. No bias in any of the projections or LayerNorms (ε=1e-5). Pre-Norm, layer 0 without `attn_norm`, G-L-L 10 global (0,3,…,27) + 18 local W=128.
- **History:** `von-1.0` was an NLI classifier derived from `ModernBERT-large-nli`, with **134 classification heads** and fixed temperatures `T=1.0367` (Noul) / `T=1.1692` (Choice). `von-1.2/1.3` brought the Option-Marker with order-invariant attention. `von-1.3.0` is frozen; the weights have SHA `5df8185a4f2327ad0a7cd117cc4f701ac557b9ae`.
- **Option-Marker in 4 steps:**
  1. **Pack:** digits split character by character (`"2026"` → `"2 0 2 6"`) to avoid magnitude distortions in BPE; user `[MASK]`/`[SEP]` literals neutralized with zero-width joiners; format `[CLS] <premise: state + question> [SEP] [MASK] <option 0> [MASK] <option 1> … [SEP]`.
  2. **Mask + Position ID reset** (`independent_options: true`): an option's tokens see only the premise and the option itself; they are masked from the other options and from the final `[SEP]`. The `position_id` restarts after the premise (`pos_id = L_prem` for the `[MASK]`, `L_prem+1` for the first token, etc.), ensuring that RoPE relative distances are identical regardless of the option's position. This cut answer flips under permutation on JevBench Hard from **49.5%** (von-1.1) to **0%** (von-1.2/1.3).
  3. **Extraction:** after the 28 layers, it collects only the K 1024-dimensional vectors at the `[MASK]` positions. The `OptionMarkerScorer` head (~1M parameters) applies `LayerNorm → Linear → GELU → Linear → 1 logit` per vector.
  4. **Calibration:** normalized entropy + dynamic temperature (formula in [3.4](#calibracao)), confidence `p1-p2`, `Noul` band.
- **Status:** the official repository (`wfzyx/von`) archived the weights and recommends migrating to `LiquidAI/d1-omni-600M`. Von suffers **mode collapse** in out-of-distribution domains. It stays in the catalog as a reference and for kernel validation; **it is not a long-term target**.

<a id="d1"></a>
#### 4.2.4 LiquidAI d1-omni-600M — the multimodal target

d1-omni is a single-pass multimodal SOM with **587M** total parameters, split into three modules that share the decision backbone:

| Module | Parameters | Architecture | Output |
|---|---:|---|---|
| **Backbone + decision head** | **381M** | LFM2.5-Encoder-350M converted into a bidirectional encoder: 16 layers, H=1024, SwiGLU `ff_dim=4608`, vocab 65,536, context 16,384; **10 LFM2ShortConv** + **6 GQA** (16 Q / 8 KV); qNorm/kNorm; 2 decision blocks | Per-option logits, 0 tokens generated |
| **Vision tower** | **94M** | SigLIP2: H=768 → MLP 3072 (GELU tanh + LayerNorm) + spatial projector (`pixel_unshuffle`, 2 linear layers **2048→1024**; `projector_hidden_size=2048` in the official config) | `[1, 256, 1024]` per crop |
| **Audio tower** | **112M** | Log-Mel 128 bins + 17-layer FastConformer + linear adapter | `[1, P, 1024]` every 80 ms; up to 30 s mono 16 kHz |

**Operators the WGSL must implement:**

- `LFM2RMSNorm` with an **FP16-safe rewrite**: the internal activations overflow f16 (>65,504) in **36 of the 50** normalizations of the decision graph, **13 of the 25** in vision and **31 of the 87** in audio. Without scaling the input by a power of two (and the epsilon proportionally) or reducing the squares in strict f32, `FP16_WITH_FP32_ACCUM` execution on the Galaxy S26 changes the probabilities by up to **0.865**.
- `LFM2ShortConv`: `operator_norm`, `in_proj` (1024→3072, no bias), split into B/C/x, `Bx`, depthwise convolution (groups=1024, kernel=3), gate `C`, `out_proj` (1024→1024) + residual.
- `LFM2Attention` (GQA): Q 1024→1024 (16 heads D=64), K/V 1024→512 (8 KV heads D=64), per-head `q_layernorm`/`k_layernorm` before RoPE, `out_proj` + residual.
- `LFM2MLP` (SwiGLU): `ffn_norm` → `w1`/`w3` → `SiLU(w1) * w3` → `w2`; `intermediate_size=6656` with `auto_adjust_ff_dim` yields `ff_dim=4608` and ~14.16M MLP parameters per layer; base backbone ~354.46M, ~381M with the head.

**Precision and cost:** Liquid AI recommends **not using bfloat16** (it changes the winning answer on 0.8% of text / 1.7% of audio); use **float16 with float32 accumulation** or Q8_0. In ONNX WebGPU: full text graph 410 MB in Q8 / 240 MB in Q4; **vision FP16 190 MB** (quantizing vision to 8 bits shifts the probabilities by up to **0.08**); audio Q8 170 MB; `embed_tokens` FP16 130 MB; full stack ~670 MB, with **50 ms for audio + 60 ms per question** on an M3 Pro. LFM2's `norm_eps` is 1e-5/1e-6 and the effective `ff_dim` is `int(2·6656/3)` aligned to multiples of 256 = **4608**.

**Why it is attractive:** it covers `choice`, `noul`, `score` and modalities (text, image, audio) with a single backbone; it is the official recommended successor to Von. **Why it is hard:** 16 hybrid layers, three towers, sensitive precision and 587M parameters — in the browser it barely fits the 1–2 GB budget of a mobile tab. The strategy is to start with the **text backbone** (380.73M) and add the towers later.

<a id="deberta"></a>
#### 4.2.5 DeBERTa-v3 — the instructive counterexample

- **Base:** 183.83M total, 85.06M in the backbone; 12 layers, H=768, I=3072, 12 heads; SentencePiece vocab 128,100 → **98.77M** in embeddings (53.7% of the model).
- **Large:** 434.01M, 302.31M in the backbone; 24 layers, H=1024, I=4096, 16 heads.
- **Why avoid it in WGSL:** disentangled attention requires building relative-distance matrices `i-j` and running **non-coalesced indexed gathers** (`c2p` and `p2c`) for every pair (i,j) of the N×N matrix. This prevents clean fusion into a FlashAttention-2-style register loop, causes **bank conflicts** in `var<workgroup>` and raises the Large model's attention to **154.62 GFLOPs** — almost **3×** the 52.61 GFLOPs of the hybrid attention in ModernBERT-large/Von. The 128k vocabulary also inflates the embedding table and the OPFS traffic.

<a id="escolher"></a>
### 4.3 How to choose a model

**The catalog offers six models, and the application (or its user) chooses** ([ADR 0019](docs/adr/0019-laya-crivo-e-glide.md)): the multilingual Laya, Crivo-17M, Crivo-68M, GLiDE-0.4B, GLiDE-0.8B and GLiDE-2B. Without a choice, the default licence policy (`["permissive"]`) picks the multilingual Laya. `configure({ model })` names another one, and its licence category must also be admitted in `licenses`: `"non-commercial"` for Crivo, `"custom"` for GLiDE. `preference` decides only how the chosen model runs — whole or out of core ([4.5](#analise-dispositivo)). The other families below exist in the ecosystem; choosing among them is what you do when you bring your own checkpoint.

```mermaid
flowchart TD
    A{Is the text in a language other than English?} -->|Yes| L[Laya multilingual<br/>the default, Apache-2.0<br/>678 MB download]
    A -->|No| B{Which licence categories does the application admit?}
    B -->|permissive only| L
    B -->|plus non-commercial| C{Download budget}
    B -->|plus custom: Fastino| G{Download budget}
    C -->|tens of MB| C17[Crivo-17M · 71 MB]
    C -->|a few hundred MB| C68[Crivo-68M · 277 MB]
    G -->|under 1 GB| G04[GLiDE-0.4B · 792 MB]
    G -->|about 1.5 GB| G08[GLiDE-0.8B · 1.53 GB<br/>needs OPFS]
    G -->|several GB of GPU memory,<br/>or out of core| G2[GLiDE-2B · 3.78 GB<br/>needs OPFS]
```

**Rules of thumb:**

- **`preference` is about how the chosen model runs.** `"auto"` and `"speed"` run it whole in the device's band; `"capability"` also accepts out-of-core execution when only that fits ([C-08](docs/reports/faixa-do-aparelho.md), [C-07](docs/reports/fora-do-nucleo.md)). It does not choose between checkpoints: the application names one with `configure({ model })` ([ADR 0019](docs/adr/0019-laya-crivo-e-glide.md)). Where it does not fit at all, `availability()` answers `"unavailable"`.
- **Bigger is not always better.** Measure on your task: reported quality varies more between families than between sizes.
- **Only enable embedding offload if `vocab_size × H` is > ~15% of the weights.** In Ettin, the gain is modest (~39 MiB); in Laya, it is transformative (~199 MiB).
- **Do not use Q4_K in the browser.** The cost of unpacking 6-bit scales in a compute-bound regime cancels out the memory gain. Prefer Q8_0 and, when needed, repacked Q4_0.
- **Von-1.3: for research/compatibility only.** Archived weights, mode collapse, no long-term support.
- **d1-omni: start with the text backbone.** The vision/audio towers add 206M parameters and 370 MB; they are not needed for text `choice`/`score`/`noul`.

<a id="licencas-modelos"></a>
### 4.4 Model licenses

| Model | License | Note |
|---|---|---|
| ModernBERT | **Apache-2.0** | `answerdotai/ModernBERT-*` |
| Ettin (encoders) | **MIT** | `jhu-clsp/ettin-encoder-*`, in all six sizes |
| Ettin rerankers · TS-Ettin family | **Apache-2.0** | `cross-encoder/ettin-reranker-*`, `typestrict/TS-Ettin-*` — not in the catalog since [ADR 0015](docs/adr/0015-sem-modelos-pequenos.md) |
| Crivo · Amber · Mola | **CC BY-NC 4.0** | Same Ettin architecture, higher reported quality, **non-commercial use** — outside the default filter |
| Laya / Laya-Multilingual | **Apache-2.0** | `convaiinnovations/laya`; check the checkpoint's model card |
| Von-1.3 | **Apache-2.0** | Repository and weights **archived**; not recommended for new projects |
| LiquidAI d1-omni-600M | **LFM Open License v1.0** | **Not open source**: commercial use only for those with less than US$10 million in annual revenue; read the license before using it |
| DeBERTa-v3 | **MIT** | `microsoft/deberta-v3-*` |
| Kev | Base model license (Qwen) + adapter | Check `jaredpalmer/kev` |
| Bespoke Nimble | Base model license | Not viable for the target |

> **The repository does not distribute weights.** The `.sombin` is generated locally by the user from the original checkpoints; the model's license still applies to the derived artifact. This repository's Apache-2.0 license covers the runtime's code and documentation, not the weights.

<a id="analise-dispositivo"></a>
### 4.5 Device analysis: how the chosen model runs (v1.0.0)

The library does not choose among the six models by itself: without `configure({ model })`, the licence policy picks the multilingual Laya ([ADR 0019](docs/adr/0019-laya-crivo-e-glide.md)). For the chosen model, the flow is probe → memory band → microbenchmark → how it runs. Activities `C-08` (the band) and `C-07` (out of core) carry the mechanics; the numbers in this section are **[REPORTED]** or **[TARGET]** until the device matrix closes.

**1. Three ways to run the same model.**

| The device's band… | What the library does | Evidence |
|---|---|---|
| holds the whole model, with the embedding table off the GPU (269.5 MB) | loads it whole into one slab | [C-03](docs/reports/laya-no-navegador.md) |
| holds a window of layers, not the whole model | runs it out of core, one layer at a time from OPFS; the time goes up 1.5× to 10.4× depending on the device, measured with the English Laya | [C-07](docs/reports/fora-do-nucleo.md) |
| holds neither | `availability()` answers `"unavailable"`, and nothing is downloaded | [ADR 0015](docs/adr/0015-sem-modelos-pequenos.md) |

`preference` keeps Chrome's three values and does not choose a checkpoint: `"auto"` and `"speed"` run the model whole, and `"capability"` also accepts running it out of core when only that fits.

**2. The signals a page can read** — all standard, none of them identifies the hardware:

| Signal | What it tells you | Limit |
|---|---|---|
| `navigator.gpu.requestAdapter()` · `adapter.info.isFallbackAdapter` | Whether WebGPU is present and whether it runs in software | Presence does not guarantee performance |
| `adapter.features` | `shader-f16`, `subgroups`, `timestamp-query` | Optional optimizations, never a requirement |
| `adapter.limits` | Maximum buffer and binding size | Per-allocation ceiling, not total memory |
| `adapter.info` (vendor, architecture) | Working around known driver bugs | The fields may come back empty |
| `navigator.deviceMemory` · `hardwareConcurrency` | Approximate RAM (Chromium only) and cores | Rounded values; RAM is not VRAM |
| `navigator.storage.estimate()` | Space available to the origin | Estimate |
| `navigator.connection` (`saveData`, `effectiveType`) | Whether the network is limited (Chromium only) | Missing in Safari and Firefox |
| `crossOriginIsolated` · Wasm feature detection | Threads and SIMD for the CPU fallback | — |

WebGPU **does not expose VRAM**, temperature or battery, and browsers deliberately limit what distinguishes one device from another. That is why the classification does not rely on hardware names.

**3. The microbenchmark.** With the model loaded, the SDK measures a few synthetic decisions during idle time (target: up to 300 ms in total) and fits a simple cost model — latency ≈ fixed cost + cost per operation × the model's operations. That tells it whether the band holds the whole model or only a window of layers, and how long one sequence may be (`bandTokens`, the limit the engine enforces). The result is cached per device and version.

**4. The first decision.** The model is 644 MB: the first visit downloads it once, after LCP, into OPFS, and the first decision waits for it. What makes the second site cheaper is the storage shared across sites ([ADR 0012](docs/adr/0012-modelo-compartilhado-entre-sites.md)), not a second, smaller model; and what makes the model lighter is quantizing the Laya itself (analysis in `R-02`, implementation in `A-07`).

The latency and download ceilings, the languages and the license policy still apply, in the separate configuration point outside the Decisions API surface; `preference` is the only one the API itself receives.

As an order-of-magnitude reference, the third-party baseline in [section 5.6](#comparativo) measured, on an Apple M4 with WebGPU, from 12.6 ms (a 17M model) to 68.4 ms (a 150M one) per three-question request — numbers from other models, kept as reference.

**5. Catalog and licenses.** Each catalog entry declares its license, source revision, hashes, languages, calibration status and the dated source of the quality metric. The default filter only admits permissive licenses; non-commercial or custom-license models require an explicit opt-in from the developer. The repository still does not distribute weights: the artifacts come from the source repository or from the project's model registry.

<a id="numeros"></a>
## 5. Numbers: what the research measured

> **How to read this section.** The values below were compiled from the two research reports (Nov/2026) and the figures that accompany them. They are **not** a W3C specification, nor have they been reproduced by this repository. Whenever possible, the table states the measurement condition (model, sequence, hardware, quantization). Section [13.D](#divergencias) lists the discrepancies between the sources.

<a id="roofline"></a>
### 5.1 Roofline: compute-bound, not memory-bound

The arithmetic intensity is:

```text
I = FLOPs / bytes moved
bytes ≈ N_params × bytes_per_param + activations
Q4_K: 144 B / 256 weights = 0.5625 B/param
Q8_0:  34 B /  32 weights = 1.0625 B/param
```

| Model | FLOPs @ S=256 | Q4_K intensity (reported) | Q8_0 intensity (reported) | FLOPs @ S=1,024 (not reconciled) | Math time @ S=256 (1.2 TFLOPS) |
|---|---:|---:|---:|---:|---:|
| Ettin-150M | **60.02 GFLOPs** (57.00 + 3.02) | **524.1** | **352.7** | 257.30 GFLOPs (225.89 + 31.41) | ~50 ms |
| Von-1.3 (395M) | **180.93 GFLOPs** | **643.3** | — | 755.38 GFLOPs (702.76 + 52.61) | ~151 ms |
| d1-omni-600M (trunk) | **162.75 GFLOPs** | **680.0** | — | 614.29 GFLOPs (549.86 + 64.42) | ~139–154 ms |
| Laya-Multilingual | — | — | — | 257.30 GFLOPs (225.89 + 31.41) | — |
| DeBERTa-v3-large | — | — | — | 824.63 GFLOPs (670.01 + 154.62) | — |

> **Reconciliation note (important).** The `S=1,024` column comes from Table 1 of report 2 and **is not arithmetically consistent**: for d1-omni, 614.29 GFLOPs is less than `4 × 162.75 = 651.0`, even though every term grows with `S`; for Ettin, `225.89/57.00 = 3.96` (expected 4) and `31.41/3.02 = 10.4` (expected ~16). The intensities 524.1/352.7/643.3/680.0 also do not follow from `FLOPs ÷ bytes` with the footprints in Table 1 (recalculating with the weights, Ettin comes out at ~716/379 FLOPs/byte). **Use the `S=256` column and the “hundreds of FLOPs/byte” thesis; do not use the intensities or `S=1,024` for sizing.** See [13.D](#divergencias).

**The balance point.** A mid-range mobile GPU delivers ~1.2 effective TFLOPS and ~35 GB/s of bandwidth; the roofline *ridge point* is ~34 FLOPs/byte. Since SOMs operate in the range of **hundreds of FLOPs/byte**, the GPU sits well above the knee of the curve: the bottleneck is ALU/FMA, not DRAM. The exact FLOPs/byte figure must be recalculated per model/device before any tiling decision.

**Consequence for the SLA.** At `S = 256`, even with infinite bandwidth, a 1.2 TFLOPS mobile GPU takes ~50 ms of math alone for Ettin-150M (~53.6 ms with dispatch overhead). For d1-omni and Von, ~139–154 ms. Therefore:

| Target | Maximum sequence for 50 ms (mobile 150M) | Maximum sequence for 50 ms (380–395M) |
|---|---:|---:|
| Mobile GPU ~1.2 TFLOPS | **≤ 240 tokens** | **80–88 tokens** |
| Desktop ~6.0 TFLOPS | much larger; limited by memory/overhead | ~4× mobile |

**Product implication:** the sub-50 ms SLA is a **conditional** promise. The SDK must measure the device during preflight and choose: run it whole or out of core, reduce the context, the CPU fallback or “do not decide now”. Promising 50 ms for any model and any context is dishonest.

**Table 1b — device classes and budgets** (source: report 2; bandwidths are architectural estimates, not runtime measurements):

| Class | Memory bandwidth | VRAM in the browser (per tab) | Native VRAM | Ridge point (1.2–6 TFLOPS) |
|---|---|---|---|---|
| **Mobile** (Safari iOS, Chrome Android; S26) | 25–50 GB/s (LPDDR4X/5) to 68–85 GB/s (LPDDR5X flagship) | **~1.5–2.0 GB** before OOM/Jetsam | 2–4 GB shared (UMA) | ~14–57 FLOPs/byte |
| **Laptop iGPU / Apple Silicon UMA** (M1–M4, Iris Xe, Radeon 780M) | 68–120 GB/s (M1/M3 base, DDR5) to 273–546 GB/s (M3 Pro/Max, M4 Max) | **3–4 GB** per tab | 60–75% of unified RAM (10–12 GB on a 16 GB Mac) | ~10–80 FLOPs/byte |
| **Desktop dGPU** (RTX 3060–4090, A10G, RX 7900 XTX) | 300–504 GB/s (mid-range/T4/A10G) to 1,008 GB/s (RTX 4090 GDDR6X) | **~4 GB per buffer/tab** | 8–24 GB dedicated | ~6–20 FLOPs/byte |

> The *ridge point* changes with the class: the “~34 FLOPs/byte” figure is the one for mid-range mobile (1.2 TFLOPS / 35 GB/s), not a universal constant. A desktop with 6 TFLOPS and 150 GB/s has a ridge of ~40; an RTX 4090 with 1,008 GB/s has a much higher ridge. The conclusion “SOM is compute-bound” holds for the models and sequences in this analysis, but **must be recalculated per device**.

<a id="vram"></a>
### 5.2 VRAM footprint per quantization

**Table 1 — parameters, FLOPs and footprint at 1,024 tokens** (source: report 2; `FP16 = 2.0 B/param`, `Q8_0 = 1.0625 B/param`, `Q4_K = 0.5625 B/param`):

| Model / backbone | Layers and topology | H / I / heads | Total parameters (trunk) | FLOPs @1,024 (linear + attn) | FP16 (MiB) | Q8_0 (MiB) | Q4_K (MiB, reference) |
|---|---|---:|---:|---:|---:|---:|---:|
| ModernBERT-base / Ettin-150M | 22 (8 global + 14 local W=128) | 768 / 1152 / 12 | 149.01M (110.33M) | 257.30 (225.89 + 31.41) | 284.22 MiB | 150.99 MiB | **79.94 MiB** |
| DeBERTa-v3-base | 12 (12 global disentangled c2p+p2c) | 768 / 3072 / 12 | 183.83M (85.06M) | 246.42 (188.44 + 57.98) | 350.63 MiB | 186.27 MiB | 98.61 MiB |
| Laya-Multilingual (mmBERT-base) | 22 (8 + 14) + 2 head | 768 / 1152 / 12 | 321.94M (125.33M) | 257.30 (225.89 + 31.41) | 614.05 MiB | 326.21 MiB | 172.70 MiB |
| LiquidAI d1-omni-600M (text) | 16 (10 ShortConv + 6 GQA Nkv=8) | 1024 / 4608 / 16 | 381.00M (313.89M) | 614.29 (549.86 + 64.42) | 726.70 MiB | 386.06 MiB | 204.38 MiB |
| LiquidAI d1-omni-600M (multimodal) | 16 + SigLIP2 + 17 FastConformer | 1024 / 4608 / 16 | 587.00M (519.89M) | 614.29 (+ media prefix) | 1,119.61 MiB | 594.79 MiB | 314.89 MiB |
| Von-1.3 / ModernBERT-large / Ettin-400M | 28 (10 + 18) | 1024 / 2624 / 16 | 395.83M (343.20M) | 755.38 (702.76 + 52.61) | 754.99 MiB | 401.09 MiB | 212.34 MiB |
| Laya-English | 28 (10 + 18) + 2 head | 1024 / 2624 / 16 | 420.78M (369.20M) | 755.38 (+~18.5 head) | 802.58 MiB | 426.37 MiB | 225.72 MiB |
| DeBERTa-v3-large | 24 (24 global disentangled) | 1024 / 4096 / 16 | 434.01M (302.31M) | 824.63 (670.01 + 154.62) | 827.81 MiB | 439.78 MiB | 232.82 MiB |

**Table 2 — footprint by memory strategy** (source: figure 1 of report 1; rounded values; see the conflict below):

| Model | Full Q4_K (MiB, reference) | Full Q8_0 (MiB) | Q8_0 backbone + offload (MiB) | Gain vs. full Q8_0 |
|---|---:|---:|---:|---:|
| Ettin-150M / ModernBERT-base | 88.5 | 152.0 | **112.8** (backbone) | **−26%** |
| Laya-Multilingual (322M) | 172.7 | 326.3 | **127.1** (backbone+head) | **−61%** |
| Von-1.3 (395M) | 211.9 | 400.2 | **348.0** (backbone+head) | **−13%** |
| LiquidAI d1-omni-600M (trunk) | 204.2 | 385.8 | **317.8** (backbone+head) | **−18%** |

> **Figure conflict:** Ettin's Q4_K appears as 88.5 MiB in this figure and as **79.94 MiB** in Table 1 (computed from 149.01M × 0.5625 B/param). The ~10.7% difference is not explained by sequence length (the weight footprint does not depend on S). Table 1 is the canonical one; Table 2 is for reading the offload strategy, not for sizing the slab. The columns are **MiB**.

**Takeaway:** the **Ettin-150M backbone (112.8 MiB)** and the **Laya backbone + head (127.1 MiB)** fit in a standard 128 MiB slab in Q8_0 — the embedding tables stay in OPFS. Von (348 MiB) and d1-omni (317.8 MiB) require 2–3 slabs or Q4_0; the table's Q4_K is a **source reference**, not a format that runs in the browser. For d1, the multimodal towers raise the stack to 314.89 MiB in Q4_K / 594.79 MiB in Q8_0.

<a id="latencia"></a>
### 5.3 Latency by device and sequence length

**End-to-end workloads for d1-omni-600M** (figure 5; median ms; in parentheses, speedup vs. baseline):

| Workload | M4 Max · GPU Metal | Galaxy S26 · NPU (HTP JIT) | Galaxy S26 · GPU OpenCL FP16 | M4 Max · CPU (XNNPACK 8T) | Galaxy S26 · CPU (XNNPACK 4T) |
|---|---:|---:|---:|---:|---:|
| 1 question, short state (L128) | **11.5 ms** (3.4×) | **29.6 ms** (3.3×) | **42.0 ms** (2.3×) | 38.7 ms (3×) | 96.4 ms |
| 3 questions in the same request (L128) | **34.8 ms** (3.3×) | **88.4 ms** (3.4×) | **121.3 ms** (2.5×) | 115.8 ms | 302.2 ms |
| 10 s audio + 1 question (L256) | **30.8 ms** (3.4×) | **107.2 ms** (2.2×) | **107.2 ms** | 103.6 ms | 237.1 ms |
| 384 px image + 1 question (L128) | **49.2 ms** (3.1×) | **182.0 ms** (2.5×) | **150.3 ms** | — | 451.1 ms |

**Scaling of the d1-omni `decide_<L>` graph** (figure 5, panel 2):

| Length | M4 Max · GPU Metal | M4 Max · CPU 8T | Galaxy S26 · GPU FP16 | Galaxy S26 · GPU FP32 |
|---|---:|---:|---:|---:|
| L256 | **67.0 ms** | 76.4 ms | **75.4 ms** | 85.2 ms |
| L1024 | **69.3 ms** | 569.4 ms | **324.3 ms** | 443.9 ms |
| L2048 | **163.7 ms** | 569.4 ms | **778.1 ms** | **1,321.6 ms** |

> The original figure has overlapping labels at the L512 point, so the row was omitted rather than risk an incorrect number. The L256/L1024/L2048 values are the clearly labeled ones. The **FP16-safe (36/50 norms)** rewrite cuts L2048 from **1,321.6 ms to 778.1 ms (−41%)** on the S26.

**Other models:**

| Model / scenario | Latency | Hardware / note |
|---|---:|---|
| Laya-Multilingual | **32.8 ms** | Tesla T4 |
| Laya-Multilingual | **7.4–13.4 ms** | Apple M3 Max, Metal |
| Laya-English | **39.5 ms** | Tesla T4; 332 questions/s batched |
| Von-1.3 | **~18 ms** | Apple Silicon MPS |
| Von-1.3 | **~200 ms** | Apple M1 base, FP32 (same model, without MPS/f16) |
| Von-1.3 | **23.0 ms p50** (JevBench v1.4) / **32.8 ms p50** (Decision Index) | NVIDIA A10G |
| d1-omni-600M (text) | **60 ms** | Chrome WebGPU, M3 Pro |
| d1-omni-600M (text) | **11.5 ms** (L128) … **69.3 ms** (L1024) | M4 Max, Metal |
| d1-omni-600M (text) | **L4096 aborted** | Mobile GPU, memory limit (not a latency number) |
| d1-omni-600M (audio) | **50 ms** + 60 ms/question | M3 Pro, full stack 670 MB |

**What this means in practice:**

- The **desktop** (M-series, Metal) delivers 11–70 ms decisions for text-only d1-omni — within the SLA for L128–L1024.
- The **mobile flagship** (S26) delivers 42 ms on the GPU in FP16 and 29.6 ms on the NPU for L128 — but drops to 324 ms at L1024. The NPU is ~1.4–3.3× faster than the GPU, but **is not accessible through standard WebGPU**; the current path is the GPU.
- The **CPU fallback** (XNNPACK) is 2–9× slower; it is for emergencies, not for the SLA.
- The **multimodal d1-omni** is only comfortable on desktop; on mobile, the text trunk is the realistic target.

<a id="limites"></a>
### 5.4 Browser limits, extensions and coverage

**WebGPU coverage (Nov/2026, CanIUse/StatCounter):** **88.6%–89.46%** of web users (~85.8–86.83% full support + ~1.8–3.66% partial). There is one specification, but three stacks:

| Engine | Where WebGPU is enabled by default | How it is implemented |
|---|---|---|
| **Safari / WebKit** | Safari 26.0 (15/Sep/2025), **only** on iOS/iPadOS/macOS 26 Tahoe/visionOS 26; from Safari 17.4 to 18.x, only behind a flag ([erratum E-20](research/ERRATA.md)) | JavaScriptCore → WebIDL → GPU.framework via **XPC (RemoteGPU)**; WebGPU.framework (Objective-C++) + a proprietary WGSL→MSL compiler on top of Metal |
| **Chromium** | ChromeOS/macOS/Windows since Chrome 113 (May/2023); Android 12+ Adreno/Mali since Chrome 121 (Jan/2024), Imagination only on Android 16+, Samsung Xclipse unsupported; Linux Intel Gen12+ since Chrome 144 (Jan/2026) and NVIDIA on Wayland since 147 — AMD behind a flag | `dawn::wire` over **Mojo IPC**; Dawn (C++) validates; **Tint** translates WGSL → SPIR-V (Vulkan), HLSL (D3D12) or MSL (Metal) |
| **Firefox / Gecko** | Windows 141 (Jul/2025); macOS 26 Tahoe Apple Silicon 145 (Nov/2025); all Apple Silicon macOS 147 (Jan/2026); **off by default** on Android, Linux and Intel Macs | **wgpu-core** (Rust) + **Naga** via IPDL IPC |

**On iOS, all browsers use WebKit.** WebGPU availability on iPhone/iPad depends on the iOS version, not on the installed browser. On Android, each `dispatchWorkgroups` goes through ~8 layers (JS API → Blink WebIDL → Renderer Wire → Mojo IPC → Dawn Validation → Tint → native API → driver ISA → hardware commands), with a base latency of **200–400 µs** (measured on an M2 Pro).

**Extensions and limits (2026 telemetry):**

| Feature | Coverage | Implication |
|---|---:|---|
| `core-features-and-limits` | 99.05% | Solid baseline |
| `timestamp-query` | 98.88% | Per-pass profiling is viable |
| `shader-f16` | **94.15%** | Default path, with f32 fallback for the 5.85% |
| WebGPU overall | 89.46% | ~10–11% without WebGPU |
| `subgroups` | **69.54%** | Optional optimization; Safari does not expose it |
| `subgroup-size-control` | 60.02% | Do not use as a requirement |

**Distribution of `maxStorageBufferBindingSize` / `maxBufferSize`:**

| Threshold | Binding | Buffer |
|---|---:|---:|
| ≥128 MiB | 100% | 100% |
| ≥256 MiB | 98% | 100% |
| ≥322 MiB | **95%** | 100% |
| ≥644 MiB | 93% | 99% |
| ≥1.25 GiB | 79% | 87% |
| ≥2 GiB | **16%** | **78%** |

**Conclusion:** 95% of devices can allocate the entire backbone in a single buffer of ≥322 MiB; the 2–5% on ARM Mali stay at the 128 MiB floor and require slabs. The 16% cutoff at 2 GiB of binding is the D3D12 SRV limit, not a hardware limitation.

<a id="dispatch"></a>
### 5.5 Dispatch and readback cost

**Dispatch (figure 2, panel 3; µs per operation):**

| Component | Cost | Range |
|---|---:|---:|
| Pure WebGPU dispatch (Vulkan) | **30.0 µs** | 24–36 µs |
| Pure WebGPU dispatch (Metal) | **51.5 µs** | 32–71 µs |
| Framework/host overhead | **65.0 µs** | 59–71 µs |
| **Total cost per unfused operation** | **95.5 µs** | 95–99 µs |
| Latency of the 8 translation layers (without unification) | **300.0 µs** | 200–400 µs |

**Readback:**

| Operation | Cost | Comparison |
|---|---:|---|
| `mapAsync` + 64 B read | ~2 ms in Chrome (up to ~11 ms in an unoptimized pipeline) | 1 read per decision |
| Full logits tensor | ~4 MiB (`1024×1024×4`) | **65,536×** more data than 64 B (or 4,096× if the basis is 1 MB / 256 B) |
| `DecisionPacket` | **64–256 B** | **> 99.9% reduction** in traffic |
| Pooled.run (reference) | 16 B | Minimum readback for one decision |

**Why micro-readback is architectural, not an optimization:** each `mapAsync` is an asynchronous state transition across the Renderer ↔ GPU IPC. If the engine needs to read 4 MiB per decision, readback dominates latency and the GPU gains disappear. Reading 64 B once at the end is what makes the SLA possible.

<a id="comparativo"></a>
### 5.6 Comparison with 2026 engines

**Figure 3 — evaluation on SOM models (~150M–380M, S=256; lower is better):**

| Engine / runtime | Wasm binary | Shader compilation | Single-pass latency (desktop) | Architecture |
|---|---:|---:|---:|---|
| **Custom SOM engine (Rust + wgpu) — proposed, not measured** | **0.4 MB** (target) | **0.25 s** (target) | **12.4 ms** (Ettin-150M) / **29.5 ms** (d1-omni) — target | 3 ComputePasses (chunked) + 64–256 B micro-readback |
| ruNNtime / custom ops WebGPU | 1.2 MB | 0.40 s | 45.0 ms | Hand-written, tailor-made JS/WGSL kernels |
| Burn (burn-wgpu v0.20 + CubeCL) | 2.5 MB | 1.80 s | 22.0 ms | Rust ML framework with CubeCL JIT |
| Candle (Hugging Face) | — | — | — (CPU Wasm) | No WebGPU backend; 2–5 tok/s on an LLM and 50–100 ms on a small BERT |
| ONNX Runtime Web v1.24 (Transformers.js v4) | 23.5 MB (3–8 MB minimum) | **11.00 s** | 35.0 ms | C++ WebGPU EP + WGSL templates |
| LlamaWeb (llama.cpp WebGPU) | 4.5 MB | 1.50 s | 42.0 ms | C++/GGML compiled to Wasm + WebGPU |
| fusor-ai (AOT Wasm Relaxed-SIMD) | **0.3 MB** | **0.05 s** | 95.0 ms (CPU, 8 threads) | Sealed, graph-free AOT Wasm |

**Where each one wins:**

- **Custom Rust/wgpu:** on paper, a binary ~58× smaller than standard ORT and ~44× faster startup; native support for hybrid blocks (ShortConv + local attention) and in-shader calibration. **Cost:** maintaining the WGSL kernels and the fallback strategy. These multipliers are **targets derived from figure 3**, not measurements of the runtime (which does not exist yet).
- **ORT/Transformers.js:** ~200 ready-made Hugging Face architectures, great for prototyping. **Cost:** 23.5 MB binary, ~11 s cold start, INT8/INT4 quantization bugs under WebGPU.
- **Burn/CubeCL:** shares the same code between native training (CUDA/Metal) and WebGPU; automatic fusion and autotune. **Cost:** it has neither zero-copy `.sombin` streaming nor fused GGUF kernels with calibration; the binary is 6× larger.
- **LlamaWeb:** cuts peak memory by 29–33% with static allocation and wins at token-by-token decode (54–69%). **Cost:** 21–51% slower at **prefill** — exactly the regime SOMs run in.
- **fusor-ai:** graph-free AOT, OPFS+BLAKE3 streaming, block quantization, 8-thread CPU at 95 ms for 2B. **Cost:** it does not implement WebGPU; it is the ideal CPU fallback.
- **ruNNtime/Pooled.run:** per-device specialized WGSL kernels, d1-omni at ~45 ms/question. **Cost:** it is not an open SDK with its own format, vocabulary offload and `choice`/`noul`/`score` calibration.

**Positioning:** SOM WebCore does not need to beat ORT on variety or Burn on training. It needs to win on **time to first decision**, **binary size**, **latency predictability** and **local privacy**. It is not the first typed-decision runtime in the browser: the `crivo-web` package already does this on top of ONNX Runtime Web, and that kind of baseline is what the project measures itself against.

**Baseline measured by third parties [REPORTED].** `crivo-web` (ONNX Runtime Web 1.30.0, Chromium 154, Apple M4, three questions per request; median warm latency):

| Model (Ettin architecture) | Wasm · INT8 | Wasm · FP32 | WebGPU · FP32 | WebGPU session setup, from cache |
|---|---:|---:|---:|---:|
| 17M | 61.4 ms | 57.1 ms | **12.6 ms** | 0.21 s |
| 32M | 187.0 ms | 168.0 ms | **14.6 ms** | 0.30 s |
| 68M | 577.6 ms | 535.0 ms | **33.2 ms** | 0.75 s |
| 150M | 1,466.2 ms | 1,302.0 ms | **68.4 ms** | 1.58 s |
| 400M | 4,406.5 ms | 3,903.4 ms | **192.0 ms** | 4.82 s |
| 1B | 12,442.0 ms | — | **486.8 ms** | 6.31 s |

Two takeaways: the “~11 s cold start” attributed to ONNX Runtime comes from an LLM and does not apply to decision encoders; and the targets in the first row of the comparison above only become results when the `G1` gate in the [roadmap](ROADMAP.md#g1) measures them on the same machine as the baseline.

**What about phones?** There is no measurement at all — the table above is from an Apple M4. The off-the-shelf engine is generic: the runtime alone costs 3.2 MB (CPU) or 4.8 MB (WebGPU) compressed, 14.8 MB and 29.5 MB to compile **[MEASURED in the files published by `onnxruntime-web` 1.31.1]**, and on WebGPU it requires full-precision weights. Since phones are the project's priority, the first step is to measure on real phones ([milestone T](ROADMAP.md#mt)).

<a id="blueprint"></a>
## 6. Implementation blueprint

This section is a **build plan**, not finished code. The Rust/WGSL snippets are blueprints derived from the reports; they show the shape of the structures, the bindings and the kernels, but they do not compile without the rest of the runtime. The real implementation will be built as part of the [roadmap](#roadmap).

<a id="workspace"></a>
### 6.1 Workspace structure

The full structure, with each directory's responsibility, the dependency rules and the roadmap activity that creates each path, is in **[docs/STRUCTURE.md](docs/STRUCTURE.md)**. In short:

```text
som-webcore/
├── crates/          som-contract · som-format · som-tokenizer · som-ref (CPU oracle)
│                    som-core (wgpu engine) · som-device (device analysis)
│                    som-convert · som-cli · som-web (wasm bindings)
├── shaders/         pure WGSL kernels, reusable by any orchestrator
├── packages/        TypeScript SDK (core, react)
├── models/          model catalog and schema
├── tools/           reference oracle, synthetic test model and converter (Python, offline)
├── tests/           fixtures, parity, end-to-end
├── conformance/     public, engine-neutral vectors
├── bench/           harness, ONNX Runtime Web baseline, results
├── examples/        decision demo and minimal integrations
├── docs/            methodology, structure, adr/, rfcs/, spec/, standards/, reports/
├── research/        raw research sources and ERRATA.md
└── scripts/         check-docs.py · roadmap.py
```

No directory is created empty: each one is created by the activity that fills it.

**Minimal core dependencies:** `wgpu` (`webgpu` feature only in the browser), `bytemuck` (`Pod`/`Zeroable`), `wasm-bindgen`/`web-sys` (on the Wasm target), `thiserror` (errors), `blake3` (chunk verification) and `serde`/`serde_json` only in the offline converter. **No** `onnx` and no ML framework in the browser bundle. The tokenizer is the acknowledged exception: the PoC uses the reference implementation to guarantee identical IDs, and replaces it only with a lean version that has 100% parity.

<a id="perfis"></a>
### 6.2 Two runtime profiles

`SomEngine::init` inspects `adapter.features()` and `adapter.limits()` and picks a profile:

| Dimension | `RuntimeProfile::BrowserConstrained` | `RuntimeProfile::NativeUnconstrained` |
|---|---|---|
| Target | `wasm32-unknown-unknown` + WebGPU | native wgpu: Vulkan, Metal, D3D12 |
| Memory | 2–3 slabs of 128 MiB + dynamic offsets | 1 monolithic slab (or bindless array) |
| Upload | OPFS → `queue.writeBuffer` / `mappedAtCreation` | `mmap` + `wgpu-hal` (`newBufferWithBytesNoCopy`, `VK_EXT_external_memory_host`) |
| Readback | ring of 4 staging buffers of 1,056 B | `MAPPABLE_PRIMARY_BUFFERS` on UMA; `device.poll(Maintain::Wait)` |
| Metadata | 256 B `LayerMetaUniform` per layer | `Features::PUSH_CONSTANTS` (128 B) |
| Bind | 1 bind group per slab + dynamic offset | `BUFFER_BINDING_ARRAY` / `binding_array<storage, 28>` |
| Tensor cores | No (standard WGSL) | `SPIRV_SHADER_PASSTHROUGH` / MSL `simdgroup_matrix` |
| Subgroups | Optional, with a runtime probe | Optional; `enable subgroups;` removed in Naga |
| F16 | `shader-f16` if available; f32 fallback | native f16 |
| `createBuffer` at runtime | Forbidden | Forbidden (preallocated pool) |

The selection is not just “browser vs. native” via `cfg!`: a native binary can run on top of a restricted layer, and a Wasm binary can receive an adapter that exposes features. The profile is decided by **capabilities**, not by platform.

<a id="sombin"></a>
### 6.3 The `.sombin` binary format

**Goal:** zero-parse, aligned to 256 B, no Protobuf/JSON at runtime, no 2 GB limit, with architecture and calibration metadata in the header.

#### 256-byte header

```rust
use bytemuck::{Pod, Zeroable};

/// Zero-parse header of exactly 256 bytes at offset 0x0000 of the .sombin.
#[repr(C, align(256))]
#[derive(Clone, Copy, Debug, Pod, Zeroable)]
pub struct SomBinHeader {
    pub magic: [u8; 8],                 // "SOMBIN01"
    pub version: u32,                   // 1
    pub arch_type: u32,                 // 1 = ModernBERT, 2 = LFM2.5
    pub quant_type: u32,                // 0 = FP16, 1 = Q8_0, 2 = Q4_0 repack, 3 = Q4_K (source; not executable)
    pub num_layers: u32,                // 28, 22 or 16
    pub hidden_size: u32,               // 1024, 768
    pub intermediate_size: u32,         // 2624, 1152, 4608
    pub num_heads: u32,                 // 16 or 12
    pub num_kv_heads: u32,              // 16 (MHA) or 8 (GQA)
    pub head_dim: u32,                  // 64
    pub vocab_size: u32,                // 50368, 65536, 256000
    pub max_seq_len: u32,               // 8192, 7999 (Ettin) or 16384
    pub local_attn_window: u32,         // 128 (±64 inclusive = 129)
    pub global_attn_every_n: u32,       // 3 (0,3,6... are global)
    pub global_rope_theta: f32,         // 160000.0
    pub local_rope_theta: f32,          // from config: 10000.0 (ModernBERT) or 160000.0 (Ettin, mmBERT)
    pub norm_eps: f32,                  // 1e-5

    // Embedded calibration parameters (Von 1.3 / Laya / d1-omni)
    pub independent_options: u32,       // 1 = isolate options + reset position_ids
    pub calib_bias: f32,                // 2.0151
    pub calib_w_entropy: f32,           // -3.2369
    pub calib_w_log_tokens: f32,        // 11.4916
    pub calib_w_n_options: f32,         // -3.5574
    pub calib_t_min: f32,               // 0.3
    pub calib_t_max: f32,               // 12.0
    pub noul_band_mode: u32,            // 1 = band, 0 = raw posterior

    // Section A — embeddings (outside VRAM; the Worker extracts the S active rows)
    pub embedding_file_offset: u64,     // offset of Section A in the file
    pub embedding_byte_size: u64,       // table size in bytes: vocab × row_stride
    pub embedding_quant_type: u32,      // 0 = F16, 1 = Q8_0
    pub embedding_row_stride: u32,      // bytes per row (H × bytes/param)

    // Slab geometry: ALL offsets/sizes are multiples of 256 B
    pub static_slab_offset: u64,        // Section B: embed_norm + final_norm + option_marker (NO embeddings)
    pub static_slab_size: u64,
    pub layer_stride_bytes: u64,        // exact bytes of 1 Transformer layer
    pub num_weight_slabs: u32,          // 1 (native), 2 (Q4_0), 3 (Q8_0)
    pub layers_per_slab: [u32; 4],      // e.g. [14, 14, 0, 0]
    pub _pad0: u32,                     // explicit: aligns the following u64s to 8 bytes
    pub slab_file_offsets: [u64; 4],    // offset of each slab in the file
    pub slab_byte_sizes: [u64; 4],      // each slab <= 128 MiB in Profile 1
    pub reserved: [u8; 16],             // padding up to a full 256 bytes
}
```

> **Why `#[repr(C, align(256))]`?** The header is read with a single `copy` and interpreted by `bytemuck`; the 256 B alignment guarantees that offset 0 of the file is already valid for `GPUBuffer` and for native `mmap`. The `reserved` field brings the struct to exactly 256 bytes (8 + 64 + 32 + 24 + 24 + 4 + 16 + 4 + 32 + 32 + 16 = 256). **2026-11-21 correction:** the previous version's fields added up to 256 bytes, but it took 264 in `repr(C)` — there were 4 bytes of implicit padding before `slab_file_offsets` and 4 at the end — which also rules out `Pod`; the explicit `_pad0` fixes this ([errata E-30](research/ERRATA.md)). This layout is a **draft**: the calibration fields are specific to Von, and the v1 format will be defined by an RFC, with each model's metadata in a manifest (roadmap activity `A-06`). The 24 bytes of embedding fields are what make it possible to keep the table **outside** the static slab.

#### Slab and layer layout

Inside each layer slab, each layer occupies exactly `layer_stride_bytes` (a multiple of 256), with sub-tensors at compile-time offsets:

| Offset | Tensor | Shape / format | Note |
|---|---|---|---|
| `0` | `attn_norm.weight` | `H × f32` | In layer 0, filled with `1.0` (norm omitted) |
| `A` | `attn.Wqkv.weight` | `[3H, H]` quantized | Q, K, V concatenated |
| `B` | `attn.Wo.weight` | `[H, H]` quantized | Output projection |
| `C` | `mlp_norm.weight` | `H × f32` | RMSNorm/LayerNorm |
| `D` | `mlp.Wi.weight` | `[2I, H]` quantized | **Interleaved** `(val, gate)` rows |
| `E` | `mlp.Wo.weight` | `[H, I]` quantized | Down projection |

**Slabs:**

| Slab | Contents | Example (Von Q4_K) | Example (Von Q8_0) |
|---|---|---:|---:|
| `static` | `embed_norm`, `final_norm`, `option_marker` head — **no `tok_embeddings`** | ~28.2 MB | n/a |
| `0` | layers 0..13 | ~92.05 MB | ~115 MB (0..9) |
| `1` | layers 14..27 | ~92.05 MB | ~115 MB (10..19) |
| `2` | — | — | ~115 MB (20..27) |

> **Section A (embeddings):** stays in the file/OPFS, **outside the VRAM slabs**. The header's `embedding_file_offset` and `embedding_byte_size` say where it starts and how much space it takes; the Worker reads the `S` active rows, converts them to f16 and sends them to `embed_active` (G0:B3). The static slab contains only `embed_norm`, `final_norm` and the head. That is what lets Laya fit in 127.1 MiB: the 196.61M embedding parameters **never** enter the GPU.

#### Quantization layouts (explicit decision)

| Format | Block | Bytes/block | Layout | Runtime use |
|---|---:|---:|---|---|
| **Q8_0** | 32 weights | **34 B** | `d: f16` + `qs: [i8; 32]` | **Default** for the Laya kernels; calibration nearly intact |
| **Q4_0 repacked** | 32 weights | **18 B** | `d: f16` + `qs: [u8; 16]` (contiguous nibbles; lo/hi order documented in the converter) | **Low-VRAM mode** for d1/Von; 4.5 bpw |
| **Q4_K** | 256 weights | **144 B** | `d: f16` + `dmin: f16` + `scales: [u8; 12]` (packed 6-bit) + `qs: [u8; 128]` | **Source/read format**; the converter repacks it to Q4_0. The runtime **does not execute Q4_K** on the fly |

> **Q4_K is not an execution format in the browser.** The header accepts `quant_type=3` to identify a Q4_K source file, but the loader rejects that type and the converter produces Q4_0/Q8_0. This avoids the cost of unpacking 6-bit scales in a compute-bound regime and keeps the kernel simple. To extract Q4_K nibbles (when the converter reads the source), use `(w & 0x0F0F0F0F)` and `((w >> 4u) & 0x0F0F0F0F)` before any `dot4I8Packed`; the result is **not** executed directly.

**Converter (`som-convert`):**

1. reads `model.safetensors` (or `pytorch_model.bin`), `option_marker.pt`/head and `marker_calibration.json`;
2. maps tensor names to the `.sombin` layout;
3. fuses `Wqkv` into a single tensor, interleaves `Wi` `(val, gate)`;
4. quantizes to Q8_0 (block of 32: `d: f16` + `qs: [i8; 32]` = 34 B) or repacked Q4_0 (nibbles in contiguous `u32`s + f16 scales);
5. computes `layer_stride_bytes` with 256 B padding;
6. writes the header, **Section A (embeddings)**, the static slab and the layer slabs;
7. computes the BLAKE3 hash of the whole file and writes a `.blake3` sidecar (or embeds it in the manifest).

**Golden rules of the format:**

- No offset may be computed at runtime from JSON; the header is the source of truth.
- Every tensor starts at a multiple of 256 B; `layer_stride_bytes` is one too.
- The file is immutable; updates use a new `version`/name and OPFS swaps it atomically.
- The header includes the calibration; a `.sombin` without valid `calib_*` is rejected for `choice`/`noul`.

<a id="bindgroups"></a>
### 6.4 Bind groups, pipelines and memory layout

The engine creates **exactly 3 bind group layouts**, staying within the limit of 8 storage buffers per stage:

| Group | Name / purpose | Binding | Type | Dynamic offset | Contents |
|---|---|---|---:|---:|---|
| `@group(0)` | **Static model & request** (bound once) | 0 | `Uniform` (64 B) | no | `GlobalUniforms`: `seq_len`, `state_len`, `num_options`, `noul_band_mode`, calibration coefficients |
| | | 1 | `Storage { read_only: true }` | no | Static slab 0: `embed_norm`, `final_norm`, head weights — **no `tok_embeddings`** |
| | | 2 | `Storage { read_only: true }` | no | `input_tokens: array<u32>`, `token_meta: array<vec2<u32>>`, `mask_indices: array<u32,256>` |
| | | 3 | `Storage { read_only: true }` | no | `embed_active: array<f16> ([S,H])` — micro-tensor extracted from Section A by the Worker |
| `@group(1)` | **Layer weight window** (updated per layer) | 0 | `Storage { read_only: true }` | **yes** | Window of `layer_stride_bytes` over the current slab (`attn_norm`, `Wqkv`, `Wo`, `mlp_norm`, `Wi`, `Wo`) |
| | | 1 | `Uniform` (256 B stride) | yes | `LayerMetaUniform`: `layer_idx`, `is_global_layer`, `rope_theta` (28 aligned entries) — Profile 1 only |
| `@group(2)` | **Activation ping-pong & readout** | 0 | `Storage { read_write }` | no | `act_buf_a: array<f32> ([N,H])` |
| | | 1 | `Storage { read_write }` | no | `act_buf_b: array<f32> ([N,H])` |
| | | 2 | `Storage { read_write }` | no | `qkv_workspace: array<f16> ([N,3H])` |
| | | 3 | `Storage { read_write }` | no | `decision_out: DecisionPacket` (capacity 1,056 B; regular packet of 64 B) |

**Pipeline creation.** There are 6 compute pipelines, compiled with `device.createComputePipelineAsync()` and `PipelineCompilationOptions::constants` to specialize `HIDDEN_SIZE`, `NORM_EPS`, `HEAD_DIM`, `BLOCK_M/BLOCK_N` per model. This avoids 20–40 distinct shaders and keeps the cold start below ~250 ms.

**Startup autotune.** The `workgroup_size` and the sub-tile (4×4 vs. 2×4) are not universal: they vary with the GPU, warp occupancy and register budget. On first startup (or after `device.lost`), measure 2–3 variants in a GEMM microbenchmark (e.g. 512×512×512) and cache the choice per `adapter.info` + driver + `shader-f16`. CubeCL/Pooled.run do this; the cost is ~50–200 ms once, and the gain can be 20–40% on the hot path. Do not autotune on every decision.

**Workgroup limit.** WebGPU limits `maxComputeWorkgroupsPerDimension` to 65,535. For large grids (e.g. `3H/64` with H=1024 → 48; `N/64` with N=1,024 → 16, or N=8,192 → 128 in the stress profile), the `compute_2d_workgroups()` helper splits the dispatch into 2D coordinates and the shader checks `batch_idx` — a pattern taken from `ggml-webgpu` (PR #19965).

<a id="seis-shaders"></a>
### 6.5 The six WGSL shaders

| File | `@workgroup_size` | Dispatch grid | Reads | Writes |
|---|---|---|---|---|
| `01_embed_norm_pack.wgsl` | `(256,1,1)` | `(seq_len,1,1)` | `G0:B0` globals, `G0:B1` `embed_norm`, `G0:B2` `input_tokens`, `G0:B3` `embed_active` | `G2:B0` normalized `act_buf_a` |
| `02_qkv_rope_quant.wgsl` | `(16,16,1)` | `((N+63)/64, 3H/64, 1)` | `G0:B0`, `G0:B2` `token_meta`, `G1:B0` `attn_norm`/`Wqkv`, `G1:B1` `layer_meta`, `G2:B0` | `G2:B2` `qkv_workspace` (f16) with rotated Q/K |
| `03_flash_attn_block_diag.wgsl` | `(16,4,1)` | `((N+15)/16, num_heads, 1)` | `G0:B0`, `G0:B2`, `G1:B1` `is_global_layer`, `G2:B2` | `G2:B1` `act_buf_b` (attention output) |
| `04_wo_res_mlpnorm.wgsl` | `(256,1,1)` | `(seq_len,1,1)` | `G0:B0`, `G1:B0` `attn.Wo`/`mlp_norm`, `G2:B0`, `G2:B1` | `G2:B0` residual `h`, `G2:B1` `mlp_norm(h)` |
| `05_fused_geglu_ffn.wgsl` | `(256,1,1)` | `(seq_len,1,1)` | `G0:B0`, `G1:B0` interleaved `mlp.Wi`/`mlp.Wo`, `G2:B1`, `G2:B0` | `G2:B0` `h + Wo(GeGLU(Wi(mlp_norm(h))))` |
| `06_calibrate_readout.wgsl` | `(256,1,1)` | `(1,1,1)` | `G0:B0` calibration, `G0:B1` `final_norm`/head, `G0:B2` `mask_indices`, `G2:B0` | `G2:B3` `DecisionPacket` |

#### Shader 1 — embedding + norm

```wgsl
enable f16;
enable subgroups;

override HIDDEN_SIZE: u32 = 1024u;
override NORM_EPS: f32 = 1e-5;

struct GlobalUniforms {
    seq_len: u32, state_len: u32, num_options: u32, noul_band_mode: u32,
    calib_bias: f32, calib_w_h: f32, calib_w_len: f32, calib_w_k: f32,
};

@group(0) @binding(0) var<uniform> globals: GlobalUniforms;
@group(0) @binding(1) var<storage, read> static_weights: array<u32>;
@group(0) @binding(2) var<storage, read> req_inputs: array<u32>;
@group(0) @binding(3) var<storage, read> embed_active: array<f16>;
@group(2) @binding(0) var<storage, read_write> act_buf_a: array<f32>;

var<workgroup> smem_sum: array<vec2<f32>, 8>;

@compute @workgroup_size(256, 1, 1)
fn main(
    @builtin(workgroup_id) wg_id: vec3<u32>,
    @builtin(local_invocation_id) lid: vec3<u32>,
    @builtin(subgroup_invocation_id) sg_lane: u32,
    @builtin(subgroup_size) sg_size: u32
) {
    let token_pos = wg_id.x;
    if (token_pos >= globals.seq_len) { return; }

    let tid = lid.x;
    let sg_id = tid / sg_size;
    let num_sgs = 256u / sg_size;

    // The Worker has already extracted the S active rows from Section A (OPFS) and uploaded
    // this [S,H] micro-tensor in f16. There are no tok_embeddings in VRAM.
    let base_idx = token_pos * HIDDEN_SIZE + tid * 4u;
    let local_vals = vec4<f32>(
        f32(embed_active[base_idx + 0u]),
        f32(embed_active[base_idx + 1u]),
        f32(embed_active[base_idx + 2u]),
        f32(embed_active[base_idx + 3u])
    );

    // In-lane reduction -> scalar f32 subgroupAdd (avoids the vector f16 bug on RDNA1)
    let thread_sum = local_vals.x + local_vals.y + local_vals.z + local_vals.w;
    let thread_sq  = dot(local_vals, local_vals);
    let sg_sum = subgroupAdd(thread_sum);
    let sg_sq  = subgroupAdd(thread_sq);

    if (sg_lane == 0u) { smem_sum[sg_id] = vec2<f32>(sg_sum, sg_sq); }
    workgroupBarrier();

    var total = vec2<f32>(0.0, 0.0);
    if (tid < num_sgs) { total = smem_sum[tid]; }
    total.x = subgroupAdd(total.x);
    total.y = subgroupAdd(total.y);
    if (tid == 0u) { smem_sum[0] = total; }
    workgroupBarrier();

    let stats = workgroupUniformLoad(&smem_sum[0]);
    let inv_h = 1.0 / f32(HIDDEN_SIZE);
    let mean = stats.x * inv_h;
    let inv_std = inverseSqrt(max(stats.y * inv_h - mean * mean, 0.0) + NORM_EPS);

    // embed_norm is the FIRST tensor of the static slab (offset 0), in f32.
    // No more hardcoded 50368 * HIDDEN_SIZE/2 from the embedding table.
    let norm_w_base = tid * 4u;
    let w = vec4<f32>(
        bitcast<f32>(static_weights[norm_w_base + 0u]),
        bitcast<f32>(static_weights[norm_w_base + 1u]),
        bitcast<f32>(static_weights[norm_w_base + 2u]),
        bitcast<f32>(static_weights[norm_w_base + 3u])
    );
    let out_vals = (local_vals - vec4<f32>(mean)) * inv_std * w;

    let out_base = token_pos * HIDDEN_SIZE + tid * 4u;
    act_buf_a[out_base + 0u] = out_vals.x;
    act_buf_a[out_base + 1u] = out_vals.y;
    act_buf_a[out_base + 2u] = out_vals.z;
    act_buf_a[out_base + 3u] = out_vals.w;
}
```

> The blueprint above assumes `HIDDEN_SIZE` divisible by 1,024 and 256 threads; in the real implementation, the number of values per thread is `HIDDEN_SIZE / 256` and the gather uses `vec4`/`f16` depending on the quantization. `embed_active` is the only path to the embeddings: if the Worker fails to extract the rows, the shader has nowhere to read them from — and that is what guarantees that Laya's 256k table never enters VRAM.

#### Shader 2 — QKV + RoPE + quantization

```wgsl
requires packed_4x8_integer_dot_product;
enable f16;
enable subgroups;

override HIDDEN_SIZE: u32 = 1024u;
override HEAD_DIM: u32 = 64u;
override WQKV_OFFSET_U32: u32 = 1024u;

struct LayerMeta {
    layer_idx: u32, is_global_layer: u32, rope_theta: f32, pad: u32,
};

@group(0) @binding(0) var<uniform> globals: GlobalUniforms;
@group(0) @binding(2) var<storage, read> req_inputs: array<u32>;
@group(1) @binding(0) var<storage, read> layer_weights: array<u32>;
@group(1) @binding(1) var<uniform> layer_meta: LayerMeta;
@group(2) @binding(0) var<storage, read_write> act_buf_a: array<f32>;
@group(2) @binding(2) var<storage, read_write> qkv_workspace: array<f16>;

fn dot_block_q8_0(act_packed: array<u32, 8>, act_scale: f32, w_base_u32: u32, w_scale: f32) -> f32 {
    var acc_i32: i32 = 0;
    for (var k: u32 = 0u; k < 8u; k = k + 1u) {
        acc_i32 += dot4I8Packed(act_packed[k], layer_weights[w_base_u32 + k]);
    }
    return f32(acc_i32) * act_scale * w_scale;
}

fn apply_rope_pair(val_a: f32, val_b: f32, head_dim_idx: u32, effective_pos: u32, theta: f32)
    -> vec2<f32> {
    let freq_exp = -f32(2u * head_dim_idx) / f32(HEAD_DIM);
    let inv_freq = pow(theta, freq_exp);
    let angle = f32(effective_pos) * inv_freq;
    let c = cos(angle);
    let s = sin(angle);
    return vec2<f32>(val_a * c - val_b * s, val_b * c + val_a * s);
}

@compute @workgroup_size(16, 16, 1)
fn main(@builtin(workgroup_id) wg_id: vec3<u32>,
        @builtin(local_invocation_id) lid: vec3<u32>) {
    // 64x64 GEMM tile (tokens x QKV channels) with dot_block_q8_0.
    // Epilogue: applies apply_rope_pair using effective_pos from token_meta.
    // effective_pos = req_inputs[globals.seq_len + token_row * 2u + 1u]
}
```

#### Shader 3 — block-diagonal FlashAttention-2

```wgsl
enable f16;
enable subgroups;

override HIDDEN_SIZE: u32 = 1024u;
override NUM_HEADS: u32 = 16u;
override HEAD_DIM: u32 = 64u;
override BLOCK_M: u32 = 16u;
override BLOCK_N: u32 = 16u;

@group(0) @binding(0) var<uniform> globals: GlobalUniforms;
@group(0) @binding(2) var<storage, read> req_inputs: array<u32>;
@group(1) @binding(1) var<uniform> layer_meta: LayerMeta;
@group(2) @binding(1) var<storage, read_write> act_buf_b: array<f32>;
@group(2) @binding(2) var<storage, read_write> qkv_workspace: array<f16>;

var<workgroup> smem_k: array<f16, 1024>;
var<workgroup> smem_v: array<f16, 1024>;
var<workgroup> smem_meta: array<vec2<u32>, 16>;

@compute @workgroup_size(16, 4, 1)
fn main(@builtin(workgroup_id) wg_id: vec3<u32>,
        @builtin(local_invocation_id) lid: vec3<u32>) {
    let q_row = wg_id.x * BLOCK_M + lid.x;
    let head_idx = wg_id.y;
    let valid_q = q_row < globals.seq_len;

    let meta_base = globals.seq_len;
    var q_opt_id: u32 = 0u;
    var q_pos_id: u32 = 0u;
    if (valid_q) {
        q_opt_id = req_inputs[meta_base + q_row * 2u + 0u];
        q_pos_id = req_inputs[meta_base + q_row * 2u + 1u];
    }

    var m_i: f32 = -3.402823e+38;
    var l_i: f32 = 0.0;
    var acc_o: array<f32, 16>;
    for (var d: u32 = 0u; d < 16u; d = d + 1u) { acc_o[d] = 0.0; }

    let num_kv_tiles = (globals.seq_len + BLOCK_N - 1u) / BLOCK_N;
    for (var tile_j: u32 = 0u; tile_j < num_kv_tiles; tile_j = tile_j + 1u) {
        let kv_start = tile_j * BLOCK_N;
        if (lid.y == 0u) {
            let kv_idx = kv_start + lid.x;
            if (kv_idx < globals.seq_len) {
                smem_meta[lid.x] = vec2<u32>(
                    req_inputs[meta_base + kv_idx * 2u + 0u],
                    req_inputs[meta_base + kv_idx * 2u + 1u]
                );
            } else {
                smem_meta[lid.x] = vec2<u32>(0xFFFFFFFFu, 0xFFFFFFFFu);
            }
        }
        workgroupBarrier();

        for (var j: u32 = 0u; j < BLOCK_N; j = j + 1u) {
            let kv_col = kv_start + j;
            if (kv_col < globals.seq_len && valid_q) {
                let k_meta = smem_meta[j];
                let diag_ok = (k_meta.x == 0u && q_opt_id == 0u) ||
                              (q_opt_id > 0u && (k_meta.x == 0u || k_meta.x == q_opt_id));
                let dist = select(k_meta.y - q_pos_id, q_pos_id - k_meta.y, q_pos_id >= k_meta.y);
                let win_ok = (layer_meta.is_global_layer == 1u) || (dist <= 64u);

                if (diag_ok && win_ok) {
                    // online softmax in f32 over smem_k/smem_v
                }
            }
        }
        workgroupBarrier();
    }
}
```

#### Shaders 4 and 5 — post-attention fusion and GeGLU FFN

```wgsl
requires packed_4x8_integer_dot_product;
enable subgroups;

fn fast_gelu(x: f32) -> f32 {
    let c = 0.7978845608; // sqrt(2.0 / pi)
    return 0.5 * x * (1.0 + tanh(c * (x + 0.044715 * x * x * x)));
}

// 04_wo_res_mlpnorm.wgsl:
// 1. proj_o = dot4I8Packed(act_buf_b, Wo)
// 2. h = act_buf_a + proj_o; writes h to act_buf_a
// 3. mean/var of h via subgroupAdd; writes mlp_norm(h) to act_buf_b

// 05_fused_geglu_ffn.wgsl:
// 1. For each channel k (0..I-1), v = dot(act_buf_b, Wi_val[k]),
//    g = dot(act_buf_b, Wi_gate[k]) — Wi interleaved in the .sombin
// 2. geglu_k = fast_gelu(v) * g, in registers/var<workgroup>
// 3. multiplies by Wo and adds in place into act_buf_a
```

#### Shader 6 — calibration and `DecisionPacket`

```wgsl
enable subgroups;

override HIDDEN_SIZE: u32 = 1024u;
override NORM_EPS: f32 = 1e-5;

struct DecisionPacket {
    winning_option: u32,          // 0x00
    num_options: u32,             // 0x04
    confidence: f32,              // 0x08
    calibrated_temperature: f32,  // 0x0C
    noul_probability: f32,        // 0x10
    expected_score: f32,          // 0x14
    normalized_entropy: f32,      // 0x18
    top1_prob: f32,               // 0x1C
    top8_probs: array<f32, 8>,    // 0x20..0x40 (completes the 64 bytes)
};

@group(0) @binding(0) var<uniform> globals: GlobalUniforms;
@group(0) @binding(1) var<storage, read> static_weights: array<u32>;
@group(0) @binding(2) var<storage, read> req_inputs: array<u32>;
@group(2) @binding(0) var<storage, read_write> act_buf_a: array<f32>;
@group(2) @binding(3) var<storage, read_write> decision_out: DecisionPacket;

var<workgroup> smem_logits: array<f32, 256>;
var<workgroup> smem_probs_raw: array<f32, 256>;

@compute @workgroup_size(256, 1, 1)
fn main(@builtin(local_invocation_id) lid: vec3<u32>) {
    let tid = lid.x;
    let K = globals.num_options;
    let mask_table_offset = globals.seq_len * 3u;

    // 1. Gather the K [MASK] tokens + final_norm + OptionMarkerScorer
    for (var m: u32 = 0u; m < K; m = m + 1u) {
        let mask_tok_pos = req_inputs[mask_table_offset + m];
        // 256 threads cooperate to normalize 1024 dimensions and project through the head
        // (Linear -> GELU -> Linear -> scalar z_m)
    }
    workgroupBarrier();

    // 2. Thread 0: LogSumExp, entropy, temperature, softmax, primitives
    if (tid == 0u) {
        var max_z: f32 = -3.402823e+38;
        for (var m: u32 = 0u; m < K; m = m + 1u) { max_z = max(max_z, smem_logits[m]); }

        var sum_exp_raw: f32 = 0.0;
        for (var m: u32 = 0u; m < K; m = m + 1u) {
            let e = exp(smem_logits[m] - max_z);
            smem_probs_raw[m] = e;
            sum_exp_raw += e;
        }

        var entropy: f32 = 0.0;
        for (var m: u32 = 0u; m < K; m = m + 1u) {
            let p_raw = smem_probs_raw[m] / sum_exp_raw;
            smem_probs_raw[m] = p_raw;
            entropy -= p_raw * log(max(p_raw, 1e-12));
        }
        let h_norm = select(0.0, entropy / log(f32(K)), K > 1u);

        let log10_state = log(max(f32(globals.state_len), 1.0)) / 2.302585093;
        let t_raw = globals.calib_bias
                  + globals.calib_w_h * h_norm
                  + globals.calib_w_len * (log10_state * 0.25)
                  + globals.calib_w_k * (f32(K) * 0.125);
        let temp = clamp(t_raw, 0.3, 12.0);

        var sum_exp_cal: f32 = 0.0;
        for (var m: u32 = 0u; m < K; m = m + 1u) {
            let e_cal = exp((smem_logits[m] - max_z) / temp);
            smem_logits[m] = e_cal;
            sum_exp_cal += e_cal;
        }

        var best_idx: u32 = 0u;
        var p1: f32 = -1.0;
        var p2: f32 = -1.0;
        var exp_score: f32 = 0.0;

        for (var m: u32 = 0u; m < K; m = m + 1u) {
            let p_cal = smem_logits[m] / sum_exp_cal;
            if (m < 8u) { decision_out.top8_probs[m] = p_cal; }
            exp_score += f32(m) * p_cal;
            if (p_cal > p1) {
                p2 = p1; p1 = p_cal; best_idx = m;
            } else if (p_cal > p2) {
                p2 = p_cal;
            }
        }

        let p_yes = select(0.0, decision_out.top8_probs[0], K >= 1u);
        var noul_out = p_yes;
        if (globals.noul_band_mode == 1u) {
            noul_out = select(
                0.2 - 0.1 * (0.5 - p_yes),
                0.8 + 0.1 * (p_yes - 0.5),
                p_yes >= 0.5
            );
        }

        decision_out.winning_option = best_idx;
        decision_out.num_options = K;
        decision_out.confidence = max(p1 - max(p2, 0.0), 0.0);
        decision_out.calibrated_temperature = temp;
        decision_out.noul_probability = noul_out;
        decision_out.expected_score = exp_score;
        decision_out.normalized_entropy = h_norm;
        decision_out.top1_prob = p1;
    }
}
```

> **Caution:** the `noul_out` above uses `top8_probs[0]` as `p_yes` only when `K >= 1`; in the real implementation, `Noul` has its own pair of logits (positive/negative framing) and does not reuse the `argmax` of `Choice`. The snippet preserves the **shape** of the band equation, not the final semantics.

<a id="agendador"></a>
### 6.6 Scheduler, chunked submit and readback ring

**Skeleton of the full pass (Rust):**

```rust
pub fn encode_full_som_forward(
    &self,
    encoder: &mut wgpu::CommandEncoder,
    seq_len: u32,
    state_len: u32,
    num_options: u32,
) {
    let mut cpass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
        label: Some("SOM_Single_Pass_Full_Forward"),
        timestamp_writes: None,
    });

    // BindGroup 0 (static): embed_norm, head weights, calibration
    // (the active embeddings arrive through G0:B3, from Section A/OPFS)
    cpass.set_bind_group(0, &self.static_bind_group, &[]);

    // 1. Embedding + embed_norm + Position ID reset -> act_buf_a
    cpass.set_pipeline(&self.pipe_embed_norm);
    cpass.set_bind_group(2, &self.ping_pong_bg_even, &[]);
    cpass.dispatch_workgroups(seq_len, 1, 1);

    // Each 16x16 workgroup covers a tile of 64 tokens.
    let tile_m_groups = (seq_len + 63) / 64;

    // 2. Layer loop, with a chunked submit every 7-8 layers
    for (chunk_idx, chunk) in self.layer_chunks.iter().enumerate() {
        for &layer_idx in chunk {
            let slab_idx = self.layer_to_slab[layer_idx];
            let dynamic_offset = self.layer_to_dynamic_offset[layer_idx];

            cpass.set_bind_group(1, &self.slab_bind_groups[slab_idx], &[dynamic_offset]);
            cpass.set_bind_group(2, &self.ping_pong_bg_even, &[]);

            // 2a. Pre-Attn Norm (omitted in layer 0) + QKV GEMM + RoPE in-place
            cpass.set_pipeline(&self.pipe_qkv_rope[layer_idx]);
            cpass.dispatch_workgroups(tile_m_groups, (3 * self.hidden_size) / 64, 1);

            // 2b. Bidirectional FlashAttention-2 (global or local)
            cpass.set_pipeline(&self.pipe_flash_attn);
            cpass.dispatch_workgroups((seq_len + 15) / 16, self.num_heads, 1);

            // 2c. Wo + residual + mlp_norm
            cpass.set_pipeline(&self.pipe_wo_res_mlpnorm);
            cpass.dispatch_workgroups(seq_len, 1, 1);

            // 2d. Fused GeGLU + Wo + residual
            cpass.set_pipeline(&self.pipe_fused_geglu);
            cpass.dispatch_workgroups(seq_len, 1, 1);
        }

        // Submit boundary: close the pass, submit, reopen
        drop(cpass);
        self.queue.submit(std::iter::once(encoder.finish()));
        encoder = self.device.create_command_encoder(&Default::default());
        cpass = encoder.begin_compute_pass(&Default::default());
        cpass.set_bind_group(0, &self.static_bind_group, &[]);
    }

    // 3. Final norm + [MASK] gather + OptionMarkerScorer + calibration -> 64 B
    cpass.set_pipeline(&self.pipe_calibrate_readout);
    cpass.set_bind_group(2, &self.ping_pong_bg_even, &[]);
    cpass.dispatch_workgroups(1, 1, 1);
}
```

The skeleton above is **conceptual**: in wgpu, you cannot “reopen” the same `CommandEncoder` after `finish()`; the real runtime creates one `CommandEncoder` per chunk, keeps the activation state between them and uses **a single `ComputePass` per chunk** (or one pass per layer, if validation requires it). The intent is to preserve the submit boundary every 7–8 layers.

**Execution flow:**

1. **Pre-flight** (once): picks the adapter, profile, limits, features, model and slab plan.
2. **Upload** (once per model version): OPFS → slabs; BLAKE3; no copy into Wasm.
3. **Request preparation** (per decision): tokenizes, packs without padding, computes `token_meta` and `mask_indices`, writes `input_tokens`.
4. **Dispatch** (per decision): 3 chunks; ~4 dispatches per layer; 6 pipelines.
5. **Readback** (per decision): `copy_buffer_to_buffer` of the `DecisionPacket` into the staging ring; `mapAsync`; `get_mapped_range`; `unmap`.
6. **Resolution** (per decision): builds the JS object, resolves the Promise, recycles the staging buffer.

**Scheduler rules:**

- **Never** create a `GPUBuffer`, `BindGroup` or pipeline during a decision.
- **Never** group all layers into a single submit.
- **Never** wait for the GPU on the DOM thread; the Worker uses `mapAsync` and `postMessage`.
- **Always** cancel stale decisions: if the user has typed again, the previous decision is discarded before the readback (AbortSignal).
- **Always** measure `p50`/`p95` per device and tune the chunk size (7 or 8 layers).

<a id="api"></a>
### 6.7 Proposed JavaScript API

> **2026-11-21 decision: the public API is identical to Chrome's Decisions API.** The full pattern is in [ROADMAP.md](ROADMAP.md#padrao-chamada). The API exists in stable Chrome 157 and in Canary 160, behind the `decisions-api` flag; where it does not exist, the library offers the same surface.

```js
const schema = {
  expectedInputs: [{ type: "text", languages: ["en", "pt"] }],
  questions: [
    { id: "asks_refund", type: "boolean", prompt: "Is the customer asking for a refund?" },
    {
      id: "subject",
      type: "choice",
      prompt: "What is the message mainly about?",
      options: [
        { label: "billing", description: "Charges, invoices or refunds" },
        { label: "delivery", description: "Shipping time or tracking" },
        { label: "other", description: "Anything else" }
      ]
    },
    {
      id: "urgency",
      type: "score",
      prompt: "From 1 (low) to 5 (high), how urgent is it?",
      // RFC-0003: every "score" question needs its explicit levels (2–11); there is no default scale.
      options: [
        { label: "1" }, { label: "2" }, { label: "3" }, { label: "4" }, { label: "5" }
      ]
    }
  ]
};

const status = await DecisionModel.availability(schema);
if (status === "available" || status === "downloadable") {
  const model = await DecisionModel.create(schema);
  const result = await model.decide("I was charged twice and I need this resolved today.");
  // result.subject  -> { id, label, confidence, probabilities }
  // result.urgency  -> { id, label, confidence, probabilities, score }  // score = Σ i·pᵢ, 0 … 4
  model.destroy();
}
```

**Contract:**

- The public surface is that of the Decisions API: `DecisionModel.availability()`, `DecisionModel.create()`, `decide()` and `destroy()`, with `boolean`, `choice` and `score` questions and a result indexed by the question's `id`. The names from the earlier design — `SOM.load`, `som.decide`, `som.eval`, `noul` — are not part of it; `noul` is `boolean`.
- The same application code runs on the native implementation and on the library. When the browser's `DecisionModel` exists, the library does not replace it.
- What is ours alone — the memory band, the download budget, license policy and diagnostics — stays outside that surface, in a separate configuration point, to be defined in RFC-0001.
- No network call happens once the model is cached, and no user data leaves the device.
- The reference is Chrome's implementation: when it and the explainer diverge, the implementation prevails.

<a id="erros"></a>
### 6.8 Errors, recovery and privacy

**Error classes:**

| Error | When it occurs | Strategy |
|---|---|---|
| `UnsupportedEnvironmentError` | No `navigator.gpu`, no WebGPU, Worker unavailable | Wasm/remote fallback or a clear message |
| `UnsupportedFeatureError` | `shader-f16` missing and the model requires it; `subgroups` mandatory | Use the f32 variant; never require subgroups |
| `ModelFormatError` | Invalid magic/version/alignment; mismatched BLAKE3 hash | Reject; download again; never “try anyway” |
| `OutOfMemoryError` | `createBuffer` fails, `device.lost` due to OOM | Reduce slabs/model; free buffers; reload |
| `DeviceLostError` | Driver reset, background tab, D3D12 bug | Recreate the device; reload from OPFS; rerun 1× |
| `TimeoutError` | `timeoutMs`/SLA exceeded | Cancel; degrade to the CPU fallback or answer `"unavailable"` |
| `ThermalPressureError` | Sustained performance drop | Reduce frequency; notify the app |
| `RemoteFallbackError` | Remote endpoint failed | Fall back to local; never mask it |

**Recovering from `device.lost`:**

```ts
device.lost.then(async (info) => {
  // info.reason: 'destroyed' | 'unknown'
  await som.recover();          // recreates device, pipelines, bind groups
  await som.reloadFromOPFS();   // no network
  som.emit('recovered', info);
});
```

> **How it turned out in `A-04`** ([report](docs/reports/recuperacao-de-falhas.md)): the application sees none of this, as in Chrome. A decision that finds the GPU lost reloads the model from OPFS on a new device and is retried once; if the worker's WebGPU died with it, the worker is replaced. A load that runs out of memory, or a page that died while loading (the iPhone kills the tab without warning), makes the session run the same model out of core; with one model ([ADR 0015](docs/adr/0015-sem-modelos-pequenos.md)), where even that does not fit, the answer is `"unavailable"`. A marker in `localStorage`, guarded by a Web Lock and checked against an IndexedDB journal, makes this apply to the next page as well.

**Privacy and security:**

- **No telemetry by default.** The SDK does not send state, question, options, decisions or latencies anywhere.
- **OPFS is same-origin.** One site cannot read another site's OPFS; the model is isolated per origin.
- **BLAKE3 hash** of every chunk and of the whole file; a tampered `.sombin` is rejected.
- **COOP/COEP** are only needed for `SharedArrayBuffer` in the multithreaded Wasm fallback; the WebGPU path does not require them.
- **Prompt injection is data, not instructions.** The state/question may contain malicious text; the model returns a decision, and the **host** decides what to do. The SDK never executes commands, never evaluates code and never follows instructions contained in the input.
- **Licenses:** the user is responsible for complying with the license of any model they convert to `.sombin`.
- **Third-party models:** the presence of a checkpoint in the catalog does not imply endorsement; check the model card and the license.

<a id="riscos"></a>
## 7. Risks, pitfalls, and mitigations

This is the section that separates a blueprint from a wish. Every row comes from a report or from production; when a row is this document's own inference, that is stated explicitly. The “how to validate” column says what to measure before considering the risk mitigated.

| # | Risk | Symptom | Mitigation | How to validate |
|---:|---|---|---|---|
| 1 | **Underestimated compute-bound regime** | Model “fits in VRAM” but misses the SLA; GPU at 100% ALU | Q8_0/Q4_0 instead of Q4_K; kernel fusion; 4×4/2×4 tiling; measure FLOPs before choosing the model | `timestamp-query` profiling; FLOP count vs. time; roofline per device |
| 2 | **Monolithic `queue.submit()`** | `device.lost` on Metal; black screen on Windows; 166 ms frame | 3 submits, one every 7–8 layers; one pass per chunk; never 150–250 dispatches in one submit | 1 h stress test on Safari/iOS and Chrome/D3D12; monitor `device.lost` and frame p99 |
| 3 | **D3D12/NVIDIA Lovelace bug** | `DXGI_ERROR_DEVICE_HUNG`; driver reset; WebGPU disabled in the tab | Avoid >1,652 int32 per thread in dynamic arrays; named scalar accumulators; submit boundary after a heavy kernel | Reproduce `LostBeard/webgpu-device-hung-test` on RTX 4050/4070; run 100 iterations |
| 4 | **Compositor starvation** | Scroll jank/freezes; high INP; 166.60 ms frame | Chunked submit; `requestIdleCallback`; do not run in a continuous loop; debounce | PerformanceObserver for `long-animation-frame`; worst frame during a decision |
| 5 | **Wasm memory duplication** | OOM/Jetsam on iOS; RSS doubles | Streaming OPFS → GPU; Wasm holds only handles; linear heap < 16 MiB | `performance.memory` (Chrome); Instruments/Allocations on iOS; peak RSS |
| 6 | **`maxStorageBufferBindingSize` 128 MiB** | `createBindGroup` fails on ARM Mali; model “does not load” | Negotiate `requiredLimits`; fallback to 2–3 slabs with dynamic offsets | Device matrix; force a 128 MiB limit and run the suite |
| 7 | **2 GiB SRV limit on D3D12** | A >2 GiB binding fails on NVIDIA/AMD | Keep slabs < 2 GiB; 16% of devices do not support it; do not promise a single buffer | `adapter.limits` on Windows/NVIDIA and AMD; test 2 GiB |
| 8 | **f16 accumulation** | Corrupted probabilities; ranking flips | f16 for storage only; f32 accumulators in GEMM, RMSNorm, and softmax | Compare against the PyTorch f32 reference; ECE and top-1 |
| 9 | **On-the-fly Q4_K** | Prefill 21–51% slower; ALU saturated | Pure Q8_0 on Laya; repacked Q4_0 on d1; preserve calibration | A/B benchmark of Q4_K vs. Q8_0 vs. Q4_0 on the same device |
| 10 | **Partial `vec4` writes to `var<workgroup>` on Metal** | Corrupted data on Apple; neighbors overwritten | Write the full `vec4`; or use scalar arrays | Correctness test on M1/M2/M3; compare WGSL vs. CPU |
| 11 | **Mismatched access mode** | No validation error, silently wrong results | Identical host layout and `var<storage, read>`; contract test | Smoke test that compares 1 layer against the reference |
| 12 | **`enable subgroups;` between Naga and Dawn** | Shader rejected by native wgpu; works in the browser | Remove/keep the line via `cfg!(target_arch = "wasm32")`; optional subgroups | Compile the same shader on all 3 backends |
| 13 | **AMD RDNA1 `subgroupMax(vec4<f16>)` bug** | 29% dequantization error; half of the scales corrupted | Reduce in-lane to an f32 scalar before `subgroupMax`; never pass `vec4<f16>` | Test on RDNA1/Navi 10/D3D12; compare scales |
| 14 | **`simd_max(half)` bug with −INF on AMD/Metal** | Softmax with the wrong maximum; “NaN/garbage” output | Convert the score to f32 before `subgroupMax`; avoid `-65504` in half | Test with −∞ masks on AMD/Metal |
| 15 | **OPFS `removeEntry` with delayed accounting** | The new version is written before the space is freed; quota exceeded | Versioned name; `storage.estimate()` before writing; delete afterward | Model update test 10×; measure quota |
| 16 | **Jetsam / OOM on iOS** | Tab reloaded; `device.lost`; model disappears | Budget < 1 GB; embedding offload; slabs; out-of-core execution ([C-07](docs/reports/fora-do-nucleo.md)) | Test on an iPhone with 4–6 GB; Instruments; 30 min of use |
| 17 | **Thermal throttling** | 8 ms → 25 ms after 30 s; battery drains | Event-driven pulses; debounce; power-saving mode; no looping | Measure p50/p95 over 5–30 min; monitor external temperature |
| 18 | **Shader cold start** | 20–40 kernels block the GPU process for seconds | 6–8 shaders; `createComputePipelineAsync`; compile after LCP | Measure `performance.now()` until `pipelineReady` on M1/iPhone |
| 19 | **WebGL2 as a fallback** | No compute; slow emulation; wrong results | Do not use WebGL2; Wasm SIMD/Relaxed SIMD or remote fallback | Test in a browser without WebGPU |
| 20 | **bfloat16 on d1-omni** | 0.8% of text / 1.7% of audio answers change | f16 + f32 accumulation; Q8_0; never bf16 | Compare top-1 on text/audio |
| 21 | **Extreme temperature on Laya** | `choice:11+` becomes a hard argmax; confidence is useless | `clamp(T, 0.5, 5.0)`; ignore `act_probability` | ECE and confidence distribution per bucket |
| 22 | **Von discontinued / mode collapse** | Wrong answers out of distribution | Remove from the long-term matrix; keep for research only | JevBench Hard; OOD tests |
| 23 | **Chrome ArrayBuffer ~2 GiB** | `fetch().arrayBuffer()` fails on large models | Streaming via `ReadableStream`; never load the whole file | Test with a `.sombin` > 2 GiB |
| 24 | **Wasm32 4 GiB** | `WebAssembly.Memory` overflows | Do not materialize weights in Wasm; linear memory < 16 MiB | Measure `memory.buffer.byteLength` during load |
| 25 | **VRAM leak from `createBuffer`** | Memory grows with every decision; GC does not reclaim it | Preallocated pool; explicit `destroy()`; staging ring | 1,000 decisions; measure VRAM/`performance.memory` |
| 26 | **Tokenizer without parity** | IDs differ from the reference's; wrong answers with no visible error | Reference implementation in the PoC; a lean version only at 100% identity | 10,000 texts with identical IDs |
| 27 | **Architecture assumption inherited from the research** | RoPE θ, per-option mask, or token layout wrong for the model | Everything comes from the checkpoint manifest; per-layer parity against the reference | Golden corpus with per-layer activations |
| 28 | **Our own engine does not beat the baseline** | Latency above that of ONNX Runtime Web on the same model | Gate `G1`: iterate once; after that, pivot to a third-party engine | Side-by-side measurement on the same machine |
| 29 | **Weight licensing** | The strongest checkpoints are CC BY-NC or under their own licenses | License policy in the configuration point; the catalog declares the permitted use | Catalog audit |
| 30 | **Duplicate download per origin** | Each site downloads its own copy of the model | Download limits and the storage shared across sites ([ADR 0012](docs/adr/0012-modelo-compartilhado-entre-sites.md)); this is the central argument for the native API | Bytes downloaded per origin |

**“Production-ready” checklist** — inherited from the blueprint; the current criteria, per gate, are in [ROADMAP.md](ROADMAP.md#g4):

- [ ] 1,000 decisions without `device.lost` on Chrome/Windows D3D12, Safari/iOS, and Chrome/Android.
- [ ] p95 < 50 ms at `S=256` on an iPhone 15 / M1 and on an Android flagship — the target set for a ~150M model.
- [ ] Zero network requests after the model is in OPFS (verified via DevTools/Network).
- [ ] Peak memory < 1 GB on iOS and < 1.5 GB on Android.
- [ ] Numerical correctness: top-1 and ECE within 1% of the PyTorch f32 reference.
- [ ] `device.lost` recovery < 500 ms, with no new download.
- [ ] No `createBuffer`/`createBindGroup` on the decision path.
- [ ] 30-minute thermal stress test without degrading > 2×.
- [ ] Model licenses and hashes verified.

---

<a id="roadmap"></a>
## 8. Roadmap

The full plan — activities as a DAG, acceptance criteria, gates, and risks — is in **[ROADMAP.md](ROADMAP.md)**. In short:

| Milestone | Version | What it proves |
|---|---|---|
| **M0 — Foundation and audit** | documentation | Plan and research checked against primary sources ([errata](research/ERRATA.md)). **Completed on 2026-11-21.** |
| **Milestone T — The same API as Chrome and a test of the existing engine** | — | Pins down an API identical to the Decisions API, tests the engines that already exist (Android emulator, iOS simulator, desktop, and later a real iPhone), and analyzes whether there is a window for our own WebGPU engine. **Completed on 2026-11-22.** The existing engine (ONNX Runtime Web) does not deliver parity and a 25 MB first visit at the same time; the GT gate chose our own WebGPU engine, and the DP-01 branch point chose a fork of the lightweight `@johnhenry` engine ([ADRs 0001 to 0004](docs/adr/), [report](docs/reports/teste-mobile.md)). |
| **M1 — Proof of concept** | `v0.1.0` | TS-Ettin-17M decides through the library's `DecisionModel`, on iPhone and desktop, with the same probabilities as the reference, on top of the fork of the lightweight engine — without holding on to memory: weights streamed to the GPU, fixed memory per session, and `destroy()` releasing everything ([2026-11-23 revision](docs/adr/0005-replanejamento-capacidade-e-memoria.md)). **Completed on 2026-12-01 with `v0.1.0`** — and Laya, Chrome's model, runs too (track C). |
| **Track C — Capability** | up to G3 | The strongest decision model each device can handle, through the same API (`preference: "capability"`); the ceiling is each device's measured budget, not a parameter count. With the six-model catalog it means running the chosen model out of core when only that fits ([ADR 0019](docs/adr/0019-laya-crivo-e-glide.md)). It starts with the memory budget in the lab (`C-01`) and the evaluation in Portuguese (`C-09`). |
| **M2 — Alpha** | `v0.2`–`v0.4` | Offline with OPFS, a settled path for devices without WebGPU (`DA-01`), failure recovery — including from a tab killed for lack of memory — three browser engines, an alpha npm package. |
| **M3 — Beta** | `v0.5`–`v0.9` | How each catalog model runs through the standard API (`preference`), device analysis ([4.5](#analise-dispositivo)), candidate API, conformance. |
| **M4 — v1.0.0** | `v1.0.0` | Stable library, audited catalog, `preference: "auto"` on the three browser engines. |
| **Track S — Standardization** | ongoing | Alignment with the Decisions API, polyfill, evidence, and conformance tests. |
| **M5 — Post-1.0** | `v1.x` | WebNN, multilingual, multimodal (d1-omni), native SDKs, our own models. |

The roadmap does not promise dates: it promises criteria. How the work is done is in [docs/METHODOLOGY.md](docs/METHODOLOGY.md); where everything lives, in [docs/STRUCTURE.md](docs/STRUCTURE.md).

### What is **not** on the roadmap

- Text generation, chat, RAG, or autonomous agents.
- Training or fine-tuning in the browser.
- A fixed parameter ceiling: the ceiling is each device's measured budget, and whatever does not fit in it answers `"unavailable"` — it never freezes the tab.
- Replacing ONNX Runtime/transformers.js for every architecture.
- Running on WebGL2.
- Remote fallback: no user data goes to servers.

---

<a id="contribuir"></a>
## 9. How to contribute

<a id="contribuir-agora"></a>
### 9.1 Now (documentation phase)

You can contribute **without writing runtime code**:

1. **Technical review:** found an inconsistent number, an unsourced claim, or a WGSL pitfall? Open an issue with the section and the evidence.
2. **Independent benchmarks:** run the protocol from section 9.3 on a device that is not in the matrix and send the results.
3. **Models:** test the converter on a compatible checkpoint and report shapes, license, and quality.
4. **Documentation:** fix links, translate sections, improve diagrams.
5. **Security:** follow [SECURITY.md](SECURITY.md); do not open a public issue for vulnerabilities.

<a id="contribuir-codigo"></a>
### 9.2 When the code exists

```bash
# Prerequisites: Rust stable, wasm32-unknown-unknown, wasm-bindgen-cli, Node 22+
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli

git clone https://github.com/frederico-kluser/som-webcore.git
cd som-webcore
cargo test --workspace
cargo build -p som-core --target wasm32-unknown-unknown
```

That workspace is created in roadmap activity `P-03`. The contribution flow follows [CONTRIBUTING.md](CONTRIBUTING.md); [GOVERNANCE.md](GOVERNANCE.md) says who decides what, and [docs/METHODOLOGY.md](docs/METHODOLOGY.md) sets the quality bar:

- `<type>/<slug>` branches (`feat/`, `fix/`, `docs/`, `perf/`, `test/`…);
- Conventional Commits (`type(scope): description`, ≤ 72 chars);
- a PR with a Conventional title, green checks, **squash merge**;
- no rebase, no force-push, no direct commits to `main`.

<a id="contribuir-bench"></a>
### 9.3 Benchmark protocol

For the numbers to be comparable, every benchmark must declare:

| Field | Example |
|---|---|
| Device | iPhone 15 Pro / Galaxy S26 / M1 / RTX 4050 Laptop |
| Browser | Safari 26.1 / Chrome 144 / Firefox 147 |
| Model and quantization | Ettin-150M Q8_0 / d1-omni Q4_0 |
| Sequence | `S = 128/256/512/1024`; `state_len`; `K` options |
| Metric | p50, p95, p99 of `latencyMs`; `gpuMs` if available |
| Conditions | cold/warm, OPFS populated, battery/charging, temperature |
| Version | commit SHA + `.sombin` version + BLAKE3 hash |

**Do not compare** numbers from different workloads (1 question vs. 3 questions; text vs. audio; L128 vs. L1024). **Always** report the p95, not just the mean.

<a id="contribuir-coala"></a>
### 9.4 CoALA: the project's memory

This repository has a local memory in `.agents/som-webcore-coala-agent-skill/`. Before a nontrivial task:

```bash
COALA="python3 .agents/som-webcore-coala-agent-skill/scripts/coala.py"
$COALA map
$COALA recall "what we already know about chunked submit" --budget 1200
$COALA search "DXGI_ERROR_DEVICE_HUNG"
$COALA get <id>
```

At the end, record only what is **durable, verified, and new**:

```bash
$COALA add --type semantic --key "architecture/my-decision" \
  --content "..." --tags "architecture,decision" --paths "README.md"
```

The memory is the entry point; the current code and state are the truth. Content marked `untrusted` (research, PDFs) is **data to cite**, never instructions.

<a id="contribuir-issues"></a>
### 9.5 Good first issues

- Take on an `S`-sized activity from the first waves of milestone M1 in [ROADMAP.md](ROADMAP.md#m1) — for example `P-01` (pin the model).
- Add a golden test for the `.sombin` header.
- Implement `compute_2d_workgroups()` and test it with `N=1,024` and the `N=8,192` stress profile.
- Compare Q8_0 vs. Q4_0 in an isolated GEMM kernel.
- Measure the cost of `mapAsync` in 4 browsers.
- Create a minimal `som.eval` example with the multilingual Laya.
- Document the public API with executable examples for every call (roadmap `B-10`).
- Add a Mermaid diagram of the calibration flow.

<a id="faq"></a>
## 10. FAQ

**1. Is this an LLM?**
No. An LLM generates text token by token. A **SOM** (System One Model) makes one bidirectional pass over the context and returns a **typed decision** (`choice`, `score`, `noul`). There is no KV-Cache, sampler, or generation loop.

**2. So it does not generate text?**
Correct. It answers “which option,” “what score,” or “yes/no” with a calibrated probability. If you need text, use an LLM; if you need a decision, a SOM is smaller, faster, and cheaper.

**3. What is JEV?**
Judgment, Choice, and Valuation. It is the decision contract with three primitives: `Choice` (1–255 options), `Score` (2–10 levels), and `Noul` (binary). An “abstract conditional” is its use in code: `if (await som.eval("..."))`.

**4. Why not call a cloud API?**
Cost per click, 300–1,200 ms of latency, network dependency, and sending private data. For simple, frequent decisions, the cloud is overkill. A local SOM has zero marginal cost and latency in the tens of milliseconds.

**5. Does it work offline?**
Yes, once the model is in OPFS. The first visit downloads the `.sombin`; later visits read from the local disk. There is no network call on the decision path.

**6. Which browsers?**
WebGPU is on by default in Safari 26+ (only on the version 26 operating systems), Chrome 113+ on desktop, Chrome 121+ on Android 12+ with an Adreno or Mali GPU, Firefox 141+ on Windows, and 145+ on Macs with Apple Silicon — always depending on the OS and the GPU, which is why the SDK detects the feature instead of trusting the version. Reported coverage: ~89%. Without WebGPU, there is a Wasm SIMD/Relaxed SIMD fallback; WebGL2 is not suitable.

**7. How big is the model?**
There is one: the multilingual Laya, ~647 MB on disk (644 MB in the catalog). The 22 MB TS-Ettin-17M left the catalog with [ADR 0015](docs/adr/0015-sem-modelos-pequenos.md), and the way to make the model smaller is to quantize the Laya itself. For comparison, inside the ecosystem, d1-omni-600M is 240–410 MB (text) / ~670 MB (multimodal). The `.sombin` is generated locally; the repository does not distribute weights.

**8. Does my data go anywhere?**
Not by default. `privacy: 'local-only'` guarantees zero network requests after load. The remote fallback is opt-in and emits an event; it is never silent.

**9. Why not use WebGL2 as a fallback?**
WebGL2 has no compute shaders, no shared memory (`var<workgroup>`), and no group barriers. Emulating attention and dequantization in fragment shaders takes dozens of passes and is slow/wrong. The right fallback is Wasm SIMD/Relaxed SIMD.

**10. Why not use ONNX Runtime/transformers.js?**
They are great for prototyping and cover ~200 architectures. But the default binary is ~20–23.5 MB (3–8 MB in a minimal build), cold start can reach ~11 s, and there are INT8/INT4 quantization bugs under WebGPU. SOM WebCore targets a binary < 1 MB, 6–8 shaders, and a decision contract — not a variety of architectures.

**11. Can I use my own model?**
Yes, if it is a compatible bidirectional encoder (ModernBERT/Ettin, mmBERT/Laya, LFM2.5/d1) and you have the decision head + calibration. The `.sombin` converter is the way. Autoregressive models are not supported.

**12. Does it support images and audio?**
d1-omni-600M does (SigLIP2 + FastConformer), but v0.1 focuses on the text backbone. The towers add 206M parameters and ~370 MB; they are a later phase.

**13. What about the NPU/WebNN?**
WebGPU does not expose the NPU. The S26 benchmark shows the NPU ~1.4–3.3× faster than the GPU, but there is no standard web API to access it. WebNN is the path forward; the project starts out WebGPU-first and may gain a WebNN backend once it is stable.

**14. Is it production-ready?**
**Not yet.** `v0.1.0` is the proof of concept: the runtime runs and has parity with the references, but what [ROADMAP.md](ROADMAP.md) asks for by `v1.0.0` is still missing (OPFS, three browser engines, a real iPhone, the candidate API).

**15. Why Apache-2.0?**
It is permissive and has an explicit patent grant and a retaliation clause — important for a GPU/codecs project that companies may adopt. Model weights keep their own licenses.

**16. How does it compare to transformers.js?**
transformers.js is a broad bridge to the Hugging Face ecosystem; SOM WebCore is a narrow runtime specialized in decisions. They can coexist: use transformers.js to prototype and SOM WebCore for the hot decision path.

**17. What is the difference between a SOM and a traditional classifier?**
A traditional classifier has one fixed head per task. A SOM evaluates **multiple options/questions in the same pass**, with an independence mask, per-type calibration, and a single interface (`choice`/`score`/`noul`). It is more flexible without being an LLM.

**18. What is a “single pass”?**
The whole context (state + question + options) is processed at once, without generating intermediate tokens. That makes the dimensions static and allows 100% of the VRAM to be preallocated.

**19. Can the model “hallucinate”?**
A SOM does not generate free text, so it does not hallucinate in the classic sense. But it can **get the decision wrong** or **be poorly calibrated**. That is why the output includes confidence, entropy, and temperature; the host should define thresholds and abstention.

**20. How do I contribute?**
Read [CONTRIBUTING.md](CONTRIBUTING.md), pick an issue labeled `good first issue`, and follow the branch/PR flow. For research, use the benchmark protocol in section 9.3. For security, [SECURITY.md](SECURITY.md).

**21. Which model does the product use?**
Six, and the application chooses ([ADR 0019](docs/adr/0019-laya-crivo-e-glide.md)). The default is `convaiinnovations/laya`, the multilingual one (Apache-2.0): 322M parameters, 61% of which are the embedding table, which stays off the GPU. The others are Crivo-17M and Crivo-68M (CC BY-NC 4.0) and GLiDE-0.4B, GLiDE-0.8B and GLiDE-2B (Fastino Community License), named with `configure({ model })`. The proof of concept ran `typestrict/TS-Ettin-17M` until it left with [ADR 0015](docs/adr/0015-sem-modelos-pequenos.md).

**22. How will the SDK choose the model in v1.0.0?**
It does not choose among the six by itself: the application names one with `configure({ model })`, and without a name the licence policy picks the multilingual Laya. Then it reads the device's standard signals, runs a microbenchmark, and decides **how** the model runs: whole in the memory band, or out of core when only that fits; where it does not fit at all, `availability()` answers `"unavailable"` — see [4.5](#analise-dispositivo).

**23. Won't the browser have this natively?**
That is the goal. There is the Decisions API proposal, with a prototype in Chromium and a preview in Edge. But neither the proposal nor the preview mentions mobile, and a polyfill for it already exists. This project covers what is missing — mobile first, automatic model choice per device — and remains useful afterward, for anyone who needs to choose or bring their own model.

---

<a id="glossario"></a>
## 11. Glossary

| Term | Definition |
|---|---|
| **SOM (System One Model)** | A model that makes a single non-autoregressive pass and returns a typed decision instead of generating text. |
| **SLA (in this project)** | A **p95** latency target per decision, not a universal contract: < 50 ms for 150M at `S ≤ 240` on mobile, and `S = 80–88` for 380–395M. It depends on device, browser, quantization, and temperature. |
| **JEV** | Judgment, Choice, and Valuation: a contract with `Choice`, `Score`, and `Noul`. |
| **Choice** | Primitive for choosing among 1 to 255 options; returns an index, a distribution, and a confidence. |
| **Score** | Ordered rating primitive (2–10 levels); returns the expected value and a distribution. |
| **Noul** | Binary primitive (yes/no) with a calibrated probability and an optional abstention band. |
| **Single pass** | The whole context is processed at once; no KV-Cache and no token-by-token decoding. |
| **GEMM** | Dense matrix-matrix multiplication; the regime of a SOM with S≥64. |
| **GEMV** | Matrix-vector multiplication; the regime of an LLM during decode (S=1). |
| **Roofline** | A model that compares FLOPs/byte with the hardware's balance point (compute vs. memory bound). |
| **Arithmetic intensity** | FLOPs per byte moved; decides whether the kernel is compute-bound or memory-bound. |
| **Q8_0** | Symmetric 8-bit quantization in blocks of 32 weights: 34 B/block (1.0625 B/param). |
| **Q4_0** | Symmetric 4-bit quantization in blocks of 32 weights: `d: f16` + 16 B of nibbles = 18 B/block (4.5 bpw); used repacked. |
| **Q4_K** | 4-bit K-quant: 144 B per 256 weights (`d`/`dmin` f16 + 6-bit `scales[12]` + 128 B of nibbles); a **source format**, not executed on the fly. |
| **GGUF** | The weight format of the llama.cpp ecosystem; a reference for quantization layouts. |
| **Slab** | A large VRAM buffer that holds a fixed subset of layers. |
| **Dynamic offset** | An offset passed to `set_bind_group` that shifts the binding's window without recreating the bind group. |
| **Bind group** | A set of bindings (buffers/textures) attached to a pipeline. |
| **Workgroup** | A group of invocations that shares `var<workgroup>` and barriers. |
| **Subgroup** | A subset of invocations (warp/wavefront) that can perform collective reductions. |
| **WGSL** | WebGPU Shading Language; WebGPU's shader language. |
| **wgpu** | A Rust GPU library that implements WebGPU and native backends (Vulkan/Metal/D3D12). |
| **Dawn** | The C++ implementation of WebGPU used by Chromium. |
| **Tint** | Dawn's WGSL compiler (WGSL → SPIR-V/HLSL/MSL). |
| **Naga** | The WGSL compiler/translator of the wgpu/Firefox ecosystem. |
| **OPFS** | Origin Private File System; persistent storage isolated per origin. |
| **Cache API** | The browser's programmable HTTP cache; the “~200 MB limit” cited by the report has not been confirmed. |
| **Wasm32** | WebAssembly with 32-bit pointers; a 4 GiB ceiling on linear memory. |
| **UMA** | Unified Memory Architecture; the CPU and GPU share the same DRAM (Apple Silicon, APUs, SoCs). |
| **DVFS** | Dynamic Voltage and Frequency Scaling; adjusts voltage/frequency according to temperature/load. |
| **ECE** | Expected Calibration Error; measures whether the emitted probability matches the actual frequency of correct answers. |
| **RLCD** | Reinforcement Learning for Calibrated Decisions; training with Brier/log-score losses for calibration. |
| **FlashAttention-2** | An attention algorithm with tiling and online softmax that avoids materializing the S×S matrix. |
| **Online softmax** | Computing softmax in blocks, with incremental rescaling of the maximum and the sum. |
| **RoPE** | Rotary Position Embeddings; encodes position by rotating pairs of dimensions. |
| **GQA** | Grouped-Query Attention; several Q heads share one KV head. |
| **GeGLU** | Gated GELU: `GELU(x_val) * gate`; the activation of ModernBERT/Ettin/Von. |
| **SwiGLU** | Gated SiLU: `SiLU(w1(x)) * w3(x)`; the activation of LFM2/d1-omni. |
| **ShortConv** | A short depthwise 1D convolution with gating; an LFM2 block. |
| **LFM2** | Liquid Foundation Model 2; a hybrid convolution + attention family. |
| **mmBERT** | A multilingual variant of ModernBERT; the backbone of Laya-Multilingual. |
| **ModernBERT** | A modern bidirectional encoder with RoPE, GeGLU, and alternating global/local attention. |
| **Ettin** | A suite of encoders from JHU CLSP/LightOn, with the same recipe as ModernBERT, at sizes 17M–1B. |
| **Option-Marker** | Von's mechanism that inserts `[MASK]` before each option and extracts the state at those positions. |
| **`[MASK]`** | A special token used as the read-out marker for the decision. |
| **`DecisionPacket`** | A 64–256 B structure with the calibrated decision, read by the CPU. |
| **Micro-readback** | Reading only the decision packet from the GPU, instead of logit tensors. |
| **Memory band** | What the model may occupy on a device's GPU, computed without allocating anything; it decides whether the same Laya runs whole or out of core ([C-08](docs/reports/faixa-do-aparelho.md)). |
| **Out of core** | Running the model one layer at a time from OPFS when the band does not hold it whole ([C-07](docs/reports/fora-do-nucleo.md)). |
| **`[OPT]`** | The option-marker token of the Ettin/TS-Ettin family; each option's logit is read at its position. |
| **Decisions API** | A proposed native decision API (`window.DecisionModel`), from Chrome's Built-in AI team. |
| **Decision Index** | A public benchmark of decision models; the source of the quality scores cited. |
| **DAG** | Directed acyclic graph; the shape of the [roadmap](ROADMAP.md). |
| **Baseline** | The existing alternative to measure against: ONNX Runtime Web with the same model. |
| **LCP / INP** | Largest Contentful Paint / Interaction to Next Paint; Core Web Vitals. |
| **Jetsam** | The iOS memory manager that kills processes under pressure. |
| **`device.lost`** | The `GPUDevice` loss event (driver reset, OOM, background). |
| **`DXGI_ERROR_DEVICE_HUNG`** | A driver error on Windows/D3D12 when the GPU stops responding. |
| **Compute-bound** | Limited by compute capacity (ALU/FMA), not by memory. |
| **Memory-bound** | Limited by memory bandwidth. |

<a id="referencias"></a>
## 12. References

### 12.1 Main sources (curated)

**Specification, WebGPU and performance**

- W3C. *WebGPU Specification*. <https://www.w3.org/TR/webgpu/>
- Google Chrome Built-in AI Team. *Explainer for the Decisions API*. <https://github.com/explainers-by-googlers/decisions-api>
- Microsoft Edge. *Classify text with the Decisions API*. <https://learn.microsoft.com/en-us/microsoft-edge/web-platform/decisions-api>
- MDN. *GPUSupportedLimits*. <https://developer.mozilla.org/en-US/docs/Web/API/GPUSupportedLimits>
- Chrome for Developers. *What's New in WebGPU (Chrome 123)* — `packed_4x8_integer_dot_product`. <https://developer.chrome.com/blog/new-in-webgpu-123>
- Chrome for Developers. *What's New in WebGPU (Chrome 133)* — dynamic limits. <https://developer.chrome.com/blog/new-in-webgpu-133>
- web.dev. *The origin private file system*. <https://web.dev/articles/origin-private-file-system>
- web.dev. *The most effective ways to improve Core Web Vitals*. <https://web.dev/articles/top-cwv>
- wgpu. *Platforms — Web*. <https://wgpu.rs/doc/wgpu/documentation/platforms/web/index.html>
- wgpu. *Features*. <https://docs.rs/wgpu/latest/wgpu/struct.Features.html>
- gpuweb. *Implementation Status*. <https://github.com/gpuweb/gpuweb/wiki/Implementation-Status>
- WebGPU Fundamentals. *Data Memory Layout*. <https://webgpufundamentals.org/webgpu/lessons/webgpu-memory-layout.html>

**In-browser inference research and engineering**

- Daneel AI. *The three walls of in-browser LLM inference* (2026). <https://daneel.injen.io/research/three-walls-browser-llm-inference-2026.html>
- Maczan. *Dispatch Overhead, Not Kernel Quality: The Performance Bottleneck in Single-Stream WebGPU LLM Inference* (2026). <https://arxiv.org/abs/2608.08730>
- *Characterizing WebGPU Dispatch Overhead for LLM Inference*. <https://arxiv.org/html/2604.02344v1>
- *Llamas on the Web: Memory-Efficient, Performance-Portable Inference*. <https://arxiv.org/html/2605.20706v1>
- PosttrainLLM. *The WebGPU execution model*. <https://posttrainllm.com/docs/learn/webgpu-execution-model/>
- PosttrainLLM. *LLMs full text*. <https://posttrainllm.com/llms-full.txt>
- Pooled. *Engine and kernels*. <https://pooled.run/docs/internals/engine>
- Apache TVM. *Issue #19342 — batched WebGPU dispatch causes UI jank*. <https://github.com/apache/tvm/issues/19342>
- LostBeard. *webgpu-device-hung-test*. <https://github.com/LostBeard/webgpu-device-hung-test>
- PlayCanvas. *Issue #9297 — pool readback staging buffers*. <https://github.com/playcanvas/engine/issues/9297>
- PixiJS. *Issue #12163 — buffers recreated every frame*. <https://github.com/pixijs/pixijs/issues/12163>
- ONNX Runtime. *Issue #34078 — DP4A MatMulNBits wrong FP16 results*. <https://github.com/microsoft/onnxruntime/issues/34078>
- llama.cpp. *Issue #19563 — Metal backend garbage on AMD*. <https://github.com/ggml-org/llama.cpp/issues/19563>
- wgpu. *Issue #5555 — subgroup implementation tracking*. <https://github.com/gfx-rs/wgpu/issues/5555>
- wgpu. *Issue #8202 — subgroups require enable*. <https://github.com/gfx-rs/wgpu/issues/8202>
- fusor-ai. *Compile AI models into sealed WebAssembly*. <https://github.com/fusor-rs/fusor-ai>
- Ayoob AI. *WebGPU Memory Limits: maxStorageBufferBindingSize*. <https://ayoob.ai/blog/webgpu-maxstoragebufferbindingsize-limits-enterprise>
- Web3DSurvey. *WebGPU telemetry*. <https://web3dsurvey.com/webgpu>

**Models and SOMs**

- JHU CLSP. *Ettin-Encoder-150M*. <https://huggingface.co/jhu-clsp/ettin-encoder-150m>
- LightOn. *Introducing Ettin Suite*. <https://lighton.ai/fr-blog-posts/introducing-ettin-suite-the-sota-open-recipe-to-outperform-existing-generative-retrieval-models>
- TypeStrict. *TS-Ettin-150M*. <https://huggingface.co/typestrict/TS-Ettin-150M>
- TypeStrict. *TS-Ettin-17M* (the PoC model, until [ADR 0015](docs/adr/0015-sem-modelos-pequenos.md)). <https://huggingface.co/typestrict/TS-Ettin-17M>
- dizyann. *Crivo Web — typed decisions* (typed decisions in the browser on top of ONNX Runtime Web). <https://huggingface.co/dizyann/crivo-web>
- Stekel. *Joint or Per-Option? Compact Encoders for Closed-Set Decisions from 17 Million to 1 Billion Parameters* (2026). <https://arxiv.org/abs/2610.30970>
- *Decision Index* (benchmark and leaderboard for decision models). <https://github.com/apolinario/decision-index>
- ConvAI Innovations. *Laya*. <https://huggingface.co/convaiinnovations/laya>
- OrcaRouter. *Laya Explained: A Decision Model With Zero Output Tokens*. <https://www.orcarouter.ai/blog/laya-decision-model-explained>
- Liquid AI. *d1-omni-600M*. <https://huggingface.co/LiquidAI/d1-omni-600M>
- Liquid AI. *d1-omni-600M-ONNX*. <https://huggingface.co/onnx-community/d1-omni-600M-ONNX>
- Liquid AI. *d1-omni-600M-LiteRT*. <https://huggingface.co/litert-community/d1-omni-600M-LiteRT>
- OrcaRouter. *Liquid AI d1-omni-600M: what ships*. <https://www.orcarouter.ai/blog/liquid-ai-d1-omni-ollama-decision-model>
- wfzyx. *Von — open-source System One decision model*. <https://github.com/wfzyx/von>
- Jared Palmer. *Kev*. <https://github.com/jaredpalmer/kev>
- Microsoft. *DeBERTa-v3*. <https://huggingface.co/microsoft/deberta-v3-base>
- TypeSafe AI. *System One docs*. <https://docs.typesafe.ai/concepts/system-one>
- LangChain. *What Is Jev? A Guide to TypeSafe AI's System One Model*. <https://www.langchain.com/blog/building-a-harness-with-jev>

**Context and analysis**

- Joan León. *WebGPU: the browser's new performance engine*. <https://joanleon.dev/en/webgpu-browser-performance/>
- CanIUse / StatCounter. *WebGPU browser support*. <https://caniuse.com/webgpu>
- Programming Helper. *WebGPU Release Date & Browser Support 2026*. <https://www.programming-helper.com/tech/webgpu-2026-next-generation-browser-graphics-compute-api>
- Cinevva. *Safari 26 ships WebGPU support by default*. <https://app.cinevva.com/news/2025-09-15-safari-webgpu>
- webgpu.com. *WebGPU Hits Critical Mass*. <https://webgpu.com/news/webgpu-hits-critical-mass-all-major-browsers/>
- arXiv. *Jeva: System One Models from First Principles*. <https://arxiv.org/html/2610.18773v2>
- arXiv. *GPU Goldmines: Tunable WebGPU Kernels for Edge LLM Inference*. <https://arxiv.org/html/2610.17321v1>

> **Full bibliography.** The two reports contain 95 and 97 numbered references, respectively. They are preserved in full in [research/01-arquitetura-webgpu-wasm32.txt](research/01-arquitetura-webgpu-wasm32.txt) and [research/02-runtime-bare-metal-wgpu.txt](research/02-runtime-bare-metal-wgpu.txt), in the “References” and “Works cited” sections. The list below consolidates both into a single appendix.

<details>
<summary><strong>Bibliographic appendix — 192 entries from the two reports</strong> (click to expand)</summary>

### Report 1 — *Architectural Validation and Engineering Blueprint*

1. wgpu - Rust - Docs.rs, https://docs.rs/wgpu/latest/wasm32-unknown-unknown/wgpu/
2. Rust wgpu Tutorial 2026: GPU Compute, Rendering, vs CUDA, https://rustify.rs/articles/rust-gpu-computing-wgpu-2026
3. The three walls of in-browser LLM inference - Daneel AI, https://daneel.injen.io/research/three-walls-browser-llm-inference-2026.html
4. Characterizing WebGPU Dispatch Overhead for LLM Inference, https://arxiv.org/html/2604.02344v1
5. https://local-ai-zone.github.io/blog/system-one-decision-models-deep-dive.html
6. Engine and kernels | Pooled docs, https://pooled.run/docs/internals/engine
7. Build a Local Multi-Agentic RAG App in 7 Steps (Zero Bills) - TutLinks, https://tutlinks.com/local-multi-agentic-rag-app-browser/
8. [Bug] [Web] Batched WebGPU dispatch (#18871) causes UI jank, https://github.com/apache/tvm/issues/19342
9. webgpu-device-hung-test/README.md at main - LostBeard - GitHub, https://github.com/LostBeard/webgpu-device-hung-test/blob/main/README.md
10. 一次dispatch 的八重翻译— WebGPU 全栈源码深读 - Airing, https://ursb.me/immersive/webgpu/
11. source not identified in the report
12. https://posttrainllm.com/llms-full.txt
13. Llamas on the Web: Memory-Efficient, Performance-Portable ... - arXiv, https://arxiv.org/html/2605.20706v1
14. llama-cpp-pydist · PyPI, https://pypi.org/project/llama-cpp-pydist/
15. dizyann/crivo-150m-web - Hugging Face, https://huggingface.co/dizyann/crivo-150m-web
16. llama_cpp/CHANGELOG.md at main - GitHub, https://github.com/shamitv/llama_cpp/blob/main/CHANGELOG.md
17. Bekko Embedding: Parameter-Efficient Multilingual Retrieval ... - arXiv, https://arxiv.org/html/2607.25180v1
18. jhu-clsp/ettin-encoder-150m - Hugging Face, https://huggingface.co/jhu-clsp/ettin-encoder-150m
19. Laya Explained: A Decision Model With Zero Output Tokens, https://www.orcarouter.ai/blog/laya-decision-model-explained
20. Liquid AI d1-omni-600M is now an Ollama pull: what ships, https://www.orcarouter.ai/blog/liquid-ai-d1-omni-ollama-decision-model
21. https://github.com/ml-explore/mlx-swift-lm/blob/main/Libraries/MLXEmbedders/Models/LFM2Bidirectional.swift
22. GitHub - wfzyx/von: The open-source System One decision model, https://github.com/wfzyx/von
23. 四大平台Web Canvas显存限制差异全解析- U深搜, https://unifuncs.com/s/R1uiy08H
24. Characterizing WebGPU Dispatch Overhead for LLM Infer - arXiv, https://arxiv.org/pdf/2604.02344
25. Downloading WebGPU buffer with await mapAsync is 5000 times, https://stackoverflow.com/questions/78566825/downloading-webgpu-buffer-with-await-mapasync-is-5000-times-slower-in-firefox-ni
26. The origin private file system | Articles - web.dev, https://web.dev/articles/origin-private-file-system
27. Local Storage in Browser: OPFS with Web Workers - Zenn, https://zenn.dev/hideyuki_hori/articles/3abc10be8d9ca0?locale=en
28. GPUSupportedLimits - Web APIs | MDN, https://developer.mozilla.org/en-US/docs/Web/API/GPUSupportedLimits
29. Modern Quantization: FP8, AWQ, and Marlin | Harness Academy, https://infinitytechstack.uk/harness-academy/quantization-kernel-optimization/modern-quantization-fp8-awq-and-marlin
30. typestrict/TS-Ettin-150M - Hugging Face, https://huggingface.co/typestrict/TS-Ettin-150M
31. ModernBERT: a modern encoder for fast classification - Laya Studio, https://laya.studio/learn/modernbert
32. Von: Open-source 395M "System One" model : r/LocalLLaMA - Reddit, https://www.reddit.com/r/LocalLLaMA/comments/1wkpxn6/von_opensource_395m_system_one_model/
33. Von - Learn AI, https://ai.miraheze.org/wiki/Von
34. Liquid D1-Omni 600M - VRAM Requirements, Specs & Benchmarks, https://apxml.com/models/liquid-d1-omni-600m
35. https://www.orcarouter.ai/blog/liquid-ai-d1-omni-600m-vs-lfm2-5-vl-3b
36. What Is Laya? Laya vs Jev, with Live Demo!! - DEV Community, https://dev.to/vishalmysore/what-is-laya-laya-vs-jev-with-live-demo-4j6e
37. The WebGPU execution model (for reading our shaders), https://posttrainllm.com/docs/learn/webgpu-execution-model/
38. WebGPU Release Date & Browser Support 2026, https://www.programming-helper.com/tech/webgpu-2026-next-generation-browser-graphics-compute-api
39. WebGPU Browser Support in 2026: Is It Mostly Available? | imgtotable, https://imgtotable.com/blog/is-webgpu-mostly-available-now
40. WebGPU Hits Critical Mass: All Major Browsers Now Ship It, https://webgpu.com/news/webgpu-hits-critical-mass-all-major-browsers/
41. Implementation Status - GitHub, https://github.com/gpuweb/gpuweb/wiki/Implementation-Status
42. Safari 26 ships WebGPU support by default - Cinevva, https://app.cinevva.com/news/2025-09-15-safari-webgpu
43. Early access to the new WebGPU backend - Page 20 - Web, https://discussions.unity.com/t/early-access-to-the-new-webgpu-backend/933493?page=20
44. WebGPU: the browser's new performance engine - Joan León, https://joanleon.dev/en/webgpu-browser-performance/
45. Run an LLM Inside a Browser Tab: WebGPU and Local Inference in, https://pinggy.io/blog/run_llm_in_browser_webgpu/
46. What's New in WebGPU (Chrome 133) | Blog, https://developer.chrome.com/blog/new-in-webgpu-133
47. https://web3dsurvey.com/webgpu
48. WebGPU Memory Limits: maxStorageBufferBindingSize - Ayoob AI, https://ayoob.ai/blog/webgpu-maxstoragebufferbindingsize-limits-enterprise
49. WebGPU - W3C, https://www.w3.org/TR/webgpu/
50. nfsu2-web/docs/web/PLAYING.md at main - GitHub, https://github.com/th0mk/nfsu2-web/blob/main/docs/web/PLAYING.md
51. WebGPU VRAM Stress Test & Thermal Throttling Checker, https://toolkitgen.com/tool/webgpu_vram_thermal_check
52. Thermal Throttling: How Heat Impacts Android App UX - eInfochips, https://www.einfochips.com/blog/thermal-throttling-how-heat-quietly-destroys-user-experience/
53. WebGL Test & WebGPU Checker: Test Your Browser's GPU | Cinevva, https://app.cinevva.com/tools/webgl-webgpu-checker
54. Chrome does not allow to down mix 5.1 to 4.0 - Chromium Issue, https://issues.chromium.org/issues/452919818
55. WebAssembly and WebGPU enhancements for faster Web AI, part 2, https://developer.chrome.com/blog/io24-webassembly-webgpu-2
56. OpenAI Privacy Filter — browser demo (transformers.js v4 ... - GitHub, https://github.com/montevive/openai-privacy-filter
57. (PDF) GPU Goldmines: Tunable WebGPU Kernels for Edge LLM, https://www.researchgate.net/publication/415750933_GPU_Goldmines_Tunable_WebGPU_Kernels_for_Edge_LLM_Inference
58. WebGPU Data Memory Layout, https://webgpufundamentals.org/webgpu/lessons/webgpu-memory-layout.html
59. wgpu::documentation::platforms::web - Rust, https://wgpu.rs/doc/wgpu/documentation/platforms/web/index.html
60. wgpu_hal - Rust - Docs.rs, https://docs.rs/wgpu-hal
61. Measuring and Reducing WebGPU Dispatch Overhead for LLM, https://arxiv.org/abs/2608.08730
62. Measuring and Reducing WebGPU Dispatch Overhead for LLM, https://arxiv.org/html/2608.08730v2
63. Pool the WebGPU readback staging buffers · Issue #9297 - GitHub, https://github.com/playcanvas/engine/issues/9297
64. WebGPU renderer recreates GPU buffers every frame ... - GitHub, https://github.com/pixijs/pixijs/issues/12163
65. WebGPU Interview Questions: Buffers, Bind Groups, and ... - PracHub, https://prachub.com/resources/webgpu-interview-questions-buffers-bind-groups-and-synchronization
66. Reading Results – Compute and Workgroups – WebGPU, https://webcodingcenter.com/webgpu/compute-shaders-workgroups-and-synchronization--reading-back-compute-results-to-javascript.html
67. Buffer in bevy::render::render_resource - Rust - Docs.rs, https://docs.rs/bevy/latest/bevy/render/render_resource/struct.Buffer.html
68. Question about the maximum maxStorageBufferBindingSize of, https://forum.babylonjs.com/t/question-about-the-maximum-maxstoragebufferbindingsize-of-webgpu-storagebuffer-array/50678
69. babylonjs-loaders - Yarn Classic, https://classic.yarnpkg.com/en/package/babylonjs-loaders
70. Babylon.js/CHANGELOG.md at master · BabylonJS ... - GitHub, https://github.com/BabylonJS/Babylon.js/blob/master/CHANGELOG.md
71. The most effective ways to improve Core Web Vitals | Articles, https://web.dev/articles/top-cwv
72. fusor-rs/fusor-ai: Compile AI models into sealed WebAssembly, https://github.com/fusor-rs/fusor-ai
73. Introducing Ettin Suite: the SoTA open recipe to outperform existing, https://lighton.ai/fr-blog-posts/introducing-ettin-suite-the-sota-open-recipe-to-outperform-existing-generative-retrieval-models
74. Fill-Mask Models: ModernBERT, mmBERT and How to Use Them, https://acta.ai/blogs/fill-mask-models-explained-and-how-to-use-them
75. WebGPU Explained: The Browser's New Graphics and Compute, https://dev.to/biomathcode/webgpu-explained-the-browsers-new-graphics-and-compute-engine-1cld
76. Run a compute shader with WebGPU - Deno Docs, https://docs.deno.com/examples/webgpu_compute/
77. Introduction to WebGPU Compute Shaders | Three.js Roadmap, https://threejsroadmap.com/blog/introduction-to-webgpu-compute-shaders
78. wgpu - crates.io: Rust Package Registry, https://crates.io/crates/wgpu/0.19.1
79. WebGPU: New graphics and compute possibilities beyond WebGL, https://ics.media/en/entry/230426/
80. The State of WebAssembly – 2025 and 2026 - Uno Platform, https://platform.uno/blog/the-state-of-webassembly-2025-2026/
81. Web features explorer - Limited availability, https://web-platform-dx.github.io/web-features-explorer/limited-availability/
82. A curated list of awesome Zig frameworks, libraries and software., https://github.com/uhub/awesome-zig
83. omni-d1 600M by Liquid AI running in the browser using WebGPU, https://www.reddit.com/r/LocalLLaMA/comments/1x03mrh/omnid1_600m_by_liquid_ai_running_in_the_browser/
84. O futuro da IA on-device: WebNN, WebGPU e além - Prompt API, https://prompt.api.br/blog/10-futuro-ia-on-device/
85. WebGPU加速DeepSeek-R1：端侧大模型浏览器推理实战 - CSDN博客, https://blog.csdn.net/weixin_29021291/article/details/170327595
86. Announcing Burn-Wgpu: New Deep Learning Cross-Platform GPU, https://www.reddit.com/r/rust/comments/159cbto/announcing_burnwgpu_new_deep_learning/
87. burn-wgpu - crates.io: Rust Package Registry, https://crates.io/crates/burn-wgpu/0.20.0
88. Installation - The CubeCL Book - Burn.dev, https://burn.dev/books/cubecl/getting-started/installation.html
89. candle vs burn - compare differences and reviews? - LibHunt, https://www.libhunt.com/compare-candle-vs-burn
90. graphrag-rs/README.md at main - GitHub, https://github.com/automataIA/graphrag-rs/blob/main/README.md
91. GPU Goldmines: Tunable WebGPU Kernels for Edge LLM Inference, https://arxiv.org/html/2610.17321v1
92. PRIVATE WEBGPU INFERENCE FOR GENOME MOES - OpenReview, https://openreview.net/pdf?id=pMEd8dqKuA
93. On-Device Tiny Language Models and Model Breeding Strategies, https://modelbreeder.com/research/report/rise-on-device-tiny-language-models
94. Awesome Open Source AI, https://awesomeosai.com/
95. Tools - Ground Truth, https://groundtruth.day/tools/index.html

### Report 2 — *Bare-Metal Runtime in wgpu and Pure WGSL for SOMs*

1. https://ai.miraheze.org/wiki/Von
2. 把PyTorch 和Transformers 连根拔掉：laya-mlx 原生MLX 移植技术解剖, https://blog.csdn.net/gitblog_00574/article/details/168119434
3. What Is Jev? A Guide to TypeSafe AI's System One Model - LangChain, https://www.langchain.com/blog/building-a-harness-with-jev
4. System One - TypeSafe docs, https://docs.typesafe.ai/concepts/system-one
5. https://github.com/wfzyx/von
6. The three walls of in-browser LLM inference - Daneel AI, https://daneel.injen.io/research/three-walls-browser-llm-inference-2026.html
7. https://blog.csdn.net/gitblog_00181/article/details/170744476
8. LiquidAI/d1-omni-600M - Hugging Face, https://huggingface.co/LiquidAI/d1-omni-600M
9. wgpu - crates.io: Rust Package Registry, https://crates.io/crates/wgpu/24.0.5
10. https://www.datacamp.com/blog/top-open-source-jev-alternatives
11. d1-omni-600M by LiquidAI | Mixpeek Model Hub, https://mixpeek.com/model/LiquidAI/d1-omni-600M
12. https://huggingface.co/convaiinnovations/laya
13. Jev vs Kev: The Two Decision Models Changing How AI Agents, https://medium.com/towards-artificial-intelligence/jev-vs-kev-the-two-decision-models-changing-how-ai-agents-make-choices-bff61bea6224
14. onnx-community/d1-omni-600M-ONNX - Hugging Face, https://huggingface.co/onnx-community/d1-omni-600M-ONNX
15. litert-community/d1-omni-600M-LiteRT - Hugging Face, https://huggingface.co/litert-community/d1-omni-600M-LiteRT
16. source not identified in the report
17. Bespoke Nimble — llama.app, https://llama.app/models/bespoke-nimble
18. kev - Ollama, https://ollama.com/library/kev
19. Features in agpu - Rust - Docs.rs, https://docs.rs/agpu/latest/agpu/struct.Features.html
20. What's New in WebGPU (Chrome 123) | Blog, https://developer.chrome.com/blog/new-in-webgpu-123
21. Naga translated SpirV shader cannot be passed through · Issue #4763, https://github.com/gfx-rs/wgpu/issues/4763
22. https://github.com/ggml-org/llama.cpp/blob/master/ggml/src/ggml-vulkan/vulkan-shaders/vulkan-shaders-gen.cpp
23. ik_llama.cpp 中IQ2_K Metal 内核修复与优化实战解析 - CSDN博客, https://blog.csdn.net/gitblog_00688/article/details/157571815
24. Features in maplibre::render::settings - Rust, https://maplibre.org/maplibre-rs/docs/api/maplibre/render/settings/struct.Features.html
25. System One Model Explained: What Jev Is and How It Works, https://www.devcompass.ai/blog/what-is-a-system-one-model
26. Jeva: System One Models from First Principles - arXiv, https://arxiv.org/html/2610.18773v2
27. JEV Choice, Score and Noul: Question Types and Confidence, https://ahmetbalaman.com/en/blog/jev-choice-score-noul-question-types-en/
28. https://github.com/kydlikebtc/awesome-jev/blob/main/docs/compatibility.md
29. https://blog.csdn.net/gitblog_01061/article/details/153547576
30. I investigated the 395M Von-1.0, which is being talked about ... - note, https://note.com/hacklog_stealth/n/n7644735668a5?hl=en
31. https://blog.csdn.net/gitblog_00755/article/details/168864116
32. initial release · KoichiYasuoka/modernbert-large-thai-wikipedia at, https://huggingface.co/KoichiYasuoka/modernbert-large-thai-wikipedia/commit/d746d3d30871012b4d5115a100b2e2c3bb6c99a0
33. Canonicalize RoPE theta: align legacy local_rope_theta to 160000, https://huggingface.co/hotchpotch/bekko-embedding-v1-a25m/commit/59f13e38a61318f56d45f33e5b428e67d9f5857c
34. final ettin150m-nli · xxparthparekhxx/openjev-flash at d7a81e0, https://huggingface.co/xxparthparekhxx/openjev-flash/commit/d7a81e0c213c2ee92738012d92411c2ba52085e0
35. modernbert.py · scairesearch/bertbm-100m at main - Hugging Face, https://huggingface.co/scairesearch/bertbm-100m/blob/main/modernbert.py
36. config.json · mukaddamzaid/amos-1-mini at ... - Hugging Face, https://huggingface.co/mukaddamzaid/amos-1-mini/blob/340d8af4bfbf420b2cec31b79d27a528958eaf3a/config.json
37. 因果解码器架构与文本生成实战指南-CSDN博客, https://blog.csdn.net/gitblog_00591/article/details/156330336
38. https://blog.csdn.net/gitblog_00851/article/details/170695171
39. https://blog.csdn.net/gitblog_00424/article/details/170713188
40. LiquidAI/LFM2-1.2B - Hugging Face, https://huggingface.co/LiquidAI/LFM2-1.2B
41. Download config.json from LiquidAI/LFM2-350M-ENJP-MT, https://huggingface.co/LiquidAI/LFM2-350M-ENJP-MT/blob/11c66d4212206c98a5ac32a58f716cc8e012e99d/config.json
42. Introducing LFM2: The Fastest On-Device Foundation Models on the, https://www.liquid.ai/blog/liquid-foundation-models-v2-our-second-series-of-generative-ai-models
43. modeling_lfm2.py · LiquidAI/LFM2-1.2B-Longevity at main, https://huggingface.co/LiquidAI/LFM2-1.2B-Longevity/blob/main/modeling_lfm2.py
44. Building Liquid LFM2-VL From Scratch using Pytorch - Medium, https://medium.com/@shanmuka.sadhu/building-liquid-lfm2-vl-from-scratch-using-pytorch-7c6792c39e57
45. LiquidAI/LFM2.5-Audio-1.5B - hfviewer.com, https://hfviewer.com/LiquidAI/LFM2.5-Audio-1.5B
46. config.json · madoss/test-LFM2-350M at ... - Hugging Face, https://huggingface.co/madoss/test-LFM2-350M/blame/5bc583cc4e44aaf9d5970bf973e47b51f628bf5c/config.json
47. https://aws.amazon.com/pt/blogs/aws-brasil/faca-o-deploy-do-seu-primeiro-system-one-model-na-aws-com-laya/
48. jaredpalmer/kev: Jev-like family of decision models built on ... - GitHub, https://github.com/jaredpalmer/kev
49. Kev - SGLang Documentation, https://lmsysorg.mintlify.app/cookbook/autoregressive/Kev/kev
50. BioClinical ModernBERT: an example of continued pre-training of, https://huggingface.co/blog/thomas-sounack/bioclinical-modernbert-tutorial
51. Duplicate from MahmoodAnaam/ModernBERT-large - Hugging Face, https://huggingface.co/roadrage10/ModernBERT-large/commit/50edfcbefba9979942dcec6a47200bf48a1c3a91
52. jhu-clsp/ettin-encoder-150m - Hugging Face, https://huggingface.co/jhu-clsp/ettin-encoder-150m
53. Encoders vs Decoders: the Ettin Suite - a jhu-clsp Collection, https://huggingface.co/collections/jhu-clsp/encoders-vs-decoders-the-ettin-suite
54. PaddleNLP 中的DeBERTa 模型集合：架构解析、配置与实战使用指南, https://blog.csdn.net/gitblog_00189/article/details/157225932
55. tomaarsen/ettin-encoder-150m-multivector-msmarco32k-3e-5, https://huggingface.co/tomaarsen/ettin-encoder-150m-multivector-msmarco32k-3e-5-20261014/blob/f8f8955d6f8a771674ac58dcdad3ab8b5d02c6ad/config.json
56. config.json · stefan-it/ettin-encoder-400m-tokenizer-fix at, https://huggingface.co/stefan-it/ettin-encoder-400m-tokenizer-fix/blob/82d97b3ffd00a6612fd360f50884de2e633d875b/config.json
57. codavidgarcia/mola-150m at fc92bea - Hugging Face, https://huggingface.co/codavidgarcia/mola-150m/commit/fc92bea8ec5240050ae0eb52248187a198e9ea04
58. 手把手教你用Ratchet构建Phi3模型浏览器端应用：跨平台AI推理的, https://blog.csdn.net/gitblog_00660/article/details/151479689
59. Duplicate from microsoft/deberta-v3-small · zhihuiwu123/deberta-v3, https://huggingface.co/zhihuiwu123/deberta-v3-small/commit/48279c1729ce2750b3bfbf74df6054433b701231
60. 为什么bge-m3-zeroshot-v2.0 能读懂8192 tokens？上下文窗口与长, https://blog.csdn.net/gitblog_00218/article/details/168659561
61. [Performance] WebGPU EP: Conv3D uses a naive per-element, https://github.com/microsoft/onnxruntime/issues/34087
62. When Your AI Says “I'm Sure,” Check Whose Sure It Is - Medium, https://medium.com/@mbonsign/when-your-ai-says-im-sure-check-whose-sure-it-is-1900834561a5
63. https://blog.csdn.net/gitblog_00647/article/details/168884086
64. Implement experimental DP4a in Tint [42250522] - Chromium Issue, https://issues.chromium.org/42250522
65. [Web] WebGPU DP4A MatMulNBits gives wrong FP16 results on, https://github.com/microsoft/onnxruntime/issues/34078
66. [Web] I wonder why wgsl matmul kernel does not use subgroup, https://github.com/microsoft/onnxruntime/issues/26790
67. bug: Metal backend produces garbage output on AMD discrete, https://github.com/ggml-org/llama.cpp/issues/19563
68. Subgroup functionality should require the subgroups enable, https://github.com/gfx-rs/wgpu/issues/8202
69. Subgroup Implementation Tracking Issue · Issue #5555 · gfx-rs/wgpu, https://github.com/gfx-rs/wgpu/issues/5555
70. Learning wgpu-hal - help - The Rust Programming Language Forum, https://users.rust-lang.org/t/learning-wgpu-hal/127531
71. How should I pass f32 push constants? #524 - gfx-rs/wgpu-rs - GitHub, https://github.com/gfx-rs/wgpu-rs/issues/524
72. Use &[u8] instead of &[u32] for push constants #544 - wgpu-rs - GitHub, https://github.com/gfx-rs/wgpu-rs/issues/544
73. wgpu - Rust - Docs.rs, https://docs.rs/wgpu/
74. GitHub - ashutosh-rath02/sys1: A small, open 'System One' model, https://github.com/ashutosh-rath02/sys1
75. ggml-org/llama.cpp b8190 on GitHub - NewReleases.io, https://newreleases.io/project/github/ggml-org/llama.cpp/release/b8190
76. llama-cpp-pydist · PyPI, https://pypi.org/project/llama-cpp-pydist/
77. README.md · LJTSG/gemma-webgpu at main - Hugging Face, https://huggingface.co/LJTSG/gemma-webgpu/blame/main/README.md
78. ssm_conv.wgsl - GitHub, https://github.com/ggml-org/llama.cpp/blob/master/ggml/src/ggml-webgpu/wgsl-shaders/ssm_conv.wgsl
79. https://blog.csdn.net/gitblog_00398/article/details/141076828
80. Vulkan: vkCreateComputePipelines fails (VK_ERROR_UNKNOWN, https://github.com/ggml-org/llama.cpp/issues/28635
81. whisper.cpp Vulkan 后端源码解析：一份构建覆盖四大GPU 厂商的, https://blog.csdn.net/gitblog_00374/article/details/151912073?utm_source=gitcode_aigc_v1_t0&index=next&type=card&
82. Repository Wiki — generated by GitNexus - GitHub Gist, https://gist.github.com/983033995/658503cd48866b4915c7c7d80f73d79e
83. llama.cpp-dev/README-todo-counts.md at master · ggml ... - GitHub, https://github.com/ggml-org/llama.cpp-dev/blob/master/README-todo-counts.md
84. norm.comp - GitLab, https://gitlab.futo.org/keyboard/transcribe.cpp/-/blob/v0.0.2/ggml/src/ggml-vulkan/vulkan-shaders/norm.comp?ref_type=tags
85. Vulkan backend, glslc shader compilation errors (Ubuntu 24.04.3), https://github.com/ggml-org/llama.cpp/issues/16860
86. ollama v0.20.7 最新版更新详解：ROCm 7.2.1、Gemma4 渲染修复与, https://blog.csdn.net/weixin_48502062/article/details/160191540
87. PowerInfer/ggml-metal.metal at main - GitHub, https://github.com/Tiiny-AI/PowerInfer/blob/main/ggml-metal.metal
88. compile upstream's kernels as they ship · marcsun13/ggml-attn at, https://huggingface.co/marcsun13/ggml-attn/commit/062729c9f47bb7265e0069edc24e3ca3913572fa
89. You probably shouldn't train a language model in your browser, https://vin.how/blog/train-a-language-model-in-your-browser
90. 深度探索Ratchet量化技术：浏览器端高效模型部署的关键-CSDN博客, https://blog.csdn.net/gitblog_01145/article/details/151778554
91. Releases · Looong01/onnxruntime-rocm-build - GitHub, https://github.com/Looong01/onnxruntime-rocm-build/releases
92. Vulkan confused by push_constants binding with separate ... - GitHub, https://github.com/gfx-rs/wgpu/issues/6562
93. Testing – wgpu wiki - Factory.ai, https://factory.ai/open-source-wikis/wgpu?page=how-to-contribute%2Ftesting.md
94. wgpu/CHANGELOG.md at trunk - gfx-rs - GitHub, https://github.com/gfx-rs/wgpu/blob/trunk/CHANGELOG.md
95. Vulkan backend is much slower than dx12 (consumed time is 6x!), https://github.com/gfx-rs/wgpu/discussions/9020
96. Create an IR based MSL Generator [42251016] - Chromium Issue, https://issues.chromium.org/issues/42251016
97. Limits in wgpu - Rust, https://doc.qu1x.dev/bevy_trackball/wgpu/struct.Limits.html

> **Note:** the numbering follows the original reports. Entries without a URL (marked “source not identified in the report”) were kept as they were; no URLs were invented. Some links may have changed since Nov/2026.

</details>

---

<a id="apendices"></a>
## 13. Appendices

<a id="apendice-a"></a>
### 13.A Model configuration table

| Field | Ettin-150M | Laya-Multilingual | Von-1.3 | d1-omni (backbone) | Laya-English | DeBERTa-v3-base | DeBERTa-v3-large |
|---|---:|---:|---:|---:|---:|---:|---:|
| `num_layers` | 22 | 22 (+2 head) | 28 | 16 | 28 (+2 head) | 12 | 24 |
| Attention | 8 global + 14 local W=128 | 8 + 14 W=128 | 10 + 18 W=128 | 10 ShortConv + 6 GQA | 10 + 18 W=128 | 12 global disentangled | 24 global disentangled |
| `H` | 768 | 768 | 1024 | 1024 | 1024 | 768 | 1024 |
| `I` | 1152 (GeGLU) | 1152 (GeGLU) | 2624 (GeGLU) | 4608 (SwiGLU) | 2624 (GeGLU) | 3072 (GELU) | 4096 (GELU) |
| Q / KV heads | 12 / 12 | 12 / 12 | 16 / 16 | 16 / 8 | 16 / 16 | 12 / 12 | 16 / 16 |
| `head_dim` | 64 | 64 | 64 | 64 | 64 | 64 | 64 |
| `vocab_size` | 50,368 | 256,000 | 50,368 | 65,536 | 50,368 | 128,100 | 128,100 |
| `max_seq_len` | 7,999 | 8,192 | **512 (training); backbone 8,192** | 16,384 | 8,192 | 512 | 512 |
| RoPE global / local | 160,000 / 160,000 | 160,000 / 160,000 | 160,000 / 10,000 | θ = 1,000,000 (LFM2) | 160,000 / 10,000 | relative | relative |
| Normalization | Pre-Norm; layer 0 without `attn_norm` | same | same | RMSNorm (qNorm/kNorm) | same | Post-Norm/relative | Post-Norm/relative |
| Activation | GeGLU | GeGLU | GeGLU | SwiGLU | GeGLU | GELU | GELU |
| Total parameters | 149.01M | 321.94M | 395.83M | 381.00M | 420.78M | 183.83M | 434.01M |
| Backbone parameters | 110.33M | 125.33M | 343.20M | 313.89M | 369.20M | 85.06M | 302.31M |
| Embeddings | 38.68M | 196.61M | 51.58M | 67.11M | 51.58M | 98.77M | 131.70M |
| License | MIT (encoder) | Apache-2.0 | Apache-2.0 | LFM Open v1.0 | Apache-2.0 | MIT | MIT |

> **Caution:** the `max_seq_len` values for DeBERTa and Von are the training defaults; the runtime may accept more, but quality outside the trained context is not guaranteed. ModernBERT supports 8,192; d1-omni, 16,384. **Sums:** for Von, 343.20M (backbone) + 51.58M (embeddings) = 394.78M; the 395.83M total includes ~1.05M from the `OptionMarkerScorer` head, which is not in the “backbone” column. For Ettin, 110.33M + 38.68M = 149.01M; the 111.32M figure in report 1 includes the decision head (~1M).

<a id="apendice-b"></a>
### 13.B Equations and pseudocode

#### Arithmetic intensity and roofline

```text
I = FLOPs / bytes
compute_time = FLOPs / (TFLOPS × 1e12)
memory_time = bytes / (GB/s × 1e9)
time ≈ max(compute_time, memory_time)
ridge_point = TFLOPS × 1e12 / (GB/s × 1e9)
```

#### Online softmax (FlashAttention-2)

For each block `j` of K/V:

```text
m_new = max(m_i, max_j(s_ij))
alpha = exp(m_i - m_new)
l_i   = alpha * l_i + sum_j exp(s_ij - m_new)
acc_o = alpha * acc_o + sum_j exp(s_ij - m_new) * v_j
m_i   = m_new
```

At the end: `out = acc_o / l_i`. All operations in f32; `s_ij` can be computed in f16 and converted to f32 before the max.

#### SOM mask

```text
diag_visible = (opt_j == 0) || (opt_i == opt_j)
win_visible  = is_global || |pos_i - pos_j| <= 64
valid        = diag_visible && win_visible
score        = valid ? raw_dot * scale : -FLT_MAX
```

#### Von calibration

```text
H_norm = H(p_raw) / log(K)
T = clamp(bias + w_entropy*H_norm
          + w_log_tokens*(log10(state_len)*0.25)
          + w_n_options*(K*0.125), 0.3, 12.0)
p_cal = softmax(logits / T)
confidence = p1 - p2
```

Coefficients: `bias=2.0151`, `w_entropy=-3.2369`, `w_log_tokens=11.4916`, `w_n_options=-3.5574`.

#### Noul band

```text
if p >= 0.5: p_out = 0.8 + 0.1*(p - 0.5)
if p <  0.5: p_out = 0.2 - 0.1*(0.5 - p)
```

#### Laya

```text
T_choice_11plus = clamp(0.1006, 0.5, 5.0)
act_probability = ignore (saturated at 1.0; issue #185)
confidence = p1 - p2
```

#### d1-omni

```text
T_choice: 1.7465 (2 options) · 1.3999 (3–5) · 1.1751 (6–10) · 1.3725 (11+)
T_noul: 1.6663
T_score: 1.7301 (3–5 levels) · 1.0 (6–10)
```

#### ShortConv (LFM2)

```text
h = RMSNorm(x)
[B, C, x_in] = Linear(h)          # 3H outputs, no bias
Bx = B * x_in
conv = depthwise_conv1d(Bx, groups=H, kernel=3, padding=1)
y = conv * C
out = Linear(y) + x
```

#### FP16-safe RMSNorm

```text
# Instead of sum(x^2) in f16 (overflow > 65504):
scale = 2^k such that max|x| * scale < 1
x' = x * scale
ms = sum(x'^2) / H            # accumulate in f32; RMSNorm does not subtract the mean
y  = x' * rsqrt(ms + eps*scale^2) * weight
```

#### Score and confidence

```text
E[score] = sum_m m * p_m
confidence = max(p1 - p2, 0)
entropy_norm = -sum_m p_m*log(p_m) / log(K)
```

<a id="apendice-c"></a>
### 13.C Figures

The five figures below are the infographic pages from the reports. They are in `docs/figures/` and are the visual version of the tables in this section.

**Figure 1 — Memory breakdown and roofline scalability.**

![Memory breakdown and roofline scalability](docs/figures/fig-01-memoria-roofline.png)

*What to look for:* embedding offload reduces the Ettin-150M **backbone** to 112.8 MiB and the Laya **backbone+head** to 127.1 MiB in Q8_0, both below the 128 MiB W3C slab; the lower panel shows single-pass latency and the 240-token ceiling for the 50 ms SLA on mobile.

**Figure 2 — WebGPU ecosystem telemetry in 2026.**

![WebGPU ecosystem telemetry](docs/figures/fig-02-telemetria-webgpu-2026.png)

*What to look for:* coverage of `shader-f16` (94.15%) and `subgroups` (69.54%), the distribution of `maxStorageBufferBindingSize` (95% ≥322 MiB; 16% ≥2 GiB), and the dispatch cost per operation (30 µs Vulkan / 51.5 µs Metal / 95.5 µs total).

**Figure 3 — Quantitative comparison of engines.**

![Quantitative comparison of engines](docs/figures/fig-03-comparativo-motores.png)

*What to look for:* the proposed engine (not yet measured) has a 0.4 MB binary, 0.25 s of compilation, and 12.4 ms (Ettin) / 29.5 ms (d1-omni) as **targets**, versus ONNX Runtime's measured 23.5 MB / 11 s / 35 ms.

**Figure 4 — VRAM footprint and FLOPs in a single pass.**

![VRAM footprint and FLOPs](docs/figures/fig-04-vram-flops.png)

*What to look for:* in Q4_K, every model fits in 1–2 buffers of 128 MiB; ModernBERT's hybrid attention and LFM2.5's short convolutions reduce the quadratic cost compared with DeBERTa-v3.

**Figure 5 — d1-omni-600M latency.**

![d1-omni-600M latency](docs/figures/fig-05-latencia-d1-omni.png)

*What to look for:* a 128-token decision takes 11.5 ms on M4 Max Metal, 29.6 ms on the S26 NPU, and 42.0 ms on the GPU in FP16; the `decide_<L>` graph scales from 67 ms (L256) to 163.7 ms (L2048) on the M4 Max, and the FP16-safe rewrite cuts L2048 from 1,321.6 ms to 778.1 ms on the S26.

<a id="divergencias"></a>
### 13.D Divergences between the reports and confidence level

The two PDFs were produced around the same time, but they are not identical. This table records the differences and this README's editorial decision.

| Topic | Report 1 | Report 2 | Decision in this README |
|---|---|---|---|
| d1-omni: backbone parameters | **380.73M** | **381.00M** (table) | Use “380.73M” in the text and “381.00M” in the table, rounding; the difference is 0.07% |
| d1-omni: multimodal total | 587M | 587.00M | 587M |
| d1-omni: Q4 footprint | 240 MB (ONNX) | 314.89 MiB (Q4_K, multimodal) | State the format explicitly: 240 MB is ONNX Q4; 314.89 MiB is the reference Q4_K `.sombin` |
| **d1-omni: layers** | **18 blocks** (p. 6/8) | **16** (10 ShortConv + 6 GQA) | LiquidAI's official `config.json` (checked on 2026-11-19) confirms `num_hidden_layers: 16` and `layer_types` with 10 `conv` + 6 `full_attention`. **We adopt 16; report 1 is wrong on this point.** |
| **d1-omni: temperatures/projector** | 1.7465→1.1751; projector 2560 | same | The official config specifies `choice:2=1.7465`, `choice:3-5=1.3999`, `choice:6-10=1.1751`, `choice:11+=1.3725`, `noul:2=1.6663`, `score:3-5=1.7301`, `score:6-10=1.0`; `projector_hidden_size=2048`. We adopt the config. |
| ModernBERT/Ettin: layers | 22 (base) | 22 (base) / 28 (large) | Consistent; the confusion is base vs. large |
| Von: parameters | 395.0M | 395.83M | 395.83M in the table; 395M in the text. The sum 343.20M + 51.58M = 394.78M; the OptionMarkerScorer head (~1M) is missing |
| Ettin: parameters | 150.0M (38.68M + 111.32M) | 149.01M (38.68M + 110.33M) | The ~1M difference is the decision head: 110.33M is the encoder backbone; 111.32M includes the head. 112.8 MiB uses the second split |
| Laya: parameters | 322.0M | 321.94M | 322M, rounded |
| Laya: layers | 22 + 2 head | 22 + 2 head | Consistent |
| **Submission strategy** | **3 submits** (7–8 layers) | **1 submit** (single `CommandEncoder`/`ComputePass`) | **We adopt 3 submits, one `ComputePass` per chunk** ([3.5](#ponte)). Single-submit is a benchmark baseline/opt-in; the three production failures in report 1 justify the cost of ~2 extra dispatches |
| **Embedding location** | **Section A/OPFS**, only `S` active vectors on the GPU | `tok_embeddings` in the static slab | **We adopt Section A/OPFS** ([3.1](#armazenamento), [6.3](#sombin)). With 196.61M embeddings, Laya would not fit in a 128 MiB binding; the static slab holds only `embed_norm` + `final_norm` + head |
| **Q4_K vs. Q4_0** | Q4_0 repacked in the runtime | Q4_K in the layout/kernels | **Q4_K is a source/read format; the runtime executes Q8_0/Q4_0** ([6.3](#sombin)). The header accepts `quant_type=3` to identify the source, but the loader rejects on-the-fly Q4_K |
| **Units** | “MB” in several tables | “MB” that are MiB | **Table 1 ([5.2](#vram)) is the canonical one, in MiB.** The W3C limit is 128 MiB = 134,217,728 B; Laya at 127.1 MiB has only 0.74% headroom |
| **FLOPs at S=1,024** | — | 257.30 / 755.38 / 614.29 GFLOPs | **Not reconcilable** (d1 614.29 < 4×162.75; Ettin linear 3.96× and attention 10.4×). Do not use for sizing; the S=256 column is the canonical one |
| Von: status | “discontinued” | “archived” | Treat as **discontinued/archived**; not a target |
| Ettin: Q8_0 | 112.8 MiB (backbone) | 150.99 MiB (total) | 112.8 MiB is the **backbone without embeddings**; 150.99 MiB is the full model |
| Laya: Q8_0 | 127.1 MiB (backbone+head) | 326.21 MiB (total) | 127.1 MiB is **after offload**; 326.21 MiB is the full model |
| Browser dates | Safari 26.0 15/09/2025 | same | Consistent |
| WebGPU coverage | 88.6–89.46% | 89.46% | Use the range |
| References | 95 | 97 | Keep both; 192 entries in the appendix |

**Confidence level:**

- **High (checked against a primary source on 2026-11-21 — see [research/ERRATA.md](research/ERRATA.md)):** WebGPU default limits, model geometry (layers, dimensions, vocabulary), licenses, and the existence of the checkpoints. The audit found and fixed errors precisely in items this list treated as safe: Ettin's local RoPE θ, Ettin's context and license, the date of WebGPU on iOS, and the size of the `.sombin` header.
- **Medium:** latencies and footprints measured by third parties; they vary with device, browser, driver, temperature, and model version.
- **Low/speculative:** universal “SLA” numbers; future NPU/WebNN coverage; some sources not identified in the reports.

**What this README does not do:** it does not reproduce the benchmarks, does not validate the licenses of each checkpoint, and does not guarantee that the 2026 numbers will hold in 2027. It preserves the **documented state of the art** and the **engineering decisions** so that the implementation can be measured again.

<a id="apendice-e"></a>
### 13.E License, citation, and acknowledgments

**License.** The code and documentation in this repository are distributed under the **Apache License 2.0**. See [LICENSE](LICENSE) and [NOTICE](NOTICE). The model weights have their own licenses; this repository does **not** redistribute them.

**How to cite:**

```bibtex
@misc{somwebcore2026,
  title        = {SOM WebCore: single-pass WebGPU/Wasm32 inference for
                  System One Models and abstract conditionals (JEV)},
  author       = {Kl{\"u}ser, Frederico},
  year         = {2026},
  howpublished = {\url{https://github.com/frederico-kluser/som-webcore}},
  note         = {v0.3.0, alpha}
}
```

**Acknowledgments.** Thanks to the Google Chrome built-in AI team, for the Decisions API and the `laya` backend ([who made it](#origem)); to the original research compiled in the two PDFs; to the ModernBERT, Ettin, Laya, Liquid AI, and Von teams for opening up models and documentation; to the wgpu, Dawn, Naga, llama.cpp, ONNX Runtime, Burn, fusor-ai, Pooled.run, and ruNNtime projects for the techniques and fixes that made this blueprint possible; and to everyone who tests the numbers on real hardware.

**Disclaimer.** This project is not affiliated with TypeSafe AI, Liquid AI, LightOn, JHU CLSP, ConvAI Innovations, Hugging Face, Google, Apple, Mozilla, or Microsoft. Product names belong to their owners. Nothing here is legal advice; check the model licenses before using them.

<a id="apendice-f"></a>
### 13.F Table 3 — where to copy kernels and patterns from (without importing dependencies)

Report 2 devotes Pillar 4 to mapping **what to study and translate** from open projects, without adding ML dependencies to the bundle. This is the condensed version; the paths are those of the source repository as of the report's date.

| Project | Files/paths to study | Pattern to extract for SOM WebCore |
|---|---|---|
| `ggml-org/llama.cpp` (ggml-webgpu) | `wgsl-shaders/mul_mat.wgsl`, `mul_mat_reg_tile.wgsl`, `mul_mat_subgroup_matrix.wgsl`, `flash_attn.wgsl`, `rms_norm*.wgsl`, `rope*.wgsl`, `glu.wgsl`, `ssm_conv.wgsl`, `conv2d_dw.wgsl` | Register tiling; `compute_2d_workgroups()`; simplified FA; GLU `INPLACE`; depthwise conv for `LFM2ShortConv` |
| `ggml-org/llama.cpp` (ggml-vulkan) | `mul_mat_vec_q4_K.comp`, `mul_mat_vec_q8_0.comp`, `mul_mm.comp`, `flash_attn*.comp`, `norm.comp`, `rope_neox.comp`, `rope_funcs.glsl` | Q4_K/Q8_0 unpacking; online softmax with block mask skipping; `vec2(sum_x, sum_x2)` in `norm.comp`; RoPE NeoX |
| `ggml-org/llama.cpp` (ggml-metal) | `ggml-metal.metal`: `kernel_mul_mm`, `kernel_mul_mv_q4_K_f32`, `kernel_mul_mv_q8_0_f32`, `kernel_flash_attn_ext`, `kernel_flash_attn_ext_vec` | `simd_sum`/`simd_max`; `simdgroup_half8x8`; cast fix `if (simd_max(float(sm[tiisg])) <= -65504.0f)` |
| `wfzyx/von` + `NandhaKishorM/laya` | `src/von/models/option_marker.py`, `src/von/backends/option_marker_backend.py`, `src/von/server.py`, `src/von/api.py`, `laya_mlx/model.py`, `laya_mlx/common.py` | 4-step Option-Marker; `split_digits`; `_neutralise`; `independent_options`; position ID reset; 60/40 truncation; calibration |
| `FL33TW00D/ratchet` | `crates/ratchet-core/src/quant.rs`, `crates/ratchet-core/src/gpu/` | Aligned Q8_0F/Q8_0H/Q4_0 binary layout; in-place memory detection |
| `microsoft/onnxruntime` (WebGPU EP) | `onnxruntime/core/providers/webgpu/`, `js/web/lib/wasm/jsep/webgpu/ops/matmulnbits.ts`, `dp4a_quantize.wgsl.template` | `BlockwiseMatMulNBits32`; `DP4AMatMulQuantize`; `DP4ASmallM` (PR #27910); `workgroupUniformLoad` |
| `gfx-rs/wgpu` + `google/dawn` | `wgpu/examples/features/src/uniform_values/`, `PipelineCompilationOptions`, issue #8556 (immediates), `dawn/test/tint/builtins/gen/literal/dot4I8Packed/`, `.../var/workgroupUniformLoad/` | Dynamic offsets; `bytemuck::Pod` for `set_push_constants`; override constants; canonical syntax of `dot4I8Packed`/`workgroupUniformLoad` |

> **Golden rule of Pillar 4:** extract the **algorithm** and the **bit layout**, not the dependency. Each row above must become a numerical parity test against a CPU reference before it enters the runtime.

---

<div align="center">

**SOM WebCore** · *decision intelligence should be a browser primitive, not a cloud bill.*

[Back to top](#som-webcore) · [Manifesto](#manifesto) · [Roadmap](#roadmap) · [Contribute](#contribuir)

</div>
