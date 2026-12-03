# RFC-0006 — Download progress: two methods beyond the Decisions API

- **Status:** accepted on 2026-12-01 by the owner, the sole maintainer, who closed before the deadline the comment period open in the PR that brought this RFC (it would run until 2026-12-08) to integrate the pending work; no objection was recorded. With a single maintainer, he decides and records the reason ([governance](../../GOVERNANCE.md)); the decision can be reopened with new evidence.
- **Implementation:** to do, in activity `R-04` of the [roadmap](../../ROADMAP.md).
- **Amendment:** none. Chrome's Decisions API remains **intact** (`DecisionModel` global, with `availability()`, `create()`, `decide()`, `destroy()` and `preference`); this RFC defines library extensions, outside that surface and outside the global `DecisionModel`.
- **Origin:** the owner's request on 2026-12-01 — "two methods beyond Google's API: one that returns how much of the download has finished and another that reports, at each interval, the percentage" —, with the [normative surface](../spec/decisions-api-surface.md) and [RFC-0001](0001-decision-contract.md) as the basis.

## 1. Motivation

Chrome's Decisions API exposes a model download through a single path: the `monitor` that `create()` receives, with the `downloadprogress` event and a `ProgressEvent` in which `loaded` and `total` are both a fraction from 0 to 1 (`total` is always 1) **[MEASURED: `T-03`, `bench/results/2026-11-21-surface-chrome-canary-160*.json`]**. That is enough to draw a progress bar, but not to:

- **query** the state at any moment, without being inside a `create()` — a page that wants to show "the model is ready" or "120 MB left" needs a snapshot of the state;
- **track it at each interval** — the `monitor` emits whenever it wants, and the page has no way to sample the progress at regular intervals to animate a bar smoothly ([R-06](../../ROADMAP.md#p-r-06));
- know **bytes, speed and remaining time** — Chrome's event carries only fractions, and the model is 644 MB, which makes a bar without bytes look stuck.

The library has these numbers: it downloads file by file, verifies the SHA-256 of each block and writes to local storage ([`store.js`](../../packages/core/src/store.js), [A-02](../../docs/reports/armazenamento-local.md)); the total comes from the catalog. What is missing is a public surface, without extra network and without colliding with names Chrome might adopt.

## 2. Proposal

Three new exports in the `@som-web/core` module — and **none** in the global `DecisionModel` nor in the class:

```ts
import { downloadProgress, watchDownloadProgress, observeDownload } from '@som-web/core';

// 1. The snapshot of the download: how many bytes have already been downloaded and verified.
const status = await downloadProgress({ expectedInputs: [{ type: 'text', languages: ['pt'] }] });
// { state: 'downloading', fraction: 0.42, bytes: { loaded: 270_000_000, total: 643_835_514 },
//   bytesPerSecond: 31_500_000, remainingMs: 11_868, model: 'laya-multilingual' }

// 2. The observation at each interval; the function returned for the observation.
const stop = watchDownloadProgress(
  (progress) => render(progress.fraction, progress.bytes, progress.remainingMs),
  { intervalMs: 250, expectedInputs: [{ type: 'text', languages: ['pt'] }] },
);
// … when it is no longer needed:
stop();

// 3. The native API: the page hands Chrome's `monitor` to the library.
const model = await nativeDecisionModel.create({
  questions,
  monitor: observeDownload, // Chrome's progress now feeds both extensions
});
```

### 2.1 `downloadProgress(options?)` → `Promise<DownloadProgress>`

Returns the current snapshot of the download of the model that `availability()` would choose for the same options.

| Aspect | Rule |
|---|---|
| Argument | the same options as `DecisionModel.availability()` (`expectedInputs`, `questions`, `preference`) plus `signal?: AbortSignal` |
| Validation | the same as `availability()`: an invalid schema rejects with the same `TypeError`/`RangeError`, with the same message prefix |
| Effects | **none**: it does not start a download, does not request user activation, does not spend the query quota of the Cross-Origin Storage, does not download the catalog (it uses the catalog already loaded by the library) |
| What it does | reads the page's progress record and, when there is no download in progress, answers whether the model is already in local storage, without network |
| Resolves to | `DownloadProgress` (below) |

### 2.2 `watchDownloadProgress(callback, options?)` → `() => void`

Observes the same download, sampled at regular intervals.

| Aspect | Rule |
|---|---|
| Argument | the options of `downloadProgress()` plus `intervalMs?: number` |
| `intervalMs` | default **250 ms**; values from 0 to 99 are raised to **100 ms** (the minimum); negative values, `NaN` or non-finite → `RangeError` |
| First call | immediate, asynchronously (in a microtask), with the snapshot of the moment — including when the state is **not** `"downloading"` |
| Following calls | only while `state === "downloading"`, at most one every `intervalMs`; the value never goes backwards |
| End | when the state changes to `"complete"` or `"error"` (one last call with that state), when the `signal` aborts, when the page is closed (`pagehide`) or when the returned function is called |
| After stopping | no new calls and **no live timer**; calling the returned function twice is harmless |
| Callback errors | do not interrupt the observation of other observations; the exception goes to `window.onerror` like any event callback |
| Returns | `stop()` — cancels the observation, with no effect on the download in progress |

The download remains a single one, for the whole page: observing does not create a download, does not create a session and does not change the `monitor` of `create()`.

### 2.3 `observeDownload(monitor)` — the bridge to the native API

When the page uses the browser's native `DecisionModel`, the library does not see the download. `observeDownload` is the `CreateMonitorCallback` that the page passes to the `monitor` of the native `create()`; from then on, each `downloadprogress` event feeds the same record:

```js
import { downloadProgress, observeDownload } from '@som-web/core';

button.onclick = async () => {
  const model = await DecisionModel.create({ questions, monitor: observeDownload });
  // while create() runs, downloadProgress() and watchDownloadProgress() answer with
  // what the browser monitor reports (a fraction from 0 to 1, no bytes — see 3.5)
};
```

`observeDownload` accepts a `CreateMonitor` (an `EventTarget` with `downloadprogress`) and can be called with any object with `addEventListener`, which makes it testable without the browser. Without it, in a page that uses only the native API, the snapshot is `{ state: "none" }` — the library does not invent what it does not see.

### 2.4 The `DownloadProgress` type

```ts
export type DownloadState = "none" | "downloading" | "complete" | "error";

export interface DownloadBytes {
  /** Bytes of the download already written to this origin's storage: a file that was already stored counts in full, including one that came from shared storage. SHA-256 verification continues on load, block by block, and does not change the download state. */
  loaded: number;
  /** Sum of the sizes of the model files, from the catalog. */
  total: number;
}

export interface DownloadProgress {
  state: DownloadState;
  /** 0 to 1; `bytes.loaded / bytes.total` when the bytes are known. */
  fraction: number;
  /** Bytes of the model; `null` when the source is the native API monitor. */
  bytes: DownloadBytes | null;
  /** Catalog model id; `null` when there is no download in progress nor a stored model. */
  model: string | null;
  /** Only in `"downloading"` with known bytes: average of the last intervals, in bytes per second. */
  bytesPerSecond?: number;
  /** Only in `"downloading"` with known bytes: how much is left, by the average above. */
  remainingMs?: number;
  /** Only in `"error"`: the error name (`"QuotaExceededError"`, `"IntegrityError"`, `"NetworkError"`, `"TimeoutError"`), without message, URL or origin. */
  error?: string;
}
```

The snapshot is a new object on each call (no shared mutable reference); `fraction` is always `loaded / total` rounded down, and `0` when the total is unknown.

Minimal example, without a framework:

```js
const progress = await downloadProgress();
if (progress.state === 'complete') show('Model ready');
else if (progress.state === 'none') show('The model downloads on the first click');
else show(`${Math.round(progress.fraction * 100)}%`);
```

## 3. Behavior in edge cases

### 3.1 No download in progress

`state: "none"`, `fraction: 0`, `bytes: null`, `model: null`. `watchDownloadProgress` calls the callback once with that snapshot and **does not** schedule any timer: there is nothing to observe.

### 3.2 Model already stored

`state: "complete"`, `fraction: 1`, `bytes: { loaded: total, total }`, `model` filled, **without network** and without user activation. The answer looks only at the presence of the files (the model marker in local storage, [`store.js`](../../packages/core/src/store.js)) — it does not reread or re-verify the bytes to answer.

### 3.3 Download complete

After the last block is verified, `state` changes to `"complete"` and the snapshot stays that way until the page navigates. The observation receives that last call and stops.

### 3.4 Error

`state: "error"`, with `error` equal to the **name** of the error, and `fraction` at the point where the failure happened (what was already verified stays stored; a resumed download restarts from there). The observation receives that last call and stops. The error detail does not enter the snapshot: messages may carry URL, origin or *headers*, and the snapshot is for display.

On a page with the native API, the browser monitor does not report the `create()` failure: the snapshot stays at the last event received (or in `"downloading"` until the page closes), and the `create()` promise is what carries the error.

### 3.5 Cancellation, closed tab and interrupted download

- **Aborted `signal`** in `downloadProgress()`: rejects with the `signal`'s reason, like `create()`; in `watchDownloadProgress`, it stops the observation (the page's download continues, if there is another interested party).
- **`stop()` called**: stops the observation; the snapshot remains available in `downloadProgress()`.
- **`pagehide`**: every observation timer is cleared and the progress record dies with the page. There is no `unload` event and no disk write to clean up.
- **Download interrupted without an error** (the page aborted the `create()`, or another session took over): the state goes back to `"none"` when there is no more download in progress and the model is not stored; if another `create()` of the page is already downloading it, `"downloading"`.

### 3.6 Download through the Cross-Origin Storage

What comes from shared storage is verified block by block like the network one ([ADR 0012](../adr/0012-modelo-compartilhado-entre-sites.md)) and counts as **already downloaded**: `bytes.loaded` goes up immediately, without saying where it came from. No progress query looks at the Cross-Origin Storage or spends the cross-origin query quota.

### 3.7 Coexistence of downloads

With a single model ([ADR 0015](../adr/0015-sem-modelos-pequenos.md)), the record has one entry; even so the structure is by model id, for the day when there is more than one. Observations from different sessions of the same page see the same progress, because the download is a single one.

## 4. Privacy

- The snapshot talks only about the **model of this page**: bytes, state and model name. It does not reveal whether the origin stored other models, nor what other origins stored in the Cross-Origin Storage — a block coming from there counts as downloaded, without origin.
- Querying **never** downloads, never requests activation and never spends the cross-origin query quota: it is a read of the page's memory plus, at most, the local confirmation that the file is in this origin's storage.
- There is no telemetry, no global event, no identifier: the snapshot does not leave the page.
- The error snapshot carries no message, URL or origin, so as not to leak infrastructure detail through a progress bar.

## 5. Relation to Chrome's `downloadprogress` event

The event remains **exactly** like Chrome's: `monitor` in `create()`, `ondownloadprogress`, `loaded` from 0 to 1 and `total` = 1, monotonic. The extensions do not change the surface, do not replace the event and do not duplicate it: both are derived from the same byte count, and the `create()` event remains the canonical way to follow a download inside a `create()`.

On a page with the native API, the event is the **source** (`observeDownload`), not the other way around.

## 6. Where the names live

| Name | Where | Why |
|---|---|---|
| `downloadProgress` | export of `@som-web/core` | it is not a member of Chrome's `DecisionModel`; it does not collide with a future name of the API |
| `watchDownloadProgress` | export of `@som-web/core` | same |
| `observeDownload` | export of `@som-web/core` | it is a `CreateMonitorCallback`, a type Chrome already defines |

Nothing is added to `window.DecisionModel`, to the exported class, to `DecisionModelCreateOptions` or to any prototype. An application that uses only the Decisions API sees no difference; an application that wants progress imports the three functions, and the same application code runs with and without the native API (with the difference in `bytes` that section 3.5 describes).

## 7. Rejected alternatives

| Alternative | Why not |
|---|---|
| Static methods on `DecisionModel` | When the page has the native API, the library exports the browser's class: there is nowhere to add statics without wrapping the class, and wrapping violates the rule that the library does not install itself on top of the native one. Besides, `downloadProgress` would collide with a plausible future Chrome name. |
| Extend `DecisionModelCreateOptions` with `progressInterval` | It would change the normative surface and the `create()` behavior relative to Chrome; the extension does not need that. |
| Only the `downloadprogress` event, without methods | It is what exists today: it gives neither a snapshot nor regular sampling, and it does not solve the owner's request. |
| `availability()` in a loop to infer progress | Each query may redo the model choice and read the catalog; there is no percentage, and the loop generates network and work without need. |
| `ReadableStream` of snapshots | More power than the page needs, with the cost of cancellation and *backpressure*; a stop function solves it. |
| `navigator.storage.estimate()` | It talks about the origin's entire storage, not the model, and the browser may round it; it gives no download progress. |
| Return Chrome's `monitor` ready-made | It only covers the `create()` path, not the snapshot, and it does not work with the native API. |

## 8. Consequences

- **Version.** It only adds exports; it is a *minor* change under the SemVer rule before 1.0, in `v0.3.0` (`R-12`), with a note in the CHANGELOG.
- **`R-04`** implements the three functions, the types and the tests (unit and browser).
- **`R-06`** consumes `watchDownloadProgress` for the animations: percentage, bytes, `bytesPerSecond` and `remainingMs`; `prefers-reduced-motion` and `aria-live` stay in the UI layer.
- **`R-07`** can show the model state in the *playground* without inventing API.
- **`B-08`** (candidate API v1) starts from these three extensions as the only ones outside the Decisions API, besides those that come to be accepted.
- **Conformance.** The extensions do not enter Chrome's conformance suite; the library tests do, because they are ours.

## 9. Open questions

- If Chrome exposes bytes in `downloadprogress` (the explainer does not fix `total` = 1), `bytes` stops being `null` on the native path, and this RFC does not change: the field already exists to receive the numbers.
- If a model per device band appears (today there is none, [ADR 0015](../adr/0015-sem-modelos-pequenos.md)), the snapshot becomes per model id; the structure already is.
