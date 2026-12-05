// The result of a decision in the playground (R-07): one card per question with the probability bars,
// the chosen option, the confidence and — for score questions — the `score` of RFC-0003 (Σ i·pᵢ over
// the 0-based positions). Every number here is the Decisions API's; the page only formats it. The
// model that decided is named, with the notice its licence asks for (GLiDE: "Built with Fastino
// GLiDE"). The diagnostic says where the engine ran, the model, availability() and the GPU adapter
// when the browser exposes one — nothing is estimated — behind a "Technical diagnostics" disclosure.
import { formatBytes, formatLabel, formatMs, formatProbability, formatScore } from './format.js';

/** The GPU line of the diagnostic: whatever the adapter exposed, or the reason there is none. @param {any} gpu */
function gpuLine(gpu) {
  if (!gpu) return 'adapter not exposed to the page';
  const parts = [gpu.vendor, gpu.architecture, gpu.device, gpu.description].filter((part) => part !== null && part !== undefined && part !== '');
  return parts.length > 0 ? parts.join(' · ') : 'adapter present, no details';
}

/** The engine line: where the library said the engine ran. @param {any} diagnostic */
function engineLine(diagnostic) {
  if (!diagnostic) return '—';
  if (diagnostic.where === 'worker') return 'engine worker (off the page)';
  if (diagnostic.where === 'page') return 'the page';
  return '— (the library did not report it)';
}

/**
 * @param {{ decision: { result: Record<string, any>, elapsedMs: number, downloadMs?: number, questions: any[], diagnostic?: any, model?: any } }} props
 */
export default function Result({ decision }) {
  const { result, elapsedMs, downloadMs, diagnostic = null } = decision;
  const questions = Array.isArray(decision.questions) ? decision.questions : [];
  const model = diagnostic?.model ?? decision.model ?? null;
  const modelName = model?.label ?? model?.name ?? model?.id ?? null;
  const attribution = decision.model?.attribution ?? model?.attribution ?? null;
  const tier = diagnostic?.tier ?? model?.tier ?? null;
  const band = diagnostic?.band ?? null;
  const outOfCore = band?.outOfCore && typeof band.outOfCore === 'object' ? Object.entries(band.outOfCore) : [];
  return (
    <>
      <p className="timing" id="timing">
        {`Decision in ${formatMs(elapsedMs)} · ${questions.length} question(s) · on this device`}
        {modelName ? ` · ${modelName}` : ''}
        {Number.isFinite(Number(downloadMs)) && Number(downloadMs) > 0 ? ` · model ready in ${formatMs(downloadMs)}` : ''}
      </p>

      <div id="results" className="answers">
        {questions.map((question) => {
          const answer = result?.[question.id];
          if (!answer) return null;
          const probabilities = /** @type {Record<string, number>} */ (answer.probabilities ?? {});
          return (
            <article className="answer" key={question.id} data-answer={question.id} data-type={question.type}>
              <h3 className="answer-prompt">{question.prompt}</h3>
              <p className="pick">
                <strong data-role="label">{formatLabel(answer.label)}</strong>
                <span className="pick-confidence">{'confidence '}<span data-role="confidence">{formatProbability(answer.confidence)}</span></span>
              </p>
              {question.type === 'score' ? (
                <p className="score-line">
                  {'score '}
                  <strong data-role="score">{formatScore(answer.score)}</strong>
                  <span className="muted">{` · Σ i·pᵢ over positions 0–${Math.max(0, Object.keys(probabilities).length - 1)}; the labels are display only (RFC-0003)`}</span>
                </p>
              ) : null}
              <div className="bars">
                {Object.entries(probabilities).map(([label, probability]) => {
                  const value = Math.min(1, Math.max(0, Number(probability) || 0));
                  return (
                    <div className={label === answer.label ? 'bar bar--chosen' : 'bar'} key={label} data-option={label}>
                      <span className="bar-label">{formatLabel(label)}</span>
                      <span
                        className="bar-track"
                        role="meter"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(value * 1000) / 10}
                        aria-valuetext={formatProbability(value)}
                        aria-label={`probability of ${formatLabel(label)}`}
                      >
                        <span className="bar-fill" style={{ '--value': String(value) }} />
                      </span>
                      <span className="bar-value" data-role="probability">{formatProbability(probability)}</span>
                    </div>
                  );
                })}
              </div>
            </article>
          );
        })}
      </div>

      {attribution ? <p className="attribution" id="attribution" data-model={model?.id ?? ''}>{attribution}</p> : null}

      <details className="disclosure">
        <summary>Technical diagnostics</summary>
        <dl className="diagnostic" id="diagnostic">
          <div>
            <dt>availability()</dt>
            <dd data-diag="availability">{diagnostic?.availability ?? '—'}</dd>
          </div>
          <div>
            <dt>Model</dt>
            <dd data-diag="model">
              {model ? `${modelName ?? model.id} (${model.id})` : '—'}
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
              {model?.memoryBudgetBytes ? ' · raised by "Run anyway"' : ''}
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
        <p className="footnote">
          These are the library&apos;s numbers, not an estimate of the page: where the engine ran, the
          device band it chose, and the GPU adapter the browser exposed.
        </p>
        <dl className="glossary">
          <div><dt>availability()</dt><dd>the Decisions API&apos;s answer for this model and these questions on this device.</dd></div>
          <div><dt>Variant</dt><dd>the build of the model the library loaded (its weights format).</dd></div>
          <div><dt>Device band</dt><dd>the GPU memory the library allows itself on this device, and the rule that set it.</dd></div>
          <div><dt>Out of core</dt><dd>part of the model (the embedding table) read from storage in slots instead of living on the GPU.</dd></div>
        </dl>
      </details>
    </>
  );
}
