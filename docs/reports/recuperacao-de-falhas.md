# Failure recovery (`A-04`)

Activity `A-04` of the [roadmap](../../ROADMAP.md): the library recovers from browser failures without the application noticing, like Chrome. **Done.** Four failures are covered, each with injection tests in CI and a measurement in a real browser:

- the lost GPU;
- the out-of-memory load;
- the tab that dies during the load;
- the background tab.

Measured on 2026-12-01 on this machine, in Chrome Canary 160 and in the Chromium 160 of the Android emulator ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Labels as in the [methodology](../METHODOLOGY.md#rotulos).

## 1. The loss of the GPU

- **The signal.** The engine marks the model as lost when the `GPUDevice` goes away (`device.lost`); the next decision fails with “the GPU device was lost”. The browser may also fail the call with “Device is lost” or, in Chrome, with “A valid external Instance reference no longer exists”, when the context outlived its GPU process. All three messages are recognized by [`gpu-errors.js`](../../packages/core/src/gpu-errors.js). An error of another type goes to the application, without a retry.
- **The recovery** is done at three points:
  - the sessions' shared model ([`decision-model.js`](../../packages/core/src/decision-model.js)) releases the lost model, loads it again and repeats the decision once;
  - the host ([`engine-host.js`](../../packages/core/src/engine-host.js)) keeps each model's device and treats a model whose device was lost as absent. A device lost in the middle of the load also counts: the load fails as lost, instead of delivering a model without buffers;
  - if the worker's WebGPU died along with it (the instance error), the backend ([`engine-backend.js`](../../packages/core/src/engine-backend.js)) replaces the worker with a new one, with a new instance, and loads there.

  The model comes back from local storage (OPFS, [`A-02`](armazenamento-local.md)), without the network. The compiled questions are data and hold in the reloaded model.
- **A race avoided:** the lost model is released right away, and not in a following task. That way the release request reaches the worker before the load request that replaces it (the worker messages go in order), and never after it, when it would release the new model.
- **Diagnostics:** `counters` (`loads`, `deviceLosses`, `workerResets`) appears in the engine diagnostics.

**In Canary** **[MEASURED]**: Intel UHD, the multilingual Laya with the embeddings table out of the GPU, 150 warm decisions. The Chrome GPU process of that profile was killed (`Stop-Process`) in the middle of them.

| | Result |
|---|---|
| device losses | 1 (`deviceLosses`); one new device was enough, without replacing the worker |
| decisions | 150 out of 150 answered, no failure; the one that hit the loss took **5.9 s** (the 644 MB model reloaded from OPFS); the median stayed at 270 ms |
| network | no model file; only the page and the startup catalog |
| parity | 76 questions, Δp ≤ 1.1e-5, top-1 76/76 |
| result | [`…-a04-perda-de-dispositivo-canary`](../../bench/results/2026-12-01-a04-perda-de-dispositivo-canary.json) |

**Before the fix**, the same GPU process death brought the run down with `OperationError: A valid external Instance reference no longer exists.`: the message was not recognized, and the host returned the lost model. Opening `chrome://gpucrash` through the debug protocol does not bring the GPU process down (no loss recorded). That is why the measurement kills the process directly.

**The ≤ 1 s target** for the following decision **[TARGET]** holds for a small model. With Laya, the 644 MB reload takes ~6 s on an integrated GPU. By the top rule, that is a measurement, not a gate ([ADR 0011](../adr/0011-regra-maxima-laya-e-lfm3.md)).

## 2. One step down: the out-of-memory load and the dead tab

When a model does not fit, the session goes one step down: the next model that covers the languages, in catalog order (from largest to smallest, with `"capability"`). The model that did not fit is out of the choice for a week, on this page and the following ones ([`fallback.js`](../../packages/core/src/fallback.js)). With Laya, the step below English (ModernBERT-large) is the multilingual one (mmBERT-base). With no step below, `create()` fails with `NotSupportedError`, like an unavailable model.

- **The out-of-memory load.** The engine catches the `out-of-memory` scope of the weights load and returns an error with the name `GPUOutOfMemoryError`. A load that loses the GPU twice also steps down: on Android, the system kills the GPU process for memory. A single loss is retried, on a new device.
- **The tab that dies during the load.** On the iPhone, a tab that asks for too much memory dies without any event, and Safari reloads it. Without a mark, the reload would load the same model and die again. So, before each load, a marker goes to `localStorage`, and the next page steps down on its own. Four precautions avoid false alarms:
  - **the marker is erased** at the end of the load, good or bad, and on a normal `pagehide`: closing the tab or navigating is not dying. `localStorage` is the marker's place because only its synchronous writes reliably arrive from `pagehide` and from `visibilitychange`;
  - **each load holds a Web Lock** with the marker's name, and the browser releases it when the page dies. A marker without its lock is from a dead page; a marker with the lock still held is from another tab, still loading. The marker is only written after the lock is held;
  - **the marker says whether the page was hidden.** A page that dies in the background demotes nothing: the system also kills forgotten tabs to recover memory, and that says nothing about the model;
  - **the end of each load also goes to a journal in IndexedDB**, which is on disk when the transaction ends. Chrome writes `localStorage` to disk later, in batches and rate-limited. If the whole browser dies right after a load that ended well, the marker may come back from disk without its erasure. That happened in a test: the browser killed ~25 s after the load left the marker behind. The journal says that load ended, and the marker is just erased, without demoting anything.

  Without `localStorage` or without Web Locks (a worker, an isolated iframe), there is no marker, and only this page's out-of-memory events count. Without IndexedDB, the journal stays empty. The target browsers have all three.
- **What stays out:** the marker covers the download and the load. A page that dies while visible during the download also steps down. It is rare: closing the tab and navigating erase the marker, and a background tab does not count.

**Tests** **[MEASURED]**:
- twelve tests with a fake backend ([`fallback.test.js`](../../packages/core/test/fallback.test.js)). They cover:
  - the out-of-memory event, with and without a step down;
  - the loss in the load, once and twice;
  - the marker written under the lock before the load;
  - the dead page, the other tab still loading and the hidden dead page;
  - the marker of a load that ended (in the journal);
  - the browser without Web Locks;
  - the one-week deadline;
  - a backend that ignores the exclusions, which returns the error instead of retrying forever;
- a test with the real engine, on Dawn ([`library.webgpu.js`](../../packages/core/test/library.webgpu.js)). The `out-of-memory` scope of the first load returns an error, and the smaller model answers, within the variant's budget (Δp 4.3e-3).

**In the browser** **[MEASURED]**, with both Laya models stored in OPFS. The tab was loading the English Laya and had its process brought down as soon as the marker appeared (`Page.crash` through the debug protocol, without `pagehide`, as the iPhone does):

| | Chrome Canary 160 | Chromium 160, Android emulator |
|---|---|---|
| after the crash | the marker stayed (`laya-en/original`, visible), without the lock and without an end in the journal | the same |
| the next page | demoted `laya-en` on its own and answered with the multilingual Laya; parity 80/80, Δp ≤ 7.1e-6 | the same; parity 80/80, Δp ≤ 1.2e-5 |
| result | [`…-a04-aba-morta-visita2-canary`](../../bench/results/2026-12-01-a04-aba-morta-visita2-canary.json) | [`…-a04-aba-morta-visita2-emulador-chromium160`](../../bench/results/2026-12-01-a04-aba-morta-visita2-emulador-chromium160.json) |

**The marker of a load that ended** **[MEASURED]**, in Canary. A marker of `laya-en` was left without a lock, with the load's end in the IndexedDB journal: what a browser killed right after a load leaves behind. The next page answered with `laya-en`, without demoting anything, and erased the marker and the journal entry. Parity 80/80, Δp ≤ 2.7e-6. Result: [`…-a04-marcador-de-carga-terminada-canary`](../../bench/results/2026-12-01-a04-marcador-de-carga-terminada-canary.json).

## 3. The background tab

A hidden tab keeps deciding. The engine runs in a worker, and no decision depends on `requestAnimationFrame` or on the timers the browser throttles in a hidden tab. The harness now records the page's visibility: when it changed, and the warm decisions made with the page hidden from start to finish (`visibility` in the report).

**In Canary** **[MEASURED]**: the multilingual Laya, with Chrome's normal throttling (without `--disable-renderer-backgrounding`). Another tab came to the front 1.4 s after the page opened, before the load. The load, the 32 answers, the 200 warm decisions and 3 sessions ran with the tab hidden.

| | Hidden tab | Visible tab, same parameters |
|---|---|---|
| warm decisions | 200 out of 200, all with the tab hidden; p50 **287 ms**, p95 1,242 ms | 200; p50 287 ms, p95 1,239 ms |
| GPU memory | 269.5 MB in each of the 6 snapshots, from creation to the end of the 200; **0** after the last `destroy()` | 269.5 MB; 0 at the end |
| failures | none; sessions 3 out of 3; parity 76/76, Δp ≤ 1.1e-5 | none; parity 76/76 |
| result | [`…-a04-aba-em-segundo-plano-canary`](../../bench/results/2026-12-01-a04-aba-em-segundo-plano-canary.json) | [`…-a04-visivel-canary`](../../bench/results/2026-12-01-a04-visivel-canary.json) |

**In the Android emulator** **[MEASURED]**: the Chromium 160 with the multilingual Laya stored in OPFS (computer GPU, `-gpu host`, Vulkan). During the answers of the first pass, the HOME key sent the browser to the background, for 60 s. As on a phone, the whole app left the screen, not just the tab.

| | App in the background | Visible, same parameters |
|---|---|---|
| warm decisions | **600 out of 600 with the page hidden**; p50 46 ms, p95 92 ms, maximum 207 ms | 600; p50 46 ms, p95 88 ms, maximum 189 ms |
| sessions | 2 out of 2, also hidden: each reloaded the model from OPFS and decided | 2 out of 2 |
| GPU memory | 269.5 MB in the 8 snapshots, from creation to the end of the 600; 0 at the end | the same |
| failures | none; parity 76/76, Δp ≤ 1.2e-5 | none; parity 76/76 |
| result | [`…-a04-segundo-plano-emulador-chromium160`](../../bench/results/2026-12-01-a04-segundo-plano-emulador-chromium160.json) | [`…-a04-visivel-emulador-chromium160`](../../bench/results/2026-12-01-a04-visivel-emulador-chromium160.json) |

In the ~45 s the app spent in the background, Android did not freeze the page process. On a real device, the system may freeze or kill the app earlier. If it freezes, the decision in progress waits for the return; if it kills, section 2 applies (the hidden dead page demotes nothing).

**A pitfall of the measurement:** the Android Chromium restores the previous session's tabs when it restarts. In a first visible reference, the tab brought down in the section 2 test came back and ran the harness at the same time, and the maximum rose to 1,050 ms. The table's reference was redone with all tabs closed beforehand, through the debug protocol.

## 4. Failure injection tests in CI

The CI `webgpu` job (Dawn over lavapipe, with the 17M model) runs two injection tests with the real engine:
- a `GPUDevice.destroy()` in the middle of the decisions: the next decision reloads the model on a new device and answers the same;
- the `out-of-memory` scope simulated in the load: the session steps down to the smaller model.

The `code` job runs the tests with the fake backend: the GPU loss in a decision, the steps and the marker.

## 5. How to repeat

The scripts are in [`bench/spike-mobile/falhas/`](../../bench/spike-mobile/falhas/). All of them talk to the browser through the debug protocol and receive the harness result from the bench server:

```bash
node bench/spike-mobile/serve.mjs --port 8392 --no-compress     # leave it running
Q="engine=core-som&preference=capability&languages=en&schemas=en-&warmup=3&warm=30&sessions=1&sessionDecisions=3&frames=0"
CANARY="$LOCALAPPDATA/Google/Chrome SxS/Application/chrome.exe"
# the dead tab (section 2), in a profile with both Laya models in OPFS
node bench/spike-mobile/falhas/canary.mjs "$CANARY" <perfil> dead-tab \
  "http://localhost:8392/harness/?$Q&name=<visita1>" "http://localhost:8392/harness/?$Q&name=<visita2>" bench/results/<visita2>.json
# the marker of a load that ended (section 2)
node bench/spike-mobile/falhas/canary.mjs "$CANARY" <perfil> ended "http://localhost:8392/harness/?$Q&name=<name>" bench/results/<name>.json
# the hidden tab (section 3): another tab comes to the front 1.5 s after the page opens
node bench/spike-mobile/falhas/aba-oculta.mjs "$CANARY" <perfil> "<url do harness com frames=0>" bench/results/<name>.json 1500
# in the emulator: background during the first pass, for 60 s; and the dead tab
MSYS_NO_PATHCONV=1 node bench/spike-mobile/falhas/android.mjs background "<url>" bench/results/<name>.json 60 first-pass
MSYS_NO_PATHCONV=1 node bench/spike-mobile/falhas/android.mjs dead-tab "<url1>" "<url2>" bench/results/<visita2>.json
# afterwards: the test demotions leave the profiles, so the English Laya comes back in the following measurements
node bench/spike-mobile/falhas/limpar.mjs canary "$CANARY" <perfil>
MSYS_NO_PATHCONV=1 node bench/spike-mobile/falhas/limpar.mjs android
```

**The lost GPU** (section 1): the harness runs through `run-desktop.mjs`, and that profile's GPU process is killed in the middle of the decisions:

```powershell
Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" |
  Where-Object { $_.CommandLine -match 'type=gpu-process' -and $_.CommandLine -match '<profile folder>' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
```

## 6. What is left for later

- **The real iPhone.** The dead tab was simulated in Canary and in the emulator (`Page.crash`). The test on the iPhone waits for the device; the Mac mini is not used now.
- **A memory cap measured per device** (`C-08`, `B-07`) would choose the step before the load, instead of after the failure.
