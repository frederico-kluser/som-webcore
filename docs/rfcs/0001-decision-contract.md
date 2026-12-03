# RFC-0001 — Decision contract v0

- **Status:** accepted on 2026-12-01, by lazy consensus ([governance](../../GOVERNANCE.md)), at the end of the 7-day comment period (rule before v0.5, [methodology, section 9](../METHODOLOGY.md#decisoes)) opened in PR #39 on 2026-11-24 02:14 UTC. No comment or objection; the owner closed PR #39 on 2026-11-30, with no comment, when deleting the branch, and the text came back in the next PR with the verification redone on the Acer ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)); acceptance by delegation from the owner.
- **Activity:** `P-02` of the [roadmap](../../ROADMAP.md#m1).
- **Reference implementation:** [`packages/core`](../../packages/core) — types in [`packages/core/types/`](../../packages/core/types/index.d.ts), JSON Schema in [`packages/core/schema/questions.schema.json`](../../packages/core/schema/questions.schema.json).
- **Normative surface:** [`docs/spec/decisions-api-surface.md`](../spec/decisions-api-surface.md) (`T-05`). This RFC does not add any name to it.

**Sources**, with the specification labels: **I160** — the Chrome 160.0.8174.2 code (`third_party/blink/renderer/modules/ai/decision_model.{idl,cc}`, `chrome/browser/ai/*`), the reference build; **I157** — the same in Chrome 157.0.8103.79; **RT** — the compliance page captures in `bench/results/2026-11-21-surface-*.json` (Chrome Canary 160.0.8174.2 on Windows and 160.0.8176.2 on macOS); **EX** — the explainer `explainers-by-googlers/decisions-api`, commit `5ce6e10a81f766efaec670282696c0c57ba2de50`; **CR** — the Chromium code at commit `a9cb86f5` (Canary 160.0.8179.0), read on 2026-11-23 and summarized in [The standard in practice](../../ROADMAP.md#padrao-pratica) and in [research 03](../../research/03-modelos-maiores-sem-travas-de-memoria.md).

---

## 1. Motivation

This project's public API is Chrome's Decisions API, with no proper names ([Usage and call standard](../../ROADMAP.md#padrao-chamada)). `T-05` fixed the **shape**; it remains to fix the **behavior**: what the library does around the shape so that the same code runs, without changing a line, on the native `DecisionModel` and on the library — validation, availability states, download with a user gesture, `monitor`, `preference`, errors, and the memory lifecycle, which is where the milestone T bench failed on the iPhone ([ADR 0005](../adr/0005-replanejamento-capacidade-e-memoria.md)). It also remains to say what stays outside the surface (catalog, budget, licenses) and how each question becomes the input of each model format.

## 2. Proposal

### 2.1 The surface

The specification's, without additions: `DecisionModel.availability()`, `DecisionModel.create()`, `decide()`, `destroy()` and `preference`; the dictionaries, enums and the result indexed by the question's `id`. The module exports `DecisionModel`: **the native one, when the page has one** (the library never installs itself on top), and the library's otherwise. The application writes the same code in both.

The **version profile** is Chrome 160 (I160): `score` with 2 to 11 levels, `context` ignored (157 accepted it; 160 removed it and, as an unknown member of a WebIDL dictionary, it is ignored), and the Dev Trial's `devTrialBackend` converted as 160 converts it — a value outside the enum is `TypeError`; `"language-model"` gives `"unavailable"`, because the library has no language model; the other three values are served by the library's model. Neither member enters the types (specification, section 3).

### 2.2 Chrome's behavior

| Behavior | Rule | Source |
|---|---|---|
| Option conversion | WebIDL dictionaries, members in lexicographic order (the inherited ones first): a missing required member or a value outside the enum is a `TypeError` with the path ("Failed to read the 'type' property from 'DecisionModelQuestion': …") | I160, RT |
| Schema validation | Blink's `ValidateQuestions`, with the same messages: 1 to 16 questions; `id` and `prompt` non-empty (not counting spaces); unique `id`; `boolean` without options (empty list accepted); `choice` with 2 to 26 options; `score` with 2 to 11 levels when there are options (empty list counts); `label` non-empty and unique within the question | I160 (`ValidateQuestions`), RT |
| Message prefix | `Failed to execute 'availability' on 'DecisionModel': ` (or `'create'`, `'decide'`) | RT |
| Languages | an invalid BCP 47 tag is `RangeError` "Invalid language tag: …"; a language the model does not cover gives `"unavailable"`; TS-Ettin declares only English, like Chrome's default backend | I160, RT |
| Modality | `expectedInputs[].type` other than `"text"`: `availability()` → `"unavailable"`; `create()` → `NotSupportedError` "Only 'text' expectedInputs modality is currently supported." | I160, RT |
| `availability()` | `questions` may be missing; four states: `"available"` (the chosen tier is verified in the local cache, without network), `"downloadable"` (it fits the device and the policy, but is not in the cache), `"downloading"` (download in progress), `"unavailable"` (nothing fits, language or modality unsupported) | I160, EX, RT |
| `create()` without a gesture | with the model `"downloadable"` or `"downloading"` and without transient user activation → `NotAllowedError` "Requires a user gesture when availability is "downloading" or "downloadable"."; nothing is downloaded. The activation is read at the time of the call | I157, I160, RT |
| `monitor` | the callback is called **before** the gesture check (RT: empty event list on refusal); `downloadprogress` events with `total` = 1 and `loaded` from 0 to 1, increasing, the first 0 and the last 1, even when the model was already in the cache | RT |
| `signal` | `create()` with an aborted signal rejects with the signal's `reason`; aborting during the download gives up waiting on that call, without canceling the shared download | EX; Chrome's message in that case was not captured |
| `decide()` | blank input → `TypeError` "DecisionModel.decide() input cannot be empty."; aborted signal or destroyed session → `AbortError` "signal is aborted without reason", with the `'decide'` prefix | I160, RT |
| Input too large | `QuotaExceededError`; nothing is truncated. The limit is the model's, in tokens (8,192 in TS-Ettin) | I160 (error mapping); CR: the default backend accepts up to 8,192 characters |
| `new DecisionModel()` | `TypeError` "Failed to construct 'DecisionModel': Illegal constructor"; `DecisionModel.length` 0; methods and attribute enumerable; `Symbol.toStringTag` `"DecisionModel"` | RT |
| Result | a decoder for all models: negative scores and NaN become 0; the vector is normalized by the sum; `label` is the most likely option (the first on a tie); `confidence` is its probability; `expectedScore`, only in `score`, is Σ value × p (value = the numeric label when all are finite numbers, otherwise the position 1…N); `boolean` has the labels `"true"` and `"false"`; `score` without options, `"1"` to `"5"`; members in lexicographic order; numbers in float32 | I160 (`DecodeResult`, `SetScoreValues`), RT |

**An identical API does not mean identical probabilities.** The probabilities depend on the model; the calibration (temperature per question type and number of options) is each model's and happens before the decoder.

### 2.3 Memory lifecycle

Chrome's way (CR): the default backend is a single service that serves all sessions, and the model goes away after 60 s idle. In the library:

1. **One model per page and per tier**, shared by all sessions, with a reference count. Memory does not grow with the number of `create()` calls.
2. **The schema is translated once, in `create()`** (tokenization of the instructions and the options); each `decide()` adds only the input and makes one pass.
3. **`destroy()` releases the session**; the last session to leave unloads the model (GPU and host memory). A session collected without `destroy()` also releases its share (`FinalizationRegistry`).
4. **Idle unload**: with no decision for `idleUnloadMs` (60,000 ms by default, like Chrome), the model leaves the GPU; also on `pagehide`. The sessions remain valid.
5. **Coming back does not require network**: the next `decide()` reloads the model from the local cache (OPFS, `A-02`; until then, the HTTP cache), without a new gesture — the model is already `"available"`.
6. **One decision at a time** per model; `destroy()` during a decision makes that decision reject with `AbortError` and postpones the unload until it finishes.

Measuring that memory does not grow with the number of `create()` calls on the real engine is a criterion of `K-05` (global criterion 10).

### 2.4 `preference`

Chrome receives `preference` and returns it in the attribute, but no backend reads it (CR). The library uses it to choose the **tier** (the model of the [track C](../../ROADMAP.md#trilha-c) ladder):

| Value | Chosen tier |
|---|---|
| `"speed"` | the smallest tier that meets the question's quality target |
| `"capability"` | the largest tier that fits the **measured** memory budget of the device (`C-01`) and the license policy |
| `"auto"` (default) | the per-device choice (`B-07`); while a tier is loaded in the page, `"auto"` reuses it instead of loading a second model |

In the PoC there is a single tier (TS-Ettin-17M), and the three values give the same. If the member leaves Chrome's implementation, the choice stays only in the configuration point — the application code does not change.

### 2.5 The separate configuration point

Everything that is ours stays **outside** the surface, in a module function:

```js
import { DecisionModel, configure } from "@som-web/core";

configure({
  catalog: "/models/catalog.json",  // default: the catalog that comes with the library
  downloadBudgetBytes: 30_000_000,  // default: none of ours; the device's measured budget applies
  licenses: ["permissive"],         // default: only permissive licenses (models/catalog.schema.json)
  idleUnloadMs: 60_000,             // default: 60 s, like Chrome
});
```

The call is optional and single, before the first `availability()` or `create()`. **Deleting it does not change any other line**: the defaults apply. An unknown key or an invalid value is an error, so that a typo does not silently fall back to a default. Diagnostics (engine, tier, bytes) also stay outside the surface.

### 2.6 The internal backend interface

The library's `DecisionModel` runs on a backend ([`types/backend.d.ts`](../../packages/core/types/backend.d.ts)), which the application never sees: `languages`; `select({ preference, resident, config })` → `{ tier, availability }`; `load({ tier, onProgress })` → a model with `compile(question)` (in `create()`), `score(compiled, input)` (non-negative scores in the order of the options, already calibrated; an error named `QuotaExceededError` when it does not fit) and `unload()`. `K-05` implements the backend over the fork; the bench already connects it to the milestone T engines (`engine=core-jh-webgpu`).

## 3. Translation to each model's format

The library translates each question in `create()`, once; the decoder of section 2.2 applies to all.

### 3.1 TS-Ettin (the checkpoint's `dinah.py`)

Same as the bench ([`bench/spike-mobile/README.md`](../../bench/spike-mobile/README.md#translation-to-ts-ettin), `engines/ts-ettin.js`, `reference/run_reference.py`). Each question becomes a sequence `[CLS] prompt [SEP] input [SEP] [OPT] option₁ [OPT] option₂ …`; each option is read at its `[OPT]`:

| Question | `qtype` | Option text | Labels in the result |
|---|---|---|---|
| `boolean` | `noul` (0) | `"The statement above is false."` and the `prompt` itself | `"true"` (the `prompt` option), `"false"` |
| `choice` | `choice` (1) | `description`, or the `label` without a description | the `label`s |
| `score` | `score` (2) | `description` or `label`; without options, `"1"` to `"5"` | the `label`s |

Probabilities: `softmax(logits / T)`, with `T = calibration.temperature[qtype][min(max(k, 2), 9) − 2]` from `config.json` (today 1.0 everywhere: the card says the model is not calibrated). The confidence head (`conf_logit`) is not used: Chrome defines `confidence` as the highest probability. A sequence above `max_length` (8,192) → `QuotaExceededError`.

### 3.2 `decision-ai/option-reader@1`

It is the format of the `decision_ai.json` manifest of the TS-Ettin repository (SHA-256 `12dd0696…`, in the [catalog](../../models/catalog.json)), read at the revision pinned on 2026-11-23 **[MEASURED]**. It describes the same option reader in an ONNX graph, and the translation is that of section 3.1, with the manifest names:

| Manifest field | Value in TS-Ettin-17M | Use in the translation |
|---|---|---|
| `tokens` | `cls` `[CLS]`, `sep` `[SEP]`, `pad` `[PAD]`, `option` `[OPT]` | sequence assembly |
| `question_types` | `noul` 0, `choice` 1, `score` 2 | `boolean` → `noul`; `choice` → `choice`; `score` → `score` |
| `noul_false_default` | `"The statement above is false."` | the "false" option of a `boolean` question |
| `max_length` · `pad_multiple` | 8,192 · 64 | limit (`QuotaExceededError`) and batch padding |
| `inputs` | `ids`, `pad_mask`, `opt_positions`, `opt_mask`, `qtype` | the batch: IDs, mask, position of each `[OPT]`, option mask, question type |
| `outputs` | `logits`, `conf_logit` | `logits` → probabilities; `conf_logit` is not used |
| `files` · `sha256` | `onnx/model_8bit.onnx`, `tokenizer.json`, with the hashes | what to download and verify |

The manifest does not carry the temperature: a model of this format without `config.json` uses T = 1.

### 3.3 The `/v1/systemone` API

The public contract of the System One models (the TypeSafe AI API, which `transformers serve` reproduces). Read in `transformers` 5.24.0 (`cli/serving/systemone.py` and `decision/template_utils.py`) **[REPORTED]**: the request is `{ model, state, questions: { name: question }, assets }`, with up to 64 questions of the types `noul`, `choice` and `score`, each with `instructions` and `criteria`.

| Decisions API | `/v1/systemone` | Back to the result |
|---|---|---|
| the input of `decide()` | `state` (text) | — |
| `id` | the question name in `questions` | the result key |
| `boolean`, `prompt` | `{ "type": "noul", "instructions": prompt }` | `noul` is P(true): `probabilities` = `{ "true": noul, "false": 1 − noul }` |
| `choice`, `prompt`, options | `{ "type": "choice", "instructions": prompt, "criteria": { label: description or null } }` | the response's `probabilities`, already indexed by `label` |
| `score`, `prompt`, levels | `{ "type": "score", "instructions": prompt, "criteria": [description or label, …] }` (without options: `"1"` to `"5"`) | the response keys are positions in base 0 (`"0"`, `"1"`, …): position i maps back to the i-th `label` |

The fields derived from the response — `choice`, `score` (average in base 0), `legend` and `confidence` (the excess over the uniform distribution, not the highest probability) — are discarded: `label`, `confidence` and `expectedScore` come from the decoder of section 2.2, so that the result is Chrome's.

## 4. Examples

The roadmap example and the four explainer use cases compile against the types without change ([`packages/core/types-check/`](../../packages/core/types-check/roadmap-example.ts)). With the module and the configuration point:

```js
import { DecisionModel, configure } from "@som-web/core";

configure({ licenses: ["permissive"] }); // optional: deleting this line does not change the others

const schema = {
  expectedInputs: [{ type: "text", languages: ["en"] }],
  questions: [
    { id: "wants_refund", type: "boolean", prompt: "Does the customer ask for a refund?" },
    { id: "urgency", type: "score", prompt: "From 1 (low) to 5 (high), how urgent is it?" },
  ],
  preference: "speed",
};

if ((await DecisionModel.availability(schema)) !== "unavailable") {
  button.onclick = async () => {               // the gesture the download requires
    const model = await DecisionModel.create({
      ...schema,
      monitor(m) { m.addEventListener("downloadprogress", (e) => bar.value = e.loaded); },
    });
    const result = await model.decide("I was charged twice and I need this fixed today.");
    // result.urgency -> { confidence, expectedScore, id, label, probabilities }
    model.destroy();
  };
}
```

## 5. Verification

| What | How | Result |
|---|---|---|
| The 72 validation results equal to Chrome's | the compliance page (`bench/spike-mobile/surface.html`), **without change**, over the library (`?engine=core-jh-webgpu`, Chrome Canary 160 without the API flag, on the Mac mini) and `compare_surface.py` against the native captures of Canary 160 on macOS and on Windows | 72 compared, **0 differences** in both **[MEASURED: [`2026-11-23-surface-macmini-core-jh-webgpu-canary-160.json`](../../bench/results/2026-11-23-surface-macmini-core-jh-webgpu-canary-160.json)]** |
| The same on the Acer (2026-11-30) | the same page, without change, in Chrome Canary 160.0.8174.2 on Windows (D3D12, RTX 4070), a new profile, without the API flag; `compare_surface.py` against the native captures of Canary 160 on Windows and on macOS | 72 compared, **0 differences** in both; the session with a gesture (`create()`, `decide()`, empty input, aborted signal, `destroy()`, `decide()` after `destroy()`) with the same results, errors and messages as the native session, and the same order and the same member types in the result **[MEASURED: [`2026-11-30-surface-acer-core-jh-webgpu-canary-160.json`](../../bench/results/2026-11-30-surface-acer-core-jh-webgpu-canary-160.json)]** |
| The session | the same capture: `create()` without a gesture refused as in the native one; with a gesture (click through DevTools), `create()`, `decide()` with empty input, aborted signal, `destroy()` and `decide()` after `destroy()` with the same errors and messages; members and types of the result equal | equal **[MEASURED]** |
| The same cases in Node, before and after the download | `packages/core/test/conformance.test.js` repeats each case from the native captures over the library, with a backend without a model | 72 + 72 equal, in CI on Linux, macOS and Windows |
| The page over the native API | the captures of `T-05` and `T-03` | [`2026-11-21-surface-macmini-chrome-canary-160.json`](../../bench/results/2026-11-21-surface-macmini-chrome-canary-160.json) and the others |
| Lifecycle, `preference`, quota, configuration, decoder | `packages/core/test/{lifecycle,decode}.test.js` | in CI |
| JSON Schema | `packages/core/test/schema.test.js`: for each case in the captures, "valid by the schema" = "accepted by Chrome", except the 4 that JSON Schema does not express | in CI |
| Types | `tsc` over the explainer and roadmap examples | in CI (`npm run lint`) |

## 6. Alternatives considered

| Alternative | Why not |
|---|---|
| Own surface (`som.decide`, `SOM.load`) | against the identical-API rule; the application code would change between the native one and the library |
| Follow the explainer, not the implementation | the implementation is what runs; the explainer has no `preference` and has already diverged from it (specification, section 7) |
| Return `expectedScore` and `score` side by side already now, as [research 03](../../research/03-modelos-maiores-sem-travas-de-memoria.md) suggests | Chrome 160 does not return `score`; the result would stop being identical. It enters when the implementation changes (section 8) |
| A Worker and a model per `create()`, like the GoogleChromeLabs polyfill | each session with its own copy of the model: it is the memory lock the project exists to avoid |
| Truncate the input that does not fit | Chrome responds with a quota error on the default backend; truncating silently changes the answer without warning |
| Configuration inside `create()` (extra options) | it is a proper name on the surface; an unknown member would be ignored by the native one and would change behavior only in the library |

## 7. Impact

- **Compatibility:** it is the project's first public surface; nothing published breaks. The package remains private until `A-08`.
- **Standardization:** the library becomes a second implementation of the same surface, in any browser with WebGPU, which gives evidence for the explainer (`S-02`, `S-04`): the behavior differences we need to reproduce (version profile, `devTrialBackend`, `preference` with no effect in Chrome) become documented gaps.
- **Applications:** the same code runs on the native one and on the library; what is ours stays in a removable point.

## 8. Pending changes and the rule

**Rule:** the surface only changes when Chrome's implementation changes; the reference is a pinned build (today 160) and the change enters by PR, with a new capture of the compliance page.

Pending on 2026-11-23 **[REPORTED]** ([The standard in practice](../../ROADMAP.md#padrao-pratica), research 03):

- the **explainer PR #8** and **CL 8788005** (open) rename `expectedScore` to `score`, with 2 to 10 levels in base 0 and required; the GoogleChromeLabs polyfill (2.1.2) already follows them and, therefore, differs from current Chrome;
- other CLs: Laya as backend (the `create()` of `laya_*` fails until CL 8797626), group option scoring and temperature in the language backend;
- **issue #9** measured that removing `context` made the hits worse (78/116 to 68/116), with no answer.

## 9. Open questions

1. **Uncaptured messages:** `create()` with an aborted signal, with an unsupported language, with an `"unavailable"` model and `QuotaExceededError` (Chrome did not fire it in the capture). The library uses the signal's `reason` and its own messages, listed in the code; once there is a capture, they become Chrome's.
2. **All-zero scores** in the decoder: not observed in Chrome; the library returns the uniform distribution.
3. **Workers:** Chrome exposes the API to workers behind another flag, without a test of ours; `K-05` runs the engine in a Worker, but the surface exposed to workers is left for when there is a capture.
4. **`downloading`:** with one model per page, the status only appears between tabs that share the cache; the behavior between tabs is left for `A-02` (OPFS).
5. **`preference` with several tiers:** two `create()` calls with preferences that choose different tiers would load two models; the rule of `"auto"` reusing the resident one avoids the common case, and `B-07` decides the rest.
