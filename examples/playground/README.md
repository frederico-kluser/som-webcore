# Local demo — the Decisions API playground (`R-05`, `R-06`, `R-07`)

The project's demo that comes up with **one command** and opens on the computer and on the phone:
`npm run playground`, at the repository root. It shows the address and a **QR code** in the
terminal and on the page, serves the **local-cache model** (never from Hugging Face) and decides
a message on the device, on the GPU, with the library's `DecisionModel` — only the multilingual
Laya ([ADR 0014](../../docs/adr/0014-so-o-laya-multilingue.md)).

> **The page interface is in English.** The `html lang="en"`, the labels, the state messages, the
> diagnostics and the number formatting (`Intl.NumberFormat('en')`) are in English, and so is the
> documentation. The **question examples** (pt-BR and English presets) are data: the pt-BR
> prompts and options are kept in Portuguese on purpose, as multilingual input. The UX audit with the `uxui-evaluator` framework
> (before/after, with the *findings* per principle) is in
> [`docs/reports/ux-playground.md`](../../docs/reports/ux-playground.md).

`R-06` puts the model download on the screen: **one component for each state of
`availability()`** (`unavailable`, `downloadable`, `downloading` and `available`), each with
its own animation, with the percentage, the bytes, the speed and the time remaining coming from
`downloadProgress()`/`watchDownloadProgress()` of `R-04` — nothing estimated by the page. The
screen reader is notified through `aria-live` without flooding, `prefers-reduced-motion` turns the
motion off, and reloading the page in the middle of the download resumes from what is already stored.

`R-07` turns the page into the **Decisions API playground**: a question editor
(`boolean`, `choice` and `score`) with the API validations on screen and ready-made examples in pt-BR and in
English, the decision of a text with the probability bars, the `label`, the `confidence`, the
`score`, the time and the engine diagnostics, the session history, and export/import and the schema
link — all on the device, with no decision server (the demo server only serves the model, the
page and the session APIs).

The page follows the task order: **1 Decide a message** (the model state, the main button and the
message in the same card, right below the title), **2 Questions** (the editor) and **3 Answers** (the
probabilities and the history). The addresses and the QR code, which are secondary, are at the end; the
advanced JSON, the API limits and the technical diagnostics are in disclosures (`<details>`).

```text
npm ci                      # at the root (also installs the playground, which is a workspace)
python3 tools/fetch_model.py  # once, if the local model cache is still empty
npm run playground          # the demo at http://localhost:5173/ and on the network IP, with a QR code
npm run playground -- --model-seconds 30   # the same, with the download spread over ~30 s (to see the animations)
```

`python3` is `python` on Windows (the project uses the venv, when there is one). With the cache
full, nothing is downloaded from the network: the server builds the runtime catalog from the cache and
checks each file by SHA-256; the browser checks again, file by file and block by block.

## What appears

```text
  computer        http://localhost:5173/          (secure context)
  phone (network) https://192.168.100.75:5173/          ← QR code
  local CA        http://192.168.100.75:5174/ca.crt
  model           Laya multilingual (laya-multilingual), 678.2 MB — local cache, SHA-256 checked
  certificates    ~/.som-webcore/ca (outside the repository)

  <QR code in the terminal>
```

The page shows the model state (`availability()`: `unavailable`, `downloadable`, `downloading`
or `available`), the button that asks for the download gesture, the **message**, the **question editor** and the
**decision** of the text with the probabilities, the confidence, the `score`, the time and the diagnostics; the two
addresses and the same QR code are at the end, to open the demo on another device. The page's decision code
uses only the Decisions API: where the browser has the native `DecisionModel`, that is what runs.

## The download states (R-06)

Each state of `availability()` has its component in `src/download/`, with its own text and
animation. The animations are **CSS** (`transform` and `opacity`, compositor work,
not main-thread work — the page needs no animation library):

| Component | What it shows | Animation |
|---|---|---|
| `UnavailableState` | the reason (no WebGPU, no adapter, insecure context) and what to do | smooth card entrance |
| `DownloadableState` | the button that **asks for the user's gesture**, as Chrome requires, and the size of the catalog model | slowly pulsing arrow |
| `DownloadingState` | percentage, bytes, speed and time remaining from the RFC-0006 snapshot, with the progress bar | bar that fills, shimmer passing, pulsing dot |
| `AvailableState` | the model ready, verified by SHA-256, and the button to decide again | card entrance and "✓" appearing |

- **Where the numbers are.** The page calls `downloadProgress()` on open and calls
  `watchDownloadProgress()` every 150 ms while downloading (`src/decision.js`); the percentage, the
  bytes, the speed and the time remaining are the fields of that snapshot (`src/format.js` only
  formats them in English, with `Intl.NumberFormat('en')`). On a page with the native `DecisionModel`, the
  `monitor` of `create()` is the
  library's `observeDownload`, and the browser's fractions feed the same methods.
- **Accessibility.** The progress is a `role="progressbar"` with `aria-valuenow` and
  `aria-valuetext` (percentage, bytes, speed and time remaining), and a dedicated `aria-live="polite"`
  announces the state changes and every 10% — never every sample. The button is a real
  `<button>`: it is reached by Tab, triggered with Enter/Space, and the focus has a 3 px outline.
- **`prefers-reduced-motion: reduce`.** The stylesheet turns off all animations and
  transitions; the bar stays in the right position and the numbers remain readable and announced.
- **Resumption.** Reloading in the middle of the download returns the page to the `downloadable` state, with the
  notice that what is already stored stays stored; on the next click, the progress starts
  at the bytes the browser storage already has (the library's store resumes; the page only
  shows). The E2E test checks that files already stored are not downloaded again.
- **To watch the animations calmly:** `npm run playground -- --model-seconds 30` serves the
  model spread over ~30 s (default: no limit, at disk/server speed). On the product model
  (678 MB), 30 s gives ~22 MB/s; on the synthetic one, ~65 kB/s.

## The playground (R-07)

The **1 Decide a message** card brings the model state, the main button and the message; the
**2 Questions** card is the editor of the Decisions API schema; the **3 Answers** card shows the decision
with that schema. Everything the page shows comes from the API or the engine; the page only formats.

### The question editor

- **The API's three types.** `boolean` (no options: the answers are `"true"` and `"false"`, as in
  Chrome), `choice` (2 to 26 options) and `score` (2 to 11 **explicit** levels; the default scale
  `"1"`–`"5"` left with `A-12`). Each option has `label` and `description` (optional).
- **Add, remove and reorder** questions and options, with real buttons (⇅, ×), all
  operable from the keyboard.
- **The API validations on screen, with the real messages.** The validation line calls
  `DecisionModel.availability()` with the schema being edited every 250 ms (debounce) — the same
  `ValidateQuestions` as Chrome — and shows the message exactly as the library returns it, with the
  prefix `Failed to execute 'availability' on 'DecisionModel': …`: up to 16 questions, `id` and
  `prompt` not empty, `id` unique, `label` not empty and unique in the question, `choice` 2–26, `score`
  2–11. Nothing is reimplemented: the last word is the API's, and `create()` validates again.
- **A model limit, stated on screen.** The API accepts `choice` with up to 26 options, but the **Laya
  scores up to 16 options per question**; above that, `create()` refuses with `NotSupportedError`
  (the error is the library's, not invented by the page).
- **Ready-made examples in pt-BR and in English**, the four themes of `C-09` (customer service, health,
  commerce and informal messages) in both languages; each example fills the schema, the text and
  the languages of `expectedInputs`. The default, "Atendimento", brings the `refund` question of `R-05`.

### The result and the diagnostics

- **Per question:** the probability bars of each option, the chosen option (`label`) and the
  `confidence` (its probability), with the numbers the API returned.
- **The `score`** of the score questions: Σ i·pᵢ over the positions **base 0** (RFC-0003), with
  the labels for display only — it is what Chrome 160 returns.
- **The decision time**, measured with `performance.now()` around `decide()`.
- **The diagnostics**, outside the Decisions API: `availability()`, the catalog model and variant
  (`laya-multilingual/original`, `laya-synthetic/f16`), the SHA-256 of the weights, **where the engine ran**
  (`defaultBackend.diagnostics().where`: the engine `worker` or the `page`), the device band and the
  rule that decided it, the out-of-core steps and the GPU adapter when the page sees it. In a
  browser with the native `DecisionModel`, the page says that it is the native API instead of inventing.

### History, export, import and the link

- **Session history:** each playground decision, with the text, the time and the answers; only in the
  tab, with no storage or network.
- **Export** fills a JSON with the document: `schemaVersion`, `name`, `expectedInputs`,
  `questions`, `input` and the session's `results`. With no internal editor keys; empty descriptions
  are left out.
- **Import** reads the JSON from the field, checks the shape and **validates the schema through the API** before applying;
  an invalid schema is refused with the API's message (+ the solution, in the case of broken JSON).
  Export → import → export gives exactly the same text.
- **Copy schema link** puts the document (schema and text, without the results) in the page's own `#`
  (`#s=…`) and copies the URL: opening the link restores the schema and the text, and one can already decide. The
  link is local (there is no schema server) and can get long with many questions.

The playground is also accessible: the fields have labels, the validations are a `role="status"`
`aria-live="polite"` region, the buttons are real `<button>`s and the focus is visible. The hierarchy and the
UX choices were audited and recorded in
[`docs/reports/ux-playground.md`](../../docs/reports/ux-playground.md).

### Interface, hierarchy and transparency (UX)

The interface is in English and the page was reorganized into the task order:

- **One primary CTA per card.** The download/decision button is the only filled one in the first
  card, right below the title and before the text field; the other controls are secondary
  (outline), and the main card has a highlighted border.
- **Progressive disclosure.** The advanced JSON, the API limits and the technical diagnostics are in
  `<details>`; the initial screen shows the model state, the message and steps 1–2–3.
- **AI transparency.** A trust panel, next to the button, says that the message and the
  questions do not leave the device, that the download happens once and that the weights are verified by SHA-256;
  the explanation "How does Laya decide?" says that the model returns probabilities, not text.
- **Plain language.** The technical labels (`availability()`, `worker`, band, out of core)
  stay in the diagnostics; the main surface speaks of "message", "questions", "answers" and
  "confidence".
- **Feedback states.** The download state has one component per phase, the empty answers and
  history have their own text, and the server error and the import error are visible regions
  (`role="alert"`/`role="status"`).

## The computer

Open <http://localhost:5173/>. `http://localhost` is already a **secure context**, so WebGPU and
the Decisions API work without a certificate. The server listens on `127.0.0.1` (HTTP) and on the
local network address (HTTPS), on the same port.

## The phone

There are two paths; **do not use the Mac mini**.

### Android over USB — no certificate (`adb reverse`)

1. On the phone, enable developer options and USB debugging
   (`Settings → About phone → tap 7× on "Build number"`; then
   `Settings → System → Developer options → USB debugging`).
2. Connect the cable and confirm the computer. On the computer:
   `adb reverse tcp:5173 tcp:5173` (use the port the server showed, if it changed with `--port`).
3. On the phone, open `http://localhost:5173` in Chrome (or Edge). `localhost` is also a
   secure context: the page opens without a certificate warning and WebGPU works, when the
   device has WebGPU (a recent Chrome with Vulkan).

### Android or iPhone over the network — HTTPS with the local CA

The QR code leads to the network's **HTTPS** address (`https://<ip>:5173/`). For the browser
to trust it, the device must trust the **local CA** that the server generated — it lives in
`~/.som-webcore/ca` (outside the repository, never in git; `SOM_PLAYGROUND_CA` changes the directory).

1. On the computer, run `npm run playground` and get the **local CA** address
   (`http://<ip>:5174/ca.crt`).
2. **Android:** on the phone, open that address in Chrome and download `ca.crt`.
   Then, `Settings → Security → Encryption & credentials → Install a certificate
   → CA certificate` (Android 14+: `Security → More settings → Encryption &
   credentials → Install certificate → CA certificate`), choose the downloaded file and
   confirm the warnings ("Install anyway", when it appears). Android Chrome trusts
   CA certificates installed by the user.
3. **iPhone (Safari):** open the same CA address and allow the profile download; then
   `Settings → General → VPN & Device Management → SOM WebCore local development CA
   → Install` (with the device passcode) and, to actually trust it,
   `Settings → General → About → Certificate Trust Settings → turn on` the CA.
   The iPhone needs Safari 26 (WebGPU); without WebGPU the page says that the model does not run there.
4. Read the QR code (or open the HTTPS address) — the page opens without a certificate warning, in
   a secure context.

**Removing the trust afterward:**

- **Android:** `Settings → Security → Encryption & credentials → User
  certificates → SOM WebCore local development CA → Remove` (Android 14+: through the same
  "More security settings" path). Also delete the downloaded `ca.crt`.
- **iPhone:** `Settings → General → VPN & Device Management → SOM WebCore local
  development CA → Remove Profile`; in `Settings → General → About → Certificate Trust
  Settings`, the CA disappears with the profile. Delete the downloaded file.
- **On the computer:** delete `~/.som-webcore/ca`. The server recreates the CA and the certificate on the
  next run (`localhost` keeps working without them).

The server certificate is renewed by itself when the local network IP changes or when it is
close to expiring; the CA is only recreated if you delete the directory.

## The model and the local cache

- The cache is the same as the bench's: `tools/fetch_model.py --where` prints the directory
  (`~/.cache/som-webcore/models`; on Windows `%LOCALAPPDATA%\som-webcore\models`).
  `SOM_MODEL_CACHE` points elsewhere. To download (once) the pinned model:
  `python3 tools/fetch_model.py`.
- On startup, the server generates the **runtime catalog** with
  `node scripts/runtime-catalog.mjs --out <tmp> --layout cache`, checks **size and SHA-256
  of each file** against `models/catalog.json` and serves everything under `/models/` (with `Range`,
  so that the download resumes). The browser receives the same catalog and checks again, block by
  block, before the GPU.
- With the cache complete, **no request leaves the machine** — neither before nor during
  `decide()`. That is what the E2E test checks: all requests from the page and from the worker are
  to the server itself, and the server's byte counter matches the model's size.
- A missing or corrupted file is an **error with the solution** ("run `python3
  tools/fetch_model.py`"), never a silent download.
- `--synthetic` serves the CI's **synthetic test Laya** (`R-01`, 1.9 MB,
  `python3 tools/synthetic/generate.py`), in place of the product model: it is what the automated
  test uses without the 644 MB.

## Options

```text
npm run playground -- [options]

  --port <n>          computer (HTTP) and network (HTTPS) port; 0 = free (default 5173)
  --ca-port <n>       HTTP port that serves the local CA (default: the demo port + 1)
  --lan-ip <ip>       local network address (default: the first private IPv4 of this machine)
  --no-https          localhost only: no certificate, no local network and no QR code (CI)
  --synthetic         serves the synthetic test Laya (R-01) instead of the product model
  --model-seconds <s> serves the model spread over ~s seconds, to see the animations (0 = no limit)
  --session-file <f>  writes the server state to JSON while it is listening (tests)
```

## Tests and evidence

### iPhone: viewport, touch and screenshots

The E2E test has an **iPhone** mode (`--iphone`) that opens the same page at the network HTTPS address
as the phone's Safari sees it: viewport of **390×844** CSS px, **DPR 3**, emulated touch and the iPhone
*user agent*. It checks the layout (no horizontal scrolling, legible QR, base text ≥ 14 px),
the **touch targets of at least 44×44 px** (the page gained a `@media (pointer: coarse)`
rule for the editor's small buttons), the download started by a real **touch** (`Input.dispatchTouchEvent`
events), the decision on screen, the editor on the iPhone and the rotation to **844×390**.

```bash
# 142 checks with the product model (141 with the synthetic one) and 13 screenshots
npm run capturas:playground

# or by hand, with any combination:
node examples/playground/test/local.mjs --model real --iphone --seconds 6 \
     --capture bench/resultados-visuais --result 2026-12-02-playground-iphone
```

The screenshots go to `bench/resultados-visuais/` (PNGs and the QR in SVG; outside git) and the JSON stays in
[`bench/results/`](../../bench/results/). The result on the emulated iPhone: 142 checks, 0 failures,
decision in ~2.5 s and the diagnostics with the device band that the browser reports on this machine
(`desktop-device-memory`, 17.2 GB).

**On a real iPhone** (the test only the owner can do): same Wi-Fi as the computer, install and
trust the local CA (steps below), open `https://<ip>:5173/` or read the page's QR, and check in the
diagnostics the device band, the GPU and the time. WebGPU in Safari requires **iOS/Safari 26 or
newer**; without it, the page shows the `unavailable` state with the reason, without freezing.

- `npm test` at the root also runs the tests of `examples/playground/`: the QR code (matrix,
  terminal and SVG), the download and result numbers (`format.test.js`: bytes, speed,
  time remaining, percentage, `aria-live` announcements, probability, `score`, time and the
  `yes`/`no` labels, all formatted in English) and the
  playground schema (`schema.test.js`: the 8 pt-BR/English examples pass the library's
  validation, the JSON round trip is faithful, the link comes back the same and the messages shown are
  exactly the API's, with Chrome's prefix).
- `npm run test:e2e --workspace som-webcore-playground` (or
  `node examples/playground/test/local.mjs`) starts the server with the CA and the synthetic model,
  opens the page in Chrome through the debugging protocol and checks the dozens of things of `R-05`
  (QR in the terminal and on the page, HTTPS on the network, model from the cache served without network, engine in the library's
  worker, CSP without violation, decision with labels and confidence), those of `R-06`:
  - the download is served over ~4 s (`--seconds`) and goes through `downloadable`,
    `downloading` and `available`, each state with its component and its animation;
  - the percentage, the bytes, the speed and the time remaining on screen are those of
    `downloadProgress()`/`watchDownloadProgress()`; the page never shows more bytes than the
    server sent, and reaches 100% when the server served exactly the model once;
  - with `prefers-reduced-motion: reduce` (emulated by the protocol) nothing moves and the progress
    remains legible; the `aria-live` announces the state changes and every 10% (at most 11
    messages), never every sample; the download button is triggered by the keyboard (Enter);
  - reloading in the middle of the download returns `downloadable` with the resumption notice; the next click
    resumes from the stored bytes, and files already stored are not requested again;
  - the `unavailable` state is opened with WebGPU hidden from the page and from the workers, and shows the
    reason and what to do;
  and those of `R-07`, on the same page and without downloading the model again:
  - the editor opens with the customer-service example (pt-BR, 3 questions, the three types); the
    English and pt-BR examples fill the editor;
  - the interface is in English (`lang="en"`, with no pt-BR interface text on the page), the main button
    comes before the text field and on the first screen, the steps are 1–2–3 and the JSON, the
    API limits and the diagnostics are in disclosures (`<details>`);
  - the visible validations are the API's, with Chrome's prefix and text: repeated `id`,
    empty `prompt`, `choice` with 1 option, `score` with 1 level and the 16-question limit on
    import;
  - a schema built by the editor (new question, new option with a description and a reordering)
    decides: one decision per question, probabilities summing to 1, coherent `label`/`confidence` and
    `score` = Σ i·pᵢ base 0; the bars, the `score`, the time and the diagnostics (engine, model,
    variant, band, GPU) appear on screen with the result's numbers;
  - export → import → export gives the same JSON, the import validates through the API (and refuses
    invalid JSON with the solution), and opening the `#s=…` link on a new page restores the schema and decides.
  `--model real` uses the product model (678 MB; resumption skips the 128 MB parts already
  written) and `--result <name>` writes the JSON to `bench/results/`.
- The `R-05` evidence is in
  [`bench/results/2026-12-01-playground-chrome-canary-laya-multilingue.json`](../../bench/results/2026-12-01-playground-chrome-canary-laya-multilingue.json)
  (Chrome 160 on the computer, Intel GPU, product model: download from the local cache in
  ~6 s, decision in ~1.3 s) and
  [`bench/results/2026-12-01-playground-android-chromium160-laya-multilingue.json`](../../bench/results/2026-12-01-playground-android-chromium160-laya-multilingue.json)
  (Android 16 emulator, Chromium 160 with the computer's GPU, through `adb reverse`).
- The `R-06` evidence is in
  [`bench/results/2026-12-01-playground-r06-chrome-canary-laya-sintetico.json`](../../bench/results/2026-12-01-playground-r06-chrome-canary-laya-sintetico.json)
  (the same CI path: the synthetic Laya's four states, 2 screen-reader announcements,
  resumption from the 36,078 B of the small files) and
  [`bench/results/2026-12-01-playground-r06-chrome-canary-laya-multilingue.json`](../../bench/results/2026-12-01-playground-r06-chrome-canary-laya-multilingue.json)
  (product model: 11 announcements across the dozens of the download, `prefers-reduced-motion` at 10% with
  the speed and the time remaining legible; the download is interrupted at 26% and the next click
  resumes from the 181 MB already stored, without downloading the small files again nor the 128 MB part
  already written).
- The `R-07` evidence is in
  [`bench/results/2026-12-01-playground-r07-chrome-canary-laya-sintetico.json`](../../bench/results/2026-12-01-playground-r07-chrome-canary-laya-sintetico.json)
  (the same CI path: the playground's 34 checks, the schema built by the editor, the
  `score` computed from the probabilities, the API's real messages and the JSON
  round trip) and
  [`bench/results/2026-12-01-playground-r07-chrome-canary-laya-multilingue.json`](../../bench/results/2026-12-01-playground-r07-chrome-canary-laya-multilingue.json)
  (product model: the same script, with the full diagnostics, including the device's GPU).
- The **emulated iPhone** evidence is in
  [`bench/results/2026-12-02-playground-iphone.json`](../../bench/results/2026-12-02-playground-iphone.json)
  (product model, network HTTPS, viewport 390×844/DPR 3 with touch: 131 checks, 0 failures,
  the decision in ~2.5 s and the 13 screenshots in `bench/resultados-visuais/`).
- The evidence of the **English interface and the UX audit** is in
  [`bench/results/2026-12-02-playground-en.json`](../../bench/results/2026-12-02-playground-en.json)
  (product model, network HTTPS, emulated iPhone, 142 checks, 0 failures, the screenshots in
  `bench/resultados-visuais-en/`, outside git). The `uxui-evaluator` audit scores
  (67 before, 91 after, with the findings per principle) are in
  [`docs/reports/ux-playground.md`](../../docs/reports/ux-playground.md).

## Structure

```text
examples/playground/
├── index.html            the page (Vite + React)
├── vite.config.mjs       the build and the transformer; the dev server is serve.mjs
├── src/
│   ├── App.jsx           the three-step layout (decide, questions, answers), the
│   │                     addresses/QR at the end and the trust panel
│   ├── decision.js       availability()/create()/decide(), the R-04 progress
│   │                     (downloadProgress() on open and watchDownloadProgress() during)
│   │                     and the decision diagnostics (R-07)
│   ├── schema.js         the pt-BR/English examples, the JSON document, the link and the validation
│   │                     done by the API itself (R-07)
│   ├── QuestionEditor.jsx the boolean, choice and score question editor (R-07)
│   ├── JsonTools.jsx     export, import and the schema link (R-07)
│   ├── download/         one component per availability() state (R-06)
│   │   ├── DownloadStatus.jsx    chooses the component of the current state
│   │   ├── UnavailableState.jsx  the reason and what to do
│   │   ├── DownloadableState.jsx the user-gesture button
│   │   ├── DownloadingState.jsx  percentage, bytes, speed and time remaining
│   │   ├── AvailableState.jsx    the model ready
│   │   ├── CheckingState.jsx     the page still asking
│   │   └── ErrorState.jsx        the page's own failure
│   ├── format.js         the download and result numbers in English (Intl.NumberFormat('en'))
│   │                     and the aria-live announcements
│   ├── Result.jsx        the answers, the score and the diagnostics (R-07)
│   ├── History.jsx       the session's decisions (R-07)
│   ├── api.js            /api/session, /api/reload and the gpu diagnostics
│   └── style.css         the sober look of the project's demo site, with one primary
│                         CTA per card, numbered steps and the disclosures
├── scripts/
│   ├── serve.mjs         the server: HTTP on localhost, HTTPS on the network, CA over HTTP, /models,
│   │                     /api/session, /api/qr.svg, /api/reload (SSE) and /api/results
│   ├── certificates.mjs  the CA and the server certificate (node-forge), outside the repository
│   ├── model.mjs         the runtime catalog from the cache and the SHA-256 check
│   └── qr.mjs            the QR code in the terminal and in SVG
├── public/favicon.svg
└── test/
    ├── format.test.js    the numbers and the announcements (npm test)
    ├── schema.test.js    the schema: examples, JSON round trip and the API messages (npm test)
    ├── qr.test.js        the QR code (npm test)
    └── local.mjs         the E2E test in Chrome (npm run test:e2e)
```

## Security and limits

- The server listens only on this machine and on the local network; the mode is a **development
  tool**, not production. `npm run playground` does not use `npm publish` or anything from the owner's
  account.
- `--model-seconds` only **spaces out** the local server's response (a timer between the file's pieces):
  the browser downloads the same model, in the same way, and the sent-bytes counter
  is in `/api/session` (`stats.modelBytesSent`). It is a demo and test aid, not
  a production mode.
- The page runs under the strict CSP of [`docs/guides/security.md`](../../docs/guides/security.md),
  with `style-src 'unsafe-inline'` only because Vite injects the CSS in
  development mode (a production build uses files); CSP violations are zero in the test.
- The Vite HMR client is not a server: the `@vite/client` served by the demo is a module without
  WebSocket (the page reloads through SSE, `/api/reload`), and the library's worker imports it
  without opening any connection.
- No certificate or key enters git: the CA and the server certificate live in
  `~/.som-webcore/ca`; the E2E test uses a temporary directory.
- The playground has no server of its own: the schema, the exported JSON, the session history and the
  `#s=…` link stay in the tab (the link keeps the document in the URL's `#` and can get long with many
  questions). The demo server only publishes the page, the catalog and the model from the cache; no
  request takes the text or the questions off the machine.
- The emulator measures real Chrome for Android, but **not** a phone's latency: the
  processor is x86 and the GPU is the computer's (`bench/spike-mobile/EMULADOR.md`).
