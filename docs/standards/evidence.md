# Evidence package for the Decisions API

This document collects the measurements behind the SOM WebCore claim: the Decisions API can run a decision model in the browser, on the device, across engines, with published parity and cost. It is written for browser implementers and standards participants. Every number is labeled per the project [methodology](../METHODOLOGY.md#rotulos) and points to the command or raw result that reproduces it.

**Status at 2026-12-11.** The browser matrix has six combinations and three engines (Chromium, WebKit and Gecko), and the multilingual Laya now has a measured row on a physical iPhone, in Safari and in Brave ([the report](../reports/iphone-2026-12-11.md)). The Safari measurement of the matrix runs on a Mac mini M1 with macOS 27.2 and Safari 27.2. The quality numbers are still provisional: the answer keys await the owner's review (`C-09`/`R-08`). A physical Android device is out of this cycle by the owner's decision. The gaps are listed in [Limitations](#7-limitations).

## 1. Where it runs

The model is the multilingual Laya (`laya-multilingual`, revision `44240c3`, F16, 643,835,514 B) running on our WebGPU engine over the library's `DecisionModel`-compatible surface. No network request happens during `decide()`.

| Engine | Compiler / device | Parity Δp max. | Top-1 | Warm `decide()` p50 / p95 | Raw result |
|---|---|---|---|---|---|
| Chromium 158 (Chrome stable), Windows, RTX 4070 | Tint / D3D12 | 1.73e-5 | 156/156 | 38 / 67 ms | [`…-chrome-stable-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-chrome-stable-r1.json) |
| Chromium 160 (Chrome Canary), Windows, Intel UHD | Tint / D3D12 | 1.10e-5 | 156/156 | 293 / 1.21 s | [`…-chrome-canary-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-chrome-canary-r1.json) |
| Gecko 160 (Firefox), Windows | Naga / GPU chosen by Firefox | 1.24e-5 | 156/156 | 402 / 1.41 s | [`…-firefox-160-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-firefox-160-r1.json) |
| WebKit (Safari 27.2), Mac mini M1, Metal | WebKit MSL / Apple M1 | 7.22e-6 | 156/156 | 198 / 757 ms | [`…-safari-27.2-r1`](../../bench/results/2026-12-02-r09-laya-multilingue-safari-27.2-r1.json) |
| WebKit 26.6.3 (Safari) and 26.7.3 (Brave), **iPhone** | WebKit MSL / Apple GPU | 8.47e-6 | 156/156 | 205.5 / 897 ms | [`…-iphone-webkit-safari-r1`](../../bench/results/2026-12-11-iphone-webkit-safari-r1.json), [`…-brave-r1`](../../bench/results/2026-12-11-iphone-webkit-brave-r1.json) |
| Chromium 160 on the Android emulator (host GPU via Vulkan) | Tint / Vulkan | 1.24e-5 | 156/156 | 27.6 / 62.2 ms | [`…-emulador-chromium160-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-emulador-chromium160-r1.json) |

The parity budget is Δp ≤ 1e-3 for the F16 model, with top-1 equal whenever the reference margin is ≥ 0.01. All combinations meet it; 153/153 is the count restricted to that margin. The full matrix, the repetitions and the negatives (`availability() === "unavailable"` without WebGPU) are in the [compatibility matrix](../reports/compat-matrix.md). **[MEASURED]**

The same table in the other direction: the same WGSL runs through Tint (Chromium), Naga (Gecko) and the WebKit compiler, with the parity intact. That is the cross-engine evidence a standard needs. **[MEASURED]**

## 2. Minimal hardware and real devices

- **Mac mini M1, 16 GB [MEASURED]:** Safari 27.2, macOS 27.2, WebGPU over Metal; `navigator.gpu` and `requestAdapter()` confirmed in the [probe](../../bench/results/2026-12-02-a05-sonda-safari-macmini.json). Warm p50/p95 198/757 ms; the model occupies 269.5 MB of GPU; the second run reuses the OPFS copy. This is a low-power desktop, not a server.
- **Android emulator [MEASURED]:** Chromium 160 on the Android 16 emulator, host GPU via Vulkan; p50/p95 27.6/62.2 ms. It measures the engine and the device band, not a phone GPU.
- **Real iPhone [MEASURED]:** the owner's iPhone runs the multilingual Laya in Safari and in Brave over WebGPU: parity **8.47e-6**, top-1 **156/156**, warm `decide()` **205.5 / 897 ms** p50/p95, **269.5 MB** of live GPU returned by `destroy()`, and 3/3 create/decide/destroy sessions in both browsers; the 678 MB catalog is downloaded and verified block by block in ~60 s over the local Wi-Fi ([report](../reports/iphone-2026-12-11.md), raw results in [`bench/results/`](../../bench/results/)). The first functional run, without timings, is the [record of 2026-12-02](../reports/iphone-real-2026-12-02.md).

The owner decided on 2026-12-02 not to add a physical Android device in this cycle; the capacity report ([`C-10`](../reports/capacidade.md)) records the gap. **[REPORTED: owner decision]**

## 3. Quality

The quality evaluation is on two independent sets of 311 typed decisions each (pt-BR and English), written before seeing the model outputs. The answer keys await the owner's review, so the numbers below are **provisional**. **[MEASURED, provisional]**

| Language | Accuracy (95% CI) | ECE as published → fitted temperatures | Report |
|---|---|---|---|
| pt-BR | 65.3% (59.8–70.4%) | 0.152 → 0.064 | [C-09](../reports/avaliacao-ptbr.md) |
| English | 64.0% (58.8–69.5%) | 0.156 → 0.053 | [R-08](../reports/avaliacao-en.md) |

The calibration decision (`R-11`) waits for that review. The project does not claim these numbers are final, and does not compare them with the model vendor's numbers as if they were the same corpus.

## 4. Cost

- **Download:** 643,835,514 B for the F16 weights plus the tokenizer and configs; 10 requests from a local server and ~4.5 minutes over a 2.4 GHz Wi-Fi in the iPhone run. **[MEASURED]**
- **GPU memory:** 269.5 MB live after warm-up, with the embedding table outside the GPU (`C-03`). **[MEASURED]**
- **Time:** from 38 ms (RTX 4070, Chrome) to 402 ms (integrated GPU, Firefox) warm p50; Safari on the M1 is 198 ms. Latency is measured and published, never a gate. **[MEASURED]**
- **Storage:** the weights live in the OPFS, verified block by block; the second visit needs zero bytes of weights from the network (`A-02`). The Cross-Origin Storage would let one download serve every site; that API has not shipped in any browser in 2026, and the WebKit and Mozilla positions are adverse ([`A-11`](../reports/armazenamento-compartilhado.md)). **[REPORTED]**

## 5. Integrations

The project's own integrations are the three below; they are marked as project examples because there is no third-party integration yet. A third-party integration needs the owner's outreach (`S-04`).

1. **Local playground** (`examples/playground/`): the Decisions API editor with `boolean`, `choice` and `score`, a real `availability()` check, the download states and the on-device result. It runs from `npm run playground` and served the model to the owner's iPhone. **[MEASURED]**
2. **Public demo** (`examples/decision-demo/`, GitHub Pages): the browser demo built from the same packages, published in the `v0.3.0` release. **[MEASURED]**
3. **SDK examples** (`examples/`): Vite, webpack and Next.js consumers of the npm package, covering the same API from the package entry point ([`A-08`](../reports/sdk-alpha.md)). **[MEASURED]**

## 6. Reproduce it

```bash
# the bench server and the matrix (see bench/spike-mobile/README.md)
cd bench/spike-mobile
SOM_MODEL_CACHE=/Volumes/Ext2TB/Caches/som-webcore/models node serve.mjs --port 8392 --no-compress

# Chromium, Gecko and the WebKit/Safari row (the Safari row needs the Mac mini and the
# lab=no-gesture harness mode while Safari has no authorized remote automation)
bash bench/spike-mobile/matrix-r09.sh --browsers stable,edge,canary,firefox
python3 bench/harness/parity.py bench/results/2026-12-02-r09-laya-multilingue-safari-27.2-r1.json laya-multilingual
```

The exact commands for the Safari run, including the model cache, the block manifest and the `lab=no-gesture` mode, are in [`bench/spike-mobile/MACMINI.md`](../../bench/spike-mobile/MACMINI.md#10-macos-safari-272-with-laya-a-05--2026-12-02).

## 7. Limitations

- **No physical Android device:** the emulator covers the engine and the device band, not a phone GPU or thermal envelope.
- **iOS:** measured in two browsers on one phone (Safari and Brave), one run each, with `lab=no-gesture` on Safari; no 20-session soak, no frame watching, and the device model is not exposed to the page.
- **Quality:** provisional until the owner reviews the 622 answer-key items.
- **Safari automation:** the matrix uses the harness's `lab=no-gesture` mode because the Mac mini has no authorized Safari WebDriver session; the production path still requires the user gesture.
- **Third-party integrations:** none yet; the three above are the project's own.

## References

- [Compatibility matrix](../reports/compat-matrix.md) · [alpha report](../reports/alpha.md) · [capacity report](../reports/capacidade.md)
- [ADR 0017 — G2: follow with caveats](../adr/0017-g2-seguir-com-ressalvas.md) · [ADR 0018 — Mac mini as the Safari bench](../adr/0018-bancada-mac-mini.md)
- [Decisions API alignment](decisions-api-alignment.md) · [prior art](prior-art.md)
