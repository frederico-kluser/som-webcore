// The page of the local demo (R-05, R-06, R-07): the playground of the Decisions API — the question
// editor, the message, the result with the probability bars, the confidence, the score and the
// diagnostic, the session history and the export/import/share of the document as JSON — plus the
// model of the local cache, with one component per state of availability() (R-06), and the addresses
// of the server (computer and phone, with the QR code).
//
// The hierarchy is the order of the task: (1) decide a message — the model state, the primary action
// and the message field in one card, right under the title — (2) the questions, (3) the answers. The
// QR code and the network addresses are secondary, so they sit at the bottom; the advanced surfaces
// (JSON toolbox, technical diagnostics, API limits) are disclosures. The interface is in English.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { getSession, gpuInfo, postResult, reloadOnChange } from './api.js';
import { useDecisionModel } from './decision.js';
import DownloadStatus from './download/DownloadStatus.jsx';
import { formatLabel } from './format.js';
import History from './History.jsx';
import JsonTools from './JsonTools.jsx';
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

/** One line with the answer of every question, for the automated tests (the `#out` of the page). */
function summaryOf(result, questions) {
  if (!result) return '';
  return (questions ?? [])
    .filter((question) => result[question.id])
    .map((question) => `${question.id}: ${formatLabel(result[question.id].label)} (${Number(result[question.id].confidence).toFixed(2)})`)
    .join(' · ');
}

export default function App() {
  const [session, setSession] = useState(null);
  const [sessionError, setSessionError] = useState('');
  const initialDoc = useRef(null);
  if (initialDoc.current === null) initialDoc.current = presetDocument(DEFAULT_PRESET);
  const [doc, setDoc] = useState(() => initialDoc.current);
  const [presetId, setPresetId] = useState(DEFAULT_PRESET);
  const [source, setSource] = useState('preset');
  const [input, setInput] = useState(() => initialDoc.current.input);
  const [validation, setValidation] = useState(/** @type {any} */ (PENDING));
  const [jsonText, setJsonText] = useState('');
  const [jsonStatus, setJsonStatus] = useState('');
  const { state, progress, reason, resume, announcement, history: downloadHistory, announcements, decisions, restoreDecisions, diagnostic, run } = useDecisionModel({
    expectedInputs: initialDoc.current.expectedInputs,
    questions: questionsFromEditor(initialDoc.current.questions),
  });

  useEffect(() => {
    let alive = true;
    getSession().then(
      (value) => { if (alive) setSession(value); },
      (error) => { if (alive) setSessionError(String(error?.message ?? error)); },
    );
    const close = reloadOnChange();
    return () => { alive = false; close(); };
  }, []);

  // The editor's verdict comes from the API itself (DecisionModel.availability over the schema being
  // edited), debounced so typing does not call it on every keystroke. The state of the model is a
  // dependency too: when the download finishes, the line says "available" instead of the stale
  // "downloadable" the page saw when it opened.
  const modelPhase = state.phase;
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      validateDocument({ expectedInputs: doc.expectedInputs, questions: questionsFromEditor(doc.questions) }).then((verdict) => {
        if (alive) setValidation({ pending: false, ...verdict });
      });
    }, 250);
    return () => { alive = false; clearTimeout(timer); };
  }, [doc, modelPhase]);

  // A shared link (#s=…): the schema and the input in the hash, validated by the API before use. No
  // server is involved — the page only reads its own address.
  useEffect(() => {
    const shared = readShare(location.hash);
    if (!shared) return;
    let alive = true;
    if (!shared.ok) {
      setJsonStatus(`The link does not carry a readable schema: ${shared.error}`);
      return;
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

  // For the tests: the session, the state of the model, the editor, the validation, the decisions and
  // the download history on the window, read through the DevTools protocol (test/local.mjs,
  // bench/spike-mobile/run-android.mjs). A layout effect, so the DOM and this snapshot are updated in
  // the same task: a sample read by the test never sees the percentage of one render and the fraction
  // of the one before.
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
  }, [session, state, progress, reason, resume, announcement, downloadHistory, announcements, doc, presetId, source, input, validation, decisions, diagnostic, jsonText, jsonStatus]);

  // The automated run (`?autotest=<name>`): the page posts its states to the server, which writes
  // bench/results/<name>.json — the evidence of the test in the emulator (R-05).
  const parameters = useRef(new URLSearchParams(location.search)).current;
  const autotest = parameters.get('autotest');
  const posted = useRef(new Set());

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
    run(input, { expectedInputs: doc.expectedInputs, questions: questionsFromEditor(doc.questions) }, session)
      .catch((error) => console.error(error));
  };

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
    setDoc((current) => ({ ...current, questions }));
    setPresetId('');
    setSource('edit');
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
    const url = `${location.origin}${location.pathname}${hash}`;
    try {
      history.replaceState(null, '', hash);
    } catch {
      /* the hash is a convenience; the link below is built from scratch */
    }
    const copied = navigator.clipboard?.writeText?.(url);
    if (copied) {
      copied.then(
        () => setJsonStatus('Link copied: the schema and the message go in the # of the page itself.'),
        () => setJsonStatus('Link in the address bar: the schema and the message go in the # of the page itself.'),
      );
    } else {
      setJsonStatus('Link in the address bar: the schema and the message go in the # of the page itself.');
    }
  };

  const canDecide = input.trim() !== '' && validation.ok !== false;
  const busy = state.phase === 'downloading' || state.phase === 'deciding';

  return (
    <main data-state={state.phase} aria-busy={busy}>
      <a className="skip-link" href="#input">Skip to the message</a>
      <p id="download-announcer" className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>
      <header>
        <h1>Decisions in the browser — <span className="nowrap">local demo</span></h1>
        <p className="lede">
          The <strong>Laya</strong> model decides <strong>on this device</strong>, on the GPU, through the{' '}
          <a href="https://github.com/webmachinelearning/decisions-api">Decisions API</a> — no decision server.
          Type a message, ask your questions below and see the probabilities. The message and the questions
          stay on this device.
        </p>
        <p id="status" className="status" role="status" aria-live="polite">{state.text}</p>
      </header>

      <section className="card card--primary" aria-labelledby="h-decide" id="decide-card">
        <h2 id="h-decide"><span className="step" aria-hidden="true">1</span> Decide a message</h2>
        <DownloadStatus
          phase={state.phase}
          state={state}
          reason={reason}
          progress={progress}
          resume={resume}
          session={session}
          canDecide={canDecide}
          onStart={start}
        />
        <label htmlFor="input">The message to decide</label>
        <textarea id="input" rows="4" value={input} onChange={(event) => setInput(event.target.value)} spellCheck="false" aria-describedby="input-hint" />
        <p className="muted small" id="input-hint">
          {validation.ok === false
            ? 'The schema is not valid yet: fix the questions to be able to decide.'
            : 'The Decide button above uses this message and the questions below.'}
        </p>
        <ul className="trust" data-role="trust" aria-label="What happens to your data">
          <li>Runs on this device: the message and the questions never leave it.</li>
          <li>One-time model download from the local cache; no network request per decision.</li>
          <li>Model weights checked by SHA-256 before they reach the GPU.</li>
        </ul>
        <details className="advanced explainer">
          <summary>How does Laya decide?</summary>
          <p>
            Laya is a System One decision model: it reads the message once and returns, for each question,
            the probability of every option — it does not write text and it does not call a server. The{' '}
            <em>confidence</em> of an answer is the probability of the chosen label.
          </p>
        </details>
      </section>

      <section className="card" aria-labelledby="h-schema">
        <h2 id="h-schema"><span className="step" aria-hidden="true">2</span> Questions</h2>
        <p className="muted small">
          The questions are the schema of the decision: they are validated by the Decisions API itself
          before deciding, and the model can only answer what is asked here.
        </p>
        <QuestionEditor
          presetId={presetId}
          questions={doc.questions}
          validation={validation}
          onPreset={usePreset}
          onQuestions={changeQuestions}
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
        <p className="muted small">
          One answer per question: the chosen label and the probability of every option. The model never
          writes text and nothing is sent to a server.
        </p>
        <output id="out" aria-live="polite">{summaryOf(state.result, state.questions)}</output>
        {state.result ? (
          <Result
            result={state.result}
            elapsedMs={state.elapsedMs ?? 0}
            downloadMs={state.downloadMs}
            questions={state.questions ?? []}
            diagnostic={diagnostic}
            session={session}
          />
        ) : <p className="muted">The answers appear here after the first decision.</p>}
        {busy ? <p className="muted small" role="status">Working: {state.text}</p> : null}

        <h3 id="h-history">History of this session</h3>
        <History decisions={decisions} />
      </section>

      <section className="card" aria-labelledby="h-addresses" id="addresses">
        <h2 id="h-addresses">Open on another device</h2>
        {sessionError ? <p className="error" role="alert">The local server did not answer: {sessionError}</p> : null}
        {!session && !sessionError ? <p className="muted">Connecting to the local server…</p> : null}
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
                    <p className="muted small">
                      CA SHA-256 fingerprint: <code>{session.ca.fingerprint}</code>
                    </p>
                  ) : null}
                </div>
              </div>
            ) : (
              <p className="muted">No HTTPS on the local network: this computer only. Start with <code>--lan-ip &lt;ip&gt;</code> for the phone.</p>
            )}
            <p className="muted small">
              <strong>Android over USB:</strong>{' '}
              <code>adb reverse tcp:{session.ports.http} tcp:{session.ports.http}</code> and open{' '}
              <code>http://localhost:{session.ports.http}</code> on the device — localhost is also a secure
              context, no certificate.
            </p>
          </>
        ) : null}
      </section>

      <footer>
        <h2>Privacy</h2>
        <p>
          The message and the questions never leave this device: the decision runs in the browser, on the
          GPU. The model comes once from the <strong>local model cache</strong> — the demo server never
          goes to Hugging Face — and the browser stores it; after that, no network request per decision.
        </p>
        <h2>Model and license</h2>
        <p>
          Model <a href="https://huggingface.co/convaiinnovations/laya">Laya multilingual</a>, by ConvAI
          Innovations, under the Apache-2.0 license — the project&apos;s only model (ADR 0014). The weights
          are checked by SHA-256, block by block, before they reach the GPU.
        </p>
        <h2>Requirements</h2>
        <p>
          A browser with WebGPU: recent Chrome or Edge on the computer and on Android; Safari 26 on the
          iPhone and on the Mac. Without WebGPU, the page says the model is not possible on this device.
          Secure context: <strong>{String(isSecureContext)}</strong> · WebGPU:{' '}
          <strong>{typeof navigator.gpu === 'undefined' ? 'absent' : 'present'}</strong>.
        </p>
        <p className="muted small">
          Code: <a href="https://github.com/frederico-kluser/som-webcore">github.com/frederico-kluser/som-webcore</a> · Apache-2.0
        </p>
      </footer>
    </main>
  );
}
