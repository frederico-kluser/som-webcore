// The Decisions API side of the demo (R-05, extended by R-06 and R-07): exactly the calls the project
// publishes. The same code runs on Chrome's native `DecisionModel` (the library returns it when the
// browser has one) and on `@som-web/core` over the engine, with the model from the local cache — the
// page never names a model.
//
// `availability()` is checked on load and `create()` asks for the download on a click, as Chrome
// requires (a transient user activation). The four states of `availability()` are turned into the
// components of `download/`, each with its own animation (R-06). The download's numbers are the
// RFC-0006 ones of R-04: `downloadProgress()` on load and `watchDownloadProgress()` while the download
// runs — percentage, bytes, rate and remaining time, never an estimate invented by the page.
//
// R-07 makes the schema a parameter: `run(text, { expectedInputs, questions }, session)` creates a
// session for the schema the editor shows (recreating it when the schema changed) and decides. The
// result carries the schema used and, outside the Decisions API, the library's diagnostics — where
// the engine ran, the device band and the out-of-core tiers (`defaultBackend.diagnostics()`), never a
// number the page made up.
//
// The interface of the demo is in English: every message this module puts on screen is English too.
import { useCallback, useEffect, useRef, useState } from 'react';

import { configure, DecisionModel, defaultBackend, downloadProgress, getNativeDecisionModel, observeDownload, watchDownloadProgress } from '@som-web/core';

import { gpuInfo } from './api.js';
import { formatMs, shouldAnnounce } from './format.js';

/** Where the page remembers that a download was running when it went away (sessionStorage, same tab). */
const DOWNLOAD_MARKER = 'som-webcore:downloading';

/** The interval of `watchDownloadProgress()`; the RFC-0006 minimum is 100 ms. */
const WATCH_INTERVAL_MS = 150;

/** The expected inputs of the demo when the caller does not pass the document's: pt-BR text. */
const DEFAULT_INPUTS = [{ type: 'text', languages: ['pt'] }];

/**
 * @typedef {'checking' | 'unavailable' | 'downloadable' | 'downloading' | 'available' | 'deciding' | 'decided' | 'error'} Phase
 * @typedef {{ phase: Phase, text: string, result?: Record<string, any>, elapsedMs?: number, downloadMs?: number, input?: string, questions?: any[] }} DecisionState
 * @typedef {{ state: 'none' | 'downloading' | 'complete' | 'error', fraction: number, bytes: { loaded: number, total: number } | null, model: string | null, bytesPerSecond?: number, remainingMs?: number, error?: string }} DownloadSnapshot
 * @typedef {{ id: string, title: string, what: string, steps: string[] }} UnavailableReason
 * @typedef {{ native: boolean, availability: string, where: string | null, tier: string | null, band: { bytes: number | null, rule: string | null, outOfCore: Record<string, number> } | null, gpu: any, questions: number, model: any }} Diagnostic
 */

/** The line of each state of `availability()` (the four states, plus the moment of the decision). @param {string} availability */
function stateOf(availability) {
  if (availability === 'available') return { phase: /** @type {Phase} */ ('available'), text: 'The model is already on this device. Write the message and decide.' };
  if (availability === 'downloadable') return { phase: /** @type {Phase} */ ('downloadable'), text: 'The model downloads on the first click, as Chrome requires.' };
  return { phase: /** @type {Phase} */ ('unavailable'), text: 'This device cannot run the model: the demo does not decide here.' };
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
      id: 'context',
      title: 'The page is not in a secure context',
      what: 'WebGPU (and the model download) only work in a secure context: http://localhost or https://.',
      steps: ['Open the demo at http://localhost:5173/ on this computer, or at the HTTPS address of the QR code on the phone.'],
    };
  }
  if (typeof navigator.gpu === 'undefined') {
    return {
      id: 'webgpu',
      title: 'This browser has no WebGPU',
      what: 'Laya runs on the GPU through WebGPU; without it, the Decisions API cannot decide on this device.',
      steps: [
        'Use a recent Chrome or Edge on the computer or on Android, or Safari 26 on the iPhone.',
        'Check chrome://gpu to see whether WebGPU is available on this device.',
      ],
    };
  }
  if (!gpu) {
    return {
      id: 'adapter',
      title: 'No WebGPU adapter on this device',
      what: 'The browser has WebGPU, but did not hand an adapter to the page — a driver may be missing, or the GPU may be reserved by another tab.',
      steps: [
        'Close the tabs that use the GPU and reload the page.',
        'Update the GPU driver, or try another browser/device with WebGPU.',
      ],
    };
  }
  return {
    id: 'model',
    title: 'The Decisions API does not offer the model on this device',
    what: 'The library answered "unavailable" for the demo questions and languages, with WebGPU available.',
    steps: [
      'Check that the demo server started with the model from the local cache (npm run playground) and reload the page.',
      'If the local cache is incomplete, run python3 tools/fetch_model.py (once) and reload.',
    ],
  };
}

/**
 * The state machine of the demo: check the device, download the model on a click (reporting the
 * RFC-0006 progress), create a session for the schema, decide, report the time and the diagnostics.
 * `configure()` points the library at the catalog the local server publishes from the cache.
 * @param {{ expectedInputs?: any[], questions?: any[] }} [initialOptions] what the page opens with
 */
export function useDecisionModel(initialOptions = {}) {
  /** @type {ReturnType<typeof useRef>} */
  const opened = useRef({
    expectedInputs: initialOptions.expectedInputs ?? DEFAULT_INPUTS,
    questions: initialOptions.questions ?? [],
  });
  /** @type {[DecisionState, (state: DecisionState) => void]} */
  const [state, setState] = useState({ phase: 'checking', text: 'Checking this device…' });
  /** @type {[DownloadSnapshot | null, (snapshot: DownloadSnapshot | null) => void]} */
  const [progress, setProgress] = useState(null);
  /** @type {[UnavailableReason | null, (reason: UnavailableReason | null) => void]} */
  const [reason, setReason] = useState(null);
  const [resume, setResume] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  /** @type {[any[], (decisions: any[]) => void]} */
  const [decisions, setDecisions] = useState([]);
  /** @type {[Diagnostic | null, (diagnostic: Diagnostic | null) => void]} */
  const [diagnostic, setDiagnostic] = useState(null);

  /** @type {ReturnType<typeof useRef<any>>} */
  const model = useRef(null);
  /** The schema of the current session (a JSON signature): a changed schema needs a new session. */
  const modelKey = useRef('');
  const busy = useRef(false);
  /** The availability the page last saw: "available" means create() only loads the model, no download. */
  const availability = useRef('checking');
  /** Every snapshot of the download, for the automated test (bench/results/) and for the render. */
  /** @type {ReturnType<typeof useRef<Array<DownloadSnapshot & { at: string }>>>} */
  const history = useRef([]);
  /** Every text that went to the aria-live region, for the automated test (it must not flood). */
  /** @type {ReturnType<typeof useRef<string[]>>} */
  const said = useRef([]);
  /** @type {ReturnType<typeof useRef<DownloadSnapshot | null>>} */
  const lastSnapshot = useRef(null);
  /** The decisions of this session, below the React state: the test reads it without a render race. */
  /** @type {ReturnType<typeof useRef<any[]>>} */
  const decisionsRef = useRef([]);
  /** The GPU adapter of the page, asked once. */
  /** @type {ReturnType<typeof useRef<any>>} */
  const gpu = useRef(undefined);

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
    const options = opened.current;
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
        const availabilityState = await DecisionModel.availability(options);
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
          const adapter = await gpuInfo().catch(() => null);
          if (alive) setReason(reasonOf(adapter));
        } else if (availabilityState === 'downloadable' && interrupted) {
          setResume(true);
        }
        // RFC-0006 §2.1: the snapshot when the page opens — it never downloads and never asks for a gesture.
        const snapshot = await downloadProgress(options).catch(() => null);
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
    const options = opened.current;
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
      }, { ...options, intervalMs: WATCH_INTERVAL_MS });
    };
    arm();
    return () => {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      stop();
    };
  }, [state.phase, record]);

  /**
   * The diagnostics of a decision, outside the Decisions API: where the engine ran, the tier, the
   * device band and the out-of-core tiers, from the library's own backend; the GPU adapter from the
   * page. On a page with the native DecisionModel there is no library backend to ask, and the page
   * says so instead of inventing values.
   * @param {{ expectedInputs: any[], questions: any[] }} options
   * @param {any} session
   * @returns {Promise<Diagnostic>}
   */
  const readDiagnostic = useCallback(async (options, session) => {
    const native = getNativeDecisionModel() !== undefined;
    if (gpu.current === undefined) gpu.current = await gpuInfo().catch(() => null);
    const engine = native ? null : await defaultBackend.diagnostics().catch(() => null);
    const entry = session?.model?.models?.[0] ?? null;
    return {
      native,
      availability: availability.current,
      where: engine?.where ?? null,
      tier: engine?.tier ?? null,
      band: engine?.band ? {
        bytes: Number.isFinite(Number(engine.band.bytes)) ? Number(engine.band.bytes) : null,
        rule: typeof engine.band.rule === 'string' ? engine.band.rule : null,
        outOfCore: engine.band.outOfCore && typeof engine.band.outOfCore === 'object' ? { ...engine.band.outOfCore } : {},
      } : null,
      gpu: gpu.current,
      questions: options.questions.length,
      model: entry ? { id: entry.id, label: entry.label ?? null, tier: entry.tier ?? null, bytes: entry.bytes ?? null, weightsSha256: entry.weightsSha256 ?? null } : null,
    };
  }, []);

  /**
   * Creates the session of a schema (or reuses the one that is already open) and decides the text.
   * A click of the visitor is the gesture the download requires; the page passes the schema the
   * editor shows, its expected inputs and the server's session (for the diagnostic).
   * @param {string} text
   * @param {{ expectedInputs?: any[], questions?: any[] }} [options]
   * @param {any} [session]
   * @returns {Promise<any>} the decision entry, or null when the call failed (the state has the error)
   */
  const run = useCallback(async (text, options = {}, session = null) => {
    if (busy.current) return null;
    busy.current = true;
    const expectedInputs = options.expectedInputs ?? DEFAULT_INPUTS;
    const questions = options.questions ?? [];
    const input = String(text ?? '');
    try {
      const key = JSON.stringify({ expectedInputs, questions });
      let downloadMs;
      if (!model.current || modelKey.current !== key) {
        const needsDownload = availability.current !== 'available';
        if (needsDownload) {
          try {
            sessionStorage.setItem(DOWNLOAD_MARKER, '1');
          } catch {
            /* no sessionStorage */
          }
          setState({ phase: 'downloading', text: 'Downloading the model from the local cache…' });
        } else {
          setState({ phase: 'available', text: 'Preparing the model on this device…' });
        }
        const startedDownload = performance.now();
        // On a page with the browser's own DecisionModel, the monitor feeds the RFC-0006 exports
        // (observeDownload); on the library's path the engine backend feeds them by itself.
        const native = getNativeDecisionModel() !== undefined;
        const next = await DecisionModel.create({
          expectedInputs,
          questions,
          ...(native ? { monitor: observeDownload } : {}),
        });
        // The new session is attached before the old one leaves: the shared model stays in the GPU
        // between two schemas (the host unloads when the last session of the tier leaves).
        const previous = model.current;
        model.current = next;
        modelKey.current = key;
        if (previous) previous.destroy();
        downloadMs = performance.now() - startedDownload;
        if (needsDownload) {
          // The final snapshot of the download: "complete", with the bytes of the whole model.
          const final = await downloadProgress(opened.current).catch(() => null);
          if (final) record(/** @type {DownloadSnapshot} */ (final));
        }
        try {
          sessionStorage.removeItem(DOWNLOAD_MARKER);
        } catch {
          /* no sessionStorage */
        }
        availability.current = 'available';
        if (needsDownload) setState({ phase: 'available', text: 'The model is on this device. You can decide.' });
      }

      setState({ phase: 'deciding', text: 'Deciding on the device…' });
      const started = performance.now();
      const result = await model.current.decide(input);
      const elapsedMs = performance.now() - started;
      const info = await readDiagnostic({ expectedInputs, questions }, session).catch(() => null);
      /** @type {any} */
      const entry = { at: new Date().toISOString(), input, questions, result, elapsedMs, downloadMs, diagnostic: info };
      decisionsRef.current.push(entry);
      setDecisions([...decisionsRef.current]);
      setDiagnostic(info);
      setState({
        phase: 'decided',
        text: `Decided in ${formatMs(elapsedMs)}, with no network request.`,
        result,
        elapsedMs,
        downloadMs,
        input,
        questions,
      });
      return entry;
    } catch (error) {
      const failure = /** @type {Error} */ (error);
      setState({ phase: 'error', text: `${failure.name}: ${failure.message}` });
      return null;
    } finally {
      busy.current = false;
    }
  }, [readDiagnostic, record]);

  /** The decisions of an imported document, back into the session history. @param {any[]} entries */
  const restoreDecisions = useCallback((entries) => {
    decisionsRef.current = Array.isArray(entries) ? entries.slice() : [];
    setDecisions([...decisionsRef.current]);
  }, []);

  return {
    state,
    progress,
    reason,
    resume,
    announcement,
    history: history.current,
    announcements: said.current,
    decisions,
    diagnostic,
    run,
    restoreDecisions,
  };
}
