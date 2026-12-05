// One component per state of availability() (R-06): "checking" is the page still asking, and is not
// one of the four states — it gets a calm skeleton the size of the button, so the card does not jump
// when the answer arrives. The status line above it already says what the page is asking.
export default function CheckingState() {
  return (
    <div className="dl dl--checking" data-download-component="checking">
      <div className="dl-skeleton" aria-hidden="true">
        <span />
        <span />
      </div>
    </div>
  );
}
