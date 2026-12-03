# PoC v0.1.0 report (`P-14`)

Activity `P-14` of the [roadmap](../../ROADMAP.md#m1): the engine (the library on top of the in-house engine, `K-05`) and the baseline (ONNX Runtime Web 1.31.1, `P-12`), measured by the same [harness](harness-de-benchmark.md), with an explicit conclusion against each criterion of [G1](../../ROADMAP.md#g1). Measured between 2026-11-30 and 2026-12-01 on this machine; every number comes from a file in `bench/results/` and carries a label, as in the [methodology](../METHODOLOGY.md#rotulos).

## 1. Environments

| Environment | What it is | What it is for here |
|---|---|---|
| Windows 11, **Chrome stable 158.0.8127.38**, NVIDIA RTX 4070 Laptop (`lovelace`), D3D12 | the browser the user has; Chrome stable uses the NVIDIA by default on this machine | the G1 reference desktop |
| Windows 11, Chrome Canary 160, **Intel UHD** (Xe, `gen-12lp`), D3D12 | the integrated GPU, the closest to a modest device | the second desktop environment |
| Windows 11, Chrome Canary 160, RTX 4070, D3D12 | the same NVIDIA in Canary (Windows per-app GPU preference) | to check the stable one |
| Chromium 160 in the Android emulator, Vulkan through the RTX 4070 | the real Chrome for Android on top of a desktop GPU | operation, safeguards, memory (PSS) and order of magnitude — **not** phone latency |
| emulated iPhone profile ([`iphone.json`](../../bench/harness/profiles/iphone.json)) | the limits, the Wasm slots and the GPU cap measured on the owner's iPhone, applied in Chromium | the iPhone safeguards, as a cap — **not** an iPhone measurement |

**Not measured** ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)): iPhone Safari, Chrome on the Mac (Metal) — the Mac mini is not available by the owner's decision — and an Android with a phone GPU (Adreno, Mali). They stay as external pending items in each criterion that asks for them.

## 2. The numbers, side by side

Same protocol, same corpus (66 items, 156 questions from milestone T), same model. Warm latency p50 / p95 / p99 (min–max of the runs); first decision = from navigation to the first answer **[MEASURED]**:

| Environment | Engine | Parity (max Δp · top-1) | Warm | 1st decision, model stored | Code over the network | Worst frame · long tasks | Consecutive sessions |
|---|---|---|---|---|---|---|---|
| Chrome stable, RTX 4070 | **library** ([1](../../bench/results/2026-11-30-p14-chrome-stable-core-som-1.json) [2](../../bench/results/2026-11-30-p14-chrome-stable-core-som-2.json) [3](../../bench/results/2026-11-30-p14-chrome-stable-core-som-3.json)) | 5.2e-3 · 155/156 | **6.8–6.9 / 9.0–9.3 / 10.4–10.9 ms** | **0.54 s** | **0.08 MB** | 4 ms · 0 | 20/20 |
| Chrome stable, RTX 4070 | ORT WebGPU `fp32` ([1](../../bench/results/2026-11-30-p14-chrome-stable-ort-webgpu-fp32-1.json) [2](../../bench/results/2026-11-30-p14-chrome-stable-ort-webgpu-fp32-2.json) [3](../../bench/results/2026-11-30-p14-chrome-stable-ort-webgpu-fp32-3.json)) | 4.8e-2 · 154/156 | 36.0–36.1 / 55.6–57.7 / 148.4–183.5 ms | 1.43–1.48 s ¹ | 4.37 MB | 5 ms · 0 | 20/20 |
| Chrome stable, CPU | ORT Wasm `fp32` ([1](../../bench/results/2026-11-30-p14-chrome-stable-ort-wasm-fp32-1.json)) | 1.6e-6 · 156/156 | 36.1 / 298.8 / 532.5 ms | 0.86 s ¹ | 2.49 MB | 542 ms · 75 | 20/20 |
| Canary, Intel UHD | **library** ([P-11](harness-de-benchmark.md#3-the-numbers-on-this-machine), 5 runs) | 5.2e-3 · 155/156 | **15.3–16.2 / 58.8–60.0 / 79.1–82.2 ms** | **0.75–0.80 s** | **0.08 MB** | 4.5–12.2 ms · 0 | 20/20 |
| Canary, Intel UHD | ORT WebGPU `fp32` ([P-12](baseline-ort.md#2-results-on-the-computer)) | 4.8e-2 · 154/156 | 43.1–44.8 / 188.7–192.1 / 323.7–327.2 ms | 3.1 s ¹ | 4.37 MB | 5 ms · 0 | 20/20 |
| Canary, RTX 4070 | **library** (P-11) | 5.2e-3 · 155/156 | 6.8–7.0 / 9.0–9.7 / 10.0–11.0 ms | 0.67–0.69 s | 0.08 MB | 4.4–7.0 ms · 0 | 20/20 |
| Canary, RTX 4070 | ORT WebGPU `fp32` (P-12) | 4.8e-2 · 154/156 | 35.7–36.2 / 54.6–61.5 / 181.1–187.4 ms | 1.48 s ¹ | 4.37 MB | 5–18 ms · 0 | 20/20 |
| Android emulator | **library** (P-11) | 5.2e-3 · 155/156 | 16.0–28.4 / 38.0–48.6 / 46.5–53.1 ms | 1.9–2.3 s | 0.08 MB | 33–50 ms · 0 | 20/20 |
| Android emulator | ORT WebGPU `fp32` (P-12) | 4.8e-2 · 154/156 | 241 / 765 / 1,409 ms | 8.7 s ¹ | 4.37 MB | 83 ms · 0 | 20/20 |

¹ The ONNX Runtime through the milestone T polyfill downloads the graph on every page, from the local server; with `cache=1` the browser did not keep it either (68 MB transferred again, [`…-cache-1`](../../bench/results/2026-11-30-p14-chrome-stable-ort-webgpu-fp32-cache-1.json)). The local transfer is ~0.1 s; the ONNX Runtime session's `create()` alone takes **0.95 to 0.97 s** in Chrome stable — more than the library's entire first decision **[MEASURED]**.

The library appears with the default artifact (`q8f16`, 8 bits); the baseline in `fp32`, the variant the G1 criterion names. ONNX Runtime with the 8-bit graph (`q8emb32-f16`) has the same latency as in `fp32` ([P-12](baseline-ort.md)).

## 3. The G1 criteria

### Functional

| Criterion | Conclusion | Evidence |
|---|---|---|
| `boolean`, `choice` and `score`, from 2 to 16 options, up to 1,024 tokens, through the library's `DecisionModel`, with WebGPU, in iPhone Safari and in desktop Chrome stable | **meets it in Chrome stable**; **not measured** in iPhone Safari | Chrome stable 158: the demo (the library's `DecisionModel`) decided a 1,056-token text with questions of 2, 4, 5 and 16 options in 26 ms, distributions summing to 1 ([`2026-11-30-demo-limites-chrome-stable`](../../bench/results/2026-11-30-demo-limites-chrome-stable.json)); the corpus's 66 items in the three types through the harness; on Dawn, 1,054 tokens with 16, 2, 2 and 5 options (`packages/core/test/limits.webgpu.js`) **[MEASURED]** |
| **Parity** on the golden corpus (≥ 300 requests) | **meets it** | 344 requests: `f32` Δp 1.5e-6 to 3.7e-6, `f16` 7.6e-4 (Δ score ≤ 1.8e-3, Δ confidence ≤ 7.6e-4), `q8f16` 9.1e-3 and top-1 99.42%; top-1 identical in 300/300 with margin ≥ 0.01 ([K-02 report](motor-de-decisao.md)) **[MEASURED]** |
| **Shape** equal to Chrome's | **meets it** | 72 out of 72 validation cases and the session identical to Chrome 160's native capture, in Canary and in the emulator's Chromium ([K-05 report](decisionmodel-no-motor.md)) **[MEASURED]** |
| **Local:** no request in `decide()`; weights by SHA-256 | **meets it** | 0 requests on the page and in the worker in 20 decisions ([`2026-11-30-demo-sem-rede-chrome-canary-rtx4070`](../../bench/results/2026-11-30-demo-sem-rede-chrome-canary-rtx4070.json)); SHA-256 block by block of 4 MiB before the GPU ([K-03](memoria-do-motor.md)) **[MEASURED]** |

### No memory blockers

| Criterion | Conclusion | Evidence |
|---|---|---|
| **Load:** JS heap peak ≤ 2 blocks + 16 MiB (24 MiB) | **meets it** | ≤ 9.69 MiB in Chrome Canary, ≤ 9.36 MiB in the emulator, over 30 loads each ([K-03/K-04](memoria-do-motor.md)) **[MEASURED]** |
| **Session:** 1,000 decisions without `device.lost`, stable memory, no buffer or bind group per decision | **meets it** | 1,000 decisions within 0.021 MiB (Node) and 0.044 MiB (Chrome); buffers 17 → 17, bind groups 64 → 64 ([K-04](memoria-do-motor.md)) **[MEASURED]** |
| **Release:** GPU at zero after `destroy()`; 10 cycles without accumulating | **meets it** | 0 B after the last `destroy()` (K-05); 20 cycles `create()` → 5 decisions → `destroy()` in every environment, with the same bytes (P-11) **[MEASURED]** |
| **iPhone:** 10 consecutive sessions and 3 consecutive pages without `Out of memory` | **meets it in the emulated profile**; **not measured** on the iPhone | iPhone profile: 5 consecutive pages × 20 sessions, no Wasm memory, 33.6 MB of GPU against 1,664 MiB ([P-12, section 4](baseline-ort.md#4-the-iphone-blockers-in-the-emulated-profile)) **[MEASURED in the profile]** |

### Performance

| Criterion | Conclusion | Evidence |
|---|---|---|
| Report with p50/p95/p99, cold start, bundle and memory, engine and ONNX Runtime, on the iPhone and on ≥ 2 desktops | **partly meets it**: two desktop environments (Intel UHD and RTX 4070, Chrome stable and Canary) on the same Windows computer; **not measured** on the iPhone and the Mac | section 2 and the reports of [P-11](harness-de-benchmark.md) and [P-12](baseline-ort.md) |
| **On the iPhone:** warm p95 ≤ 150 ms **[TARGET]** | **not measured** | the emulated profile does not measure iPhone latency (ADR 0007) |
| **Proceed** if p50 ≤ 2× the baseline's in WebGPU/FP32 **and** a structural advantage | **meets it** | library p50 / ONNX Runtime WebGPU `fp32` p50: **0.19** (Chrome stable, RTX 4070), **0.36** (Intel UHD), **0.19** (Canary, RTX 4070); bundle **0.08 MB against 4.37 MB (1.8%)**, below the 50%; first decision with the model stored **0.54 s** against 1.43–1.48 s **[MEASURED]** |
| **Iterate** / **Pivot** | not applicable | parity closed and p50 stayed below 1× |

### Responsiveness

| Criterion | Conclusion | Evidence |
|---|---|---|
| Engine in a Worker: worst frame ≤ 33 ms during the decisions, on the reference machine | **meets it** | 4 to 12.2 ms in Chrome stable and in Canary, on both GPUs, no long task (P-11, section 2) **[MEASURED]** |

### Engineering

| Criterion | Conclusion | Evidence |
|---|---|---|
| Green CI: lint, CPU tests in Node, WebGPU parity on the software adapter, WGSL validated, documentation contract | **meets it** | the `code` (Linux, macOS, Windows), `webgpu` (lavapipe, Tint, the engine against the oracle) and `build` jobs green in this stage's PRs |
| Every kernel with a parity test; no optional feature | **meets it** | `packages/engine/test/encoder.webgpu.js` (each kernel against the CPU); device requested with the defaults only ([ADR 0008](../adr/0008-k-02-motor-de-decisao.md)) |
| From the clone to the local demo in ≤ 15 minutes, with only the demo README; fixtures with one command | **meets it** | **48 s** from `git clone` to the demo deciding, with the model cache empty (download of the model and of the included packages), following [`examples/decision-demo/README.md`](../../examples/decision-demo/README.md); fixtures: `tools/reference/run.py` ([P-04](../../tools/reference/README.md)) **[MEASURED]** |
| PoC report with raw data and labeled numbers | **meets it** | this report and `bench/results/` |

## 4. What is not known

- **Real iPhone:** latency, safeguards and memory in Safari — the emulated profile applies the measured caps, but does not measure Safari. It is the biggest gap for the product decision.
- **Mac (Metal) and Android with a phone GPU:** not measured. The emulator shows that the Android path works, not how long it takes on a device.
- **The ONNX Runtime 1.31.1 WebGPU deviation** (Δp up to 4.8e-2): the latency comparison uses that provider as it is; with another provider or version, the baseline may change.
- The emulator does not compare p50 (CV of 11% to 26%, [P-11](harness-de-benchmark.md#5-what-the-protocol-pins-down)).

## 5. Conclusion against G1

The criteria measured on this machine **are all met**; the ones that ask for the iPhone, the Mac and a real Android remain **not measured**, as external pending items. The G1 “proceed” rule is met with room to spare — the library decides in 19% to 36% of the ONNX Runtime WebGPU time, with 1.8% of the code, reaches the first decision in less than half the time and keeps the page fluid with the engine in a worker — and parity closed within every tolerance. The recommendation for gate G1 is **proceed**; the decision is in the gate's ADR.
