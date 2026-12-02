// The result of a decision in the playground (R-07): one card per question with the probability bars,
// the chosen option, the confidence and — for score questions — the `score` of RFC-0003 (Σ i·pᵢ over
// the 0-based positions). Every number here is the Decisions API's; the page only formats it. The
// diagnostic card says where the engine ran, the model, availability() and the GPU adapter when the
// browser exposes one — nothing is estimated.
import { formatBytes, formatMs, formatProbability, formatScore } from './format.js';

/** The label as the page writes it (the API's boolean labels are "true"/"false", as in Chrome). @param {string} label */
function labelOf(label) {
  if (label === 'true') return 'sim';
  if (label === 'false') return 'não';
  return label;
}

/** The GPU line of the diagnostic: whatever the adapter exposed, or the reason there is none. @param {any} gpu */
function gpuLine(gpu) {
  if (!gpu) return 'adaptador não exposto à página';
  const parts = [gpu.vendor, gpu.architecture, gpu.device, gpu.description].filter((part) => part !== null && part !== undefined && part !== '');
  return parts.length > 0 ? parts.join(' · ') : 'adaptador presente, sem detalhes';
}

/** The engine line: where the library said the engine ran, or how the page is running. @param {any} diagnostic */
function engineLine(diagnostic) {
  if (!diagnostic) return '—';
  if (diagnostic.native) return 'DecisionModel nativo do navegador';
  if (diagnostic.where === 'worker') return 'worker do motor (fora da página)';
  if (diagnostic.where === 'page') return 'página';
  return '— (a biblioteca não informou)';
}

/**
 * @param {{
 *   result: Record<string, any>,
 *   elapsedMs: number,
 *   downloadMs?: number,
 *   questions: any[],
 *   diagnostic: any,
 *   session: any,
 * }} props
 */
export default function Result({ result, elapsedMs, downloadMs, questions, diagnostic, session }) {
  const model = session?.model?.models?.[0] ?? null;
  const tier = diagnostic?.tier ?? model?.tier ?? null;
  const band = diagnostic?.band ?? null;
  const outOfCore = band?.outOfCore && typeof band.outOfCore === 'object' ? Object.entries(band.outOfCore) : [];
  return (
    <>
      <p className="timing" id="timing">
        {`Decisão em ${formatMs(elapsedMs)} · ${questions.length} pergunta(s) · no aparelho`}
        {Number.isFinite(Number(downloadMs)) && Number(downloadMs) > 0 ? ` · modelo pronto em ${formatMs(downloadMs)}` : ''}
      </p>

      <dl className="diagnostic" id="diagnostic">
        <div>
          <dt>availability()</dt>
          <dd data-diag="availability">{diagnostic?.availability ?? '—'}</dd>
        </div>
        <div>
          <dt>Modelo</dt>
          <dd data-diag="model">
            {model ? `${model.label ?? model.id} (${model.id})` : '—'}
            {tier ? ` · variante ${tier}` : ''}
          </dd>
        </div>
        <div>
          <dt>Motor</dt>
          <dd data-diag="engine">{engineLine(diagnostic)}</dd>
        </div>
        <div>
          <dt>Faixa do aparelho</dt>
          <dd data-diag="band">
            {band?.bytes ? `${formatBytes(band.bytes)} (regra: ${band.rule ?? '—'})` : '—'}
          </dd>
        </div>
        <div>
          <dt>Fora do núcleo</dt>
          <dd data-diag="out-of-core">{outOfCore.length > 0 ? `sim (${outOfCore.map(([name, slots]) => `${name}: ${slots} slots`).join(', ')})` : 'não'}</dd>
        </div>
        <div>
          <dt>GPU</dt>
          <dd data-diag="gpu">{gpuLine(diagnostic?.gpu)}</dd>
        </div>
        <div>
          <dt>Pesos</dt>
          <dd data-diag="weights">
            {model?.weightsSha256 ? `SHA-256 ${model.weightsSha256.slice(0, 16)}… conferido pelo navegador` : '—'}
          </dd>
        </div>
      </dl>

      <div id="results">
        {questions.map((question) => {
          const decision = result[question.id];
          if (!decision) return null;
          const probabilities = /** @type {Record<string, number>} */ (decision.probabilities ?? {});
          return (
            <article className="answer" key={question.id} data-answer={question.id} data-type={question.type}>
              <h3>{question.prompt}</h3>
              <p className="pick">
                <strong data-role="label">{labelOf(String(decision.label))}</strong>
                <span className="muted">{' · confiança '}<span data-role="confidence">{formatProbability(decision.confidence)}</span></span>
              </p>
              {question.type === 'score' ? (
                <p className="score-line">
                  {'score '}
                  <strong data-role="score">{formatScore(decision.score)}</strong>
                  <span className="muted">{` · Σ i·pᵢ nas posições 0–${Math.max(0, Object.keys(probabilities).length - 1)}; os rótulos são só exibição (RFC-0003)`}</span>
                </p>
              ) : null}
              <div className="bars">
                {Object.entries(probabilities).map(([label, probability]) => (
                  <div className="bar" key={label} data-option={label}>
                    <span>{labelOf(label)}</span>
                    <meter
                      min="0"
                      max="1"
                      value={probability}
                      aria-label={`probabilidade de ${labelOf(label)}: ${formatProbability(probability)}`}
                    />
                    <span data-role="probability">{formatProbability(probability)}</span>
                  </div>
                ))}
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}
