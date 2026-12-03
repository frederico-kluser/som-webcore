# Alpha report (`A-10`) — `v0.3.0`

Activity `A-10` of the [roadmap](../../ROADMAP.md): what `v0.3.0` does in each combination of device and browser, with the raw data, and what still breaks. Measured on 2026-12-01 and 2026-12-02, on this machine and on the Mac mini. Labels as in the [methodology](../METHODOLOGY.md#rotulos).

## 1. The matrix

Six combinations, all with the **multilingual Laya** (`laya-multilingual`, revision `44240c3`, F16, 643,835,514 B) and the library (`tier laya-multilingual/original`, `preference: "capability"`):

| # | Device / browser | Compiler / GPU | Parity (Δp, top-1) | Warm `decide()` p50 / p95 | Live GPU | Raw result |
|---|---|---|---|---|---|---|
| 1 | Acer, Chrome stable 158 (Windows) | Tint / D3D12, RTX 4070 | 1.73e-5, 156/156 | 38 / 67 ms | 269.5 MB | [`…-chrome-stable-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-chrome-stable-r1.json) |
| 2 | Acer, Edge stable 158 (Windows) | Tint / D3D12, Intel UHD | 1.10e-5, 156/156 | 275 / 1.13 s | 269.5 MB | [`…-edge-stable-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-edge-stable-r1.json) |
| 3 | Acer, Chrome Canary 160 (Windows) | Tint / D3D12, Intel UHD | 1.10e-5, 156/156 | 293 / 1.21 s | 269.5 MB | [`…-chrome-canary-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-chrome-canary-r1.json) |
| 4 | Acer, Firefox 160 (Windows) | Naga / GPU chosen by Firefox | 1.24e-5, 156/156 | 402 / 1.41 s | 269.5 MB | [`…-firefox-160-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-firefox-160-r1.json) |
| 5 | Acer, Chromium 160 on the **Android emulator** | Tint / Vulkan, the computer's RTX 4070 | 1.24e-5, 156/156 | 27.6 / 62.2 ms | 269.5 MB | [`…-emulador-chromium160-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-emulador-chromium160-r1.json) |
| 6 | **Mac mini M1, Safari 27.2** (macOS 27.2) | WebKit / Metal, Apple M1 | **7.22e-6, 156/156** | **198 / 757 ms** | 269.5 MB | [`…-safari-27.2-r1`](../../bench/results/2026-12-02-r09-laya-multilingue-safari-27.2-r1.json) |

All Δp values stay within the methodology's 1e-3 tolerance, and top-1 is 156/156 in every combination; 153/153 when counting only the questions with a reference margin ≥ 0.01. The details, the repetitions and the GPUs are in the [compatibility matrix](compat-matrix.md).

## 2. Real phones

- **The owner's iPhone [MEASURED]:** Laya ran on the iPhone's Safari 26, on 2026-12-02: 678.21 MB served from the local cache in ~4.5 min (10 requests, no retry) and the decision on the device ([record](iphone-real-2026-12-02.md)). The run is the functional evidence; **parity, p50/p95, peak memory and 20 sessions on the iPhone were not measured**.
- **Physical Android:** **there will be none in this cycle**, by the owner's decision on 2026-12-02 (emulator only). The gap is recorded; `C-10` takes it on in the capacity report.

## 3. The `G2` criteria, one by one

| G2 criterion | Evidence | Status |
|---|---|---|
| Parity on Chromium (Windows, emulated Android and physical Android), WebKit (real macOS and iOS) and Gecko | Chromium Windows/emulator, Gecko, WebKit macOS (Mac mini) measured; iOS functional only | **partial** — iOS without parity/timings; physical Android absent by decision |
| Second visit in airplane mode | `A-02` measured Canary, the Android emulator and Firefox: `"available"` and 0 bytes of weights on the second visit | **partial** — not measured on Safari/iOS in this round |
| `device.lost` forced, without a new download and with measured time | `A-04`: GPU loss on Canary recovered in 5.9 s (644 MB from OPFS, 150/150 decisions) and on the emulator | **met on Canary/emulator**; not repeated in every combination |
| Weights never materialized whole in host memory | `A-02`: OPFS passes one 4 MiB block at a time; the unit tests cover the contract | **met** |
| No memory locks: iPhone 20 sessions, `destroy()` returns the GPU | 2 sessions per run, no failure; 20 sessions only in the emulated profile; `destroy()` covered by the tests | **partial** — 20 sessions on the real iPhone not measured |
| npm package published | `R-13` postponed by the owner's decision on 2026-12-02 | **not met, postponed** |
| Download progress and local demo on a real phone | The real iPhone ran the local demo with the progress and the QR (`R-05`–`R-07`) | **met** |
| ≥ 6 combinations, threat model, no P0 | 6 combinations; [threat model](../guides/security.md) published; no open issue (2026-12-02) | **met** |

## 4. What breaks

- **Physical Android out of the matrix:** by the owner's decision, Android stays on the emulator; `C-10` records the gap and there is no forecast of a physical device.
- **iOS without parity/timings:** the functional run on the iPhone does not replace a measurement; automation on the iPhone is missing to repeat the matrix.
- **Automated Safari:** the Safari runs used the bench mode `lab=no-gesture` (no authorized WebDriver on the Mac mini); the URL is recorded in each result and the production path still requires the gesture.
- **npm postponed:** the library is not installable via `npm install`; `publish.yml` and the `package.json` files are ready.
- **No P0/P1 bug open** in the repository on 2026-12-02 (`gh issue list --state open` empty).

## 5. Conclusion

The alpha has evidence of parity and latency in six combinations, with macOS Safari measured on real hardware (Mac mini M1) and the real iPhone validated end to end. The gaps — physical Android, parity/timings on iOS, 20 sessions on the iPhone and npm — are known, by the owner's decision and for lack of automation, and are recorded in [ADR 0017](../adr/0017-g2-seguir-com-ressalvas.md).
