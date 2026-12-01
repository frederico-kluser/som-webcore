// The decision of the demo: one card per question, the probability of every option and the time the
// model took. R-07 turns this into the playground's result view (probabilities, confidence, score,
// diagnostic); here it is the honest minimum to see that the model decided.
import { QUESTIONS } from './decision.js';

/** The label of a probability key: boolean questions come as "true"/"false" (as in Chrome). @param {string} label */
function labelOf(label) {
  if (label === 'true') return 'sim';
  if (label === 'false') return 'não';
  return label;
}

/**
 * @param {{ result: Record<string, any>, elapsedMs: number }} props
 */
export default function Result({ result, elapsedMs }) {
  return (
    <>
      <p className="timing" id="timing">{`Decisão em ${elapsedMs.toFixed(0)} ms · ${Object.keys(result).length} pergunta(s) · no aparelho`}</p>
      {QUESTIONS.map((question) => {
        const decision = result[question.id];
        if (!decision) return null;
        return (
          <article className="answer" key={question.id}>
            <h3>{question.prompt}</h3>
            <p className="pick">
              <strong>{labelOf(decision.label)}</strong>
              <span className="muted">{` · confiança ${(decision.confidence * 100).toFixed(0)}%`}</span>
            </p>
            <div className="bars">
              {Object.entries(/** @type {Record<string, number>} */ (decision.probabilities)).map(([label, probability]) => (
                <div className="bar" key={label}>
                  <span>{labelOf(label)}</span>
                  <meter min="0" max="1" value={probability} aria-label={`probabilidade de ${labelOf(label)}`} />
                  <span>{`${(probability * 100).toFixed(0)}%`}</span>
                </div>
              ))}
            </div>
          </article>
        );
      })}
    </>
  );
}
