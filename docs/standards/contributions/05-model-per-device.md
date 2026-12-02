# Draft — Model choice per device

- **Target:** issue in `explainers-by-googlers/decisions-api`
- **Status:** prepared, not sent.
- **Evidence:** [surface alignment](../decisions-api-alignment.md), [compatibility matrix](../../reports/compat-matrix.md), [prior art](../prior-art.md)

## Proposed issue body

**Title:** How the browser chooses the decision model, and what it tells the page

The explainer says the browser owns the model choice and that developer-supplied weights are a non-goal. In Chromium 160 the DevTrial exposes four backends (`embedding-gemma-v1`, `language-model`, `laya-en-wint8`, `laya-ml-wint8`) and `devTrialBackend` is explicitly «Dev Trial Only». The default model is not visible to the page, and the `preference` attribute (`"auto"`, `"speed"`, `"capability"`) reaches the browser but is not read by any backend in the implementation we measured.

Our independent engine uses the multilingual Laya and exposes its own diagnostics; the parity and times are in the [matrix](../../reports/compat-matrix.md). Two questions follow for the standard:

1. Should `preference` have defined semantics when the implementation ignores it? A page that asks for `"speed"` today cannot tell whether it got a different model or the same one.
2. Should the result or the session expose the model identity/version and the backend that answered, so an application can log it and reproduce a decision?

Our proposal is deliberately small: keep the surface, document the model choice as implementation-defined, and make the diagnostics observable. We can contribute conformance cases for whatever the group decides.
