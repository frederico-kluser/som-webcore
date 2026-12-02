// The result of a decision in the playground (R-07): one card per question with the probability bars,
// the chosen option, the confidence and — for score questions — the `score` of RFC-0003 (Σ i·pᵢ over
// the 0-based positions). Every number here is the Decisions API's; the page only formats it. The
// diagnostic card says where the engine ran, the model, availability() and the GPU adapter when the
// browser exposes one — nothing is estimated. The diagnostic is a technical panel, so it sits behind
// a "Technical diagnostics" disclosure; the decision line above it carries the user-facing facts.
import { formatBytes, formatLabel, formatMs, formatProbability, formatScore } from './format.js';

/** The GPU line of the diagnostic: whatever the adapter exposed, or the reason there is none. @param {any} gpu */
function gpuLine(gpu) {
  if (!gpu) return 'adapter not exposed to the page';
  const parts = [gpu.vendor, gpu.architecture, gpu.device, gpu.description].filter((part) => part !== null && part !== undefined && part !== '');
  return parts.length > 0 ? parts.join(' · ') : 'adapter present, no details';
}

/** The engine line: where the library said the engine ran, or how the page is running. @param {any} diagnostic */
function engineLine(diagnostic) {
  if (!diagnostic) return '—';
  if (diagnostic.native) return "the browser's native DecisionModel";
  if (diagnostic.where === 'worker') return 'engine worker (off the page)';
  if (diagnostic.where === 'page') return 'the page';
  return '— (the library did not report it)';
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
        {`Decision in ${formatMs(elapsedMs)} · ${questions.length} question(s) · on this device`}
        {Number.isFinite(Number(downloadMs)) && Number(downloadMs) > 0 ? ` · model ready in ${formatMs(downloadMs)}` : ''}
      </p>

      <div id="results">
        {questions.map((question) => {
          const decision = result[question.id];
          if (!decision) return null;
          const probabilities = /** @type {Record<string, number>} */ (decision.probabilities ?? {});
          return (
            <article className="answer" key={question.id} data-answer={question.id} data-type={question.type}>
              <h3>{question.prompt}</h3>
              <p className="pick">
                <strong data-role="label">{formatLabel(decision.label)}</strong>
                <span className="muted">{' · confidence '}<span data-role="confidence">{formatProbability(decision.confidence)}</span></span>
              </p>
              {question.type === 'score' ? (
                <p className="score-line">
                  {'score '}
                  <strong data-role="score">{formatScore(decision.score)}</strong>
                  <span className="muted">{` · Σ i·pᵢ at positions 0–${Math.max(0, Object.keys(probabilities).length - 1)}; the labels are display only (RFC-0003)`}</span>
                </p>
              ) : null}
              <div className="bars">
                {Object.entries(probabilities).map(([label, probability]) => (
                  <div className="bar" key={label} data-option={label}>
                    <span>{formatLabel(label)}</span>
                    <meter
                      min="0"
                      max="1"
                      value={probability}
                      aria-label={`probability of ${formatLabel(label)}: ${formatProbability(probability)}`}
                    />
                    <span data-role="probability">{formatProbability(probability)}</span>
                  </div>
                ))}
              </div>
            </article>
          );
        })}
      </div>

      <details className="advanced">
        <summary>Technical diagnostics</summary>
        <dl className="diagnostic" id="diagnostic">
          <div>
            <dt>availability()</dt>
            <dd data-diag="availability">{diagnostic?.availability ?? '—'}</dd>
          </div>
          <div>
            <dt>Model</dt>
            <dd data-diag="model">
              {model ? `${model.label ?? model.id} (${model.id})` : '—'}
              {tier ? ` · variant ${tier}` : ''}
            </dd>
          </div>
          <div>
            <dt>Engine</dt>
            <dd data-diag="engine">{engineLine(diagnostic)}</dd>
          </div>
          <div>
            <dt>Device band</dt>
            <dd data-diag="band">
              {band?.bytes ? `${formatBytes(band.bytes)} (rule: ${band.rule ?? '—'})` : '—'}
            </dd>
          </div>
          <div>
            <dt>Out of core</dt>
            <dd data-diag="out-of-core">{outOfCore.length > 0 ? `yes (${outOfCore.map(([name, slots]) => `${name}: ${slots} slots`).join(', ')})` : 'no'}</dd>
          </div>
          <div>
            <dt>GPU</dt>
            <dd data-diag="gpu">{gpuLine(diagnostic?.gpu)}</dd>
          </div>
          <div>
            <dt>Weights</dt>
            <dd data-diag="weights">
              {model?.weightsSha256 ? `SHA-256 ${model.weightsSha256.slice(0, 16)}… checked by the browser` : '—'}
            </dd>
          </div>
        </dl>
        <p className="muted small">
          These are the library&apos;s numbers, not an estimate of the page: where the engine ran, the
          device band it chose, and the GPU adapter the browser exposed.
        </p>
      </details>
    </>
  );
}
