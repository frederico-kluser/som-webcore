// The Decisions API side of the demo (R-05, extended by R-06): exactly the calls the project
// publishes. The same code runs on Chrome's native `DecisionModel` (the library returns it when the
// browser has one) and on `@som-web/core` over the engine, with the model from the local cache — the
// page never names a model.
//
// `availability()` is checked on load and `create()` asks for the download on a click, as Chrome
// requires (a transient user activation). The four states of `availability()` are turned into the
// components of `download/`, each with its own animation (R-06). The download's numbers are the
// RFC-0006 ones of R-04: `downloadProgress()` on load and `watchDownloadProgress()` while the download
// runs — percentage, bytes, rate and remaining time, never an estimate invented by the page.
import { useCallback, useEffect, useRef, useState } from 'react';

import { configure, DecisionModel, downloadProgress, getNativeDecisionModel, observeDownload, watchDownloadProgress } from '@som-web/core';

import { gpuInfo } from './api.js';
import { shouldAnnounce } from './format.js';

/** The questions of the demo. R-07 will let the visitor edit them (the playground). */
export const QUESTIONS = Object.freeze([
  Object.freeze({ id: 'refund', type: 'boolean', prompt: 'O cliente está pedindo reembolso?' }),
  Object.freeze({
    id: 'topic',
    type: 'choice',
    prompt: 'Sobre o que é a mensagem?',
    options: Object.freeze([{ label: 'cobrança' }, { label: 'entrega' }, { label: 'outro' }]),
  }),
]);

/** The options of `availability()`, `create()` and the RFC-0006 methods, as the Decisions API defines them. */
export const OPTIONS = Object.freeze({
  expectedInputs: [{ type: 'text', languages: ['pt'] }],
  questions: QUESTIONS,
});

/** The text the demo starts with. */
export const SAMPLE = 'Fui cobrado duas vezes pelo meu pedido e quero o meu dinheiro de volta.';

/** Where the page remembers that a download was running when it went away (sessionStorage, same tab). */
const DOWNLOAD_MARKER = 'som-webcore:baixando';

/** The interval of `watchDownloadProgress()`; the RFC-0006 minimum is 100 ms. */
const WATCH_INTERVAL_MS = 150;

/**
 * @typedef {'checking' | 'unavailable' | 'downloadable' | 'downloading' | 'available' | 'deciding' | 'decided' | 'error'} Phase
 * @typedef {{ phase: Phase, text: string, result?: Record<string, any>, elapsedMs?: number, downloadMs?: number }} DecisionState
 * @typedef {{ state: 'none' | 'downloading' | 'complete' | 'error', fraction: number, bytes: { loaded: number, total: number } | null, model: string | null, bytesPerSecond?: number, remainingMs?: number, error?: string }} DownloadSnapshot
 * @typedef {{ id: string, title: string, what: string, steps: string[] }} UnavailableReason
 */

/** The line of each state of `availability()` (the four states, plus the moment of the decision). @param {string} availability */
function stateOf(availability) {
  if (availability === 'available') return { phase: /** @type {Phase} */ ('available'), text: 'O modelo já está neste aparelho. Escreva o texto e decida.' };
  if (availability === 'downloadable') return { phase: /** @type {Phase} */ ('downloadable'), text: 'O modelo baixa no primeiro clique, como o Chrome exige.' };
  return { phase: /** @type {Phase} */ ('unavailable'), text: 'Este aparelho não pode rodar o modelo: a demo não decide aqui.' };
}

/**
 * Why `availability()` said "unavailable", from what the page can see: the secure context, WebGPU and
 * its adapter, or the Decisions API itself. The component shows this and what to do about it.
 * @param {Awaited<ReturnType<typeof gpuInfo>>} gpu
 * @returns {UnavailableReason}
 */
function reasonOf(gpu) {
  if (!isSecureContext) {
    return {
      id: 'contexto',
      title: 'A página não está num contexto seguro',
      what: 'A WebGPU (e o download do modelo) só funcionam em contexto seguro: http://localhost ou https://.',
      steps: ['Abra a demo em http://localhost:5173/ neste computador, ou no endereço HTTPS do QR code no celular.'],
    };
  }
  if (typeof navigator.gpu === 'undefined') {
    return {
      id: 'webgpu',
      title: 'Este navegador não tem WebGPU',
      what: 'O Laya roda na GPU através da WebGPU; sem ela, a Decisions API não pode decidir neste aparelho.',
      steps: [
        'Use um Chrome ou Edge recente no computador ou no Android, ou o Safari 26 no iPhone.',
        'Confirme em chrome://gpu se a WebGPU está disponível neste aparelho.',
      ],
    };
  }
  if (!gpu) {
    return {
      id: 'adaptador',
      title: 'Sem adaptador WebGPU neste aparelho',
      what: 'O navegador tem a WebGPU, mas não entregou um adaptador para a página — pode faltar driver, ou a GPU estar reservada por outra aba.',
      steps: [
        'Feche as abas que usam a GPU e recarregue a página.',
        'Atualize o driver da GPU, ou tente outro navegador/aparelho com WebGPU.',
      ],
    };
  }
  return {
    id: 'modelo',
    title: 'A Decisions API não oferece o modelo neste aparelho',
    what: 'A biblioteca respondeu "unavailable" para as perguntas e os idiomas da demo, com WebGPU disponível.',
    steps: [
      'Confirme que o servidor da demo subiu com o modelo do cache local (npm run playground) e recarregue a página.',
      'Se o cache local estiver incompleto, rode python3 tools/fetch_model.py (uma vez) e recarregue.',
    ],
  };
}

/**
 * The state machine of the demo: check the device, download the model on a click (reporting the
 * RFC-0006 progress), decide, report the time. `configure()` points the library at the catalog the
 * local server publishes from the cache.
 * @returns {{
 *   state: DecisionState,
 *   progress: DownloadSnapshot | null,
 *   reason: UnavailableReason | null,
 *   resume: boolean,
 *   announcement: string,
 *   history: Array<DownloadSnapshot & { at: string }>,
 *   announcements: string[],
 *   run: (text: string) => Promise<void>,
 * }}
 */
export function useDecisionModel() {
  /** @type {[DecisionState, (state: DecisionState) => void]} */
  const [state, setState] = useState({ phase: 'checking', text: 'Verificando este aparelho…' });
  /** @type {[DownloadSnapshot | null, (snapshot: DownloadSnapshot | null) => void]} */
  const [progress, setProgress] = useState(null);
  /** @type {[UnavailableReason | null, (reason: UnavailableReason | null) => void]} */
  const [reason, setReason] = useState(null);
  const [resume, setResume] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  /** @type {import('react').MutableRefObject<any>} */
  const model = useRef(null);
  const busy = useRef(false);
  /** The availability the page last saw: "available" means create() only loads the model, no download. */
  const availability = useRef('checking');
  /** Every snapshot of the download, for the automated test (bench/results/) and for the render. */
  /** @type {import('react').MutableRefObject<Array<DownloadSnapshot & { at: string }>>} */
  const history = useRef([]);
  /** Every text that went to the aria-live region, for the automated test (it must not flood). */
  /** @type {import('react').MutableRefObject<string[]>} */
  const said = useRef([]);
  /** @type {import('react').MutableRefObject<DownloadSnapshot | null>} */
  const lastSnapshot = useRef(null);

  /** Keeps the snapshot, the history and the polite announcement (one per state, one per 10%). @param {DownloadSnapshot} snapshot */
  const record = useCallback((snapshot) => {
    setProgress(snapshot);
    history.current.push({ ...snapshot, at: new Date().toISOString() });
    if (history.current.length > 1000) history.current.splice(0, history.current.length - 1000);
    const message = shouldAnnounce(lastSnapshot.current, snapshot);
    lastSnapshot.current = snapshot;
    if (message) {
      said.current.push(message);
      setAnnouncement(message);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const interrupted = (() => {
      try {
        return sessionStorage.getItem(DOWNLOAD_MARKER) === '1';
      } catch {
        return false;
      }
    })();
    configure({ catalog: new URL('/models/catalog.json', location.origin).href });
    const check = async () => {
      try {
        const availabilityState = await DecisionModel.availability(OPTIONS);
        if (!alive) return;
        availability.current = availabilityState;
        setState(stateOf(availabilityState));
        if (availabilityState === 'available') {
          try {
            sessionStorage.removeItem(DOWNLOAD_MARKER);
          } catch {
            /* no sessionStorage */
          }
        }
        if (availabilityState === 'unavailable') {
          const gpu = await gpuInfo().catch(() => null);
          if (alive) setReason(reasonOf(gpu));
        } else if (availabilityState === 'downloadable' && interrupted) {
          setResume(true);
        }
        // RFC-0006 §2.1: the snapshot when the page opens — it never downloads and never asks for a gesture.
        const snapshot = await downloadProgress(OPTIONS).catch(() => null);
        if (alive && snapshot) record(/** @type {DownloadSnapshot} */ (snapshot));
      } catch (error) {
        if (!alive) return;
        availability.current = 'error';
        setState({ phase: 'error', text: `${/** @type {Error} */ (error).name}: ${/** @type {Error} */ (error).message}` });
      }
    };
    check().catch((error) => console.error(error));
    return () => {
      alive = false;
      model.current?.destroy();
      model.current = null;
    };
  }, [record]);

  // RFC-0006 §2.2: the download observed every interval while the page knows it is downloading. The
  // first snapshot can arrive before the library's own `begin()` (create() validates first); a "none"
  // answer re-arms the observation shortly, which is what keeps the bar smooth from the first byte.
  useEffect(() => {
    if (state.phase !== 'downloading') return () => {};
    let stopped = false;
    /** @type {() => void} */
    let stop = () => {};
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;
    const arm = () => {
      if (stopped) return;
      stop = watchDownloadProgress((snapshot) => {
        if (stopped) return;
        record(/** @type {DownloadSnapshot} */ (snapshot));
        if (snapshot.state === 'none') {
          timer = setTimeout(arm, WATCH_INTERVAL_MS);
        }
      }, { ...OPTIONS, intervalMs: WATCH_INTERVAL_MS });
    };
    arm();
    return () => {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      stop();
    };
  }, [state.phase, record]);

  const run = useCallback(async (/** @type {string} */ text) => {
    if (busy.current) return;
    busy.current = true;
    try {
      let downloadMs;
      if (!model.current) {
        const needsDownload = availability.current !== 'available';
        if (needsDownload) {
          try {
            sessionStorage.setItem(DOWNLOAD_MARKER, '1');
          } catch {
            /* no sessionStorage */
          }
          setState({ phase: 'downloading', text: 'Baixando o modelo do cache local…' });
        } else {
          setState({ phase: 'available', text: 'Preparando o modelo neste aparelho…' });
        }
        const startedDownload = performance.now();
        // On a page with the browser's own DecisionModel, the monitor feeds the RFC-0006 exports
        // (observeDownload); on the library's path the engine backend feeds them by itself.
        const native = getNativeDecisionModel() !== undefined;
        model.current = await DecisionModel.create({
          ...OPTIONS,
          ...(native ? { monitor: observeDownload } : {}),
        });
        downloadMs = performance.now() - startedDownload;
        // The final snapshot of the download: "complete", with the bytes of the whole model.
        const final = await downloadProgress(OPTIONS).catch(() => null);
        if (final) record(/** @type {DownloadSnapshot} */ (final));
        try {
          sessionStorage.removeItem(DOWNLOAD_MARKER);
        } catch {
          /* no sessionStorage */
        }
        availability.current = 'available';
        setState({ phase: 'available', text: 'O modelo está neste aparelho. Pode decidir.' });
      }
      setState({ phase: 'deciding', text: 'Decidindo no aparelho…' });
      const started = performance.now();
      const result = await model.current.decide(text);
      const elapsedMs = performance.now() - started;
      setState({
        phase: 'decided',
        text: `Decidido em ${elapsedMs.toFixed(0)} ms, sem nenhuma requisição de rede.`,
        result,
        elapsedMs,
        downloadMs,
      });
    } catch (error) {
      const failure = /** @type {Error} */ (error);
      setState({ phase: 'error', text: `${failure.name}: ${failure.message}` });
    } finally {
      busy.current = false;
    }
  }, [record]);

  return { state, progress, reason, resume, announcement, history: history.current, announcements: said.current, run };
}
