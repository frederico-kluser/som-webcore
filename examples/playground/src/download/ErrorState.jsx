// The page could not even ask the Decisions API (a rejected availability()): the error text the
// library gave, and what to do next. It is not one of the four states of availability(); it is the
// page's own failure path.
/**
 * @param {{ text: string }} props
 */
export default function ErrorState({ text }) {
  return (
    <div className="dl dl--error" data-download-component="error">
      <p className="dl-kicker">Could not prepare the model</p>
      <p className="error" role="alert">{text}</p>
      <h3 className="dl-sub">What to do</h3>
      <ul className="dl-steps">
        <li>Reload the page; the demo server has to be running (npm run playground).</li>
        <li>Check the demo terminal: the local model cache must be complete and verified by SHA-256.</li>
      </ul>
    </div>
  );
}
