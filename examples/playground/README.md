# Local demo — the Decisions API playground (`R-05`, `R-06`, `R-07` and the model picker)

The project's demo that comes up with **one command** and opens on the computer and on the phone:
`npm run playground`, at the repository root. It shows the address and a **QR code** in the
terminal and on the page, serves **every model of the local cache** (never from Hugging Face) and
decides a message on the device, on the GPU, with **the model the user picks**: the multilingual
Laya, Crivo-17M and Crivo-68M, or GLiDE-0.4B, 0.8B and 2B
([ADR 0019](../../docs/adr/0019-laya-crivo-e-glide.md)). All six are System One decision models:
they answer typed questions with probabilities in one pass and never generate text. The page uses
the library's own `LibraryDecisionModel`, so the choice holds even in a browser that has a native
`DecisionModel` (whose backend runs only the browser's own model).

> **The page interface is in English.** The `html lang="en"`, the labels, the state messages, the
> diagnostics and the number formatting (`Intl.NumberFormat('en')`) are in English, and so is the
> documentation. The **question examples** (pt-BR and English presets) are data: the pt-BR
> prompts and options are kept in Portuguese on purpose, as multilingual input. The UX audits with the `uxui-evaluator` framework
> (before/after, with the *findings* per principle) are in
> [`docs/reports/ux-playground.md`](../../docs/reports/ux-playground.md) (the English interface) and
> [`docs/reports/ux-playground-2026-12-05.md`](../../docs/reports/ux-playground-2026-12-05.md) (the model
> picker and the Apple-style redesign).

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

The page follows the task order: **1 Decide a message** (the chosen model, its state, the main button,
the message and the answer at a glance in the same card, right below the title), **2 Questions** (the
editor) and **3 Answers** (the probabilities and the history). The chosen model is always one tap
away — the **Change** button of the card and the model pill of the frosted bar at the top open the
model list. The addresses and the QR code, which are secondary, are at the end; the advanced JSON, the
API limits and the technical diagnostics are in disclosures (`<details>`).

```text
npm ci                      # at the root (also installs the playground, which is a workspace)
python3 tools/fetch_model.py <id>   # once per model, if the local model cache does not have it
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
  models          6 served, SHA-256 verified — the page picks one (?model=<id>; default laya-multilingual)
                  laya-multilingual    Laya (multilingual), 678.2 MB
                  crivo-17m            Crivo 17M, 71.1 MB
                  crivo-68m            Crivo 68M, 277.2 MB
                  glide-0.4b           GLiDE 0.4B, 792.3 MB
                  glide-0.8b           GLiDE 0.8B, 1525.4 MB
                  glide-2b             GLiDE 2B, 3784.8 MB
  certificates    ~/.som-webcore/ca (outside the repository)

  <QR code in the terminal>
```

The page shows the chosen model and its state (`availability()`: `unavailable`, `downloadable`,
`downloading` or `available`), the button that asks for the download gesture, the **message**, the
**question editor** and the **decision** of the text with the probabilities, the confidence, the `score`,
the time, the model that decided and the diagnostics; the two addresses and the same QR code are at the
end, to open the demo on another device. The page's decision code uses only the Decisions API, through
the library's `LibraryDecisionModel`.

## The download states (R-06)

Each state of `availability()` has its component in `src/download/`, with its own text and
animation. The animations are **CSS** (`transform` and `opacity`, compositor work,
not main-thread work — the page needs no animation library):

| Component | What it shows | Animation |
|---|---|---|
| `UnavailableState` | the reason (no WebGPU, no adapter, insecure context, a language the model does not read, no OPFS, over the memory budget, left out after running out of memory) and what to do, with the one button that helps and "Choose another model" when another model would run | smooth card entrance |
| `DownloadableState` | the button that **asks for the user's gesture**, as Chrome requires (the status line above it says the size of the download) | slowly pulsing arrow |
| `DownloadingState` | percentage, bytes, speed and time remaining from the RFC-0006 snapshot, with the progress bar | bar that fills, shimmer passing, pulsing dot |
| `AvailableState` | the model ready, verified by SHA-256, and the button to decide | card entrance; the status dot turns green |

The one-line status above the component (`#status`, a polite live region) says the state once: while
the download runs and when the model cannot run, the component says it in full, so the line stays for
the screen reader only.

- **Where the numbers are.** The page calls `downloadProgress()` on open and calls
  `watchDownloadProgress()` every 150 ms while downloading (`src/decision.js`); the percentage, the
  bytes, the speed and the time remaining are the fields of that snapshot (`src/format.js` only
  formats them in English, with `Intl.NumberFormat('en')`). The snapshot is always the chosen
  model's (`downloadProgress()` with the page's schema, after `configure({ model })`).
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
  (the error is the library's, not invented by the page). Each model's own limits are enforced the
  same way, by `create()`.
- **The type is a segmented control** (Yes / no · Choice · Score): one tap, and the arrow keys go
  through the three types without losing the options (they come back when the type does).
- **Ready-made examples in pt-BR and in English**, the four themes of `C-09` (customer service, health,
  commerce and informal messages) in both languages; each example fills the schema, the text and
  the languages of `expectedInputs`. The default, "Atendimento", brings the `refund` question of `R-05`.

### The result and the diagnostics

- **Per question:** the probability bars of each option, the chosen option (`label`) and the
  `confidence` (its probability), with the numbers the API returned.
- **The `score`** of the score questions: Σ i·pᵢ over the positions **base 0** (RFC-0003), with
  the labels for display only — it is what Chrome 160 returns.
- **The decision time**, measured with `performance.now()` around `decide()`.
- **The model that decided**, with its attribution line under the answers (GLiDE: "Built with Fastino
  GLiDE"); each history entry and each exported result carries the model's id and name.
- **The diagnostics**, outside the Decisions API: `availability()`, the catalog model and variant
  (`laya-multilingual/original`, `laya-synthetic/f16`), the SHA-256 of the weights, **where the engine ran**
  (`defaultBackend.diagnostics().where`: the engine `worker` or the `page`), the device band and the
  rule that decided it (and whether "Run anyway" raised it), the out-of-core steps and the GPU adapter
  when the page sees it.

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
`aria-live="polite"` region, the buttons are real `<button>`s, the focus is visible and the texts that
carry meaning keep the WCAG AA contrast (4.5:1) in both colour schemes — the E2E test measures it. The
hierarchy and the UX choices were audited and recorded in
[`docs/reports/ux-playground.md`](../../docs/reports/ux-playground.md) and
[`docs/reports/ux-playground-2026-12-05.md`](../../docs/reports/ux-playground-2026-12-05.md).

### Interface, hierarchy and transparency (UX)

The interface is in English, in the visual language of Apple's product pages (the owner's ask,
2026-12-05), and follows the task order:

- **Apple-style visual language.** The system font stack (SF Pro on Apple devices), a clear type
  scale (large title, section titles, body at 17 px, footnotes), one level of soft white cards with
  large radii on a light grey page — black and graphite in the dark scheme — with tinted inner groups
  instead of nested borders, hairline separators, a frosted sticky bar, capsule buttons, segmented
  controls, one restrained accent (blue) and green/orange/red only for state. Every motion is
  transform/opacity and stops under `prefers-reduced-motion`.
- **One primary CTA per card.** The download/decision button is the only filled one in the first
  card, right below the chosen model and before the text field; the other controls are grey capsules,
  plain links or round icon buttons.
- **Progressive disclosure.** The advanced JSON, the API limits and the technical diagnostics are in
  `<details>`; the initial screen shows the model state, the message and steps 1–2–3.
- **The outcome next to the action (Fitts).** The answer at a glance (each question's label and
  confidence) shows in the decide card, under the button, with a link to the bars of step 3. When the
  decide card is scrolled away — editing a long schema — the top bar offers **Decide**, which decides
  and brings the card back into view, with the focus on its title (on a phone the page title steps
  aside for it, as the product name and "Buy" share the bar on Apple's pages).
- **AI transparency.** A trust panel, next to the button, says that the message and the
  questions do not leave the device, that the download happens once and that the weights are verified by SHA-256;
  the explanation "How does … decide?" follows the family of the chosen model (Laya; Crivo's
  cross-encoder and option head; GLiDE's prompt and 255-way readout) and says that the model returns
  probabilities, not text. The model's licence and attribution show before the download, under the
  answers and in the footer.
- **Plain language.** The technical labels (`availability()`, `worker`, band, out of core)
  stay in the diagnostics, with a one-line glossary per term; the main surface speaks of "message",
  "questions", "answers" and "confidence".
- **Crivo's yes/no questions.** Crivo's yes/no type scores a statement (its model card defines it as
  the probability that the claim is true), so with a Crivo model chosen each yes/no question shows,
  under its field and tied to it, *Crivo checks a statement, not a question: write the claim, for
  example "The customer is asking for their money back."* The page never rewrites the text, and no
  other model shows the hint. On the 105 yes/no items of `tools/eval-en`, claims in place of the
  questions raised Crivo 17M from 50 to 58 right answers and Crivo 68M from 74 to 86; the hint's
  example is the claim measured there for the refund question
  ([report, §7](../../docs/reports/crivo-glide-in-the-browser.md#7-crivos-yesno-reads-a-statement)).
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

## The model picker

The **Change** button of the model row (step 1) and the model pill of the top bar open a sheet — a
native `<dialog>`: the focus moves into it and comes back on close, Esc closes it, and on the phone it
is a bottom sheet. One row per model the server serves, with:

- the **name**, the **languages** (multilingual or English only), the **download size** and the **GPU
  memory** the library estimates for a 512-token decision on this device (the catalog's own
  `residentBytes` rule, with the OPFS rule of the embedding table);
- the **licence** and what it means: Apache-2.0 allows commercial use; Crivo's CC BY-NC 4.0 is
  non-commercial only; GLiDE's Fastino Community License asks commercial use to show "Built with
  Fastino GLiDE" and production use above US$10M of yearly revenue to have an agreement with Fastino;
- whether it is **on this device** (stored), downloading or not downloaded yet;
- the notes that matter before choosing: a model over this device's memory budget, one that does not
  read the questions' language, a GLiDE decoder (0.8B, 2B) in a browser without the OPFS, and one the
  library left out after it ran out of GPU memory here.

The catalog models the cache does not have are listed at the end, with the command that fetches them
(`python3 tools/fetch_model.py <id>`).

Choosing a row calls `configure({ model, licenses, memoryBudgetBytes })` — the licence policy admits
the model's category (`['permissive']` for Laya, `['permissive', 'non-commercial']` for Crivo,
`['permissive', 'custom']` for GLiDE) — destroys the sessions of the previous model (its GPU memory is
freed at once) and asks `availability()` again. The download stays a separate click, as Chrome
requires. The **address keeps the choice** (`?model=glide-0.8b`), the share link carries it, and an
unknown id opens the default model with a notice.

When the chosen model cannot run here, the page says why and offers the one action that helps:

- **English-only model, non-English questions:** "Use the English example" (the English twin of the
  pt-BR example) or "Expect English input" for a schema of your own.
- **Over the device's memory budget:** **Run anyway**, explicit and with its risk spelled out — the
  tab may crash (Safari reloads it on the iPhone) or the load may run out of GPU memory, and the
  library then leaves the model out on this device for 7 days. It raises `memoryBudgetBytes` to what
  the model needs, for this page only; nothing is stored. The model row says it runs over the budget.
- **Left out after running out of GPU memory:** "Try it again" clears the library's 7-day record and
  reloads the page.
- **GLiDE-0.8B or 2B without the OPFS:** the page says so before anything is downloaded (the decoder
  reads its embedding rows from the stored weights at any offset).
- Every reason another model could fix also offers **Choose another model**.

The model that decided is named in the result, in the history and in the export; its attribution line
shows under the answers and in the footer ("Running now: …"), with the link to its model card.

## The models and the local cache

- The cache is the same as the bench's: `tools/fetch_model.py --where` prints the directory
  (`~/.cache/som-webcore/models`; on Windows `%LOCALAPPDATA%\som-webcore\models`).
  `SOM_MODEL_CACHE` points elsewhere. To download (once) a pinned model:
  `python3 tools/fetch_model.py <id>`.
- On startup, the server generates the **runtime catalog** with
  `node scripts/runtime-catalog.mjs --out <tmp> --layout cache`, checks **size and SHA-256 of every
  file of every model** (each key of the catalog's `files`, with the block manifests) against
  `models/catalog.json` and serves everything under `/models/` (with `Range`, so that the download
  resumes). The browser receives the same catalog and checks again, block by block, before the GPU.
- **One model missing does not stop the demo.** A model whose files are not all in the cache is left
  out with one line and the command that fetches it (`<name> (<id>): not in the cache — python3
  tools/fetch_model.py <id>`); the page lists it at the end of the model list. Only an empty cache
  is an error, with the solution.
- **The second start is instant.** The server keeps what it verified in the model cache's `derived/`
  folder (`playground-sha256.json`: path, size, modification time and SHA-256 of each file), so a file
  that did not change is not hashed again; `--rehash` ignores that record. The first start hashes the
  six models (~7 GB) once.
- With the cache complete, **no request leaves the machine** — neither before nor during
  `decide()`. That is what the E2E test checks: all requests from the page and from the worker are
  to the server itself, and the server's byte counter matches the size of the model downloaded.
- A corrupted file (size or SHA-256) leaves that model out with the solution ("run `python3
  tools/fetch_model.py <id>`"), never a silent download.
- `--synthetic` (or `--model synthetic`) serves the CI's **synthetic test Laya** (`R-01`, 1.9 MB,
  `python3 tools/synthetic/generate.py`), in place of the product models: it is what the automated
  test uses without the gigabytes. `--synthetic-variants` adds two **test fixtures** over the same
  files — an English-only, non-commercial model and one whose declared GPU memory (64 GiB) fits no
  device — so the picker, the language reason and "Run anyway" are tested without the real weights.

## Options

```text
npm run playground -- [options]

  --port <n>          computer (HTTP) and network (HTTPS) port; 0 = free (default 5173)
  --ca-port <n>       HTTP port that serves the local CA (default: the demo port + 1)
  --lan-ip <ip>       local network address (default: the first private IPv4 of this machine)
  --no-https          localhost only: no certificate, no local network and no QR code (CI)
  --synthetic         serves the synthetic test Laya (R-01) instead of the product models
                      (also --model synthetic)
  --synthetic-variants  the synthetic Laya plus two test fixtures over its files (picker tests)
  --rehash            hashes every model file again (ignores the verification record)
  --model-seconds <s> serves the model spread over ~s seconds, to see the animations (0 = no limit)
  --session-file <f>  writes the server state to JSON while it is listening (tests)
```

The page picks the model, not the server: open `http://localhost:5173/?model=<id>` to start on a
given one (`laya-multilingual`, `crivo-17m`, `crivo-68m`, `glide-0.4b`, `glide-0.8b`, `glide-2b`).

## Tests and evidence

### iPhone: viewport, touch and screenshots

The E2E test has an **iPhone** mode (`--iphone`) that opens the same page at the network HTTPS address
as the phone's Safari sees it: viewport of **390×844** CSS px, **DPR 3**, emulated touch and the iPhone
*user agent*. It checks the layout (no horizontal scrolling, legible QR, base text ≥ 14 px),
the **touch targets of at least 44×44 px** (the page gained a `@media (pointer: coarse)`
rule for the editor's small buttons), the download started by a real **touch** (`Input.dispatchTouchEvent`
events), the decision on screen, the model sheet inside the screen, the editor on the iPhone with the
top bar's **Decide** (nothing cut), and the rotation to **844×390**.

```bash
# 164 checks with the product models (176 with the synthetic one) and 15 screenshots
npm run captures:playground

# or by hand, with any combination:
node examples/playground/test/local.mjs --model real --iphone --seconds 6 \
     --capture bench/resultados-visuais --result 2026-12-05-playground-models
```

The screenshots go to `bench/resultados-visuais/` (PNGs and the QR in SVG; outside git) and the JSON stays in
[`bench/results/`](../../bench/results/). The result on the emulated iPhone with the six-model catalog:
164 checks, 0 failures, the first decision on the iPhone in 4.6 s (Laya, its 678 MB downloaded over
HTTPS; 2.4 s and 2.9 s in two earlier runs of the day) and the diagnostics with the device band that
the browser reports on this machine (`desktop-device-memory`, 17.2 GB).

**On a real iPhone** (the test only the owner can do): same Wi-Fi as the computer, install and
trust the local CA (steps below), open `https://<ip>:5173/` or read the page's QR, and check in the
diagnostics the device band, the GPU and the time. WebGPU in Safari requires **iOS/Safari 26 or
newer**; without it, the page shows the `unavailable` state with the reason, without freezing.

- `npm test` at the root also runs the tests of `examples/playground/` (40 tests): the QR code
  (matrix, terminal and SVG), the download and result numbers (`format.test.js`: bytes, speed,
  time remaining, percentage, `aria-live` announcements, probability, `score`, time and the
  `yes`/`no` labels, all formatted in English), the
  playground schema (`schema.test.js`: the 8 pt-BR/English examples pass the library's
  validation, the JSON round trip is faithful — with the model of each decision — the link comes back
  the same, a type change keeps the options, and the messages shown are exactly the API's, with
  Chrome's prefix), the server's model preparation (`model.test.js`: every file key of a model, the
  skip line of a model missing from the cache, the committed block manifests, the verification record
  — reused, invalidated by size and time, pruned — and a corrupt file refused) and the picker's
  logic (`models.test.js`: the GPU memory each model needs with and without the OPFS, the device
  bands, the licence policy per model, the `?model=` address, the "Run anyway" budget, the 7-day
  record, the notes of each row, the explanation per model family and Crivo's statement hint, only
  with Crivo and only on yes/no questions).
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
    invalid JSON with the solution), and opening the `#s=…` link on a new page restores the schema and decides;
  and those of the **model picker**, on the same page and the same stored files (with
  `--synthetic-variants`):
  - the sheet lists every served model with its size, languages, licence, GPU memory and storage,
    marks the chosen one, takes the focus and gives it back on Esc; each row is a 44 px target;
  - choosing the English-only, non-commercial fixture keeps `?model=` in the address, admits
    `['permissive', 'non-commercial']`, names the model in the card and the top bar, and with the
    pt-BR questions says why (`language`) — "Use the English example" makes it ready and it decides;
  - the oversized fixture says it is over the memory budget; "Run anyway" (with its risk) raises
    `memoryBudgetBytes` to what it needs, and it decides; each decision names its model in the result
    and the history, and the attribution shows under the answers and in the footer;
  - nothing is downloaded again (the fixtures share the stored files), `?model=` opens that model and
    an unknown id falls back to the default with a notice; on the iPhone, the sheet fits the screen;
  - with a Laya model no question shows Crivo's statement hint; with the product models, choosing
    Crivo 17M shows it under each yes/no question (tied to the field, the text unchanged), GLiDE 0.4B
    and the default show none, and choosing downloads nothing;
  and the layout: the answer at a glance shows in the decide card under the button; with the card
  scrolled away the top bar offers **Decide**, which decides, brings the card back and puts the focus
  on its title; the texts that carry meaning keep 4.5:1 contrast in the light and the dark scheme.
  `--model real` uses the product models (the default, Laya, 678 MB; resumption skips the 128 MB parts
  already written; the picker chooses Crivo 17M and GLiDE 0.4B without downloading them and comes back
  to Laya, so the run does not download the other models) and
  `--result <name>` writes the JSON to `bench/results/`.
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
- The evidence of the **model picker and the Apple-style layout** is in
  [`bench/results/2026-12-05-playground-models.json`](../../bench/results/2026-12-05-playground-models.json)
  (the six-model catalog, product model, network HTTPS, emulated iPhone: 164 checks, 0 failures)
  and [`bench/results/2026-12-05-playground-six-models.json`](../../bench/results/2026-12-05-playground-six-models.json)
  (each of the six real models chosen by `?model=`, downloaded from the local cache and decided once
  cold and once warm). The `uxui-evaluator` scores (46 before, 97 after) are in
  [`docs/reports/ux-playground-2026-12-05.md`](../../docs/reports/ux-playground-2026-12-05.md).

## Structure

```text
examples/playground/
├── index.html            the page (Vite + React)
├── vite.config.mjs       the build and the transformer; the dev server is serve.mjs
├── src/
│   ├── App.jsx           the three-step layout (decide, questions, answers), the top bar
│   │                     with the model pill, the addresses/QR at the end and the trust panel
│   ├── decision.js       the chosen model (configure()), availability()/create()/decide() of
│   │                     LibraryDecisionModel, the R-04 progress (downloadProgress() on open
│   │                     and watchDownloadProgress() during), the reasons and the diagnostics
│   ├── models.js         the picker's logic: the models served, the ?model= address, the
│   │                     licence policy, the GPU memory each model needs, the reasons' notes
│   ├── ModelPicker.jsx   the model list (a <dialog> sheet) and the model row of step 1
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
│   └── style.css         the Apple-style look: system font, cards, frosted bar, capsule
│                         buttons, segmented controls, light/dark, 44 px touch targets
├── scripts/
│   ├── serve.mjs         the server: HTTP on localhost, HTTPS on the network, CA over HTTP, /models,
│   │                     /api/session, /api/qr.svg, /api/reload (SSE) and /api/results
│   ├── certificates.mjs  the CA and the server certificate (node-forge), outside the repository
│   ├── model.mjs         the runtime catalog from the cache, every model checked by SHA-256,
│   │                     the skipped ones with their command, the synthetic fixtures
│   ├── verify-cache.mjs  the verification record (derived/playground-sha256.json)
│   └── qr.mjs            the QR code in the terminal and in SVG
├── public/favicon.svg
└── test/
    ├── format.test.js    the numbers and the announcements (npm test)
    ├── schema.test.js    the schema: examples, JSON round trip and the API messages (npm test)
    ├── model.test.js     the server's model preparation and verification record (npm test)
    ├── models.test.js    the picker's logic: memory, bands, licences, address (npm test)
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
