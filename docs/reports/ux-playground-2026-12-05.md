# UX audit of the playground: choosing the model, and the Apple-style layout (2026-12-05)

Audit of the Decisions API playground (`examples/playground/`) with the `uxui-evaluator` framework,
**before** and **after** the work that lets the user choose any of the six System One models of the
catalog ([ADR 0019](../adr/0019-laya-crivo-e-glide.md)) and redraws the page in the manner of
Apple's product pages. The owner asked for the three things on 2026-12-05: *"no playground o usuario
escolhe o modelo que quiser"* ("in the playground the user chooses whichever model they want"), to
adjust the layout and fix everything with the `uxui-evaluator` skill, and to make it look like
Apple's product pages. It follows the audit of 2026-12-02 ([`ux-playground.md`](ux-playground.md),
67 → 91) with the same method, so the scores compare. Labels as in the
[methodology](../METHODOLOGY.md#rotulos).

**What was observed.** *Before*: commit `4f1a01b`, the six-model catalog of #109 (squashed on `main` as `7191b66`). *After*: the
branch `feat/playground-model-picker`. Both in Chrome Canary 160 on Windows 11 (headless; desktop
764×485 and 1280×860, light and dark), and in the E2E test's emulated iPhone (390×844, DPR 3, touch,
the iPhone user agent). The picker flows use the synthetic models of the E2E test (the synthetic
Laya, an English-only variant and an oversized variant over the same files); the six real models
were run from the local model cache (section 4).

**The framework.** `UXUI_API_KEY` is not set in this environment, so the 195 principles were applied
internally, without API enrichment (`api_enriched: false` in both JSON blocks). The page is evaluated
as a **landing page with a form**, as on 2026-12-02: parts 1, 2, 3, 4 and 6, plus part 5 (AI
transparency) because the page runs decision models. Score: 100 minus 15 per critical finding, 7 per
warning and 3 per suggestion; bands `excellent` (85–100), `good` (65–84), `fair` (40–64) and `poor`
(0–39). The audit is qualitative and was made by the agent that then changed the page; what can be
checked by a machine is in the E2E test (sections 2 and 5).

## 1. Before: 46, fair

The page of 2026-12-02 (three numbered steps: decide, questions, answers) over a catalog that had
grown from one model to six. It had no control to choose a model, and the server stopped before
serving any page.

```json
{
  "interface_type": "landing-page",
  "interface_type_note": "A single local demo page that is also a form and a playground (model state, message, question editor, answers, QR code). Evaluated as a landing page with a form, as in the 2026-12-02 audit, so the scores compare; parts 1, 2, 3, 4 and 6, plus part 5 (AI transparency) because the page runs decision models. Observed at commit 4f1a01b in Chrome Canary (desktop 764x485 and emulated iPhone 390x844) with the synthetic Laya, because the real server does not start (finding-2).",
  "overall_score": 46,
  "band": "fair",
  "findings": [
    {
      "id": "finding-1",
      "principle": { "code": "F.1.1.03", "slug": "mental-model", "title": "Mental Model", "part": "part-1" },
      "severity": "critical",
      "message": "The user cannot choose a model. The catalog now has six System One models (Laya multilingual, Crivo 17M and 68M, GLiDE 0.4B, 0.8B and 2B) with different languages, licences, downloads (71 MB to 3.8 GB) and GPU memory needs (about 74 MB to 2.8 GB), but the page has no control for it: the lede says 'The Laya model decides', the download card names the first model of the session, the footer still says 'the project's only model (ADR 0014)' and the diagnostic always reports models[0]. The task the owner asked for, picking any model and deciding with it, cannot be started.",
      "remediation": "Add a model picker next to the primary action: one entry per served model with its name, download size, languages, licence notes (non-commercial; 'Built with Fastino GLiDE'), the GPU memory it needs and whether it is already on this device. Apply the choice with configure({ model, licenses, memoryBudgetBytes }), destroy the old session (the model leaves the GPU) and keep the choice in the URL (?model=).",
      "business_impact": null
    },
    {
      "id": "finding-2",
      "principle": { "code": "C.1.4.01", "slug": "error-prevention", "title": "Error Prevention", "part": "part-2" },
      "severity": "critical",
      "message": "With the six-model catalog the demo does not open: 'npm run playground' stops with 'Error: Cannot read properties of undefined (reading 'url') — Solution: see examples/playground/README.md' (reproduced on 2026-12-05), because the server reads Laya's file list (agentConfig) for every model. The message names neither the model nor a fix, one model missing from the local cache stops the server for all of them, and every start hashes about 7 GB again.",
      "remediation": "Read every file key of each runtime model (decisionConfig and readout included), skip a model whose files are not in the cache with one line and its command (python3 tools/fetch_model.py <id>), serve the rest, and keep a size + mtime verification cache so that unchanged files are not hashed again.",
      "business_impact": null
    },
    {
      "id": "finding-3",
      "principle": { "code": "D.2.1.02", "slug": "visual-hierarchy", "title": "Visual Hierarchy", "part": "part-3" },
      "severity": "warning",
      "message": "Everything is a bordered box: the status line, every card, every question inside a card, a dashed options fieldset inside every question, the trust panel, every disclosure, the validation line, every answer and every history entry (up to four nested 1 px borders). The primary card differs only by a tinted border, the section titles (1.18 rem) are barely larger than the body, and the many 0.85 rem grey helper sentences compete with the content. In the dark scheme the primary button is a pale blue with dark text that reads as low emphasis.",
      "remediation": "One surface level: grouped cards on a neutral background, hairline separators instead of nested borders, a type scale with clear steps (large title, section title, headline, body, footnote), one filled capsule button per card and quiet secondary buttons.",
      "business_impact": null
    },
    {
      "id": "finding-4",
      "principle": { "code": "F.1.1.02", "slug": "cognitive-load", "title": "Cognitive Load", "part": "part-1" },
      "severity": "warning",
      "message": "The first screen says the model state three times (the status box, the card kicker and a paragraph) and adds a three-line gesture and keyboard note. The editor shows every field of every question at once: with the 4 questions and 12 options of the test schema that is about 90 controls, each option row repeating the visible labels 'label' and 'description (optional)'. The page measures 749 x 5,451 px on the desktop after one decision, and much longer on the iPhone, where each option row stacks five controls.",
      "remediation": "One status line under the title and short state labels in the card; compact question cards (labels inside the fields, the type as a segmented control, option rows on one line on wide screens) so that the editor is scannable.",
      "business_impact": null
    },
    {
      "id": "finding-5",
      "principle": { "code": "I.2.2.02", "slug": "fitts-law", "title": "Fitts's Law", "part": "part-4" },
      "severity": "warning",
      "message": "The Decide button is at the top of the page, but its result is drawn after the whole editor: in the desktop capture the answers start about 2,800 px below the button, and further on the iPhone. Next to the button the user only sees a status line change, so the outcome of the main action is off screen.",
      "remediation": "Show the answer summary right under the message, inside the decide card, with a link to the probability bars of step 3.",
      "business_impact": null
    },
    {
      "id": "finding-6",
      "principle": { "code": "C.1.1.01", "slug": "consistency-and-standards", "title": "Consistency and Standards", "part": "part-2" },
      "severity": "suggestion",
      "message": "Mixed control styles: native selects beside custom buttons, native meter bars that take the platform's colours per value (green or yellow), arrow buttons beside a wider 'Remove' text button, and the question type as a drop-down although it has only three values.",
      "remediation": "One control family: a segmented control for the three question types, styled meters with the accent colour for the chosen option, icon buttons of equal size for move and remove, and select menus styled like the rest.",
      "business_impact": null
    }
  ],
  "strengths": [
    {
      "principle": { "code": "I.1.1.03", "slug": "error-prevention-in-forms", "title": "Error Prevention in Forms" },
      "message": "The editor's validation is the Decisions API's own (the exact Chrome message, in a role=status region), and the decide button is disabled while the schema is invalid."
    },
    {
      "principle": { "code": "D.1.1.01", "slug": "progressive-disclosure", "title": "Progressive Disclosure" },
      "message": "The JSON tools, the API limits and the technical diagnostics are behind disclosures; the QR code and the addresses are at the end."
    },
    {
      "principle": { "code": "S.1.3.01", "slug": "ai-transparency", "title": "AI Transparency" },
      "message": "A trust panel next to the action says that the message and the questions never leave the device, that the download happens once and that the weights are checked by SHA-256; the download numbers come from the library, never estimated."
    }
  ],
  "priority_fixes": ["finding-2", "finding-1", "finding-5", "finding-4", "finding-3", "finding-6"],
  "api_enriched": false,
  "api_note": "Install the uxuiprinciples API key for enriched findings with citations and business impact data. See uxuiprinciples.com/en/checkout"
}
```

## 2. What changed

**The server** (`scripts/model.mjs`, `scripts/serve.mjs`). It reads every file key of each runtime
model (the config, Laya's `agentConfig`, GLiDE's `decisionConfig` and `readout`, the tokenizer files
and the weights), names each model by its catalog name, and serves every model that is complete in the local
cache. A model with a missing or wrong file is skipped with one line and the command that fetches it
(`python3 tools/fetch_model.py <id>`); the server stops only when no model is complete. The SHA-256
check keeps a verification cache by size and modification time in the model cache
(`derived/playground-sha256.json`; `--rehash` ignores it): on this machine the second start verified
the 37 files of the six models (7.13 GB) in 22 ms, with no file hashed again **[MEASURED]**. The
terminal lists the served models with their ids for `?model=`.

**The picker** (`src/ModelPicker.jsx`, `src/models.js`, `src/decision.js`). A sheet (a native modal
`<dialog>`) opens from the model pill of the top bar and from **Change** in the decide card. One row
per served model: its name, a *Default* badge, an *On this device* badge when its files are stored,
its languages, the download size, the GPU memory it needs (the library's own rule for a 512-token
decision), the time of the last decision with it on this page, a licence line (*commercial use
allowed*, *non-commercial use only*, or *custom licence: read the model card*, with "Built with
Fastino GLiDE" for GLiDE) and the notes that apply on this device (it does not read the language of
the questions; it needs more GPU memory than the device's budget; it needs the OPFS). Choosing applies
`configure({ model, licenses, memoryBudgetBytes })` with exactly the licence category of the model,
destroys the sessions of the previous model, and keeps the choice in the address (`?model=<id>`; an
unknown id falls back to the default with a notice). Mismatches are said before the download, each
with its way out:

- an English-only model with Portuguese questions says why and offers **Use the English example**;
- a model over the device's GPU budget says how much it needs and what the budget is, and offers
  **Run anyway** only behind its risk (the tab may crash, and the library then leaves the model out on
  this device for 7 days); a model the library left out offers **Try it again**, which clears that
  record and reloads the page with the document kept in the address;
- every unavailable or failed state offers **Choose another model**.

Every answer, the history and the footer name the model that answered, with its attribution.

**The layout.** The visual language of Apple's product pages: a neutral background with white
grouped cards (dark: black and graphite), the system font with a clear type scale (large title,
section title, headline, body, footnote), a frosted sticky top bar with the page name and the model
pill, one filled capsule per card and quiet secondary buttons, hairline separators instead of nested
borders, a segmented control for the question type, equal icon buttons for move and remove, styled
select menus, and probability bars in the accent colour for the chosen option. The motion is short and
disappears with `prefers-reduced-motion`.

| Before finding | Fix | How it is verified (E2E check) |
|---|---|---|
| finding-2 (error prevention, critical) | The server reads every file key, skips an incomplete model with its command and keeps a verification cache | `picker: the server lists the models it serves and the default one`; the unit tests of `test/model.test.js`; the start above |
| finding-1 (mental model, critical) | The picker sheet, `configure()` per choice, `?model=`, the model named in the card, the bar, every answer and the footer | the `picker:` checks (31 in the test), among them `each row says the size, the languages, the licence and the GPU memory`, `choosing a model keeps it in the address (?model=)`, `the decision names its model (result and history)` |
| finding-5 (Fitts, warning) | The answer at a glance in the decide card under the button, with **All probabilities**; the top bar offers **Decide** when the card is scrolled away | `UX: the answer at a glance shows in the decide card, under the button, with a link to the bars`; `UX: with the decide card out of view, the top bar offers Decide`; `UX: the Decide of the top bar decides and brings the decide card back into view` |
| finding-4 (cognitive load, warning) | The state said once: the status line goes visually silent when the state component shows the full information (it is still announced); one footnote for the gesture; column headers once for the option rows; the type as a segmented control | `R-06: the page status message is announced too`; `UX: the primary button comes before the text field and above the fold` |
| finding-3 (visual hierarchy, warning) | One surface level, the type scale, one filled capsule per card, hairlines | the captures in light and dark; `accessibility: the texts keep the WCAG AA contrast in the light scheme` (and `dark`) |
| finding-6 (consistency, suggestion) | Segmented control, styled bars, icon buttons of one size, styled selects; 44 px targets on touch | `iPhone: every visible button has a touch target ≥ 44×44 px`; `picker: every row is a 44 px target at least` |

Two of the three suggestions left by the 2026-12-02 audit are closed as well: the technical
diagnostics now have a one-line glossary per term, and the decide action is reachable from the end of
a long editor (the **Decide** of the top bar). The explanation *How does … decide?* follows the
family of the chosen model (Laya; Crivo's cross-encoder and option head; GLiDE's prompt and 255-way
readout). Placeholders and the option column headers moved to the secondary grey, which keeps
4.5:1 on every surface (the tertiary grey gave 3.3:1 on the question cards). The error state tells a
storage `QuotaExceededError` (no room for the model in the browser) from the input too long, which
share a name (section 4).

**Crivo's yes/no questions** (added after the audit). Crivo's yes/no type scores a statement, not a
question: its model card defines it as the probability that the statement in the instructions is true
**[REPORTED]** ([`tardellirs/crivo-68m`](https://huggingface.co/tardellirs/crivo-68m), at the revision
the catalog pins, `9c93d5f`, read on 2026-12-05). With a Crivo model chosen, each yes/no question shows
a hint under its field, tied to it with `aria-describedby`: *Crivo checks a statement, not a question:
write the claim, for example "The customer is asking for their money back."* (the claim that the
evaluation set measured; section 4). The page never rewrites the text,
and the other models and question types show nothing (`statementHint` in `src/models.js`). Checks:
`picker: with Crivo, each yes/no question says to write a statement, tied to its field`, `picker: the
hint does not rewrite the questions`, `picker: with GLiDE, no yes/no question shows the statement
hint`, `picker: back on the default model, the hint is gone` and, with the synthetic models too,
`picker: with a Laya model, no yes/no question shows the statement hint of Crivo`. What the hint did on
one example is in section 4.

## 3. After: 97, excellent

The order of the page stays the order of the task: the top bar (page name, model pill, and **Decide**
when the decide card is out of view) → **1 Decide a message** (the model row with **Change**, one
status line, the primary button, the message, the answer at a glance, the trust panel and the
explanation) → **2 Questions** → **3 Answers** (answers with their model and attribution, the
diagnostics with a glossary, the history) → **Open on another device** → footer (privacy, the model
running now and the licence of every model, requirements). The model picker is a sheet over the page.

```json
{
  "interface_type": "landing-page",
  "interface_type_note": "The same page and the same method as the before audit (a landing page with a form; parts 1, 2, 3, 4 and 6, plus part 5 for AI transparency). Observed on the branch feat/playground-model-picker in Chrome Canary (desktop 764x485 and 1280x860, light and dark; emulated iPhone 390x844, DPR 3, touch) with the synthetic models of the E2E test, and with the six real models of the local cache.",
  "overall_score": 97,
  "band": "excellent",
  "findings": [
    {
      "id": "finding-1",
      "principle": { "code": "F.1.1.02", "slug": "cognitive-load", "title": "Cognitive Load", "part": "part-1" },
      "severity": "suggestion",
      "message": "The editor is calmer (the type as a segmented control, column headers once instead of a label per field, equal icon buttons), but it still lays out every control of every question: about 80 controls for the three questions of the default example, and the page is as long as before at the same step of the E2E test (749 x 4,838 px on the desktop, against 749 x 4,858 px; about 6,900 CSS px on the iPhone). Deciding no longer crosses it, because the answer shows in the decide card and the top bar offers Decide, so the cost falls on whoever edits a long schema (up to 16 questions).",
      "remediation": "Past about five questions, collapse each question card to a one-line summary (number, type, prompt, number of options) and expand one at a time, with the same controls and the same API validation.",
      "business_impact": null
    }
  ],
  "strengths": [
    {
      "principle": { "code": "F.1.1.03", "slug": "mental-model", "title": "Mental Model" },
      "message": "The model is a first-class choice: the pill of the top bar and the model row of the decide card open one sheet with every served model, each with its size, languages, GPU memory, licence line and whether it is on this device; the choice lives in the address (?model=), and every answer, the history and the footer name the model that gave it."
    },
    {
      "principle": { "code": "C.1.4.01", "slug": "error-prevention", "title": "Error Prevention" },
      "message": "Mismatches are said before any download, each with its way out: an English-only model with Portuguese questions offers the English example; a model over the device's GPU budget shows the need and the budget and offers 'Run anyway' only behind its risk; every unavailable state offers another model; the server skips an incomplete model with its fetch command instead of stopping."
    },
    {
      "principle": { "code": "D.2.1.02", "slug": "visual-hierarchy", "title": "Visual Hierarchy" },
      "message": "One surface level, a type scale with clear steps, one filled capsule per card and quiet secondary buttons, in light and dark, with the meaningful texts at WCAG AA contrast."
    },
    {
      "principle": { "code": "I.2.2.02", "slug": "fitts-law", "title": "Fitts's Law" },
      "message": "The outcome shows next to the action (the answer at a glance under the button), the top bar offers Decide when the card is scrolled away, and every touch target is at least 44 px."
    },
    {
      "principle": { "code": "S.1.3.01", "slug": "ai-transparency", "title": "AI Transparency" },
      "message": "The trust panel stays next to the action, the explanation follows the family of the chosen model, the licence and the attribution of the model show before the download, under the answers and in the footer, and the diagnostics have a one-line glossary."
    }
  ],
  "priority_fixes": ["finding-1"],
  "api_enriched": false,
  "api_note": "Install the uxuiprinciples API key for enriched findings with citations and business impact data. See uxuiprinciples.com/en/checkout"
}
```

## 4. The six real models through the picker

A smoke run, not a benchmark: the six models of the local cache served by `npm run playground`, each
opened in a new browser context with empty storage and `?model=<id>`, with the English support example
for all six (the catalog declares five of them English-only), then **Download and decide** and a second, warm decision. Chrome
Canary 160, headless, on this computer (Windows 11); the WebGPU adapter Chrome gave the page was the
integrated Intel GPU (Gen12LP), not the laptop's NVIDIA GPU. The download comes from `localhost`, not
from the internet. One run per model **[MEASURED, PRELIMINARY]**;
the raw data is in [`bench/results/2026-12-05-playground-six-models.json`](../../bench/results/2026-12-05-playground-six-models.json).
The first attempts of Laya and GLiDE 2B were discarded and run again: the page was reloaded under them
by edits to its source made during the run (the development server reloads the page), not by the
models.

| Model | Download (from `localhost`) | First decision (load + decide) | Warm decision | Answers |
|---|---|---|---|---|
| Laya (multilingual), 678.2 MB | 6.8 s | 1,828 ms | 362 ms | refund: yes (0.98) · topic: billing (1.00) · urgency: 5 (0.41) |
| Crivo 17M, 71.1 MB | 1.2 s | 1,329 ms | 81 ms | refund: no (0.57) · topic: billing (0.98) · urgency: 4 (0.30) |
| Crivo 68M, 277.2 MB | 3.4 s | 2,162 ms | 568 ms | refund: no (0.69) · topic: billing (1.00) · urgency: 2 (0.76) |
| GLiDE 0.4B, 792.3 MB | 9.2 s | 7,981 ms | 4,122 ms | refund: yes (0.99) · topic: billing (0.99) · urgency: 3 (0.58) |
| GLiDE 0.8B, 1,525.4 MB | 17.9 s | 10,345 ms | 4,682 ms | refund: yes (1.00) · topic: billing (0.98) · urgency: 3 (0.73) |
| GLiDE 2B, 3,784.8 MB | 38.4 s | 23,311 ms | 10,165 ms | refund: yes (1.00) · topic: billing (1.00) · urgency: 3 (0.81) |

All six downloaded, were checked by SHA-256 block by block, and decided in the browser with the
probabilities of every question summing to 1, through the same page and the same picker. The first
decision includes the load to the GPU; the download time is the page's own measure of a transfer from
this computer. GLiDE 2B, the largest, needed the on-disk storage of a normal browser profile: in a
browser context whose storage lives in memory, the browser refused its 3.8 GB at once with a
`QuotaExceededError`. The page then advised to shorten the message — the advice of the *other*
`QuotaExceededError`, the input too long — and now says that there is no room for the model in this
browser's storage, with its size, and offers another model.

Latency is reported, never a gate (the project's top rule); 1 s is only the reference line. The
answers are what each model said for the English support example ("I was charged twice for my order
and I want my money back."); their quality is not what this run measures. The engine checks Crivo and
GLiDE against their PyTorch oracles in its own parity tests (`packages/engine/test/crivo-glide.webgpu.js`).

**Crivo's "no" to the refund question.** Both Crivo models answered *no* to "Is the customer asking
for a refund?", and Crivo's yes/no type scores a statement, not a question (section 2). The same
question asked again on the page with the hint on screen, as the question and as three claims, the
message unchanged, one run each **[MEASURED, PRELIMINARY]**:

| The yes/no question, as written | Crivo 17M | Crivo 68M |
|---|---|---|
| Is the customer asking for a refund? | no (0.57) | no (0.69) |
| The customer is asking for a refund. | no (0.69) | no (0.68) |
| The customer wants a refund. | no (0.66) | no (0.64) |
| The customer wants their money back. | no (0.50) | yes (0.78) |

On this one example, the hint's first claim ("…asking for a refund.") did not change either answer,
and Crivo 68M said yes only to the claim that repeats the words of the message. One example is not an
accuracy measure; the evaluation set is. On the 105 yes/no items of `tools/eval-en`, the same claims
written as statements raised Crivo 17M from 50 to 58 right answers and Crivo 68M from 74 to 86, with
the project's PyTorch reference of Crivo
([§7 of the parity report](crivo-glide-in-the-browser.md#7-crivos-yesno-reads-a-statement)). So the
hint now gives the claim measured there for the refund question, "The customer is asking for their
money back." On this example the same reference answers it no (0.53) with Crivo 17M and yes (0.70)
with Crivo 68M **[MEASURED]** (PyTorch FP32 on the CPU; on the three rows of the table that it also
ran, it agrees with the browser to two decimals). The raw data of the browser run is in the
`crivoStatement` block of the same JSON file.

## 5. Summary

| | Before | After |
|---|---|---|
| Score | **46** | **97** |
| Band | fair | excellent |
| Findings | 2 critical + 3 warnings + 1 suggestion | 1 suggestion |
| Fixed | — | finding-2, finding-1, finding-5, finding-4 (the part on the first screen), finding-3, finding-6 |

The two critical findings (the server that did not start, and no way to choose the model) and the
three warnings are fixed and covered by E2E checks. One suggestion remains for the next round: collapse
the question cards of a long schema (it is also the one suggestion of 2026-12-02 still open). After the
audit, Crivo's yes/no questions gained a hint to write a statement (section 2). Its example is the
claim that raised Crivo's accuracy on the evaluation set, and on the page's own example it turns
Crivo 68M's answer to yes (section 4).

**Tests** on the branch **[MEASURED]**: the playground's unit tests, 40 passed and 0 failed
(`npm test --workspace som-webcore-playground`); the E2E test with the synthetic model,
146 checks and 0 failures (`npm run test:playground`), and 176 checks and 0 failures
with the emulated iPhone (`--iphone`); with the real catalog and the emulated iPhone, 164 checks
and 0 failures — the emulated iPhone downloaded Laya's 678 MB over the network HTTPS address, and its
first decision took 4.6 s (2.4 s and 2.9 s in two earlier runs of the day; latency is reported, never
a gate) ([`bench/results/2026-12-05-playground-models.json`](../../bench/results/2026-12-05-playground-models.json));
`npm run lint` (ESLint and `tsc`) clean.

**Limitations.** The audit is qualitative and was made by the agent that changed the page, not by an
independent reviewer. The iPhone is emulated in Chrome (viewport, DPR, touch and user agent), not the
owner's Safari; the real iPhone remains the owner's test. The picker flows run on synthetic models
that share one set of files; the six real models ran once each, on one computer.

**How to reproduce.**

```bash
npm test --workspace som-webcore-playground
npm run test:playground                                   # synthetic model, CI path
node examples/playground/test/local.mjs --model synthetic --iphone --capture bench/resultados-visuais-picker
node examples/playground/test/local.mjs --model real --iphone --seconds 6 \
     --capture bench/resultados-visuais-picker-real --result 2026-12-05-playground-models
npm run playground                                        # then choose a model in the sheet, or open ?model=<id>
```

The captures go to `bench/resultados-visuais-*/` (outside git).
