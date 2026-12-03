# UX audit of the Decisions API playground (`R-05`, `R-06`, `R-07`)

Audit of the Decisions API playground page (`examples/playground/`) with the `uxui-evaluator` framework,
**before** and **after** the redesign that moved the interface to English and applied the
highest-impact fixes. The page is a single column with title, model card + message, question
editor, answers/history, addresses/QR and footer — the audit treats it as a **landing page with a
form**, because the main task is to decide a message. Measured on 2026-12-02 on this machine, in
Chrome Canary 160, on the product model (678 MB) and on the synthetic test Laya. Labels as in the
[methodology](../METHODOLOGY.md#rotulos).

**The framework.** Without `UXUI_API_KEY` in this environment, the 195 principles were applied
internally (parts 2, 3, 4, 6 for the landing page and part 5 for AI transparency), without API
enrichment — hence `api_enriched: false` in both JSON files. The score follows the framework table:
100 minus 15 per critical finding, 7 per warning and 3 per suggestion; bands `excellent` (85–100),
`good` (65–84), `fair` (40–64) and `poor` (0–39).

## 1. How the page was (before)

Cards, in order: **Open the demo** (addresses, QR, CA, USB command) → **Model** (download status
and the only filled button) → **Questions — the decision schema** (editor always open + JSON
always visible) → **Text** → **Answers** + history → footer with Privacy, license and requirements.
All buttons were filled with the accent color, the hierarchy was the same in every card, and the
before screenshots are in `bench/resultados-visuais-antes/`.

```json
{
  "interface_type": "landing-page",
  "interface_type_note": "Single demo page that is also a form/playground: evaluated as a landing page with a form, because the main task is to decide a message.",
  "overall_score": 67,
  "band": "good",
  "findings": [
    {
      "id": "finding-1",
      "principle": { "code": "F.1.1.02", "slug": "cognitive-load", "title": "Cognitive Load", "part": "part-1" },
      "severity": "warning",
      "message": "The first screen offers five cards and about 50 controls in one column: addresses/QR, model status, question editor always open (3 question cards with id, type, prompt and options), JSON box with 8 lines and 3 buttons, message, answers and history. The main task (deciding a message) is separated from the text field by the addresses card.",
      "remediation": "Group the page into three steps (decide → questions → answers), move the addresses/QR card to the end, put the JSON, the API limits and the diagnostics behind disclosures and keep the primary action in the first card, next to the text field.",
      "business_impact": null
    },
    {
      "id": "finding-2",
      "principle": { "code": "D.2.1.02", "slug": "visual-hierarchy", "title": "Visual Hierarchy", "part": "part-3" },
      "severity": "warning",
      "message": "All cards have the same border, the same spacing and the same weight, and all buttons are filled with the accent color (download, add question, add option, export, import, copy link). The h1 is only slightly larger than the section titles and the download CTA appears after the addresses card and the QR code.",
      "remediation": "A single filled CTA per card, secondary buttons with an outline, numbered steps and a stronger h1; the action card right below the title and the addresses at the end.",
      "business_impact": null
    },
    {
      "id": "finding-3",
      "principle": { "code": "S.1.3.01", "slug": "ai-transparency", "title": "AI Transparency", "part": "part-5" },
      "severity": "warning",
      "message": "The model, the on-device run and the promise of no request per decision exist, but only in the footer, below all the answers and the history: whoever decides a message never sees these facts. Near the decision there is no explanation of what the model returns or of what the 'confidence' shown in each answer means.",
      "remediation": "Confidence panel next to the primary action (on device, single download, SHA-256) and a short 'How does Laya decide?' disclosure explaining probabilities and confidence.",
      "business_impact": null
    },
    {
      "id": "finding-4",
      "principle": { "code": "D.1.1.01", "slug": "progressive-disclosure", "title": "Progressive Disclosure", "part": "part-3" },
      "severity": "suggestion",
      "message": "The advanced surfaces are always open: the JSON box (8 lines and 3 buttons), the entire paragraph of the API limits and the technical diagnostics in <dl>.",
      "remediation": "Move the JSON, the API limits and the diagnostics into disclosures (<details>), keeping the main surface with the model status, the message and the questions.",
      "business_impact": null
    },
    {
      "id": "finding-5",
      "principle": { "code": "C.1.1.01", "slug": "consistency-and-standards", "title": "Consistency and Standards", "part": "part-2" },
      "severity": "suggestion",
      "message": "All buttons share the same filled style, so the interface does not distinguish the primary action from the secondary one. The editor's small buttons (arrows and ×) are about 25×25 px on desktop, at the limit of the WCAG 2.5.8 minimum of 24×24, and the numbered sequence of steps is not communicated.",
      "remediation": "Primary/secondary button system, targets of at least 28 px on desktop (44 px on touch devices) and numbered steps 1–2–3.",
      "business_impact": null
    },
    {
      "id": "finding-6",
      "principle": { "code": "F.1.1.03", "slug": "mental-model", "title": "Mental Model", "part": "part-1" },
      "severity": "suggestion",
      "message": "The product language mixes with implementation terms ('availability()', 'worker', 'device band', 'out of core', 'SHA-256') on the same surface, so a visitor without GPU knowledge does not know what matters for deciding.",
      "remediation": "Keep the surface in plain language (message, questions, answers, confidence) and leave the technical terms inside the technical diagnostics, behind a disclosure.",
      "business_impact": null
    },
    {
      "id": "finding-7",
      "principle": { "code": "I.2.2.02", "slug": "fitts-law", "title": "Fitts's Law", "part": "part-4" },
      "severity": "suggestion",
      "message": "The primary decide action is in the model card, while the text it acts on is in a card below; on the phone, this forces scrolling from one to the other.",
      "remediation": "Keep the action and the message field in the same card, with the action right above the field and within the first screen.",
      "business_impact": null
    }
  ],
  "strengths": [
    {
      "principle": { "code": "C.1.4.01", "slug": "error-prevention", "title": "Error Prevention", "part": "part-2" },
      "message": "The decide buttons are disabled while the schema is invalid, and the validation shown is that of the Decisions API itself: the user does not start a decision that the API would refuse."
    },
    {
      "principle": { "code": "I.1.1.03", "slug": "error-prevention-in-forms", "title": "Error Prevention in Forms", "part": "part-4" },
      "message": "Every editor field has a visible label, the validation line is role=status/aria-live=polite, and an error keeps what the user wrote instead of clearing the form."
    },
    {
      "principle": { "code": "F.1.1.06", "slug": "serial-position", "title": "Serial Position", "part": "part-1" },
      "message": "The answers appear after the text and the questions, in the order in which the user reads the page, and the result is announced in a dedicated aria-live region."
    }
  ],
  "priority_fixes": ["finding-2", "finding-1", "finding-3", "finding-7", "finding-4", "finding-5", "finding-6"],
  "api_enriched": false,
  "api_note": "Without UXUI_API_KEY in this environment: the 195 principles were applied internally (uxui-evaluator skill) and the scores were recalculated by the framework table."
}
```

## 2. What changed

The fixes were applied with plain CSS and React (no new library) and verified by the E2E test,
which gained assertions for each choice — the spirit of the existing tests was kept, no assertion
was relaxed.

| Finding | Fix | How it is verified |
|---|---|---|
| finding-2 (hierarchy) | **1 Decide a message** card right below the title; a single filled button (download/decide); other buttons with an outline; larger h1; numbered steps | `UX: the main button comes before the text field and in the first screen`; `UX: the page numbers the steps`; `UX: the order of the titles is the order of the task` |
| finding-1 (cognitive load) | Addresses/QR moved to the end ("Open on another device"); JSON, API limits and diagnostics in `<details>`; short supporting text per card | `UX: the advanced JSON is behind a disclosure`; `UX: the technical diagnostics are behind a disclosure` |
| finding-3 (transparency) | Confidence panel next to the CTA ("runs on this device", single download, SHA-256) and a "How does Laya decide?" disclosure with the probability/confidence explanation | `UX: the confidence panel says what does not leave the device` |
| finding-4 (progressive disclosure) | `<details>` for JSON, limits and diagnostics | the two disclosure assertions above |
| finding-5 (consistency) | Primary/secondary buttons; 28 px targets on desktop and 44 px on touch; steps 1–2–3 | `iPhone: every visible button has a touch target ≥ 44×44 px` |
| finding-6 (mental model) | Plain language on the surface (message/questions/answers/confidence); technical terms only in the diagnostics | `UX: the visible interface is in English`; reading the diagnostics |
| finding-7 (Fitts) | Main action and message in the same card, in the first screen; on the iPhone the button fits in the first screen | `UX: the main card brings together the model status and the message`; `iPhone: the main button is in the first screen` |

Besides the UX fixes, the interface was translated to English (`html lang="en"`, labels, download
statuses, page messages, result and diagnostics; numbers with `Intl.NumberFormat('en')`), with the
**question presets** and the project documentation kept in pt-BR (the pt-BR prompts are data, not
interface). The Decisions API messages (from Chrome) were not touched.

## 3. How the page became (after)

New order: title and status → **1 Decide a message** (model status + CTA + message + confidence
panel + explanation) → **2 Questions** (editor + JSON in a disclosure) → **3 Answers** (answers,
diagnostics in a disclosure and history) → **Open on another device** → footer. The after
screenshots are in `bench/resultados-visuais-depois/`.

```json
{
  "interface_type": "landing-page",
  "interface_type_note": "Single demo page that is also a form/playground: evaluated as a landing page with a form, because the main task is to decide a message.",
  "overall_score": 91,
  "band": "excellent",
  "findings": [
    {
      "id": "finding-1",
      "principle": { "code": "D.1.1.01", "slug": "progressive-disclosure", "title": "Progressive Disclosure", "part": "part-3" },
      "severity": "suggestion",
      "message": "The question editor still shows all the fields of all the questions at once: with many questions, step 2 grows a lot before step 3. The rest of the advanced surface is already in disclosures.",
      "remediation": "If the editor goes past ~5 questions, collapse each question card to a summary (number, type, prompt) and expand one at a time, preserving the same controls.",
      "business_impact": null
    },
    {
      "id": "finding-2",
      "principle": { "code": "F.1.1.03", "slug": "mental-model", "title": "Mental Model", "part": "part-1" },
      "severity": "suggestion",
      "message": "The technical diagnostics are a disclosure and have a sentence saying that the numbers come from the library, but terms such as 'device band', 'out of core' and 'availability()' still lack a one-line glossary per term.",
      "remediation": "Add a short glossary inside 'Technical diagnostics' (one line per term) for those who want to understand the diagnostics without leaving the page.",
      "business_impact": null
    },
    {
      "id": "finding-3",
      "principle": { "code": "I.2.2.02", "slug": "fitts-law", "title": "Fitts's Law", "part": "part-4" },
      "severity": "suggestion",
      "message": "The decide action is in step 1, and the question editor is in step 2: with a long list of questions, whoever just finished editing has to scroll back to the top to decide.",
      "remediation": "Repeat the decide button at the end of step 2 (same action, its own label) to close the loop near where editing ends.",
      "business_impact": null
    }
  ],
  "strengths": [
    {
      "principle": { "code": "D.2.1.02", "slug": "visual-hierarchy", "title": "Visual Hierarchy", "part": "part-3" },
      "message": "The hierarchy follows the task: one filled CTA per card, secondary buttons with an outline, steps 1–2–3 and the main card with an accent border; the QR/addresses, which are secondary, are at the end."
    },
    {
      "principle": { "code": "S.1.3.01", "slug": "ai-transparency", "title": "AI Transparency", "part": "part-5" },
      "message": "The confidence panel, next to the action, says that the message and the questions do not leave the device, that the download is single and that the weights are verified by SHA-256; the explanation 'How does Laya decide?' says that the model returns probabilities and what confidence is."
    },
    {
      "principle": { "code": "C.1.1.01", "slug": "consistency-and-standards", "title": "Consistency and Standards", "part": "part-2" },
      "message": "Complete feedback states: one component per download status, empty states with their own text in the answers and in the history, server error and import error as visible regions (role=alert/role=status) and numbers formatted in English throughout the page."
    },
    {
      "principle": { "code": "F.1.1.02", "slug": "cognitive-load", "title": "Cognitive Load", "part": "part-1" },
      "message": "The initial load went down: the first screen brings the main action, the text field and the model status, and the advanced surfaces only appear when opened."
    }
  ],
  "priority_fixes": ["finding-3", "finding-1", "finding-2"],
  "api_enriched": false,
  "api_note": "Without UXUI_API_KEY in this environment: the 195 principles were applied internally (uxui-evaluator skill) and the scores were recalculated by the framework table."
}
```

## 4. Summary

| | Before | After |
|---|---|---|
| Score | **67** | **91** |
| Band | good | excellent |
| Findings | 3 warnings + 4 suggestions | 3 suggestions |
| Fixed | — | finding-2, finding-1, finding-3, finding-7, finding-4, finding-5, finding-6 |

The three warnings (cognitive load, visual hierarchy and AI transparency) and four of the five
suggestions were fixed and covered by E2E assertions. They remain as suggestions for the next
round: collapsing the question cards in long lists (progressive disclosure inside the editor), a
one-line glossary for the technical diagnostics and a decide shortcut at the end of step 2 (Fitts
in long lists).

**How to reproduce.** The audit is qualitative and has no script; what is verifiable is in the test:

```bash
npm test --workspace som-webcore-playground     # format.test.js, schema.test.js, qr.test.js
node examples/playground/test/local.mjs --model synthetic --iphone
node examples/playground/test/local.mjs --model real --iphone --seconds 6 \
     --capture bench/resultados-visuais-en --result 2026-12-02-playground-en --browser canary
```

The (before/after) screenshots are local and stay out of git: `bench/resultados-visuais-antes/`,
`bench/resultados-visuais-depois/` and `bench/resultados-visuais-en/`; the JSON evidence of the final
round is in [`bench/results/2026-12-02-playground-en.json`](../../bench/results/2026-12-02-playground-en.json).
