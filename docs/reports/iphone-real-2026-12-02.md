# Laya on a real iPhone — 2026-12-02

> **Superseded in part:** the measured run of [2026-12-11](iphone-2026-12-11.md) repeats this one with the harness and publishes the parity (8.47e-6), the timings (205.5/897 ms p50/p95) and the memory (269.5 MB of live GPU) in Safari and in Brave. This record stays as the first end-to-end run, and as the download measurements of that evening.

**Label: [MEASURED] on the local server; the decision on the device is confirmed by the owner.**
The test was done by the owner, on his iPhone, with the page served by the computer on the local network
(`https://192.168.100.75:5173/`), the local CA installed and trusted on the device, and the multilingual Laya
coming from the computer's local cache. What this report measures is the **transfer**; the `decide()` numbers
on the iPhone depend on the diagnostics screen (see "What is missing").

## 1. Environment

- **Model:** multilingual Laya (`laya-multilingual`), revision `44240c3`, weights
  `model.safetensors` of 643,835,514 B + small files; catalog total **678,212,936 B**,
  verified by SHA-256 on the server and again block by block by the browser.
- **Network:** 2.4 GHz Wi-Fi, computer and iPhone on the same network (`HUAWEI-2.4G-9Q2M`, 192.168.100.0/24).
- **Server:** `npm run playground` (HTTPS with a local CA in `~/.som-webcore/ca`; HTTP on
  `localhost:5173`), without spreading the download (`--model-seconds 0`).
- **Browser:** iPhone Safari, with WebGPU available (the page reached the `available` state and
  decided). iOS/Safari version to be confirmed on the diagnostics screen.

## 2. Measurements on the server (real-time logs)

| Measurement | Value |
|---|---|
| Catalog bytes | **678,212,936 B** (100% transferred) |
| Model requests | **10** (5 parts of 128 MiB of the weights + 5 small files) |
| Retries / errors | **0 / 0** |
| Start → 100% | ~4 min 30 s (first sample at 04:50:5x already at 115.6 MB; 100% at **04:55:17**, local time) |
| Average throughput | **~2.5 MB/s** |
| Requests after 100% | **0** (verification and decision are on the device; by design there is no network in `decide()`) |
| Page connection | reload SSE stayed open until the end — the tab stayed alive |
| Errors in the server log | none (only Vite *file watcher* warnings about the tests' temporary directories) |

These numbers were read from the demo server's `stats` (`/api/session`: `modelBytesSent`,
`modelRequests`, `session`) and from the continuous monitoring log recorded during the test.

## 3. What the owner confirmed

> "it worked […] it seems to be a success"

- the 678 MB download completed on the iPhone;
- the page left the download state and reached the decision;
- the decision ran **on the device** (Safari with WebGPU), without a decision server.

The screenshot of the English interface in iPhone mode is in
[`docs/figures/demo-iphone-english.png`](../figures/demo-iphone-english.png) — it is from the automatic run
in iPhone mode (390×844, DPR 2, emulated touch), not from the owner's device; the real screenshot remains
pending item 4.

## 4. What is missing (and depends on the iPhone screen)

To publish the iPhone row in the README tables and in the `R-09`/`A-05` report, the fields that the
playground itself shows in the diagnostics card are missing:

- **iOS and Safari** version;
- **`decide()` time** (ms), **engine** (worker or page), **device band/rule** (`ios`),
  **GPU** as seen by the page, SHA-256 of the weights;
- result labels/confidence and, if possible, a **screenshot** of the screen for the README.

In the meantime, the table row keeps what was measured: a 678.21 MB download at ~2.5 MB/s,
10 requests, no error, and the decision executed on the device.

## 5. Reproduce

```bash
# on the computer, at the project root
npm run playground          # prints https://<ip>:5173/ and the QR code; the CA at http://<ip>:5174/ca.crt
# on the iPhone: install/trust the CA, open the address or read the QR code, tap "Download the model and decide"
```

The server checks each file by SHA-256 at the start and the browser checks block by block; nothing goes to the
internet when the model is already in the cache.
