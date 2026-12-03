# Capacity report (`C-10`) — partial, 2026-12-02

Activity `C-10` of the [roadmap](../../ROADMAP.md): how the multilingual Laya runs on each device class. This report is **partial by the owner's decision**: the physical Android stays in the emulator in this cycle (2026-12-02), and the ground-truth review (`C-09`/`R-08`) has not closed yet, so the accuracy/ECE numbers remain provisional. Labels as in the [methodology](../METHODOLOGY.md#rotulos).

## 1. By device

| Device | How Laya runs | Band / memory | Warm p50 / p95 | 20 sessions | Accuracy / ECE |
|---|---|---|---|---|---|
| **Owner's real iPhone** (Safari 26, WebGPU) | whole, in the project's WebGPU engine; 678.21 MB served from the local cache in ~4.5 min, 10 requests | not measured on iOS | not measured | not measured | provisional (`C-09`/`R-08`) |
| **Emulated Android** (Chromium 160, Android 16, computer GPU through Vulkan) | whole, in the WebGPU engine; 644 MB downloaded in parts | live GPU 269.5 MB; device band computed by the library | **27.6 / 62.2 ms** (r1) and **27.5 / 63.4 ms** (r2) | 2 per run, no failure; 20 not measured | provisional |
| **Mac mini M1 / Safari 27.2** (Apple GPU reference, not a phone) | whole, WebGPU over Metal | live GPU 269.5 MB | **198 / 757 ms** (r1) and **200 / 769 ms** (r2) | 2 per run, no failure; 20 not measured | provisional |
| **Acer** (Chrome, Edge, Canary, Firefox) | whole, WebGPU (Tint/Naga) | live GPU 269.5 MB in the harness runs | 38/67 ms (Chrome) to 402/1.41 s (Firefox) | 2 per run, no failure; 20 not measured | provisional |

The raw data are the same as in the [compatibility matrix](compat-matrix.md) and the [alpha report](alpha.md). Laya did not need out-of-core execution on any of the measured devices; the embedding table is already off the GPU (C-03).

## 2. What was not measured, and why

- **Real entry-level and mid-range Android:** there will be no physical device in this cycle, by the owner's decision on 2026-12-02. The emulator measures the engine and the engine's memory, but uses the computer GPU — it does not measure the mobile GPU, thermals, or the device's real band.
- **20 sessions in a row on 3 pages, on a real phone:** the emulated profile already covers 5 pages × 20 sessions (`G1`), but the real iPhone did not repeat that test.
- **Process memory peak on the iPhone:** it depends on the iPhone diagnostics panel; the functional run recorded only what the server saw (678.21 MB in 10 requests, no error).
- **Thermals and duration:** not measured on a real phone.
- **Accuracy and ECE per device:** they depend on the ground-truth review (`C-09`/`R-08`), still open.

## 3. Conclusion

Laya runs whole in the WebGPU engine in every measured combination, including Safari on macOS and the real iPhone. `C-10`, as written, **does not close** with the decisions of 2026-12-02 (no physical Android and no 20 sessions on the iPhone); what exists is recorded here and the gap is acknowledged in [ADR 0017](../adr/0017-g2-seguir-com-ressalvas.md). The activity remains **in progress** on the roadmap.
