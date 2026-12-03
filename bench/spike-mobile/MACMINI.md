# Mac mini: Safari in the iPhone simulator (and on macOS)

> The owner's request on 2026-11-21: to continue milestone T by testing through the Mac mini — the iPhone simulator's Safari. `macmini` skill rules: **develop on the Acer** (here: code, commits, PRs) and **run and test on the Mac**, with everything on the external HD `/Volumes/Ext2TB`; the Mac's internal disk needs at least 50 GiB free.

## 1. What the Mac mini has

Verified on 2026-11-21 over SSH **[MEASURED]**:

| Item | Value |
|---|---|
| Machine | Mac mini M1 (`minim1`), 16 GB, macOS 27.2 |
| Skill doctor | G1–G3 and G5–G9 green; G4 (direct root login by key) red, unnecessary here (`sudo -n` works) |
| Disk | internal with 61 GiB free (minimum 50); `/Volumes/Ext2TB` with 1.1 TiB free |
| Xcode | 27.1 (27A9269) |
| Simulator | one runtime: **iOS 27.0** (24A434). Devices: `iPhone 18 Pro`, `Folio iPhone 18 Pro Max` and `UltraWatch iPhone` — the last one **used by another project**, do not touch it |
| Browsers | Safari 27.2 (macOS) and Google Chrome |
| Tools | Node 24.19.0, Python 3.14.7, git |
| Project | not cloned at verification; later, in `/Volumes/Ext2TB/Projects/som-webcore` (§4) |
| Android | SDK in `/Volumes/Ext2TB/Android/sdk` (emulator 37.2.12, Android 36 image `google_apis` arm64-v8a); the virtual device `jev_pixel` belongs to another project |

**Safari 26 or 27.** The request mentioned Safari 26. The installed runtime is the iOS 27.0 one, whose Safari is from the 27 line; WebGPU comes enabled by default since Safari 26 on macOS, iOS, iPadOS and visionOS **[REPORTED: [web.dev, “WebGPU is now supported in major browsers”](https://web.dev/blog/webgpu-supported-major-browsers); errata `E-20`]**. Installing the iOS 26 runtime would cost several GB on the **internal** disk (CoreSimulator does not work on the external HD, according to the skill), so only if the owner asks.

**WebGPU in the simulator: there is no adapter** (measured, §5). WebKit had trouble building WebGPU in the simulator SDK; bug [308753, “Enable WebGPU Swift on iPhone simulator”](https://bugs.webkit.org/show_bug.cgi?id=308753) was closed as fixed on 2026-03-03 **[REPORTED]**. In the simulator's iOS 27.0, `navigator.gpu` exists, but `requestAdapter()` returns `null`.

## 2. What the simulator measures — and what it does not measure

The simulator runs on the Mac's processor and GPU (Apple M1), not on an iPhone's hardware. As with the Android emulator, it serves to know **whether it works** in iOS Safari (WebKit), how much it downloads, how much memory it uses and to **compare engines**; it does **not** serve as iPhone latency. Every latency measured here is indicative. It complements `T-08` (the Android emulator) with the WebKit engine; it does not replace `T-02` (a real iPhone).

## 3. Plan, in order

1. **Clone** the repository to `/Volumes/Ext2TB/Projects/som-webcore` and install the page's dependencies (`npm ci --ignore-scripts` in `bench/spike-mobile/`; the npm cache already points to the external HD).
2. **Models:** `SOM_MODEL_CACHE=/Volumes/Ext2TB/Caches/som-webcore/models python3 bench/spike-mobile/fetch-models.py` (pinned revisions, SHA-256 verified). The derived files (`fp32` and `q8emb*`) go from the Acer over `scp`, verified by the SHA-256 recorded in the native ONNX Runtime runs (`bench/results/2026-11-21-nativo-onnxruntime-cpu-*.json`, `engineInfo.fileSha256` field).
3. **Server** `serve.mjs` on the Mac, port 8377, in the background, with a log in `/Volumes/Ext2TB/tmp`. The simulator uses the Mac's network: `http://localhost:8377` is a secure context, without `adb reverse`.
4. **Dedicated simulator:** create a device only for the project (`som-webcore iPhone 18 Pro`, iOS 27.0), so it can be wiped freely without touching the owner's simulators.
5. **Runner `run-ios.mjs`:** before each run, wipe and reboot the dedicated device (Safari also restores tabs, like Android Chrome); open the page with `xcrun simctl openurl`; wait for the result; record the device, the runtime and the memory of the device's WebContent processes (RSS on the Mac).
6. **Probe** (`probe.html`): WebGPU, WebAssembly, origin isolation — the `T-07` equivalent for iOS.
7. **Test page:** the same matrix as the Android emulator — ONNX Runtime Web in Wasm (`int8`, `8bit`, `fp32`, `q8emb-f16` on the 17M; `int8` and `8bit` on the 32M) and the `@johnhenry` engine on CPU; and, if WebGPU is present, `ort-webgpu`, `ort-webgpu-jsep` and `jh-webgpu`. Two repetitions per configuration. `native` is recorded as absent (Safari has no `DecisionModel`).
8. **Then, on the same Mac** (added on 2026-11-21, when it was seen that the Mac has the Android SDK on the external HD): (a) the **Android emulator**, with a virtual device only for the project (`som-webcore-android36`: Android 36 `google_apis` arm64-v8a, Pixel 6, 4 GB, software GPU — like the Acer's, but arm64), for `T-08` and the 200 decisions of `T-09`, stalled on the Acer; (b) the **macOS Chrome 157** (WebGPU on Metal), for the `T-01` validation on desktop Chrome; (c) **Chrome Canary** installed on the external HD, for the page about the native `DecisionModel` (`T-03`). macOS Safari 27.2 is left for later: it serves `A-05`, not milestone T.
9. **Results:** copied from the Mac to the Acer over `scp` and versioned here, through the repository flow.

## 4. How it was done (2026-11-21)

On the Mac, over SSH from the Acer (`ssh macmini '…'`):

```bash
cd /Volumes/Ext2TB/Projects && git clone https://github.com/frederico-kluser/som-webcore.git
cd som-webcore/bench/spike-mobile && npm ci --ignore-scripts
export SOM_MODEL_CACHE=/Volumes/Ext2TB/Caches/som-webcore/models
python3 fetch-models.py                      # 20 files verified by SHA-256 (299 MB)
# derived: scp from the Acer to $SOM_MODEL_CACHE/derived/…; SHA-256 equal to the one in engineInfo.fileSha256
mkdir -p /Volumes/Ext2TB/tmp/som-webcore
SOM_MODEL_CACHE=$SOM_MODEL_CACHE TMPDIR=/Volumes/Ext2TB/tmp/som-webcore \
  nohup node serve.mjs > /Volumes/Ext2TB/tmp/som-webcore/serve.log 2>&1 &
cd /Volumes/Ext2TB/Projects/som-webcore
node bench/spike-mobile/run-ios.mjs --result <name> --path "/probe.html?name=<name>"
bash bench/spike-mobile/matrix-ios.sh "1 2"  # the matrix; do not git pull while it runs
```

`TMPDIR` on the external HD puts the server's compression cache there. The dedicated device is `som-webcore iPhone 18 Pro` (UDID `4890F8D2-CE61-44D4-8758-F50E213389B3`), created by `run-ios.mjs`.

**Pitfalls found** (the runner and the server already handle all of them):

- Right after wiping and rebooting the device, `simctl openurl` can time out (`NSPOSIXErrorDomain 60`), and Safari navigation sometimes stalls on the start page, with “localhost” loading, never connecting to the server (a second `openurl` loads right away). A fixed wait was not enough: one matrix run stalled like that. That is why `run-ios.mjs` opens [`ready.html`](ready.html) until it notifies the server, only then opens the measured page, waits for its first notification (60 s) and, if it does not come, wipes the device and starts over (up to 3 attempts). How many opens each run needed is in `device.attempts`.
- The server keeps the last progress of each run name in memory: when a name is repeated, the old progress is still there. The runner writes a marker before opening the page and only accepts progress different from it.
- The device's WebKit processes do not show up in its `launchctl`: they are Mac processes with `SIMULATOR_UDID=<udid>` in the environment, and that is how the runner measures memory (RSS).
- The simulator services do not write to the external HD (removable volume TCC): a `simctl io … screenshot` must go to `/tmp`.
- Safari only advertises brotli over HTTPS: on `http://localhost` the server sends gzip.
- The Mac's internal disk holds swap and the simulator data; with the other project running, swap went past 8 GB and free space fell from 61 to 53 GiB during the work. The matrices stop by themselves below 51 GiB (`MIN_FREE_GIB`).

## 5. Safari probe in the simulator

Two runs of [`probe.html`](probe.html) **[MEASURED]** — iOS 27.0 (24A434), Mobile Safari 27.0 (8625.1.29.10.29), device wiped before:

| | Without isolation | With `?coi=1` |
|---|---|---|
| `navigator.gpu` | exists | exists |
| `requestAdapter()` | `null` (high performance and low power) | `null` |
| WebAssembly | SIMD yes; relaxed SIMD no; JSPI yes; threads no | SIMD yes; relaxed SIMD no; JSPI yes; **threads yes** |
| Others | `Float16Array` yes; no `performance.memory`; WebGL “Apple GPU”; `hardwareConcurrency` 8 | `crossOriginIsolated` true |
| File | [`…-ios-simulador-probe.json`](../results/2026-11-21-ios-simulador-probe.json) | [`…-ios-simulador-probe-coi.json`](../results/2026-11-21-ios-simulador-probe-coi.json) |

**There is no WebGPU in the simulator's Safari** (the object exists, the adapter does not), as in the Android emulator: the WebGPU path on iOS can only be measured on a real iPhone.

The two probes above were redone with the final runner (the first ones recorded an old description of the memory method); the result did not change.

## 6. Test page in the simulator

The matrix (`bash bench/spike-mobile/matrix-ios.sh "1 2"`) ran the ten configurations twice; the first result was recorded at 21:13 and the last at 22:06 on 2026-11-21 in Mac time (00:13 and 01:06 UTC on 2026-11-22). Results, tables and conclusions: [milestone T report, section 5](../../docs/reports/teste-mobile.md#5-ios-safari-on-the-simulator-supplement-to-t-08). In summary: ONNX Runtime Web in Wasm and `@johnhenry` on CPU run in iOS Safari; the WebGPU paths fail for lack of an adapter; with the same file, the browser engine reproduces native ONNX Runtime (except on `int8`).

**The first navigation after rebooting did not load in any of the 22 runs** (20 from the matrix and the 2 probes): the readiness page needed 2 opens in 17, 3 in 4 and 4 in 1 (`device.attempts`); no run had to start over from scratch.

## 7. Android emulator on the Mac (`T-08`)

The Mac already had the Android SDK on the external HD (`ANDROID_HOME` and `ANDROID_AVD_HOME` variables point to `/Volumes/Ext2TB/Android`). The `android-agent-skill` skill is for Windows (PowerShell); here the same steps run directly on the SDK tools.

| Item | Value **[MEASURED on 2026-11-21]** |
|---|---|
| Emulator | Android Emulator 37.2.12.0, macOS acceleration (Hypervisor.framework) |
| Virtual device | `som-webcore-android36` (Pixel 6, `google_apis`, **arm64-v8a**, 4 GB of RAM), created for the project; `jev_pixel` belongs to another project |
| Image | `google/sdk_gphone64_arm64/emu64a:16/BE2A.250530.026.F3/13894323:userdebug/dev-keys` (Android 16, API 36) |
| Chrome | **133.0.6943.137** — the same version as the Acer emulator |
| Cores and memory seen by the page | `hardwareConcurrency` 4; `deviceMemory` 4 |

```bash
export JAVA_HOME=/Volumes/Ext2TB/dev-tools/jdk-17/Contents/Home
echo no | avdmanager create avd -n som-webcore-android36 -k "system-images;android-36;google_apis;arm64-v8a" -d pixel_6
# config.ini: hw.ramSize=4096, hw.gpu.mode=swiftshader_indirect
TMPDIR=/Volumes/Ext2TB/tmp/som-webcore nohup emulator -avd som-webcore-android36 -port 5580 -no-boot-anim -no-snapshot \
  -accel on -netfast -no-metrics -no-audio -no-window -gpu swiftshader_indirect > /Volumes/Ext2TB/tmp/som-webcore/emulator.log 2>&1 &
adb -s emulator-5580 wait-for-device   # and wait for sys.boot_completed=1
node bench/spike-mobile/run-android.mjs --serial emulator-5580 --result <name> --path "/probe.html?name=<name>"
SERIAL=emulator-5580 PREFIX=emulador-macmini bash bench/spike-mobile/matrix-emulador.sh "1 2" [configurations...]
```

Port 5580 stays outside the default (5554), which an emulator from another project would use; `run-android.mjs` and the matrix receive the device through `--serial`/`SERIAL`, and `PREFIX` marks the files as `emulador-macmini`.

**Probes** — the same five configurations as `T-07` **[MEASURED]**:

| Emulator GPU | Chrome flags | `requestAdapter()` | `requestDevice()` | File |
|---|---|---|---|---|
| `swiftshader_indirect` | none | `null` | — | [`…-swiftshader-sem-flags.json`](../results/2026-11-21-emulador-macmini-probe-swiftshader-sem-flags.json) |
| `swiftshader_indirect` | `--enable-unsafe-webgpu --enable-features=Vulkan` | **fallback** adapter (SwiftShader) | fails: “A valid external Instance reference no longer exists.” | [`…-swiftshader-flags-webgpu.json`](../results/2026-11-21-emulador-macmini-probe-swiftshader-flags-webgpu.json) |
| `swiftshader_indirect` | none, with `?coi=1` | `null` | — | [`…-swiftshader-coi.json`](../results/2026-11-21-emulador-macmini-probe-swiftshader-coi.json) |
| `host` (Apple M1) | none | `null` | — | [`…-gpuhost-sem-flags.json`](../results/2026-11-21-emulador-macmini-probe-gpuhost-sem-flags.json) |
| `host` (Apple M1) | `--enable-unsafe-webgpu --enable-features=Vulkan` | `apple` adapter (not a fallback) | fails: the same message | [`…-gpuhost-flags-webgpu.json`](../results/2026-11-21-emulador-macmini-probe-gpuhost-flags-webgpu.json) |

Difference from the Acer's x86_64 emulator: with the unsafe flags, the arm64 emulator's Chrome **delivers an adapter**, which the Acer's did not — but no device. With `-gpu host` and the flags, the two WebGPU engines also failed, twice each (`…-gpuhost-flags-webgpu-r*.json`): after the page probe's `requestDevice()` failed, they no longer receive an adapter. **There is no usable WebGPU in the emulator's Chrome 133**, in any configuration. WebAssembly as on the Acer: SIMD and relaxed SIMD **yes**, JSPI and `Float16Array` **no**, threads only with `?coi=1`.

## 8. Desktop Chrome on the Mac (`T-01`)

The Mac's Chrome 157.0.8103.79 (`/Applications`), with its own profile on the external HD and a real window on the Mac desktop, opened by the SSH session:

```bash
cd /Volumes/Ext2TB/Projects/som-webcore
TMPDIR=/Volumes/Ext2TB/tmp/som-webcore node bench/spike-mobile/run-desktop.mjs --browser stable --no-api --fresh \
  --result <name> --url "http://localhost:8377/probe.html?name=<name>"
PREFIX=desktop-macmini TMPDIR=/Volumes/Ext2TB/tmp/som-webcore bash bench/spike-mobile/matrix-desktop.sh [configurations...]
```

**Pitfalls** (the `run-desktop.mjs` already handles the first two):

- **Opening through LaunchServices (`open -a`) does not work here.** The browser then runs with its own privacy permissions and, with the profile on the external HD, stopped before creating the profile (no child process and no debugging protocol), waiting for the “removable volume” permission that nobody grants over SSH. Opened **directly** by the SSH session, the executable inherits the session's disk access and still opens the window on the Mac desktop.
- **Keychain.** A new Chrome profile on macOS asks for the user's Keychain (“Chrome Safe Storage”); the runner passes `--use-mock-keychain`, like automation tools do.
- The Mac's remote shell is zsh, which **does not split words** in an unquoted variable (`set -- $c` becomes a single argument). Loops with configurations in `ssh macmini '…'` must run under `bash -s` or use `${=c}`; one endurance round was lost and deleted because of that.

The [probe](../results/2026-11-21-desktop-macmini-chrome157-probe.json) confirms WebGPU on Metal (`apple` adapter, `metal-3` architecture, device created, `shader-f16`) and WebAssembly with SIMD, relaxed SIMD and JSPI. Page results: [milestone T report, section 2](../../docs/reports/teste-mobile.md#2-the-test-page-t-01).

## 9. Real device lab (iPhone, Android)

To measure on a real device, the Mac serves the test page on the home network and the device opens it through a QR code — the [`som-webcore-device-lab`](../../.agents/som-webcore-device-lab/SKILL.md) skill has the full procedure. In summary:

```bash
cd /Volumes/Ext2TB/Projects/som-webcore
bash bench/spike-mobile/lab/start-lab.sh --label iphone --perfil completo     # prints SESSION=, URL=, FIXED_URL= and the QR codes
python3 bench/spike-mobile/lab/analyze.py <SESSION>                           # after [lab] <SESSION> done
bash bench/spike-mobile/lab/stop-lab.sh <SESSION>
```

- **Local HTTPS** (`--modo local`, the default): Safari only exposes WebGPU, Wasm threads and the Wake Lock in a secure context. The certificate comes from a CA created on the Mac (`/Volumes/Ext2TB/State/som-webcore/lab-ca/`, outside the repository); the device trusts it once, through the first QR. `--modo local-http` does without the CA, but stays without WebGPU; `--modo tunel` uses a temporary Cloudflare tunnel.
- **Fixed address:** the lab token stays on the Mac (`/Volumes/Ext2TB/State/som-webcore/lab-token`, outside the repository) and the cookie lasts 180 days; after the first QR, the device opens `https://192.168.100.84:8390/lab/lab.html` directly in any session.
- **Collection:** [`lab/hook.js`](lab/hook.js) enters every page of the session and sends the console, errors, network failures, WebGPU events, the page lifecycle, the GPU and Wasm ledgers (wrapped prototypes: also the ONNX Runtime device and *buffers*) and the markers written before each risky step; the server records every request; [`lab/lab.js`](lab/lab.js) runs each stage as a tab navigation, resumes where it stopped and records each stage's process epoch. `/` is a neutral page (it used to run ONNX Runtime).
- **iPhone:** ONNX Runtime's Wasm memory stays stuck in the Safari process. The first 3 ONNX Runtime initializations in each process pass and the 4th comes with `Out of memory`, and only closing Safari gives it back: the lab counts initializations per process, asks for the close before the 4th and repeats the stage that still fails. A page that Safari reloads after a process crash returns to the lab without running again, with the last marker.
- **`memoria` profile (`C-01`):** the device's memory budget ([`lab/memoria.js`](lab/memoria.js)): GPU and host ramps until the tab falls (on purpose, on the phone), Wasm memory slots per variant and what gives them back, the GPU process's tolerance to an in-flight `writeBuffer`, OPFS streaming to the GPU with 512 MiB and 1 GiB and today's monolithic path, and ONNX Runtime WebGPU with the ledgers. Procedure, notice to the owner and how many times to close Safari: [lab skill](../../.agents/som-webcore-device-lab/SKILL.md), profile section.
- **Validation in the Mac's Chrome** (before each round on the device), through the lab's real server, with a dedicated profile on the external HD:
  ```bash
  bash bench/spike-mobile/lab/start-lab.sh --label desktop --perfil memoria --sem-token
  TMPDIR=/Volumes/Ext2TB/tmp/som-webcore node bench/spike-mobile/lab/run-lab.mjs --session <SESSION>
  bash bench/spike-mobile/lab/stop-lab.sh <SESSION>
  ```
  [`lab/run-lab.mjs`](lab/run-lab.mjs) trusts only the lab server's key (`--ignore-certificate-errors-spki-list`, accepted only with `--user-data-dir`), sets the cookie through DevTools (the token does not appear in the URL, history or output), reopens the browser when the lab asks for a new process and samples the memory of the Chrome processes (RSS every 500 ms and `phys_footprint`, which includes GPU memory, every second) into `bench/results/<SESSION>-desktop.json`. On the desktop, the ramps stop at a ceiling (3 GiB of GPU, 2 GiB of host) so the Mac stays healthy.
- **Device logs over cable:** with libimobiledevice on the Mac and the iPhone on the cable, `start-lab.sh` records the filtered `idevicesyslog` into the session folder and `stop-lab.sh` copies the `JetsamEvent` and crash reports from the session window. On 2026-11-23 it is **not installed** here; the scripts say so in one line and continue.
- **Pitfalls:** over the tunnel, `cloudflared` asks the server for gzip and Cloudflare decompressed brotli for whoever only accepted brotli (the responses carry `no-transform`); the simulator service does not read the external HD (`simctl keychain … add-root-cert` hung with the certificate on `/Volumes/Ext2TB`; copy it to `/tmp`); the Chrome updater changed the version between two opens of the same session (157 before the first restart and 158 after, on 2026-11-23): `run-lab.mjs` records the version of each open.

## 10. macOS Safari 27.2 with Laya (`A-05`) — 2026-12-02

macOS Safari started being measured on this machine, by the owner's authorization on 2026-12-02. The previous rule («do not use the Mac mini») is replaced by the decision recorded in `reports/plano-fechamento-2026-12-02.md`; the updated matrix is in `docs/reports/compat-matrix.md`.

**Environment [MEASURED]:** `Macmini9,1` (Apple M1, 16 GB), macOS **27.2** (26B123), Safari **27.2** (22625.2.8.11.9), WebGPU on Metal. The probe [`../results/2026-12-02-a05-sonda-safari-macmini.json`](../results/2026-12-02-a05-sonda-safari-macmini.json) confirms `navigator.gpu` and `requestAdapter()` (2 GB per buffer limits, `shader-f16`, `timestamp-query`, `texture-compression-*`).

**Preparation, on the external HD:**

```bash
cd /Volumes/Ext2TB/Projects/som-webcore
export SOM_MODEL_CACHE=/Volumes/Ext2TB/Caches/som-webcore/models
python3 tools/fetch_model.py laya-multilingual
python3 tools/convert/manifest.py --model laya-multilingual
node scripts/runtime-catalog.mjs --out "$SOM_MODEL_CACHE/catalog.json"
cd bench/spike-mobile
SOM_MODEL_CACHE=$SOM_MODEL_CACHE TMPDIR=/Volumes/Ext2TB/tmp/som-webcore   nohup node serve.mjs --port 8392 --no-compress > /Volumes/Ext2TB/tmp/som-serve.log 2>&1 &
```

**Run.** Without Safari's «Allow Remote Automation» permission, `safaridriver` does not create a session and the harness does not receive the gesture click. The bench mode `?lab=no-gesture` — harness only, see `bench/harness/harness.js` and `bench/spike-mobile/engines/registry.js` — dispenses with that click; the URL is recorded in the result, and the production path (with gesture) was not changed.

```bash
open -a Safari "http://localhost:8392/harness/?engine=core-som&model=laya-multilingual&preference=capability&warm=200&warmup=3&sessions=2&sessionDecisions=3&name=<name>&lab=no-gesture"
```

**Result [MEASURED]:** two runs, parity of **7.22e-6** and top-1 **156/156** (153/153 with a margin ≥ 0.01); warm `decide()` **198/200 ms** (p50) and **757/769 ms** (p95); **269.5 MB** of live GPU; two sessions in a row finished, without failures; first decision in 1.38–1.41 s. Raw results: [`2026-12-02-r09-laya-multilingue-safari-27.2-r1.json`](../results/2026-12-02-r09-laya-multilingue-safari-27.2-r1.json) and [`-r2`](../results/2026-12-02-r09-laya-multilingue-safari-27.2-r2.json).
