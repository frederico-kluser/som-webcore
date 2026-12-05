// The "downloadable" state of availability() (R-06): the model is not here yet, and Chrome's
// Decisions API only starts the download on a transient user activation — so the component owns the
// button that is that gesture; the status line above it already says the size of the download. The
// animation is a quiet nudge on the arrow.
/**
 * @param {{ resume: boolean, onStart: () => void }} props
 */
export default function DownloadableState({ resume, onStart }) {
  return (
    <div className="dl dl--downloadable" data-download-component="downloadable">
      {resume ? (
        <p className="dl-resume" data-resume-hint="true">
          The previous download did not finish. What is already stored stays stored: the next click resumes
          where it stopped, without downloading it again.
        </p>
      ) : null}
      <div className="dl-actions">
        <button id="download" type="button" className="button-primary" onClick={onStart}>
          <span>Download and decide</span>
          <span className="dl-arrow" aria-hidden="true">↓</span>
        </button>
      </div>
      <p className="footnote">Chrome starts a model download only on a click or a key press: this button is it.</p>
    </div>
  );
}
