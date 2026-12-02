// Export, import and share of the playground document (R-07): the schema (questions) and the input as
// JSON, round-tripped through the same textarea and validated on import by the Decisions API itself.
// A share link is the document in the page's hash (`#s=…`): the page never posts it anywhere.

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
      <label htmlFor="json">JSON do esquema e da entrada</label>
      <textarea
        id="json"
        rows="8"
        value={jsonText}
        onChange={(event) => onJsonText(event.target.value)}
        spellCheck="false"
        placeholder={'Clique em "Exportar" para ver o JSON do esquema e da entrada, ou cole um JSON e clique em "Importar".'}
      />
      <div className="row">
        <button id="export" type="button" onClick={onExport}>Exportar</button>
        <button id="import" type="button" onClick={onImport}>Importar</button>
        <button id="share" type="button" onClick={onShare}>Copiar link do esquema</button>
      </div>
      <p id="json-status" className="muted small" role="status" aria-live="polite">{status}</p>
      <p className="muted small">
        O JSON e o link carregam o esquema e o texto; nada vai a servidor nenhum. O link guarda o esquema
        no <code>#</code> da própria página.
      </p>
    </div>
  );
}
