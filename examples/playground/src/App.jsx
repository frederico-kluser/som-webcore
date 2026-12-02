// The page of the local demo (R-05, R-06, R-07): the addresses of the server (computer and phone, with
// the QR code), the model of the local cache with one component per state of availability() (R-06),
// and the playground of the Decisions API (R-07) — the question editor, the text input, the result
// with the probability bars, the confidence, the score and the diagnostic, the session history and the
// export/import/share of the document as JSON.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { getSession, gpuInfo, postResult, reloadOnChange } from './api.js';
import { useDecisionModel } from './decision.js';
import DownloadStatus from './download/DownloadStatus.jsx';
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
    .map((question) => `${question.id}: ${result[question.id].label} (${Number(result[question.id].confidence).toFixed(2)})`)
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
      setJsonStatus(`O link não traz um esquema legível: ${shared.error}`);
      return;
    }
    validateDocument(shared.document).then((verdict) => {
      if (!alive) return;
      if (!verdict.ok) {
        setJsonStatus(`O esquema do link não passa na API: ${verdict.message}`);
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
      setJsonStatus('Esquema restaurado do link; o texto também veio nele.');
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
    setJsonStatus(`Exemplo "${next.name}" carregado: ${next.questions.length} pergunta(s).`);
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
    setJsonStatus(`JSON exportado: ${doc.questions.length} pergunta(s) e ${decisions.length} decisão(ões).`);
  };

  const importJson = async () => {
    const parsed = parseDocument(jsonText);
    if (!parsed.ok) {
      setJsonStatus(`Erro: ${parsed.error} — Solução: cole o JSON exportado pelo próprio playground.`);
      return;
    }
    const verdict = await validateDocument(parsed.document);
    if (!verdict.ok) {
      setJsonStatus(`O JSON não passa na API: ${verdict.message}`);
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
    setJsonStatus(`JSON importado e validado pela API: ${parsed.document.questions.length} pergunta(s), ${parsed.document.results.length} decisão(ões).`);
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
        () => setJsonStatus('Link copiado: o esquema e o texto vão no # da própria página.'),
        () => setJsonStatus('Link na barra de endereço: o esquema e o texto vão no # da própria página.'),
      );
    } else {
      setJsonStatus('Link na barra de endereço: o esquema e o texto vão no # da própria página.');
    }
  };

  const canDecide = input.trim() !== '' && validation.ok !== false;
  const busy = state.phase === 'downloading' || state.phase === 'deciding';

  return (
    <main data-state={state.phase} aria-busy={busy}>
      <p id="download-announcer" className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>
      <header>
        <h1>Decisões no navegador — <span className="nowrap">demo local</span></h1>
        <p className="lede">
          O <strong>Laya</strong>, do cache local de modelos, decide <strong>neste aparelho</strong> pela
          GPU, com a <a href="https://github.com/webmachinelearning/decisions-api">Decisions API</a> — sem
          servidor de decisão. Use o computador ou o celular: os dois endereços estão abaixo, com QR code.
          Monte as perguntas, decida um texto e veja as probabilidades.
        </p>
        <p id="status" className="status" role="status" aria-live="polite">{state.text}</p>
      </header>

      <section className="card" aria-labelledby="h-addresses">
        <h2 id="h-addresses">Abrir a demo</h2>
        {sessionError ? <p className="error">O servidor local não respondeu: {sessionError}</p> : null}
        {!session && !sessionError ? <p className="muted">Conectando ao servidor local…</p> : null}
        {session ? (
          <>
            <p>
              <strong>Neste computador:</strong>{' '}
              <a id="localhost-url" href={session.urls.localhost}>{session.urls.localhost}</a>{' '}
              <span className="muted">(http://localhost já é contexto seguro)</span>
            </p>
            {session.urls.lan ? (
              <div className="network">
                <img id="qr-img" src="/api/qr.svg" alt={`QR code de ${session.urls.lan}`} width="168" height="168" />
                <div>
                  <p>
                    <strong>No celular, pela rede:</strong> leia o QR code ou abra{' '}
                    <a id="lan-url" href={session.urls.lan}>{session.urls.lan}</a>.
                  </p>
                  <p className="muted">
                    Antes, instale e confie na CA local:{' '}
                    <a id="ca-url" href={session.urls.ca}>{session.urls.ca}</a> (Android e iPhone; os passos
                    e a remoção estão no README da demo).
                  </p>
                  {session.ca ? (
                    <p className="muted small">
                      Impressão digital SHA-256 da CA: <code>{session.ca.fingerprint}</code>
                    </p>
                  ) : null}
                </div>
              </div>
            ) : (
              <p className="muted">Sem HTTPS na rede local: só este computador. Suba com <code>--lan-ip &lt;ip&gt;</code> para o celular.</p>
            )}
            <p className="muted small">
              <strong>Android por USB:</strong>{' '}
              <code>adb reverse tcp:{session.ports.http} tcp:{session.ports.http}</code> e abra{' '}
              <code>http://localhost:{session.ports.http}</code> no aparelho — localhost também é contexto
              seguro, sem certificado.
            </p>
          </>
        ) : null}
      </section>

      <section className="card" aria-labelledby="h-model">
        <h2 id="h-model">Modelo</h2>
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
      </section>

      <section className="card" aria-labelledby="h-schema">
        <h2 id="h-schema">Perguntas — o esquema da decisão</h2>
        <p className="muted small">
          O esquema é validado pela própria Decisions API antes de decidir; o botão
          {' '}<strong>Decidir de novo</strong>, no cartão do modelo, usa este texto e este esquema.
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

      <section className="card" aria-labelledby="h-decision">
        <h2 id="h-decision">Texto</h2>
        <label htmlFor="input">A mensagem a decidir</label>
        <textarea id="input" rows="4" value={input} onChange={(event) => setInput(event.target.value)} spellCheck="false" />
        <p className="muted small">
          {validation.ok === false
            ? 'O esquema ainda não é válido: corrija as perguntas para poder decidir.'
            : 'O botão do cartão do modelo decide com este texto e o esquema acima.'}
        </p>

        <h2 id="h-results">Respostas</h2>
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
        ) : <p className="muted">As respostas aparecem aqui, depois do primeiro clique.</p>}
        {busy ? <p className="muted small">Ocupado: {state.text}</p> : null}

        <h2 id="h-history">Histórico desta sessão</h2>
        <History decisions={decisions} />
      </section>

      <footer>
        <h2>Privacidade</h2>
        <p>
          O texto e as perguntas não saem deste aparelho: a decisão roda no navegador, na GPU. O modelo
          vem uma vez do <strong>cache local de modelos</strong> — o servidor da demo nunca vai ao Hugging
          Face — e o navegador o guarda; depois, nenhuma requisição de rede por decisão.
        </p>
        <h2>Modelo e licença</h2>
        <p>
          Modelo <a href="https://huggingface.co/convaiinnovations/laya">Laya multilíngue</a>, de ConvAI
          Innovations, sob a licença Apache-2.0 — o único modelo do projeto (ADR 0014). Os pesos são
          conferidos por SHA-256, bloco a bloco, antes de chegar à GPU.
        </p>
        <h2>Requisitos</h2>
        <p>
          Um navegador com WebGPU: Chrome ou Edge recentes no computador e no Android; Safari 26 no iPhone
          e no Mac. Sem WebGPU, a página diz que o modelo não é possível neste aparelho.
          Contexto seguro: <strong>{String(isSecureContext)}</strong> · WebGPU:{' '}
          <strong>{typeof navigator.gpu === 'undefined' ? 'ausente' : 'presente'}</strong>.
        </p>
        <p className="muted small">
          Código: <a href="https://github.com/frederico-kluser/som-webcore">github.com/frederico-kluser/som-webcore</a> · Apache-2.0
        </p>
      </footer>
    </main>
  );
}
