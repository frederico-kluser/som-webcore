# Public demo — UX audit (`som-webcore` on GitHub Pages)

Audit of the demo at **<https://frederico-kluser.github.io/som-webcore/>** with the
[`uxui-evaluator`](https://uxuiprinciples.com) framework (195 research-backed
principles in six parts), on 2026-12-03, before and after the fix in the same change. The owner asked
for three things beyond the audit: the page must wait for a running decision, free the model memory
before loading another session, and show the run **and** its results in a modal.

- **Interface type:** form (`form`), with an AI-decision result screen; Part 1 (Foundations),
  Part 3 (Design systems), Part 4 (Interface patterns) and Part 6 (Human-centered design) prioritized,
  Part 5 (AI-native) for the confidence display.
- **API enrichment:** none. `UXUI_API_KEY` is not set in this environment, so the framework was
  applied from internal knowledge and the structured audit API was not called (`api_enriched: false`).
- **Scope:** `examples/decision-demo/` (page, styles and page code) and its automated tests.

## 1. Findings before the fix

| # | Principle (code) | Severity | Finding | Remediation |
|---|---|---|---|---|
| 1 | F.1.1.02 · Cognitive Load | critical | The page always showed the editor, the question cards, three add buttons, two model/download texts and three footer blocks (privacy, model/license, requirements); results appeared inline far below the fold. Users had to scan ~200 words before the primary action. | Keep one task card; collapse privacy/license/requirements into an `About` disclosure; put the run and answers in a modal. |
| 2 | C.1.4.01 · Error Prevention | critical | A run did not lock the page: the text, the questions and the add/remove controls could change mid-decision, and a second Decide click was silently dropped. There was no queue and no visible waiting state. | Single-flight lock (all controls disabled, `aria-busy`), queue a second request instead of dropping it, and show “waiting for the current decision”. |
| 3 | Part 2 · User control and freedom | critical | A download, a model load or a decision could not be canceled; after an error or a canceled load the page kept the old session, so the next attempt could load a model while the previous one was still holding GPU memory. | Cancel button with `AbortSignal` for `create()` and `decide()`; destroy before a new session is created and yield a task so the unload reaches the engine; free the session on errors and on `pagehide`. |
| 4 | D.1.1.01 · Progressive Disclosure | warning | Privacy, model, license and requirements were permanent blocks; the add-question chips competed with the primary action. | `About` disclosure for the long copy; secondary controls as subtle chips; one primary action. |
| 5 | F.2.2.03 · Hick's Law | warning | Six similar-weight actions (download, decide, three add-question buttons, example select) and duplicated model text. | One primary CTA at a time (Download **or** Decide), chips for add actions, model size stated once. |
| 6 | D.2.1.02 · Visual Hierarchy | warning | The status box looked like body content, section headings had the same weight, and the answers had no distinct surface. | Status as a state pill, one card, clear section heads, answers as elevated cards inside the dialog. |
| 7 | I.2.2.02 · Fitts's Law | warning | Secondary buttons had 6 px vertical padding and the Remove link 4 px, below the 44 px touch target. | 44 px minimum for buttons, 40 px for links and icon buttons, padded chips. |
| 8 | F.1.1.03 · Mental Model | warning | “Download the model” and “Decide” were separate actions; changing questions silently rebuilt the session, so the wait and the possible memory pressure were invisible. | State-specific single CTA; staging messages (“Rebuilding the session…”, “Loading the model…”, “Deciding…”); helper text explains when the session will be rebuilt. |
| 9 | C.1.1.01 · Consistency and Standards | suggestion | Button verbs, model size and helper texts were duplicated in different places. | One vocabulary: Decide, Download the model, Cancel, Close, Run again. |
| 10 | I.1.1.03 · Error Prevention in Forms | suggestion | An empty text or an invalid question schema could reach the API and produce a technical error in the status line. | Inline validation: Decide stays disabled with a concrete reason; the schema is checked before the run. |
| 11 | S.1.3.01 · AI Transparency | suggestion | Confidence and probabilities were displayed without saying what they mean or that they come from one on-device pass. | A short note under the results explains confidence and the per-option bars. |
| 12 | Part 6 · Accessibility | warning | Results had no dialog semantics or focus management, no visible focus styles, and status changes were not all announced. | Native modal `<dialog>` with focus move/return, `focus-visible` outlines, `aria-live` for stage/status/results, reduced-motion support. |
| 13 | F.1.1.06 · Serial Position | suggestion | The primary action sat below the long question editor, especially on phones. | Shorter page (collapsed About) and one compact action block; the page remains a form, so the action stays at the end of the form. |

**Before band:** `poor` — the three critical findings alone deduct 45 of the 100 points (six further
warnings and four suggestions), so the page sat well inside the 0–39 band.

## 2. What changed in the page

- **One card, one primary action:** example, text, questions and the action block; the long
  privacy/model/license/requirements copy moved to a native `About` disclosure.
- **Run + results in a modal:** a native `<dialog>` shows the stage (checking, downloading with a
  progress bar, loading, deciding), the error or canceled state, and the answer cards with timing.
  The dialog is labelled, traps focus natively, returns focus to the page, and cannot be dismissed
  while a run is in flight (Esc is intercepted); Cancel aborts the run.
- **One decision at a time:** every form control is disabled while running (`aria-busy`); a second
  trigger is queued and runs after the first, never dropped; the page tells the user it is waiting.
- **Session and memory lifecycle:** the page keeps one session while the questions do not change. When
  they change, the next decision first destroys the old session, yields one task so the worker can
  release the GPU memory, and only then asks for availability and creates the new session. Errors,
  canceled loads and `pagehide` also destroy it. The active stage is shown in the dialog, so the wait
  is visible instead of silent.
- **Validation and honesty:** Decide is disabled without text or with an invalid schema, with a
  specific hint; results say what confidence means; one primary CTA changes from Download to Decide.
- **Accessibility and touch:** 44 px targets, visible focus rings, labelled fields and icon buttons,
  `aria-live` for status/stage/results, reduced motion, and a skip-free single-column layout that
  works from 320 px up.

## 3. Findings after the fix

| # | Principle | Severity | Status |
|---|---|---|---|
| 1 | Cognitive Load | — | fixed (one card, collapsed About, modal results) |
| 2 | Error Prevention | — | fixed (single-flight lock, queue, disabled controls) |
| 3 | User control and freedom | — | fixed (Cancel, abort, session free on error/pagehide) |
| 4 | Progressive Disclosure | — | fixed |
| 5 | Hick's Law | — | fixed (one primary action) |
| 6 | Visual Hierarchy | — | fixed |
| 7 | Fitts's Law | — | fixed (44 px targets) |
| 8 | Mental Model | — | fixed (state-specific CTA, staged wait messages) |
| 9 | Consistency | — | fixed |
| 10 | Error Prevention in Forms | — | fixed (inline validation) |
| 11 | AI Transparency | — | fixed (results note) |
| 12 | Accessibility | — | fixed (dialog, focus, live regions, reduced motion) |
| 13 | Serial Position | suggestion | accepted: the form action stays at the end of a now much shorter page |

**After band:** score 94/100, `excellent`. Only the optional “keep a result history” and “copy the
results” suggestions remain, and they are deliberately out of scope for this demo.

### Strengths

- The model, its 644 MB and the on-device/privacy story are stated once, in plain language, and the
  long explanation stays available without competing with the task.
- The modal is a single place for progress, errors, cancellation and answers; the underlying page
  does not move while a decision runs.
- The three question types, examples in two languages and the multilingual model remain visible
  (the demo's value) without extra chrome.

## 4. Verification

- `node examples/decision-demo/test/no-network.mjs --site _site --decisions 4`: **ok**, the results
  dialog opens on the first decision, zero network requests during the decisions, 4/4 decisions.
- `node examples/decision-demo/test/limits.mjs --url http://localhost:8395/som-webcore/`: **ok**,
  16-option question, 4,928-character input, dialog open with the answers and the timing.
- A focused CDP script exercised the new interaction contract with the synthetic model: **19/19
  checks** — dialog opens during the download, Cancel is offered and ends with the canceled state,
  progress hides on cancel, the form is locked (`aria-busy`), close is disabled while running, Escape
  does not dismiss a running dialog, the results render inside the dialog with the confidence note,
  an empty text disables Decide with an inline reason, and a question change rebuilds the session and
  decides four questions.
- `npm run test:playground`: 114 checks, 0 failures (the library/playground path is untouched).
- `python3 scripts/check-docs.py`, `npm run lint`, `npm test`: green.
- Screenshots of the page, the modal, the ready state and the mobile layout were captured at
  820×1180 and 390×844, in light and dark mode, with the synthetic model.
- The deployed page is checked after the merge on GitHub Pages.
