// The Decisions API side of the demo: exactly the calls the project publishes. The same code runs on
// Chrome's native `DecisionModel` (the library returns it when the browser has one) and on
// `@som-web/core` over the engine, with the model from the local cache — the page never names a model.
//
// `availability()` is checked on load and `create()` asks for the download on a click, as Chrome
// requires (a transient user activation). R-06 turns the phases below into components with the
// animations of the download; the phases are already the four states of `availability()` plus the
// decisive moment.
import { useCallback, useEffect, useRef, useState } from 'react';

import { configure, DecisionModel } from '@som-web/core';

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

/** The options of `availability()` and `create()`, exactly as the Decisions API defines them. */
export const OPTIONS = Object.freeze({
  expectedInputs: [{ type: 'text', languages: ['pt'] }],
  questions: QUESTIONS,
});

/** The text the demo starts with. */
export const SAMPLE = 'Fui cobrado duas vezes pelo meu pedido e quero o meu dinheiro de volta.';

/**
 * @typedef {'checking' | 'unavailable' | 'downloadable' | 'downloading' | 'available' | 'deciding' | 'decided' | 'error'} Phase
 * @typedef {{ phase: Phase, text: string, result?: Record<string, any>, elapsedMs?: number, downloadMs?: number }}
 *   DecisionState
 */

/** The message of each state of `availability()`. @param {import('@som-web/core').Availability} availability */
function stateOf(availability) {
  if (availability === 'available') return { phase: /** @type {Phase} */ ('available'), text: 'O modelo já está neste aparelho. Escreva o texto e decida.' };
  if (availability === 'downloadable') return { phase: /** @type {Phase} */ ('downloadable'), text: 'O modelo (≈ 644 MB) baixa no primeiro clique, como o Chrome exige.' };
  return { phase: /** @type {Phase} */ ('unavailable'), text: 'Este aparelho não pode rodar o modelo: decida de outro jeito.' };
}

/**
 * The state machine of the demo: check the device, download the model on a click, decide, report the
 * time. `configure()` points the library at the catalog the local server publishes from the cache.
 * @returns {{ state: DecisionState, progress: number, decide: (text: string) => Promise<void> }}
 */
export function useDecisionModel() {
  /** @type {[DecisionState, (state: DecisionState) => void]} */
  const [state, setState] = useState({ phase: 'checking', text: 'Verificando este aparelho…' });
  const [progress, setProgress] = useState(0);
  /** @type {import('react').MutableRefObject<any>} */
  const model = useRef(null);
  const busy = useRef(false);

  useEffect(() => {
    let alive = true;
    configure({ catalog: new URL('/models/catalog.json', location.origin).href });
    DecisionModel.availability(OPTIONS).then(
      (availability) => {
        if (alive) setState(stateOf(availability));
      },
      (error) => {
        if (alive) setState({ phase: 'error', text: `${error.name}: ${error.message}` });
      },
    );
    return () => {
      alive = false;
      model.current?.destroy();
      model.current = null;
    };
  }, []);

  const decide = useCallback(async (text) => {
    if (busy.current) return;
    busy.current = true;
    try {
      let downloadMs;
      if (!model.current) {
        setState({ phase: 'downloading', text: 'Baixando o modelo do cache local…' });
        setProgress(0);
        const startedDownload = performance.now();
        model.current = await DecisionModel.create({
          ...OPTIONS,
          monitor: (monitor) => {
            monitor.addEventListener('downloadprogress', (event) => {
              const loaded = Number(/** @type {any} */ (event).loaded);
              if (Number.isFinite(loaded)) setProgress(Math.min(1, Math.max(0, loaded)));
            });
          },
        });
        downloadMs = performance.now() - startedDownload;
        setProgress(1);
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
  }, []);

  return { state, progress, decide };
}
