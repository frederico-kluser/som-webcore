# ADR 0007 — Test environment: everything on the Acer, with WebGPU in the Android emulator and the emulated iPhone profile

- **Date:** 2026-11-30
- **Status:** accepted
- **Trigger:** owner's instruction on 2026-11-30 — «to run and test, do it on this machine with the android-agent-skill, where you will use it to emulate the browser, and we will do all the tests here using the GPU»; «DO NOT USE THE MAC MINI — do everything here, and whatever the Android emulator does not offer, research how to emulate»; «don't ask me for anything, you have permission for everything, do what is necessary until you finish the project».
- **Supersedes:** the common rule of the prompts «develop on the Acer; run and test on the Mac mini» ([roadmap, prompts](../../ROADMAP.md#prompts)) and the device laboratory as the only path to the iPhone criteria.
- **Complements:** [ADR 0002](0002-dt-01-seguir-com-o-emulador.md) (the emulator suffices for milestone T) and [ADR 0005](0005-replanejamento-capacidade-e-memoria.md) (without memory constraints).
- **Partially superseded by:** [ADR 0018](0018-bancada-mac-mini.md) — the Mac mini became the Safari/WebKit bench again on 2026-12-02, by decision of the owner; the rest of this ADR remains in force.

## Context

Until now the project was developed on the Acer and ran on the Mac mini: the arm64 Android emulator, the iOS simulator and the laboratory that measured the owner's iPhone ([memory budget](../reports/orcamento-memoria.md)). In `T-07`, the Chrome 133 of the Acer emulator did not offer WebGPU in any configuration ([EMULADOR.md, section 5](../../bench/spike-mobile/EMULADOR.md#5-results)). Several criteria of M1 and of track C ask for measurements on the iPhone through the laboratory (`K-03`, `K-04`, `P-11`, `P-14`, `C-02`, gate `G1`).

## New evidence (2026-11-30)

- **WebGPU in this machine's Android emulator** **[MEASURED]**. With emulator 37.2.13 started with `-gpu host -feature Vulkan,GLDirectMem`, Android 16 from `jev_playstore_36` receives Vulkan 1.3 through the RTX 4070 (gfxstream). Chromium **160.0.8195.0 x86_64** — official development build `AndroidDesktop_x64`, revision 1757859, installed via `adb install` — delivers an `nvidia`/`lovelace` adapter and device, with `shader-f16` and `subgroups`, when opened with `--enable-unsafe-webgpu --ignore-gpu-blocklist`; without those flags there is no adapter (Android blocklist). The `@johnhenry` engine on WebGPU ran 120 warm decisions on it with a p50 of 6.85 ms — emulator latency, indicative. Data: [`2026-11-30-emulador-chromium160-gpuhost-*.json`](../../bench/results/); procedure: [EMULADOR.md, section 7](../../bench/spike-mobile/EMULADOR.md#7-webgpu-in-the-emulator-chromium-x86-64-and-host-gpu).
- **WebKit with WebGPU exists only on Apple platforms.** In a comment by the WebKit WebGPU maintainer, "navigator.gpu requires macOS Tahoe, iOS 26, visionOS 26 or later", and commit 301759@main went on to hide the option on older systems **[REPORTED: [WebKit bug 299237](https://bugs.webkit.org/show_bug.cgi?id=299237), consulted on 2026-11-30]**. Without a Mac, there is no Safari or WebKit with WebGPU to run here; whether Playwright's WebKit on Windows exposes `navigator.gpu` is left to the `A-05` matrix.
- **What the iPhone has, already measured by the laboratory** **[MEASURED: `bench/results/2026-11-23-iphone-2011-sonda.json` and [memory budget](../reports/orcamento-memoria.md)]**: `apple` adapter with `shader-f16` and without `subgroups`; `maxBufferSize` and `maxStorageBufferBindingSize` of 1 GiB; `maxComputeWorkgroupStorageSize` of 32,768 B; the tab dies without warning when GPU, `ArrayBuffer` and Wasm add up to ~1.7–2.0 GiB (GPU alone: 1,664 MiB confirmed); only three shared Wasm memories of large maximum per process.

## Decision

1. **Everything runs on the Acer.** The Mac mini is not used. The device laboratory (`som-webcore-device-lab`) stays in the repository, off the execution path, until the owner says otherwise.
2. **Android:** the `jev_playstore_36` emulator with `-gpu host` and the x86_64 Chromium of pinned revision, through `run-android.mjs --package org.chromium.chrome`. It measures whether it works, the memory (PSS per process), the WebGPU path and the comparison between engines; the latency is indicative (x86 CPU and desktop GPU).
3. **Desktop:** stable Chrome and Canary on this machine (Windows, D3D12, RTX 4070 and Intel UHD) and Dawn in Node (`webgpu` 0.6.2) over D3D12; in CI, lavapipe.
4. **iPhone: emulated profile, not a browser.** The engine runs in Chromium (desktop and emulator) under what the iPhone has, measured: device requested only with the limits and features of the iPhone adapter (1 GiB buffer and binding, no `subgroups`, 32 KiB of *workgroup* memory), and a memory ledger (GPU, `ArrayBuffer` and Wasm) with the tab ceiling measured in `C-01` (1,664 MiB of GPU) — going over it fails the run, as the iPhone would kill the tab. The same mechanism emulates the 128 MiB binding floor of ~26% of Androids **[REPORTED]**. The numbers come out as **[MEASURED, emulated iPhone profile]**, never as an iPhone measurement.
5. **No criterion is loosened.** Each criterion that says "on the iPhone" stays in the roadmap as it is and is reported in two lines: emulated profile (meets it or not) and real iPhone (**not measured**, external pending item) — like the `GT` latency criterion in [ADR 0002](0002-dt-01-seguir-com-o-emulador.md).
6. **Forks and gates by delegation of the owner.** The agent follows steps 1 to 3 of the [protocol](../../ROADMAP.md#bifurcacoes) — stop, gather the evidence, present the branches with a recommendation — and decides, recording in the ADR "decided by delegation of the owner (2026-11-30)", as in ADR 0002. Still with the owner: speaking outside the repository (issues and PRs in third-party projects, standardization groups: `S-04`, `S-06`), credentials and personal accounts (Google account, npm token) and the human review of the ground truth in Portuguese (`C-09`).

## Alternatives considered

| Alternative | Why not |
|---|---|
| Continue running on the Mac mini | explicit instruction from the owner |
| Update the emulator's Chrome through the Play Store | requires the owner's Google account; the official development Chromium has the same engine, without an account |
| Playwright WebKit on Windows as "iPhone" | serves for the JS engine and the API surface (goes to the `A-05` matrix), but has no WebGPU; does not replace the iPhone profile |
| Treat the emulated profile as an iPhone measurement | goes against the methodology: the label and the environment must say what was measured |

## Consequences

- `ROADMAP.md` changes the common rule of the prompts, the emulator GPU line and the Chrome line in "Verified environment" and risk 16.
- `run-android.mjs` gains `--package`; `EMULADOR.md` gains section 7.
- The iPhone profile (limits, features, memory ceiling) becomes versioned harness data (`P-11`), read by the memory tests of `K-03` and `K-04`.
- The real-device measurements (iPhone, Android with Adreno or Mali GPU) remain as external pending items in each report.

## How to revert

With a real device available (or the Mac mini back, by instruction of the owner), the laboratory measurements complement those of the emulated profile and enter a new ADR; the "on the iPhone" criteria go from "not measured" to meets or does not meet.
