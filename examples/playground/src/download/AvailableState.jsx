// The "available" state of availability() (R-06): the model is here, verified and ready. This
// component owns the "ready" moment (it enters with its animation, and the status line above turns
// green) and the button that decides with the message and the schema the playground shows (R-07); the
// answers appear right under the message.
/**
 * @param {{ deciding: boolean, canDecide: boolean, onDecide: () => void }} props
 */
export default function AvailableState({ deciding, canDecide, onDecide }) {
  return (
    <div className="dl dl--available" data-download-component="available">
      <div className="dl-actions">
        <button id="decide" type="button" className="button-primary" onClick={onDecide} disabled={deciding || !canDecide} aria-busy={deciding}>
          {deciding ? 'Deciding…' : 'Decide'}
        </button>
      </div>
      {!canDecide && !deciding ? <p className="footnote">Write a message and fix the questions to decide.</p> : null}
    </div>
  );
}
