// The page could not even ask the Decisions API (a rejected availability()): the error text the
// library gave, and what to do next. It is not one of the four states of availability(); it is the
// page's own failure path.
/**
 * @param {{ text: string }} props
 */
export default function ErrorState({ text }) {
  return (
    <div className="dl dl--error" data-download-component="error">
      <p className="dl-kicker">Não foi possível preparar o modelo</p>
      <p className="error">{text}</p>
      <h3 className="dl-sub">O que fazer</h3>
      <ul className="dl-steps">
        <li>Recarregue a página; o servidor da demo precisa estar no ar (npm run playground).</li>
        <li>Confira o terminal da demo: o cache local de modelos precisa estar completo e conferido por SHA-256.</li>
      </ul>
    </div>
  );
}
