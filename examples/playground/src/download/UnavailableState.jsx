// The "unavailable" state of availability() (R-06): why this device cannot run the chosen model, and
// what to do about it. The reason comes from decision.js, which derives it from what the page can see —
// the secure context, WebGPU and its adapter, the languages of the questions, the OPFS, the memory
// band — never from a guess. When the user can act (English questions for an English-only model, a
// model over the memory budget), the one button that does it is here, with its risk spelled out;
// without WebGPU there is nothing to press. When another model could run (the language, the OPFS, the
// memory), "Choose another model" opens the model list right here.
/** The reasons another model can fix; without WebGPU, an adapter or a secure context, none runs. */
const OTHER_MODEL_HELPS = new Set(['language', 'opfs', 'demoted', 'memory', 'model']);

/**
 * @param {{
 *   reason: { id: string, title: string, what: string, steps: string[], action?: { id: string, label: string, warning?: string } } | null,
 *   actionLabels?: Record<string, string>,
 *   onAction: (id: string) => void,
 *   onChooseModel?: () => void,
 * }} props
 */
export default function UnavailableState({ reason, actionLabels = {}, onAction, onChooseModel }) {
  const action = reason?.action ?? null;
  const caution = action?.id === 'run-anyway' || action?.id === 'allow-again';
  const choose = onChooseModel && reason && OTHER_MODEL_HELPS.has(reason.id)
    ? <button type="button" className="button-plain" data-action="choose-model" onClick={onChooseModel}>Choose another model</button>
    : null;
  return (
    <div className="dl dl--unavailable" data-download-component="unavailable" data-reason={reason?.id ?? 'unknown'}>
      <p className="dl-reason" id="unavailable-reason">{reason ? reason.title : 'This device cannot run the model.'}</p>
      <p className="dl-what">{reason ? reason.what : 'The Decisions API answered "unavailable" for this model and the languages of the questions.'}</p>
      <ul className="dl-steps">
        {(reason ? reason.steps : ['Open the demo in another browser or device with WebGPU.']).map((step) => <li key={step}>{step}</li>)}
      </ul>
      {action ? (
        <div className={caution ? 'dl-action dl-action--caution' : 'dl-action'}>
          {action.warning ? <p className="dl-warning" id="action-warning">{action.warning}</p> : null}
          <div className="row">
            <button
              type="button"
              id={`action-${action.id}`}
              data-action-id={action.id}
              className={caution ? 'button-caution' : 'button-secondary'}
              aria-describedby={action.warning ? 'action-warning' : undefined}
              onClick={() => onAction(action.id)}
            >
              {actionLabels[action.id] ?? action.label}
            </button>
            {choose}
          </div>
        </div>
      ) : choose ? <div className="dl-action"><div className="row">{choose}</div></div> : null}
    </div>
  );
}
