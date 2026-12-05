// The history of the decisions of the session (R-07): what was decided, by which model, with what
// text, with which questions and how long it took. It lives only in this tab; nothing is stored or
// sent anywhere.
import { formatLabel } from './format.js';

/** @param {any} entry */
function summaryOf(entry) {
  const questions = Array.isArray(entry.questions) ? entry.questions : [];
  return questions
    .filter((question) => entry.result?.[question.id])
    .map((question) => {
      const decision = entry.result[question.id];
      const score = decision.score === undefined ? '' : ` · score ${Number(decision.score).toFixed(2)}`;
      return `${question.id}: ${formatLabel(decision.label)} (${Number(decision.confidence).toFixed(2)})${score}`;
    })
    .join(' · ');
}

/** @param {{ decisions: any[] }} props */
export default function History({ decisions }) {
  if (decisions.length === 0) {
    return <p className="footnote">The decisions of this session appear here, with the model, the message and the time of each one.</p>;
  }
  return (
    <ol className="history" id="history">
      {decisions.map((entry, index) => {
        const model = entry.model?.name ?? entry.model?.id ?? null;
        return (
          <li key={`${entry.at}-${index}`} data-history-index={index} data-model={entry.model?.id ?? ''}>
            <p className="history-meta">
              {[new Date(entry.at).toLocaleString('en'), model, `${Number(entry.elapsedMs).toFixed(0)} ms`, `${(entry.questions ?? []).length} question(s)`].filter(Boolean).join(' · ')}
            </p>
            <p className="history-input">{entry.input}</p>
            <p className="history-answers">{summaryOf(entry)}</p>
          </li>
        );
      })}
    </ol>
  );
}
