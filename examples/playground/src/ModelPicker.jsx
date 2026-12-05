// The model picker (the owner's ask: "in the playground the user chooses whichever model they want"):
// a sheet with one row per model the local server serves — name, download, languages, licence, the GPU
// memory it needs on this device and whether it is already stored — and, at the end, the catalog models
// the cache does not have, with the command that fetches them. Choosing a row hands the id to
// decision.js, which configures the library and checks the model again; the download itself stays a
// separate click, as Chrome requires.
//
// A native <dialog> (showModal): the focus moves into it and comes back to the button that opened it,
// Esc closes it, and the page behind is inert. Every number comes from src/models.js, which uses the
// library's own memory rules.
import { useEffect, useRef } from 'react';

import { formatBytes, formatMs } from './format.js';
import { describeModel } from './models.js';

/** The storage badge of a row. @param {string | undefined} stored */
function storedBadge(stored) {
  if (stored === 'stored') return { text: 'On this device', tone: 'ok' };
  if (stored === 'downloading') return { text: 'Downloading…', tone: 'info' };
  if (stored === 'missing') return { text: 'Not downloaded', tone: 'muted' };
  return null;
}

/**
 * @param {{
 *   open: boolean,
 *   models: any[],
 *   skipped: Array<{ id: string, label?: string, command?: string, reason?: string }>,
 *   selectedId: string | null,
 *   defaultId?: string | null,
 *   stored: Record<string, string>,
 *   timings?: Record<string, number>,
 *   busy: boolean,
 *   context: { bandBytes: number, opfs: boolean, languages: string[], demoted: Set<string> },
 *   onSelect: (id: string) => void,
 *   onClose: () => void,
 * }} props
 */
export default function ModelPicker({ open, models, skipped, selectedId, defaultId = null, stored, timings = {}, busy, context, onSelect, onClose }) {
  /** @type {import('react').RefObject<HTMLDialogElement | null>} */
  const dialog = useRef(null);
  /** @type {import('react').RefObject<Element | null>} */
  const opener = useRef(null);

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open && !node.open) {
      opener.current = document.activeElement;
      if (typeof node.showModal === 'function') node.showModal();
      else node.setAttribute('open', '');
      // The chosen row takes the focus, so the keyboard starts where the user is.
      const chosen = /** @type {HTMLElement | null} */ (node.querySelector('[aria-current="true"]'));
      chosen?.focus();
    } else if (!open && node.open) {
      node.close();
    }
    if (!open && opener.current instanceof HTMLElement) {
      opener.current.focus();
      opener.current = null;
    }
  }, [open]);

  return (
    <dialog
      ref={dialog}
      id="model-picker"
      className="sheet"
      aria-labelledby="model-picker-title"
      aria-describedby="model-picker-lede"
      // Esc fires `cancel` and closes the dialog at once, but its `close` event comes a task later
      // (about 300 ms later on a slow GPU). The state follows `cancel`, so a "Change" pressed in
      // between opens the sheet again, and a late `close` of a sheet that is open again is ignored.
      onCancel={onClose}
      onClose={(event) => {
        if (!event.currentTarget.open) onClose();
      }}
      onClick={(event) => {
        // A click on the backdrop (the dialog itself, outside its content) closes the sheet.
        if (event.target === dialog.current) onClose();
      }}
    >
      <div className="sheet-body">
        <header className="sheet-head">
          <h2 id="model-picker-title">Choose a model</h2>
          <button type="button" className="button-plain sheet-done" onClick={onClose}>Done</button>
        </header>
        <p id="model-picker-lede" className="sheet-lede">
          Every model here is a System One decision model: it answers each question in a single pass,
          with a probability for every option, without writing text. Each one downloads once from this
          computer and stays in the browser.
        </p>
        {busy ? <p className="sheet-note" role="status">The model can change when the current download or decision ends.</p> : null}
        <ul className="model-list">
          {models.map((model) => {
            const row = describeModel(model, { ...context, stored: stored[model.id] });
            const selected = model.id === selectedId;
            const badge = storedBadge(row.stored);
            return (
              <li key={model.id}>
                <button
                  type="button"
                  className="model-option"
                  id={`model-option-${model.id.replace(/[^a-z0-9-]/gi, '-')}`}
                  data-model-option={model.id}
                  aria-current={selected ? 'true' : undefined}
                  disabled={busy}
                  onClick={() => onSelect(model.id)}
                >
                  <span className="model-option-check" aria-hidden="true" />
                  <span className="model-option-body">
                    <span className="model-option-title">
                      <span className="model-option-name">{row.name}</span>
                      {model.id === defaultId ? <span className="badge badge--default" data-default="true">Default</span> : null}
                      {badge ? <span className={`badge badge--${badge.tone}`} data-stored={row.stored}>{badge.text}</span> : null}
                    </span>
                    <span className="model-option-facts">
                      {`${row.languages} · ${row.download} download${row.memory ? ` · about ${row.memory} of GPU memory` : ''}`}
                    </span>
                    {Number.isFinite(timings[model.id]) ? (
                      <span className="model-option-facts" data-timing={model.id}>{`Last decision here: ${formatMs(timings[model.id])}`}</span>
                    ) : null}
                    <span className={`model-option-license tone-${row.license.tone}`}>
                      <span className="model-option-license-name">{row.license.name}</span>
                      {` — ${row.license.note}`}
                    </span>
                    {row.notes.map((note) => (
                      <span key={note.id} className={`model-option-note tone-${note.tone}`} data-note={note.id}>{note.text}</span>
                    ))}
                  </span>
                </button>
              </li>
            );
          })}
          {skipped.map((missing) => (
            <li key={missing.id} className="model-skipped" data-model-skipped={missing.id}>
              <span className="model-option-name">{missing.label ?? missing.id}</span>
              <span className="model-option-facts">
                Not in this computer&apos;s model cache: run <code>{missing.command ?? `python3 tools/fetch_model.py ${missing.id}`}</code> and restart the demo.
              </span>
            </li>
          ))}
        </ul>
        <p className="sheet-foot">
          GPU memory is the library&apos;s own estimate for a typical decision (512 tokens); the budget of this
          device is {context.bandBytes ? formatBytes(context.bandBytes) : 'unknown'}.
          A model over it can still run, at your risk, with <strong>Run anyway</strong>.
        </p>
      </div>
    </dialog>
  );
}

/**
 * The chosen model, at the top of the decide card: what it is, and the button that opens the picker.
 * @param {{ model: any, stored: string | undefined, selection: any, busy: boolean, onChange: () => void }} props
 */
export function ModelRow({ model, stored, selection, busy, onChange }) {
  // The state of the model (stored or not, ready or not) is said once, by the status line under this
  // row; the row says what the model is.
  const row = model ? describeModel(model, { bandBytes: 0, opfs: true, languages: [], stored }) : null;
  return (
    <div className="model-row" data-model={model?.id ?? ''}>
      <div className="model-row-text">
        <p className="eyebrow">Model</p>
        <p className="model-row-name" id="model-name">{row ? row.name : 'Loading the models…'}</p>
        {row ? (
          <p className="model-row-facts">{`${row.languages} · ${row.download} · ${row.license.name}`}</p>
        ) : null}
        {selection?.runAnyway ? (
          <p className="model-row-warning" data-run-anyway="true">
            Running over this device&apos;s memory budget, as you chose.
          </p>
        ) : null}
      </div>
      <button
        type="button"
        id="change-model"
        className="button-secondary"
        aria-haspopup="dialog"
        aria-controls="model-picker"
        disabled={!model}
        title={busy ? 'The model can change when the current download or decision ends' : undefined}
        onClick={onChange}
      >
        Change
      </button>
    </div>
  );
}
