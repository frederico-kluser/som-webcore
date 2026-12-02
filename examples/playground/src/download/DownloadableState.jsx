// The "downloadable" state of availability() (R-06): the model is not here yet, and Chrome's
// Decisions API only starts the download on a transient user activation — so the component explains
// the gesture and owns the button that is that gesture. The animation is a quiet nudge on the arrow.
import { formatBytes } from '../format.js';

/**
 * @param {{ model: any, resume: boolean, onStart: () => void }} props
 */
export default function DownloadableState({ model, resume, onStart }) {
  const bytes = model?.bytes ? formatBytes(model.bytes) : null;
  const label = model?.models?.[0]?.label ?? 'Laya multilingual';
  return (
    <div className="dl dl--downloadable" data-download-component="downloadable">
      <p className="dl-kicker">
        <span className="dl-dot" aria-hidden="true" />
        The model is not on this device yet
      </p>
      <p>
        <strong>{label}</strong> downloads once{bytes ? ` (${bytes})` : ''} from the local server and stays
        stored in the browser. After that, no network request per decision.
      </p>
      {resume ? (
        <p className="dl-resume" data-resume-hint="true">
          The previous download did not finish. What was already stored stays stored: the next click
          resumes where it stopped, without downloading it again.
        </p>
      ) : null}
      <div className="dl-actions">
        <button id="download" type="button" className="primary" onClick={onStart}>
          <span>Download the model and decide</span>
          <span className="dl-arrow" aria-hidden="true">↓</span>
        </button>
      </div>
      <p className="muted small">
        Chrome requires a user gesture to start the download: this button is that gesture. You can reach
        it with the keyboard (Tab) and activate it with Enter or Space.
      </p>
    </div>
  );
}
