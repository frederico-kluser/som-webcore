// The page of the local demo (R-05, R-06, R-07 and the model picker): the playground of the Decisions
// API — the model the user picks, the question editor, the message, the result with the probability
// bars, the confidence, the score and the diagnostic, the session history and the export/import/share
// of the document as JSON — plus one component per state of availability() (R-06) and the addresses of
// the server (computer and phone, with the QR code).
//
// The hierarchy is the order of the task: (1) decide a message — the chosen model, its state, the
// primary action, the message and the answer at a glance in one card, right under the title — (2) the
// questions, (3) the answers in full. The model list is a sheet, opened from the card or from the bar
// at the top; when the decide card is scrolled away (editing the questions), the bar also offers
// "Decide", like the "Buy" of Apple's product pages. The QR code and the network addresses are
// secondary, so they sit at the bottom; the advanced surfaces (JSON toolbox, technical diagnostics,
// API limits) are disclosures. The interface is in English.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { getSession, gpuInfo, postResult, reloadOnChange } from './api.js';
import { useDecisionModel } from './decision.js';
import DownloadStatus from './download/DownloadStatus.jsx';
import { formatLabel } from './format.js';
import History from './History.jsx';
import JsonTools from './JsonTools.jsx';
import ModelPicker, { ModelRow } from './ModelPicker.jsx';
import { demotedTiers, deviceBand, documentLanguages, ENGLISH_TWIN, forgetDemotion, hasOpfs, howItDecides, licenseInfo, nameOf, servedModels, skippedModels } from './models.js';
import QuestionEditor from './QuestionEditor.jsx';
import Result from './Result.jsx';
import {
  DEFAULT_PRESET,
  documentFromEditor,
  parseDocument,
  presetDocument,
  questionsFromEditor,
  questionsToEditor,
  readShare,
  serializeDocument,
  shareHash,
  validateDocument,
} from './schema.js';

/** The validation the page opens with: the preset is valid, and the API is asked right away. */
const PENDING = Object.freeze({ ok: true, pending: true, message: '', availability: null });

/** localStorage, or nothing (a sandboxed frame). */
function storage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * The answer at a glance, right under the message (`#out`): one line per question, `id: label (0.97)`,
 * read by the automated tests too. The full answers, with every probability, are in step 3.
 * @param {{ decision: any }} props
 */
function Summary({ decision }) {
  const result = decision?.result ?? null;
  const questions = Array.isArray(decision?.questions) ? decision.questions : [];
  const items = result ? questions.filter((question) => result[question.id]) : [];
  return (
    <div className={items.length > 0 ? 'summary' : 'summary summary--empty'}>
      {items.length > 0 ? (
        <p className="summary-head">
          <span>Answer{decision?.model?.name ? ` · ${decision.model.name}` : ''}</span>
          <a href="#h-answers">All probabilities</a>
        </p>
      ) : null}
      <output id="out" aria-live="polite">
        {items.map((question, index) => (
          <span className="summary-item" key={question.id}>
            {index > 0 ? <span className="sr-only"> · </span> : null}
            <span className="summary-id">{`${question.id}:`}</span>{' '}
            <strong>{formatLabel(result[question.id].label)}</strong>{' '}
            <span className="summary-confidence">{`(${Number(result[question.id].confidence).toFixed(2)})`}</span>
          </span>
        ))}
      </output>
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState(/** @type {any} */ (null));
  const [sessionError, setSessionError] = useState('');
  const initialDoc = useRef(/** @type {any} */ (null));
  if (initialDoc.current === null) initialDoc.current = presetDocument(DEFAULT_PRESET);
  const [doc, setDoc] = useState(() => initialDoc.current);
  const [presetId, setPresetId] = useState(DEFAULT_PRESET);
  const [source, setSource] = useState('preset');
  const [input, setInput] = useState(() => initialDoc.current.input);
  const [validation, setValidation] = useState(/** @type {any} */ (PENDING));
  const [jsonText, setJsonText] = useState('');
  const [jsonStatus, setJsonStatus] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  // Whether the decide card's action has scrolled out of view (above): the top bar then offers it.
  const actionMark = useRef(/** @type {HTMLSpanElement | null} */ (null));
  const [actionAway, setActionAway] = useState(false);
  const {
    state, progress, reason, resume, announcement, history: downloadHistory, announcements,
    decisions, restoreDecisions, diagnostic, selection, stored, timings, run, retry, selectModel,
  } = useDecisionModel({ session, sessionError, expectedInputs: doc.expectedInputs });

  const models = servedModels(session);
  const skipped = skippedModels(session);
  const current = models.find((m) => m.id === selection?.id) ?? null;
  const last = decisions.length > 0 ? decisions[decisions.length - 1] : null;

  useEffect(() => {
    let alive = true;
    getSession().then(
      (value) => { if (alive) setSession(value); },
      (error) => { if (alive) setSessionError(String(error?.message ?? error)); },
    );
    const close = reloadOnChange();
    return () => { alive = false; close(); };
  }, []);

  // The editor's verdict comes from the API itself (availability() over the schema being edited, for
  // the chosen model), debounced so typing does not call it on every keystroke. The state of the model
  // is a dependency too: when the download finishes or the model changes, the line says so.
  const modelPhase = state.phase;
  const modelId = selection?.id ?? '';
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      validateDocument({ expectedInputs: doc.expectedInputs, questions: questionsFromEditor(doc.questions) }).then((verdict) => {
        if (alive) setValidation({ pending: false, ...verdict });
      });
    }, 250);
    return () => { alive = false; clearTimeout(timer); };
  }, [doc, modelPhase, modelId]);

  // A shared link (#s=…): the schema and the input in the hash, validated by the API before use. No
  // server is involved — the page only reads its own address.
  useEffect(() => {
    const shared = readShare(location.hash);
    if (!shared) return undefined;
    let alive = true;
    if (!shared.ok) {
      setJsonStatus(`The link does not carry a readable schema: ${shared.error}`);
      return undefined;
    }
    validateDocument(shared.document).then((verdict) => {
      if (!alive) return;
      if (!verdict.ok) {
        setJsonStatus(`The schema of the link does not pass the API: ${verdict.message}`);
        return;
      }
      setDoc({
        presetId: '',
        name: shared.document.name,
        expectedInputs: shared.document.expectedInputs,
        questions: questionsToEditor(shared.document.questions),
        input: shared.document.input,
      });
      setPresetId('');
      setSource('url');
      setInput(shared.document.input);
      setValidation({ pending: false, ...verdict });
      if (shared.document.results.length > 0) restoreDecisions(shared.document.results);
      setJsonStatus('Schema restored from the link; the message came in it too.');
    });
    return () => { alive = false; };
  }, [restoreDecisions]);

  // For the tests: the session, the state of the model, the chosen model, the editor, the validation,
  // the decisions and the download history on the window, read through the DevTools protocol
  // (test/local.mjs, bench/spike-mobile/run-android.mjs). A layout effect, so the DOM and this snapshot
  // are updated in the same task: a sample read by the test never sees the percentage of one render
  // and the fraction of the one before.
  useLayoutEffect(() => {
    /** @type {any} */ (globalThis).__playground = {
      session,
      state,
      availability: state.phase,
      progress,
      reason,
      resume,
      announcement,
      history: downloadHistory,
      announcements,
      model: selection,
      stored,
      picker: { open: pickerOpen },
      editor: {
        presetId,
        source,
        name: doc.name,
        expectedInputs: doc.expectedInputs,
        questions: questionsFromEditor(doc.questions),
        input,
      },
      validation,
      decisions,
      diagnostic,
      json: jsonText,
      jsonStatus,
    };
  }, [session, state, progress, reason, resume, announcement, downloadHistory, announcements, selection, stored, pickerOpen, doc, presetId, source, input, validation, decisions, diagnostic, jsonText, jsonStatus]);

  // The automated run (`?autotest=<name>`): the page posts its states to the server, which writes
  // bench/results/<name>.json — the evidence of the test in the emulator (R-05).
  const parameters = useRef(new URLSearchParams(location.search)).current;
  const autotest = parameters.get('autotest');
  const posted = useRef(new Set());

  /** @param {string} stage @param {object} [extra] */
  const report = async (stage, extra = {}) => {
    if (!autotest || !session) return;
    await postResult(session, autotest, {
      kind: 'playground-page',
      schemaVersion: 1,
      stage,
      at: new Date().toISOString(),
      url: location.href,
      secureContext: isSecureContext,
      crossOriginIsolated,
      availability: state.phase,
      model: session.model?.models ?? null,
      selection,
      ca: session.ca?.fingerprint ?? null,
      gpu: await gpuInfo(),
      download: {
        snapshot: progress ?? null,
        history: downloadHistory.slice(-40),
        announcements,
      },
      resources: performance.getEntriesByType('resource')
        .filter((entry) => entry.name.includes('/models/'))
        .map((entry) => ({ path: entry.name.replace(location.origin, ''), transferSize: /** @type {any} */ (entry).transferSize })),
      ...extra,
    });
  };

  useEffect(() => {
    if (!autotest || !session || posted.current.has('availability')) return;
    if (!['downloadable', 'available', 'unavailable', 'error'].includes(state.phase)) return;
    posted.current.add('availability');
    report('availability').catch((error) => console.error('autotest:', error));
  });

  useEffect(() => {
    if (!autotest || !session || posted.current.has('decide') || state.phase !== 'decided') return;
    posted.current.add('decide');
    report('decide', {
      decision: {
        result: state.result,
        elapsedMs: state.elapsedMs,
        downloadMs: state.downloadMs,
        questions: state.questions ?? [],
        diagnostic,
      },
    }).catch((error) => console.error('autotest:', error));
  });

  // The gesture the download requires (Chrome needs a transient activation): the button of the model
  // card calls this. It also decides with the text and the schema on screen.
  const start = () => {
    run(input, { expectedInputs: doc.expectedInputs, questions: questionsFromEditor(doc.questions) })
      .catch((error) => console.error(error));
  };

  // The top bar's "Decide": the same action, and the decide card comes back into view, so the status
  // and the answer show next to where the user acted.
  const decideFromBar = () => {
    start();
    const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    document.querySelector('#decide-card')?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
    // The bar's button leaves once the card is back in view: the focus goes to the card's title.
    /** @type {HTMLElement | null} */ (document.querySelector('#h-decide'))?.focus({ preventScroll: true });
  };

  useEffect(() => {
    const node = actionMark.current;
    if (!node || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(([entry]) => {
      setActionAway(!entry.isIntersecting && entry.boundingClientRect.top < 0);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  /** @param {string} id */
  const usePreset = (id) => {
    const next = presetDocument(id);
    setDoc({ name: next.name, expectedInputs: next.expectedInputs, questions: next.questions, input: next.input });
    setPresetId(id);
    setSource('preset');
    setInput(next.input);
    setJsonText('');
    setJsonStatus(`Example "${next.name}" loaded: ${next.questions.length} question(s).`);
  };

  /** @param {any[]} questions */
  const changeQuestions = (questions) => {
    setDoc((/** @type {any} */ before) => ({ ...before, questions }));
    setPresetId('');
    setSource('edit');
  };

  // What the button of an "unavailable" reason does: English questions for an English-only model, the
  // explicit "Run anyway" over the memory budget, or one more try of a model the library left out.
  const englishTwin = ENGLISH_TWIN[/** @type {keyof typeof ENGLISH_TWIN} */ (presetId)] ?? null;
  const actionLabels = { english: !englishTwin && presetId === '' ? 'Expect English input' : 'Use the English example' };
  /** @param {string} id */
  const onAction = (id) => {
    if (id === 'english') {
      if (englishTwin) usePreset(englishTwin);
      else if (presetId === '') {
        setDoc((/** @type {any} */ before) => ({ ...before, expectedInputs: [{ type: 'text', languages: ['en'] }] }));
        setSource('edit');
      } else usePreset('support');
    } else if (id === 'run-anyway' && selection) {
      selectModel(selection.id, { runAnyway: true }).catch((error) => console.error(error));
    } else if (id === 'allow-again' && current) {
      forgetDemotion(storage(), current.tier);
      // The library reads its 7-day record once per page, so the page reloads — with the schema and the
      // message in its own address (#s=…, the share link), so nothing written in the editor is lost.
      const hash = shareHash(documentFromEditor({ name: doc.name, expectedInputs: doc.expectedInputs, questions: doc.questions, input }));
      try {
        history.replaceState(history.state, '', `${location.pathname}${location.search}${hash}`);
      } catch {
        /* without the address, the reload still clears the record */
      }
      location.reload();
    }
  };

  /** @param {string} id */
  const pickModel = (id) => {
    setPickerOpen(false);
    if (id !== selection?.id) selectModel(id).catch((error) => console.error(error));
  };

  const exportJson = () => {
    const document = documentFromEditor({
      name: doc.name,
      expectedInputs: doc.expectedInputs,
      questions: doc.questions,
      input,
      results: decisions,
    });
    setJsonText(serializeDocument(document));
    setJsonStatus(`JSON exported: ${doc.questions.length} question(s) and ${decisions.length} decision(s).`);
  };

  const importJson = async () => {
    const parsed = parseDocument(jsonText);
    if (!parsed.ok) {
      setJsonStatus(`Error: ${parsed.error} — Solution: paste the JSON exported by the playground itself.`);
      return;
    }
    const verdict = await validateDocument(parsed.document);
    if (!verdict.ok) {
      setJsonStatus(`The JSON does not pass the API: ${verdict.message}`);
      return;
    }
    setDoc({
      name: parsed.document.name,
      expectedInputs: parsed.document.expectedInputs,
      questions: questionsToEditor(parsed.document.questions),
      input: parsed.document.input,
    });
    setPresetId('');
    setSource('import');
    setInput(parsed.document.input);
    restoreDecisions(parsed.document.results);
    setValidation({ pending: false, ...verdict });
    setJsonStatus(`JSON imported and validated by the API: ${parsed.document.questions.length} question(s), ${parsed.document.results.length} decision(s).`);
  };

  const share = () => {
    const document = documentFromEditor({
      name: doc.name,
      expectedInputs: doc.expectedInputs,
      questions: doc.questions,
      input,
    });
    const hash = shareHash(document);
    // The link opens the same model: the address keeps ?model= (and drops the automated-run flag).
    const search = selection ? `?model=${encodeURIComponent(selection.id)}` : '';
    const url = `${location.origin}${location.pathname}${search}${hash}`;
    try {
      history.replaceState(history.state, '', `${location.pathname}${location.search}${hash}`);
    } catch {
      /* the hash is a convenience; the link below is built from scratch */
    }
    const copied = navigator.clipboard?.writeText?.(url);
    if (copied) {
      copied.then(
        () => setJsonStatus('Link copied: the schema, the message and the model go in the address of the page itself.'),
        () => setJsonStatus('Link in the address bar: the schema and the message go in the # of the page itself.'),
      );
    } else {
      setJsonStatus('Link in the address bar: the schema and the message go in the # of the page itself.');
    }
  };

  const canDecide = input.trim() !== '' && validation.ok !== false;
  // The top bar offers Decide only when the decide card's action is out of view and the model is ready.
  const barDecide = actionAway && (state.phase === 'available' || state.phase === 'decided');
  const busy = state.phase === 'downloading' || state.phase === 'deciding';
  const name = nameOf(current);
  const license = current ? licenseInfo(current) : null;
  const opfs = hasOpfs();
  const pickerContext = {
    bandBytes: deviceBand().bytes,
    opfs,
    languages: documentLanguages(doc.expectedInputs),
    demoted: demotedTiers(storage()),
  };

  return (
    <main data-state={state.phase} aria-busy={busy}>
      <a className="skip-link" href="#input">Skip to the message</a>
      <p id="download-announcer" className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>

      <div className="nav">
        <div className={barDecide ? 'nav-inner nav-inner--action' : 'nav-inner'}>
          <span className="nav-title">Decisions API <span className="nav-sub">local demo</span></span>
          <span className="nav-actions">
            <button
              type="button"
              id="model-pill"
              className="pill"
              aria-haspopup="dialog"
              aria-controls="model-picker"
              disabled={!current}
              onClick={() => setPickerOpen(true)}
            >
              <span className="pill-label">{current ? name : 'Models'}</span>
              <span className="pill-chevron" aria-hidden="true" />
            </button>
            {barDecide ? (
              <button type="button" id="nav-decide" className="pill pill--action" disabled={!canDecide} onClick={decideFromBar}>
                Decide
              </button>
            ) : null}
          </span>
        </div>
      </div>

      <div className="page">
        <header className="hero">
          <h1>Decisions in your browser</h1>
          <p className="lede">
            Pick a model, write a message, ask your questions — the answers come back with their
            probabilities, decided on this device&apos;s GPU.
          </p>
        </header>

        <section className="card card--primary" aria-labelledby="h-decide" id="decide-card">
          <h2 id="h-decide" tabIndex={-1}><span className="step" aria-hidden="true">1</span> Decide a message</h2>
          <ModelRow model={current} stored={current ? stored[current.id] : undefined} selection={selection} busy={busy} onChange={() => setPickerOpen(true)} />
          <p id="status" className="status" role="status" aria-live="polite">{state.text}</p>
          {selection?.notice ? <p className="notice" data-role="model-notice">{selection.notice}</p> : null}
          <DownloadStatus
            phase={state.phase}
            state={state}
            reason={reason}
            progress={progress}
            resume={resume}
            model={current}
            canDecide={canDecide}
            actionLabels={actionLabels}
            onStart={start}
            onAction={onAction}
            onRetry={() => { retry().catch((error) => console.error(error)); }}
            onChooseModel={models.length > 1 ? () => setPickerOpen(true) : undefined}
          />
          <span ref={actionMark} className="action-mark" aria-hidden="true" />
          <label htmlFor="input" className="field-label">Message</label>
          <textarea id="input" rows={4} value={input} onChange={(event) => setInput(event.target.value)} spellCheck="false" aria-describedby="input-hint" />
          <p className="footnote" id="input-hint">
            {validation.ok === false
              ? 'The questions do not pass the API yet: fix them in step 2 to decide.'
              : 'The button above decides this message with the questions of step 2.'}
          </p>
          <Summary decision={last} />
          <ul className="trust" data-role="trust" aria-label="What happens to your data">
            <li>Runs on this device: the message and the questions never leave it.</li>
            <li>The model downloads once, from this computer; no network request per decision.</li>
            <li>The weights are checked by SHA-256 before they reach the GPU.</li>
          </ul>
          <details className="disclosure explainer">
            <summary>{`How does ${name} decide?`}</summary>
            <p>{howItDecides(current)}</p>
            <p>
              Every model here is a System One decision model: it does not write text and it does not call a
              server. The <em>confidence</em> of an answer is the probability of the chosen label.
            </p>
          </details>
        </section>

        <section className="card" aria-labelledby="h-schema">
          <h2 id="h-schema"><span className="step" aria-hidden="true">2</span> Questions</h2>
          <p className="section-lede">
            The questions are the schema of the decision: the Decisions API validates them before deciding,
            and the model only answers what is asked here.
          </p>
          <QuestionEditor
            presetId={presetId}
            questions={doc.questions}
            validation={validation}
            onPreset={usePreset}
            onQuestions={changeQuestions}
            model={current}
          />
          <JsonTools
            jsonText={jsonText}
            status={jsonStatus}
            onJsonText={setJsonText}
            onExport={exportJson}
            onImport={importJson}
            onShare={share}
          />
        </section>

        <section className="card" aria-labelledby="h-answers">
          <h2 id="h-answers"><span className="step" aria-hidden="true">3</span> Answers</h2>
          {last ? <Result decision={last} /> : (
            <p className="empty">One answer per question appears here after you decide: the chosen label and the probability of every option.</p>
          )}
          {busy ? <p className="footnote" role="status">{`Working: ${state.text}`}</p> : null}
          <h3 id="h-history">History of this session</h3>
          <History decisions={decisions} />
        </section>

        <section className="card" aria-labelledby="h-addresses" id="addresses">
          <h2 id="h-addresses">Open on another device</h2>
          {sessionError ? <p className="error" role="alert">The local server did not answer: {sessionError}</p> : null}
          {!session && !sessionError ? <p className="footnote">Connecting to the local server…</p> : null}
          {session ? (
            <>
              <p>
                <strong>On this computer:</strong>{' '}
                <a id="localhost-url" href={session.urls.localhost}>{session.urls.localhost}</a>{' '}
                <span className="muted">(http://localhost is already a secure context)</span>
              </p>
              {session.urls.lan ? (
                <div className="network">
                  <img id="qr-img" src="/api/qr.svg" alt={`QR code for ${session.urls.lan}`} width="168" height="168" />
                  <div>
                    <p>
                      <strong>On the phone, over the network:</strong> scan the QR code or open{' '}
                      <a id="lan-url" href={session.urls.lan}>{session.urls.lan}</a>.
                    </p>
                    <p className="muted">
                      First, install and trust the local CA:{' '}
                      <a id="ca-url" href={session.urls.ca}>{session.urls.ca}</a> (Android and iPhone; the steps
                      and the removal are in the demo README).
                    </p>
                    {session.ca ? (
                      <p className="footnote">
                        CA SHA-256 fingerprint: <code>{session.ca.fingerprint}</code>
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : (
                <p className="muted">No HTTPS on the local network: this computer only. Start with <code>--lan-ip &lt;ip&gt;</code> for the phone.</p>
              )}
              <p className="footnote">
                <strong>Android over USB:</strong>{' '}
                <code>adb reverse tcp:{session.ports.http} tcp:{session.ports.http}</code> and open{' '}
                <code>http://localhost:{session.ports.http}</code> on the device — localhost is also a secure
                context, no certificate.
              </p>
            </>
          ) : null}
        </section>

        <footer className="footer">
          <h2>About this demo</h2>
          <p>
            A local demo of the <a href="https://github.com/webmachinelearning/decisions-api">Decisions API</a>{' '}
            over the library&apos;s WebGPU engine. Every model here is a System One decision model: it answers typed
            questions with probabilities, in one pass, and never generates text.
          </p>
          <h2>Privacy</h2>
          <p>
            The message and the questions never leave this device: the decision runs in the browser, on the
            GPU. The models come once from the <strong>local model cache</strong> — the demo server never
            goes to Hugging Face — and the browser stores them; after that, no network request per decision.
          </p>
          <h2>Model and license</h2>
          {current && license ? (
            <p id="model-license">
              Running now: <strong>{name}</strong> — {license.name}: {license.note}.
              {current.attribution ? <> <span className="attribution-inline" data-role="attribution">{current.attribution}</span></> : null}
              {current.repo ? <> Model card: <a href={`https://huggingface.co/${current.repo}`}>{current.repo}</a>.</> : null}
            </p>
          ) : <p>The models of this demo appear here when the local server answers.</p>}
          {models.length > 1 ? (
            <ul className="license-list">
              {models.map((m) => {
                const info = licenseInfo(m);
                return <li key={m.id}><strong>{nameOf(m)}</strong> — {info.name}: {info.note}.</li>;
              })}
            </ul>
          ) : null}
          <p>The weights are checked by SHA-256, block by block, before they reach the GPU.</p>
          <h2>Requirements</h2>
          <p>
            A browser with WebGPU: recent Chrome or Edge on the computer and on Android; Safari 26 on the
            iPhone and on the Mac. GLiDE 0.8B and 2B also need the browser&apos;s OPFS. Without WebGPU, the page
            says the model is not possible on this device. Secure context: <strong>{String(isSecureContext)}</strong> · WebGPU:{' '}
            <strong>{typeof navigator.gpu === 'undefined' ? 'absent' : 'present'}</strong> · OPFS: <strong>{opfs ? 'present' : 'absent'}</strong>.
          </p>
          <p className="footnote">
            Code: <a href="https://github.com/frederico-kluser/som-webcore">github.com/frederico-kluser/som-webcore</a> · Apache-2.0
          </p>
        </footer>
      </div>

      <ModelPicker
        open={pickerOpen}
        models={models}
        skipped={skipped}
        selectedId={selection?.id ?? null}
        defaultId={session?.model?.default ?? null}
        stored={stored}
        timings={timings}
        busy={busy}
        context={pickerContext}
        onSelect={pickModel}
        onClose={() => setPickerOpen(false)}
      />
    </main>
  );
}
