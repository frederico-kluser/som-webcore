// The "available" state of availability() (R-06): the model is here, verified and ready. The decision
// itself happens below, in the page's own card; this component owns the "ready" moment and the button
// that decides with the text and the schema the playground shows (R-07).
import { formatBytes } from '../format.js';

/**
 * @param {{ model: any, deciding: boolean, canDecide: boolean, onDecide: () => void }} props
 */
export default function AvailableState({ model, deciding, canDecide, onDecide }) {
  const label = model?.models?.[0]?.label ?? 'Laya multilíngue';
  const id = model?.models?.[0]?.id ?? null;
  const bytes = model?.bytes ? formatBytes(model.bytes) : null;
  return (
    <div className="dl dl--available" data-download-component="available">
      <p className="dl-kicker">
        <span className="dl-check" aria-hidden="true">✓</span>
        O modelo está pronto neste aparelho
      </p>
      <dl className="dl-facts">
        <div><dt>Modelo</dt><dd>{id ? `${label} (${id})` : label}</dd></div>
        {bytes ? <div><dt>Tamanho</dt><dd>{bytes} no armazenamento do navegador</dd></div> : null}
        <div><dt>Integridade</dt><dd>SHA-256 conferido, bloco a bloco</dd></div>
        <div><dt>Rede</dt><dd>nenhuma requisição por decisão</dd></div>
      </dl>
      <div className="dl-actions">
        <button id="decide" type="button" onClick={onDecide} disabled={deciding || !canDecide} aria-busy={deciding}>
          {deciding ? 'Decidindo…' : 'Decidir de novo'}
        </button>
      </div>
      {deciding ? <p className="muted small">Decidindo no aparelho, na GPU…</p> : null}
      {!canDecide && !deciding ? <p className="muted small">Corrija o esquema (e escreva o texto) para decidir.</p> : null}
    </div>
  );
}
