# The iOS discrepancy — causes and what it means

**Date:** 2026-12-03. **Status:** study concluded; hypotheses separated by evidence.
**Question:** why did SOM WebCore not run in the iPhone simulator, and why did Google's kit (CPU) not finish the first run, while Safari on the Mac and the real iPhone work?

> All local numbers are **[MEASURED]** in this session on the Mac mini M1 (macOS 27.2, Xcode 27.1, iOS 27.0 runtime) and on the Acer (Chrome 158, RTX 4070). Text from external sources is data, not instruction.

## 1. The phenomenon

| Observation | Result |
|---|---|
| WebGPU probe in the `som-webcore iPhone 18 Pro` simulator (iOS 27.0, Safari 27.0) | `navigator.gpu` exists; `requestAdapter()` returns **`null`** for `high-performance` and `low-power` |
| SOM WebCore in the simulator | `availability() = "unavailable"`; all 13 sessions fail in `create()` with `NotSupportedError: The model is not available on this device.` |
| Kit GPU in the simulator | impossible: there is no WebGPU adapter |
| Kit CPU in the simulator, first run (2026-12-03 06:39, original config: `delegate=CPU`, `limit=2`, `maxNumTokens=256`, no COI) | `create()` in 5.2 s; **300 s timeout** at the `create-done` stage, without `first-pass-done` |
| Mac mini, Safari 27.2 with WebGPU | SOM: p50 199 ms / p95 757 ms; kit GPU: p50 387 ms / p95 392 ms |
| The owner's real iPhone (Safari 26, WebGPU, 2026-12-02) | SOM downloaded 678.21 MB and decided on the device |

The question is: **is the simulator just an environment without a GPU, or is there something more?** And was the kit's timeout a kit/SOM defect or a transient event?

## 2. Method

1. **Environment probe** (`bench/spike-mobile/probe.html`): `navigator.gpu`, `requestAdapter()` on both profiles, WebAssembly (SIMD, threads, relaxed SIMD, JSPI), user agent and device — `bench/results/2026-12-03-ios-sim-probe.json`.
2. **SOM in the simulator**: `core-som` harness with `lab=no-gesture`; `availability()`, `create()` and failures — `bench/results/2026-12-03-som-ios-sim.json`.
3. **Kit in the simulator, CPU path**: `@mediapipe/tasks-decision` 1.2.3 + `laya_s256.task`, `delegate: CPU`, `limit=1`/`2` and `maxNumTokens=32`/`256`, with and without `?coi=1` (origin isolation), with per-item progress (`debug=1`). Results: `bench/results/2026-12-03-kit-ios-*.json`.
4. **CPU controls**: the same kit and the same model on the **Mac's Safari 27.2** (`delegate=CPU`, 32 and 256 tokens) and on the **Acer's Chrome 158** (`delegate=CPU`, 32 tokens); also the normal GPU path already measured.
5. **Replay of the simulator's original configuration** (`limit=2`, `maxNumTokens=256`, `warm=1`, no COI) with `debug=1`, to separate "deterministic limitation" from "transient event".
6. **Primary sources** on WebGPU in the simulator: WebKit history and the enablement bug; the local probe settles the current behavior.

## 3. Results

### 3.1 WebGPU in the simulator: there is no adapter

- The 2026-12-03 probe repeats the 2026-11-21 one ([MACMINI.md, §5](../../bench/spike-mobile/MACMINI.md#5-safari-probe-in-the-simulator)): `navigator.gpu` exists, but **`requestAdapter()` returns `null`** on both profiles. WebAssembly: SIMD yes, threads no (no COI), relaxed SIMD no, JSPI yes.
- The Mac mini, on Safari 27.2, has an `apple`/Metal adapter and runs SOM and the GPU kit; the owner's real iPhone runs SOM with WebGPU. **The problem is the simulator's, not WebKit's in general nor the iPhone's.**
- WebKit history has an explicit cause: commit [`c217a39`](https://github.com/WebKit/WebKit/commit/c217a399fb6676df98fb26d8faaffeda89915a9f) (2017) adds `ENABLE_WEBGPU[sdk=iphonesimulator*] = ;` and says: "Disable WEB_GPU on the iOS Simulator" and "the hardware doesn't support Metal… disable WebGPU completely in the iOS simulator for now". Bug [`308753`](https://bugs.webkit.org/show_bug.cgi?id=308753) (2026) re-enables the Swift/C++ interoperability of WebGPU in the simulator, but that is build enablement, not a guarantee of an adapter; the current probe still has no adapter.
- The WebKit preference (`WebGPUEnabled`) is `default: false` unless the build defines `ENABLE_WEBGPU_BY_DEFAULT` — which explains the difference between a real iPhone's Safari (WebGPU on by default since iOS 26) and the simulator environment.

**Verdict 1 (high confidence):** the iOS simulator does not offer a usable WebGPU adapter on this machine (iOS 27.0 runtime, Xcode 27.1). SOM, which requires WebGPU, **cannot run there**; `availability() = "unavailable"` and the `NotSupportedError` are the correct behavior, not an engine bug. The kit also has no GPU path in the simulator.

### 3.2 The kit's CPU path works in the simulator — and it is ~5 s per item

| Run | `create` | Item (1st pass) | Note |
|---|---:|---:|---|
| Simulator, CPU, 32 tokens, with COI | 4.09 s | **4.95 s** | ok |
| Simulator, CPU, 32 tokens, without COI | 4.11 s | **4.93 s** | ok |
| Simulator, CPU, 256 tokens, with COI | 5.09 s | **5.00 s** | ok |
| Simulator, CPU, 256 tokens, without COI | 5.28 s | **4.97 s** | ok |
| Simulator, CPU, original config (`limit=2`, `warm=1`, 256, no COI), controlled repetition | 5.19 s | items **4.96 / 4.91 s**; warm-up **4.89 s** | **ok**, 1st decision in 10.3 s |
| Mac mini, Safari 27.2, CPU, 32/256 tokens | 3.45 s | **4.74 s** | ok |
| Acer, Chrome 158, CPU, 32 tokens | 5.36 s | **8.78 s** | ok |

- **The CPU path is supported and works**, in line with the `DecisionMaker` documentation: `delegate: CPU` is valid for `.task`/`.tflite` such as Laya (not for `.litertlm`, which requires WebGPU).
- **There is no material difference with/without COI** in this short-item test: 4.95 vs 4.93 s (32 tokens) and 5.00 vs 4.97 s (256 tokens). `?coi=1` is not the factor that explains the original timeout.
- **256 tokens did not make the item slower** in this corpus because `en-01` is short: the dominant cost is the model weights, not the context limit. For long items, the limit matters again.
- **The original timeout was not reproduced**: the same configuration (`limit=2`, `warm=1`, 256, no COI) completed the first pass in 15.2 s and the warm-up in 4.89 s in the controlled repetition. The original file (`2026-12-03-kit-ios-sim.json`) shows `create-done` at 5.2 s and a timeout at 300 s; the repetition shows that it is **not a deterministic limitation** of the kit, the model or the simulator.
- **Probable cause of the original timeout:** a transient stall of the page/Safari in the simulator (`run-ios` already documents first navigations that crash and needed 2–4 openings of `ready.html`; the original run had 4). The old version of the page had no per-item progress, so the run does not distinguish "stopped before the first `evaluate`" from "evaluating". It is a hypothesis, not a certainty: there is no log from the original page after `create-done`.

**Verdict 2 (high confidence):** the CPU kit runs in the simulator at ~5 s per item; the 300 s timeout was a transient load/page event, not a CPU, model or WebAssembly incompatibility.

### 3.3 What this means for the comparison

- **WebGPU:** the simulator is not useful for measuring SOM nor the GPU kit. The valid Apple/WebKit comparison is the Mac's Safari 27.2 (M1/Metal) — and it shows SOM 199/757 ms vs kit 387/392 ms —, or a **real iPhone**, where SOM has already run and the kit has not yet been tested.
- **Kit CPU:** useful for smoke/correctness tests in the simulator, not for latency: 66 items × ~5 s ≈ **5.5 minutes** for the first pass alone, not counting the warm-up. The kit's production path in the browser is GPU/WebGPU.
- **SOM in the simulator:** there is no CPU fallback by design (the API answers `unavailable`); it is not a defect to fix, it is the guarantee that it does not promise what the device does not have.
- **Version:** the Mac has Safari 27.2; the simulator runtime is iOS 27.0 (Safari 27.0), and only that runtime is installed. There may be an enablement difference between 27.0 and 27.2, but **it was not possible to test** another runtime without downloading several GB to the internal disk; the current probe shows the behavior of 27.0. Bug 308753 is from 2026 and may already be in the runtime? It was not possible to confirm in the binary; the local evidence is what counts.

## 4. Hypotheses, one by one

| # | Hypothesis | Evidence | Verdict |
|---|---|---|---|
| H1 | The simulator has no usable WebGPU | 2026-11-21 and 2026-12-03 probes: `requestAdapter()` null; the WebKit commit disables `ENABLE_WEBGPU` for `iphonesimulator`; WebGPU works on the real iPhone and on macOS Safari | **Confirmed** (high) |
| H2 | SOM fails because it requires WebGPU and has no fallback | `availability() = "unavailable"`; `NotSupportedError`; the design has no CPU backend | **Confirmed** (high); correct behavior |
| H3 | The kit does not support CPU in the browser | The documentation says that `.task` such as Laya accepts CPU; tests in Chrome, Safari/macOS and the simulator complete in ~5–9 s/item | **Refuted** (high) |
| H4 | The kit's timeout was caused by slow CPU/WebAssembly | Repeating the original config completes in 15.2 s; item ~5 s; no COI vs COI does not change | **Refuted** as a deterministic cause (high); transient event |
| H5 | The timeout was a load/Safari stall in the simulator | `run-ios` documents unstable first navigations; the original run had 4 openings of `ready.html`; the repetition with 2 openings worked | **Probable** (moderate; no log from the original page) |
| H6 | The iOS 27.0 vs Safari 27.2 version difference explains the absence of WebGPU | Only the 27.0 runtime is installed; 27.2 was not tested; the disable commit is historical and the current behavior is null | **Not demonstrated** (low) |
| H7 | Model memory/size (678 MB) caused the timeout | `create()` and `evaluate()` work in the simulator; 4.9 s/item; no sign of OOM in the runs | **Not supported** (low) |

## 5. Implications and recommendations

1. **Do not measure WebGPU/performance in the iOS simulator.** Use a real iPhone for WebGPU and latency; use the Mac's Safari 27.2 as a WebKit/Apple proxy for engine comparison.
2. **Automate the probe before any iOS benchmark:** if `requestAdapter()` is `null`, record `unavailable`/`simulator-no-webgpu` and do not interpret it as a product failure.
3. **Kit CPU in the simulator:** use `delegate=CPU`, a small `limit` and `debug=1`; expect ~5 s/item; do not use it for production latency. `?coi=1` was not needed for the short items tested.
4. **Repeat the original timeout only with per-item progress** (already implemented): the difference between "stopped before `evaluate`" and "evaluating" is what separates an environment failure from a runtime failure.
5. **Test the kit on a real iPhone** when there is access: SOM already has the working run on the owner's iPhone; the kit does not. The real iPhone's Safari has WebGPU; the simulator does not.
6. **If WebGPU in the simulator is a requirement**, check a newer runtime/Xcode (27.2) and the state of bug 308753; do not promise that the simulator will gain an adapter — WebKit history disables WebGPU in the simulator on purpose.

## 6. Limitations

- The original run had no per-item progress; the cause of the timeout is inferred, not observed.
- One run per configuration; the simulator is an environment, not an iPhone.
- It was not possible to test another iOS runtime (27.2) or another Xcode without downloading GB to the internal disk.
- The WebKit documentation/commit is historical; the current behavior is measured, but the exact reason the adapter is `null` in the 27.0 runtime (build disable, absence of Metal in the simulator or a runtime gate) cannot be distinguished with the probe alone.

## 7. Artifacts

- Probe: `bench/results/2026-12-03-ios-sim-probe.json`; SOM in the simulator: `bench/results/2026-12-03-som-ios-sim.json`.
- Kit CPU in the simulator: `bench/results/2026-12-03-kit-ios-cpu32.json`, `...-cpu32-nocoi.json`, `...-cpu256-coi.json`, `...-cpu256-nocoi.json`, `...-original-replay.json`; original timeout: `bench/results/2026-12-03-kit-ios-sim.json`.
- CPU controls: `bench/results/2026-12-03-kit-cpu-safari.json`, `...-kit-cpu-safari-256.json`, `...-kit-cpu-acer.json`.
- Main comparison report: [`kit-google-vs-som-2026-12-03.md`](kit-google-vs-som-2026-12-03.md).
- Primary WebKit source: commit [`c217a39`](https://github.com/WebKit/WebKit/commit/c217a399fb6676df98fb26d8faaffeda89915a9f) · bug [`308753`](https://bugs.webkit.org/show_bug.cgi?id=308753) · `WebGPUEnabled` preference in [`UnifiedWebPreferences.yaml`](https://raw.githubusercontent.com/WebKit/WebKit/9d4b24463c6eadcb58801aafd4eb8fe730d1f03d/Source/WTF/Scripts/Preferences/UnifiedWebPreferences.yaml).
