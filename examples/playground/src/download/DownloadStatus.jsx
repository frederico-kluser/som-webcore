// One component per state of availability() (R-06). Each component renders its own root with
// data-download-component, its own text and its own CSS animation; this file only chooses among them.
// The states "deciding" and "decided" are the available model at work, so they show AvailableState.
import AvailableState from './AvailableState.jsx';
import CheckingState from './CheckingState.jsx';
import DownloadableState from './DownloadableState.jsx';
import DownloadingState from './DownloadingState.jsx';
import ErrorState from './ErrorState.jsx';
import UnavailableState from './UnavailableState.jsx';

/**
 * @param {{
 *   phase: string,
 *   state: { text: string },
 *   reason: { title: string, what: string, steps: string[] } | null,
 *   progress: any,
 *   resume: boolean,
 *   session: any,
 *   canDecide: boolean,
 *   onStart: () => void,
 * }} props
 */
export default function DownloadStatus({ phase, state, reason, progress, resume, session, canDecide, onStart }) {
  const model = session?.model ?? null;
  if (phase === 'checking') return <CheckingState />;
  if (phase === 'unavailable') return <UnavailableState reason={reason} />;
  if (phase === 'downloadable') return <DownloadableState model={model} resume={resume} onStart={onStart} />;
  if (phase === 'downloading') return <DownloadingState progress={progress} />;
  if (phase === 'available' || phase === 'deciding' || phase === 'decided') {
    return <AvailableState model={model} deciding={phase === 'deciding'} canDecide={canDecide} onDecide={onStart} />;
  }
  return <ErrorState text={state.text || 'Erro desconhecido.'} />;
}
