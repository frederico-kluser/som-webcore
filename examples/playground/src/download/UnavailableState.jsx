// The "unavailable" state of availability() (R-06): why this device cannot run the model, and what to
// do about it. The reason comes from decision.js, which derives it from what the page can see — the
// secure context, WebGPU and its adapter — never from a guess about the model.
/**
 * @param {{ reason: { title: string, what: string, steps: string[] } | null }} props
 */
export default function UnavailableState({ reason }) {
  return (
    <div className="dl dl--unavailable" data-download-component="unavailable">
      <p className="dl-kicker">The model does not run on this device</p>
      <p className="dl-reason" id="unavailable-reason">{reason ? reason.title : 'This device cannot run the model.'}</p>
      <p>{reason ? reason.what : 'The Decisions API answered "unavailable" for the demo questions and languages.'}</p>
      <h3 className="dl-sub">What to do</h3>
      <ul className="dl-steps">
        {(reason ? reason.steps : ['Open the demo in another browser or device with WebGPU.']).map((step) => <li key={step}>{step}</li>)}
      </ul>
      <p className="muted small">
        The page does not download the model and does not send the text: without WebGPU the decision simply
        does not happen here.
      </p>
    </div>
  );
}
