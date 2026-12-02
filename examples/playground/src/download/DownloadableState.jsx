// The "downloadable" state of availability() (R-06): the model is not here yet, and Chrome's
// Decisions API only starts the download on a transient user activation — so the component explains
// the gesture and owns the button that is that gesture. The animation is a quiet nudge on the arrow.
import { formatBytes } from '../format.js';

/**
 * @param {{ model: any, resume: boolean, onStart: () => void }} props
 */
export default function DownloadableState({ model, resume, onStart }) {
  const bytes = model?.bytes ? formatBytes(model.bytes) : null;
  const label = model?.models?.[0]?.label ?? 'Laya multilíngue';
  return (
    <div className="dl dl--downloadable" data-download-component="downloadable">
      <p className="dl-kicker">
        <span className="dl-dot" aria-hidden="true" />
        O modelo ainda não está neste aparelho
      </p>
      <p>
        O <strong>{label}</strong> baixa uma vez{bytes ? ` (${bytes})` : ''} do servidor local e fica
        guardado no navegador. Depois disso, nenhuma requisição de rede por decisão.
      </p>
      {resume ? (
        <p className="dl-resume" data-resume-hint="true">
          O download anterior não terminou. O que já foi guardado continua guardado: o próximo clique
          retoma de onde parou, sem baixar de novo.
        </p>
      ) : null}
      <div className="dl-actions">
        <button id="download" type="button" className="primary" onClick={onStart}>
          <span>Baixar o modelo e decidir</span>
          <span className="dl-arrow" aria-hidden="true">↓</span>
        </button>
      </div>
      <p className="muted small">
        O Chrome exige um gesto do usuário para começar o download: este botão é esse gesto. Dá para
        chegar nele pelo teclado (Tab) e acioná-lo com Enter ou Espaço.
      </p>
    </div>
  );
}
