// One component per state of availability() (R-06). Each component renders its own root with
// data-download-component, its own text and its own CSS animation; this file only chooses among them.
// The states "deciding" and "decided" are the available model at work, so they show AvailableState.
// The model is the one the user picked (decision.js); the state line above the component (#status)
// already names it, so the components keep to the action and the numbers.
import AvailableState from './AvailableState.jsx';
import CheckingState from './CheckingState.jsx';
import DownloadableState from './DownloadableState.jsx';
import DownloadingState from './DownloadingState.jsx';
import ErrorState from './ErrorState.jsx';
import UnavailableState from './UnavailableState.jsx';

/**
 * @param {{
 *   onChooseModel?: () => void,
 *   phase: string,
 *   state: { text: string, error?: { name: string, message: string } },
 *   reason: { id: string, title: string, what: string, steps: string[], action?: { id: string, label: string, warning?: string } } | null,
 *   progress: any,
 *   resume: boolean,
 *   model: any,
 *   canDecide: boolean,
 *   actionLabels?: Record<string, string>,
 *   onStart: () => void,
 *   onAction: (id: string) => void,
 *   onRetry: () => void,
 * }} props
 */
export default function DownloadStatus({ phase, state, reason, progress, resume, model, canDecide, actionLabels = {}, onStart, onAction, onRetry, onChooseModel }) {
  if (phase === 'checking') return <CheckingState />;
  if (phase === 'unavailable') return <UnavailableState reason={reason} actionLabels={actionLabels} onAction={onAction} onChooseModel={onChooseModel} />;
  if (phase === 'downloadable') return <DownloadableState resume={resume} onStart={onStart} />;
  if (phase === 'downloading') return <DownloadingState progress={progress} />;
  if (phase === 'available' || phase === 'deciding' || phase === 'decided') {
    return <AvailableState deciding={phase === 'deciding'} canDecide={canDecide} onDecide={onStart} />;
  }
  return <ErrorState text={state.text || 'Unknown error.'} error={state.error ?? null} model={model} onRetry={onRetry} onChooseModel={onChooseModel} />;
}
