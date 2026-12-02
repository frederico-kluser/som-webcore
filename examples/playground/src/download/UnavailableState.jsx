// The "unavailable" state of availability() (R-06): why this device cannot run the model, and what to
// do about it. The reason comes from decision.js, which derives it from what the page can see — the
// secure context, WebGPU and its adapter — never from a guess about the model.
/**
 * @param {{ reason: { title: string, what: string, steps: string[] } | null }} props
 */
export default function UnavailableState({ reason }) {
  return (
    <div className="dl dl--unavailable" data-download-component="unavailable">
      <p className="dl-kicker">O modelo não roda neste aparelho</p>
      <p className="dl-reason" id="unavailable-reason">{reason ? reason.title : 'Este aparelho não pode rodar o modelo.'}</p>
      <p>{reason ? reason.what : 'A Decisions API respondeu "unavailable" para as perguntas e os idiomas da demo.'}</p>
      <h3 className="dl-sub">O que fazer</h3>
      <ul className="dl-steps">
        {(reason ? reason.steps : ['Abra a demo em outro navegador ou aparelho com WebGPU.']).map((step) => <li key={step}>{step}</li>)}
      </ul>
      <p className="muted small">
        A página não baixa o modelo nem envia o texto: sem WebGPU a decisão simplesmente não acontece aqui.
      </p>
    </div>
  );
}
