// The history of the decisions of the session (R-07): what was decided, with what text, with which
// questions and how long it took. It lives only in this tab; nothing is stored or sent anywhere.

/** @param {any} entry */
function summaryOf(entry) {
  const questions = Array.isArray(entry.questions) ? entry.questions : [];
  return questions
    .filter((question) => entry.result?.[question.id])
    .map((question) => {
      const decision = entry.result[question.id];
      const score = decision.score === undefined ? '' : ` · score ${Number(decision.score).toFixed(2)}`;
      return `${question.id}: ${decision.label} (${Number(decision.confidence).toFixed(2)})${score}`;
    })
    .join(' · ');
}

/** @param {{ decisions: any[] }} props */
export default function History({ decisions }) {
  if (decisions.length === 0) {
    return <p className="muted small">As decisões desta sessão aparecem aqui, com o texto e o tempo de cada uma.</p>;
  }
  return (
    <ol className="history" id="history">
      {decisions.map((entry, index) => (
        <li key={`${entry.at}-${index}`} data-history-index={index}>
          <p className="muted small">
            {`${new Date(entry.at).toLocaleString('pt-BR')} · ${Number(entry.elapsedMs).toFixed(0)} ms · ${(entry.questions ?? []).length} pergunta(s)`}
          </p>
          <p className="history-input">{entry.input}</p>
          <p className="history-answers">{summaryOf(entry)}</p>
        </li>
      ))}
    </ol>
  );
}
