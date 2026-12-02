// Export, import and share of the playground document (R-07): the schema (questions) and the input as
// JSON, round-tripped through the same textarea and validated on import by the Decisions API itself.
// A share link is the document in the page's hash (`#s=…`): the page never posts it anywhere.
// The JSON toolbox is the advanced surface of the editor, so it sits behind a disclosure: the default
// view of the playground stays the questions, the message and the answer.

/**
 * @param {{
 *   jsonText: string,
 *   status: string,
 *   onJsonText: (text: string) => void,
 *   onExport: () => void,
 *   onImport: () => void,
 *   onShare: () => void,
 * }} props
 */
export default function JsonTools({ jsonText, status, onJsonText, onExport, onImport, onShare }) {
  return (
    <div className="json-tools">
      <details className="advanced" id="json-tools">
        <summary>Advanced: JSON, import, export and share link</summary>
        <label htmlFor="json">Schema and input JSON</label>
        <textarea
          id="json"
          rows="8"
          value={jsonText}
          onChange={(event) => onJsonText(event.target.value)}
          spellCheck="false"
          placeholder={'Click "Export" to see the JSON of the schema and the input, or paste a JSON and click "Import".'}
        />
        <div className="row">
          <button id="export" type="button" onClick={onExport}>Export</button>
          <button id="import" type="button" onClick={onImport}>Import</button>
          <button id="share" type="button" onClick={onShare}>Copy schema link</button>
        </div>
        <p id="json-status" className="muted small" role="status" aria-live="polite">{status}</p>
        <p className="muted small">
          The JSON and the link carry the schema and the message; nothing goes to any server. The link keeps
          the schema in the <code>#</code> of the page itself.
        </p>
      </details>
    </div>
  );
}
