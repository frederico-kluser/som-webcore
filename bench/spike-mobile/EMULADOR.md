# Android emulator for milestone T

How to start the virtual device, serve the computer's page to its Chrome and collect the result — with the exact commands used on 2026-11-21 (`T-07` activity of the [roadmap](../../ROADMAP.md#mt)). The rest of milestone T uses this procedure.

> **What the emulator measures.** Whether it works in Chrome for Android, how much it downloads, how much memory it uses, and the comparison between engines in the same environment. It does **not** measure phone latency: the processor is the computer's (x86_64) and the GPU is emulated. Every latency measured here is indicative.
>
> **On the Mac mini** (arm64), the same procedure with the SDK tools, a dedicated virtual device and the `T-08` results: [MACMINI.md, section 7](MACMINI.md#7-android-emulator-on-the-mac-t-08).

## 1. Registered environment

| Item | Value **[MEASURED on 2026-11-21]** |
|---|---|
| Computer | Windows 11 Home 10.0.26200; WHPX acceleration |
| Emulator | Android Emulator 37.2.13.0 (build 16740729) |
| Virtual device | `jev_playstore_36` (Pixel 6, `google_apis_playstore`, x86_64, 4 GB of RAM) |
| Image | `google/sdk_gphone64_x86_64/emu64xa:16/BE2A.250530.026.D1/13818094:user/release-keys` |
| Android | 16 (API 36) |
| Chrome | **133.0.6943.137**, the one that comes in the image |
| Cores and memory seen by the page | `hardwareConcurrency` 4; `deviceMemory` 4 |

**Chrome was not updated.** The Play Store asks for a Google account, and the virtual device has none (`dumpsys account` → `Accounts: 0`); signing in with the owner's account requires his credential. It stays an **external pending item**: with an account on the emulator, update Chrome through the Play Store and repeat the measurements. Until then, the results apply to Chrome 133.

## 2. Prepare (once)

The Android 36 system image had been removed from the SDK; the virtual devices were still there. Reinstallation, as the `android-agent-skill` skill expects:

```powershell
$env:JAVA_HOME = "C:\Program Files\Microsoft\jdk-21.0.13.21-hotspot"
& "$env:LOCALAPPDATA\Android\Sdk\cmdline-tools\latest\bin\sdkmanager.bat" --install "system-images;android-36;google_apis_playstore;x86_64"
```

On the computer, at the repository root:

```bash
python bench/spike-mobile/fetch-models.py     # pinned models, verified by SHA-256 (test page only)
cd bench/spike-mobile && npm ci --ignore-scripts && cd -
node bench/spike-mobile/serve.mjs              # http://localhost:8377 — leave it running
```

## 3. Start the emulator

**Software GPU** (the device configuration, `hw.gpu.mode=swiftshader_indirect`) — it is the skill's default when there is no window:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\Agent-Skills\android-agent-skill\scripts\android.ps1" avd start -Name jev_playstore_36
```

The skill runs `emulator -avd jev_playstore_36 -port 5554 -no-boot-anim -no-snapshot -accel on -netfast -no-metrics -no-audio -no-window -gpu swiftshader_indirect` and waits for `sys.boot_completed=1`.

**The computer's GPU** (`-gpu host`), with a window:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\Agent-Skills\android-agent-skill\scripts\android.ps1" avd stop
& "$env:LOCALAPPDATA\Android\Sdk\emulator\emulator.exe" -avd jev_playstore_36 -port 5554 -no-boot-anim -no-snapshot -accel on -netfast -no-metrics -no-audio -gpu host
```

## 4. Open a page and collect the result

```bash
export MSYS_NO_PATHCONV=1   # Git Bash only: prevents /data/local/tmp from becoming a Windows path
node bench/spike-mobile/run-android.mjs --result 2026-11-21-emulador-probe-swiftshader-sem-flags \
     --path "/probe.html?name=2026-11-21-emulador-probe-swiftshader-sem-flags" --flags ""
```

`run-android.mjs`:

1. clears the Chrome data (`pm clear com.android.chrome`; `--keep-data` turns this off): Android Chrome **restores the previous session's tabs**, and on 2026-11-21 pages from old runs started running again next to the measured run, re-recorded old results and piled up until the emulator's Android stopped responding. With the data cleared, every run is also a real first visit (no cache);
2. marks Chrome as a debugging app (`am set-debug-app --persistent com.android.chrome`), which makes Chrome read `/data/local/tmp/chrome-command-line`;
3. writes to that file `--disable-fre --no-default-browser-check --no-first-run` (skips the welcome screen) and the flags requested in `--flags`;
4. runs `adb reverse tcp:8377 tcp:8377`: in the emulator, `http://localhost:8377` is the computer's server — and `localhost` is a **secure context**, which the Decisions API and origin isolation require (`10.0.2.2` would not be);
5. restarts Chrome and opens the page with `am start -a android.intent.action.VIEW`;
6. waits for the page to post the JSON to `bench/results/` and adds `device` (image, Chrome version, flags, emulator command line) and `androidMemory` (PSS of each Chrome process, from `dumpsys meminfo --package com.android.chrome`, every 5 s). If the page does not post in time, it records the failure with the last step the page reported.

Sampling covers Chrome only and is spaced out to weigh little on the device during the measurement.

The notification notice Chrome shows does not stop the page from running. To close it: `android.ps1 ui dump -Text` and `android.ps1 tap <x> <y>` on “No thanks”.

**Check the flags in use.** Through Chrome's debugging protocol on the device:

```bash
adb -s emulator-5554 forward tcp:9223 localabstract:chrome_devtools_remote
# open chrome://version in a new tab via http://127.0.0.1:9223/json/new?chrome://version and read "Command Line"
```

On 2026-11-21 the command line showed `--enable-unsafe-webgpu --enable-features=Vulkan` when those flags were requested.

## 5. Results

Page [`probe.html`](probe.html), four configurations, one run each **[MEASURED]**:

| Emulator GPU | Chrome flags | `navigator.gpu` | `requestAdapter()` | File |
|---|---|---|---|---|
| `swiftshader_indirect` | none | exists | `null` (high performance and low power) | [`…-swiftshader-sem-flags.json`](../results/2026-11-21-emulador-probe-swiftshader-sem-flags.json) |
| `swiftshader_indirect` | `--enable-unsafe-webgpu --enable-features=Vulkan` | exists | `null` | [`…-swiftshader-flags-webgpu.json`](../results/2026-11-21-emulador-probe-swiftshader-flags-webgpu.json) |
| `host` | none | exists | `null` | [`…-gpuhost-sem-flags.json`](../results/2026-11-21-emulador-probe-gpuhost-sem-flags.json) |
| `host` | `--enable-unsafe-webgpu --enable-features=Vulkan` | exists | `null` | [`…-gpuhost-flags-webgpu.json`](../results/2026-11-21-emulador-probe-gpuhost-flags-webgpu.json) |

**There is no WebGPU in this emulator's Chrome**, in any of the four configurations. The WebGPU path can only be evaluated on a real device (or on the desktop).

WebAssembly, in all four: SIMD **yes**, relaxed SIMD **yes**, JSPI **no**, `Float16Array` **no**. Threads only with the page isolated (`?coi=1`, which makes `serve.mjs` send COOP and COEP): [`…-swiftshader-coi.json`](../results/2026-11-21-emulador-probe-swiftshader-coi.json) shows `crossOriginIsolated: true`, `SharedArrayBuffer` and threads.

**Check the GPU in use before measuring.** The skill's `avd start` reuses an emulator that is already running — even if it was opened with another GPU. Since 2026-11-21 `run-android.mjs` records in each result the command line of the emulator process (`device.emulatorCommandLine`, with the `-gpu` used), and the page records the WebGL renderer (`environment.webgl`): with a software GPU it is “Android Emulator OpenGL ES Translator (Google SwiftShader)”.

## 6. Repetition

Following only this file, a second run — emulator restarted by the skill (command line with `-no-window -gpu swiftshader_indirect`; SwiftShader WebGL renderer) and the same probe — reached the same result: [`2026-11-21-emulador-probe-repeticao.json`](../results/2026-11-21-emulador-probe-repeticao.json).

## 7. WebGPU in the emulator: Chromium x86-64 and host GPU

Added on 2026-11-30 ([ADR 0007](../../docs/adr/0007-ambiente-de-teste-no-acer.md)). Section 5 remains correct for the **image's Chrome 133**; with a current Chromium and the computer's GPU, this machine's emulator **has WebGPU**.

**1. The browser.** The official Chromium development build for Android x86_64 comes out with every revision in the public `chromium-browser-snapshots` bucket, prefix `AndroidDesktop_x64` (the `Android_Arm64` prefix is ARM and `Android`, 32-bit ARM). Revision used: **1757859** (Chromium **160.0.8195.0**, from 2026-11-30; `REVISIONS` has Dawn `edffdfe2e088` and ANGLE `bd9c87d854be`).

```bash
R=1757859   # or: curl -s https://storage.googleapis.com/chromium-browser-snapshots/AndroidDesktop_x64/LAST_CHANGE
curl -sO "https://storage.googleapis.com/chromium-browser-snapshots/AndroidDesktop_x64/$R/chrome-android-desktop.zip"
unzip -o chrome-android-desktop.zip chrome-android-desktop/apks/ChromePublic.apk
adb -s emulator-5554 install -r -g chrome-android-desktop/apks/ChromePublic.apk   # package org.chromium.chrome, ABI x86_64
```

**2. The emulator with the host GPU and Vulkan**, with a window (the mode used in this measurement):

```powershell
& "$env:LOCALAPPDATA\Android\Sdk\emulator\emulator.exe" -avd jev_playstore_36 -port 5554 -no-boot-anim -no-snapshot -accel on -netfast -no-metrics -no-audio -gpu host -feature Vulkan,GLDirectMem
```

The emulator log confirms the GPU: `Selecting Vulkan device: NVIDIA GeForce RTX 4070 Laptop GPU` and `guestVulkanMaxApiVersion: 1.3.0`. If the emulator stops on a crash report consent window (from an old session), the preference is in `HKCU\Software\Android Open Source Project\Emulator\set\crashReportPreference` (`2` = never send, without asking).

**3. The page**, through the same runner, with `--package`:

```bash
export MSYS_NO_PATHCONV=1
node bench/spike-mobile/run-android.mjs --package org.chromium.chrome \
     --result 2026-11-30-emulador-chromium160-gpuhost-flags-webgpu \
     --path "/probe.html?name=2026-11-30-emulador-chromium160-gpuhost-flags-webgpu" \
     --flags "--enable-unsafe-webgpu --enable-features=Vulkan --ignore-gpu-blocklist"
```

**Results** **[MEASURED on 2026-11-30]**:

| Chromium | Emulator GPU | Flags | `requestAdapter()` | `requestDevice()` | File |
|---|---|---|---|---|---|
| 160.0.8195.0 x86_64 | `host` (Vulkan 1.3, RTX 4070) | none | `null` | — | [`…-gpuhost-sem-flags.json`](../results/2026-11-30-emulador-chromium160-gpuhost-sem-flags.json) |
| 160.0.8195.0 x86_64 | `host` (Vulkan 1.3, RTX 4070) | `--enable-unsafe-webgpu --enable-features=Vulkan --ignore-gpu-blocklist` | `nvidia` / `lovelace`, in both `powerPreference` | yes | [`…-gpuhost-flags-webgpu.json`](../results/2026-11-30-emulador-chromium160-gpuhost-flags-webgpu.json) |

Without flags there is no adapter; the likely cause is Chrome's GPU blocklist, which the WebGPU guide says to work around with `enable-unsafe-webgpu` and `ignore-gpu-blocklist` **[REPORTED: [WebGPU troubleshooting](https://developer.chrome.com/docs/web-platform/webgpu/troubleshooting-tips), consulted on 2026-11-30]**. With them, the adapter brings `shader-f16`, `subgroups`, `timestamp-query`, a `maxBufferSize` of 4,294,967,292 B and a `maxStorageBufferBindingSize` of 2,147,483,644 B. WebGL on the same Chromium is `ANGLE (NVIDIA, Vulkan 1.3.0 …)`. WebAssembly: SIMD, relaxed SIMD and JSPI yes; threads only with origin isolation.

**A real engine:** the test page with `@johnhenry` on WebGPU (`f32`, TS-Ettin-17M) ran 66 first-pass decisions and 120 warm ones: p50 **6.85 ms**, p95 16.8 ms — [`2026-11-30-emulador-chromium160-gpuhost-jh-webgpu-f32-17m.json`](../results/2026-11-30-emulador-chromium160-gpuhost-jh-webgpu-f32-17m.json).

**What this measures and what it does not measure.** It is real Chrome for Android (the same browser code, the same Android memory rules, Dawn on Vulkan), on a desktop GPU: it serves to know whether it works, how much it downloads, how much memory the processes use (PSS) and to compare engines. It is **not** phone latency: the processor is x86 and the GPU is an RTX 4070. No Android device has this GPU; a phone's limits and capabilities are emulated separately (the device profile, [ADR 0007](../../docs/adr/0007-ambiente-de-teste-no-acer.md), decision 4).

## 8. The device lab in the emulator

Added on 2026-11-30 (`P-11`). The lab (`lab/`) runs entirely on this machine, in the emulator's browser, without the Mac mini: `lab/run-lab-android.mjs` starts `serve.mjs` in lab mode on `127.0.0.1` (the device reaches it through `adb reverse`, and `http://localhost` is a secure context, without a certificate), sets the lab cookie through the debugging protocol (the token, made only for the session, does not appear in the URL, history or command line), opens `lab.html?auto=1` and, when a step shows the `#go` button (the model download requires a gesture), clicks it with user activation — the place of the owner's tap. The PSS of the browser processes is in `bench/results/<session>-android.json`, per step.

```bash
node bench/spike-mobile/lab/run-lab-android.mjs --perfil harness --package org.chromium.chrome \
     --flags "--enable-unsafe-webgpu --enable-features=Vulkan --ignore-gpu-blocklist"
python3 bench/spike-mobile/lab/analyze.py <session>
```

The `harness` profile runs the [benchmark harness](../harness/README.md) with the library and with ONNX Runtime Web (Wasm); `--apenas <tag>` and the other profiles apply as on the Mac.
