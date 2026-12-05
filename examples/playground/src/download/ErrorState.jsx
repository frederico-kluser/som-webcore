// The page could not prepare the model (a rejected availability() or create()): the error text the
// library gave, what it means for the chosen model and what to do next. It is not one of the four
// states of availability(); it is the page's own failure path, and "Check again" asks the API again.
// The page's status line (a polite live region) announces the error text; this component shows it.
import { errorAdvice } from '../models.js';

/**
 * @param {{ text: string, error: { name: string, message: string } | null, model: any, onRetry: () => void, onChooseModel?: () => void }} props
 */
export default function ErrorState({ text, error, model, onRetry, onChooseModel }) {
  const advice = errorAdvice(error, model);
  return (
    <div className="dl dl--error" data-download-component="error">
      <p className="dl-reason">{advice.title}</p>
      <p className="error">{text}</p>
      <ul className="dl-steps">
        {advice.steps.map((step) => <li key={step}>{step}</li>)}
      </ul>
      <div className="dl-actions">
        <button type="button" id="retry" className="button-secondary" onClick={onRetry}>Check again</button>
        {onChooseModel ? <button type="button" className="button-plain" data-action="choose-model" onClick={onChooseModel}>Choose another model</button> : null}
      </div>
    </div>
  );
}
