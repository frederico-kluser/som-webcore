// The "available" state of availability() (R-06): the model is here, verified and ready. The decision
// itself happens below, in the page's own card; this component owns the "ready" moment and the button
// that decides with the text and the schema the playground shows (R-07).
import { formatBytes } from '../format.js';

/**
 * @param {{ model: any, deciding: boolean, canDecide: boolean, onDecide: () => void }} props
 */
export default function AvailableState({ model, deciding, canDecide, onDecide }) {
  const label = model?.models?.[0]?.label ?? 'Laya multilingual';
  const id = model?.models?.[0]?.id ?? null;
  const bytes = model?.bytes ? formatBytes(model.bytes) : null;
  return (
    <div className="dl dl--available" data-download-component="available">
      <p className="dl-kicker">
        <span className="dl-check" aria-hidden="true">✓</span>
        The model is ready on this device
      </p>
      <dl className="dl-facts">
        <div><dt>Model</dt><dd>{id ? `${label} (${id})` : label}</dd></div>
        {bytes ? <div><dt>Size</dt><dd>{bytes} in the browser storage</dd></div> : null}
        <div><dt>Integrity</dt><dd>SHA-256 verified, block by block</dd></div>
        <div><dt>Network</dt><dd>no request per decision</dd></div>
      </dl>
      <div className="dl-actions">
        <button id="decide" type="button" className="primary" onClick={onDecide} disabled={deciding || !canDecide} aria-busy={deciding}>
          {deciding ? 'Deciding…' : 'Decide again'}
        </button>
      </div>
      {deciding ? <p className="muted small" role="status">Deciding on the device, on the GPU…</p> : null}
      {!canDecide && !deciding ? <p className="muted small">Fix the schema (and write the text) to decide.</p> : null}
    </div>
  );
}
