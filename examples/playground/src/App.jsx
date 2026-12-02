// The page of the local demo: the addresses of the server (computer and phone, with the QR code), the
// model of the local cache with one component per state of availability() (R-06), and one decision to
// prove it runs indeed. R-07 brings the playground of the Decisions API — the sessions, the editor of
// questions and the diagnostic — over this same page.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { getSession, gpuInfo, postResult, reloadOnChange } from './api.js';
import { QUESTIONS, SAMPLE, useDecisionModel } from './decision.js';
import DownloadStatus from './download/DownloadStatus.jsx';
import Result from './Result.jsx';

/** One line with the answer of every question, for the automated tests (the `#out` of the page). */
function summaryOf(result) {
  if (!result) return '';
  return QUESTIONS
    .filter((question) => result[question.id])
    .map((question) => `${question.id}: ${result[question.id].label} (${Number(result[question.id].confidence).toFixed(2)})`)
    .join(' · ');
}

export default function App() {
  const [session, setSession] = useState(null);
  const [sessionError, setSessionError] = useState('');
  const [input, setInput] = useState(SAMPLE);
  const { state, progress, reason, resume, announcement, history, announcements, run } = useDecisionModel();

  useEffect(() => {
    let alive = true;
    getSession().then(
      (value) => { if (alive) setSession(value); },
      (error) => { if (alive) setSessionError(String(error?.message ?? error)); },
    );
    const close = reloadOnChange();
    return () => { alive = false; close(); };
  }, []);

  // For the tests: the session, the state of the model and the whole history of the download on the
  // window, read through the DevTools protocol (test/local.mjs, bench/spike-mobile/run-android.mjs).
  // A layout effect, so the DOM and this snapshot are updated in the same task: a sample read by the
  // test never sees the percentage of one render and the fraction of the one before.
  useLayoutEffect(() => {
    /** @type {any} */ (globalThis).__playground = {
      session,
      state,
      availability: state.phase,
      progress,
      reason,
      resume,
      announcement,
      history,
      announcements,
    };
  }, [session, state, progress, reason, resume, announcement, history, announcements]);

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
        history: history.slice(-40),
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
    report('decide', { decision: { result: state.result, elapsedMs: state.elapsedMs, downloadMs: state.downloadMs } })
      .catch((error) => console.error('autotest:', error));
  });

  const start = () => { run(input).catch((error) => console.error(error)); };
  const canDecide = ['available', 'deciding', 'decided'].includes(state.phase) && input.trim().length > 0;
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
          onStart={start}
        />
      </section>

      <section className="card" aria-labelledby="h-decision">
        <h2 id="h-decision">Texto</h2>
        <label htmlFor="input">A mensagem a decidir</label>
        <textarea id="input" rows="4" value={input} onChange={(event) => setInput(event.target.value)} spellCheck="false" />
        <p className="muted small">Perguntas: {QUESTIONS.map((question) => question.prompt).join(' · ')}</p>

        <h2 id="h-results">Respostas</h2>
        <output id="out" aria-live="polite">{summaryOf(state.result)}</output>
        <div id="results">
          {state.result ? <Result result={state.result} elapsedMs={state.elapsedMs ?? 0} /> : <p className="muted">As respostas aparecem aqui, depois do primeiro clique.</p>}
        </div>
        {busy ? <p className="muted small">Ocupado: {state.text}</p> : null}
        {canDecide && state.phase !== 'downloading' ? (
          <p className="muted small">O botão do modelo, acima, decide com o texto deste campo.</p>
        ) : null}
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
