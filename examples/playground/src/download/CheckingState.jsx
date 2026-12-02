// One component per state of availability() (R-06): "checking" is the page still asking, and is not
// one of the four states — it gets a calm skeleton so the page does not jump when the answer arrives.
export default function CheckingState() {
  return (
    <div className="dl dl--checking" data-download-component="checking">
      <p className="dl-kicker">Checking this device…</p>
      <div className="dl-skeleton" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <p className="muted small">Asking the Decisions API whether the model is already here and whether this device can run it.</p>
    </div>
  );
}
