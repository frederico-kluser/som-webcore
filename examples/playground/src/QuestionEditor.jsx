// The question editor of the playground (R-07): boolean, choice and score questions with id, prompt
// and options (label and description), adding/removing/reordering both, and the limits of the API on
// screen. The validation line is the Decisions API's own verdict — `DecisionModel.availability()`
// over the schema being edited — so the message is exactly the library's, prefix included. Nothing
// here decides whether a schema is valid by itself; it only offers the fields.
import { useState } from 'react';

import { addQuestion, canAddOption, changeType, LIMITS, LAYA_MAX_OPTIONS, presetList, TYPES } from './schema.js';

/** The line of a question, in pt-BR, as the demo speaks. */
const TYPE_LABELS = Object.freeze({ boolean: 'boolean', choice: 'escolha', score: 'pontuação' });

/** @param {string} text */
function slug(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

/**
 * @param {{
 *   presetId: string,
 *   questions: any[],
 *   validation: { ok: boolean, pending: boolean, message?: string, availability?: string },
 *   onPreset: (id: string) => void,
 *   onQuestions: (questions: any[]) => void,
 * }} props
 */
export default function QuestionEditor({ presetId, questions, validation, onPreset, onQuestions }) {
  const [newType, setNewType] = useState('boolean');

  /** @param {number} index @param {any} patch */
  const patchQuestion = (index, patch) => {
    onQuestions(questions.map((question, i) => (i === index ? { ...question, ...patch } : question)));
  };
  /** @param {number} questionIndex @param {number} optionIndex @param {any} patch */
  const patchOption = (questionIndex, optionIndex, patch) => {
    onQuestions(questions.map((question, i) => {
      if (i !== questionIndex) return question;
      return { ...question, options: question.options.map((candidate, j) => (j === optionIndex ? { ...candidate, ...patch } : candidate)) };
    }));
  };
  /** @param {number} index @param {number} delta */
  const moveQuestion = (index, delta) => {
    const target = index + delta;
    if (target < 0 || target >= questions.length) return;
    const next = [...questions];
    [next[index], next[target]] = [next[target], next[index]];
    onQuestions(next);
  };
  /** @param {number} questionIndex @param {number} optionIndex @param {number} delta */
  const moveOption = (questionIndex, optionIndex, delta) => {
    const target = optionIndex + delta;
    const question = questions[questionIndex];
    if (target < 0 || target >= question.options.length) return;
    const options = [...question.options];
    [options[optionIndex], options[target]] = [options[target], options[optionIndex]];
    patchQuestion(questionIndex, { options });
  };

  const questionLimitReached = questions.length >= LIMITS.questions;

  return (
    <div className="editor">
      <div className="editor-toolbar">
        <div>
          <label htmlFor="preset">Exemplos prontos (pt-BR e inglês)</label>
          <select id="preset" value={presetId} onChange={(event) => onPreset(event.target.value)}>
            {presetId === '' ? <option value="" disabled>Personalizado</option> : null}
            {presetList().map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="new-question-type">Nova pergunta</label>
          <span className="inline">
            <select id="new-question-type" value={newType} onChange={(event) => setNewType(event.target.value)}>
              {TYPES.map((type) => <option key={type} value={type}>{TYPE_LABELS[type]}</option>)}
            </select>
            <button
              id="add-question"
              type="button"
              disabled={questionLimitReached}
              onClick={() => onQuestions(addQuestion(questions, newType))}
            >
              Adicionar pergunta
            </button>
          </span>
        </div>
      </div>

      <p className="limits muted small">
        Limites da API: até {LIMITS.questions} perguntas · <code>choice</code> com {LIMITS.choiceMin}–{LIMITS.choiceMax} opções ·
        {' '}<code>score</code> com {LIMITS.scoreMin}–{LIMITS.scoreMax} níveis explícitos (não há escala padrão) · ids únicos ·
        {' '}rótulos únicos em cada pergunta · prompts e rótulos não vazios. O Laya pontua até {LAYA_MAX_OPTIONS} opções por
        {' '}pergunta; acima disso o <code>create()</code> recusa, mesmo que a API aceite o esquema.
      </p>

      <p
        id="validation"
        className={validation.pending ? 'validation' : validation.ok ? 'validation ok' : 'validation bad'}
        data-valid={validation.pending ? 'pending' : String(validation.ok)}
        role="status"
        aria-live="polite"
      >
        {validation.pending ? 'Conferindo o esquema com a API…' : validation.ok
          ? `Esquema válido: ${questions.length} pergunta(s). A API respondeu "${validation.availability ?? '—'}".`
          : <><strong>O esquema não passa na API:</strong> <code id="validation-message">{validation.message}</code></>}
      </p>

      <p className="muted small" id="question-count">
        Perguntas: {questions.length} de {LIMITS.questions} · o esquema é validado por <code>DecisionModel.availability()</code> antes
        de qualquer decisão.
      </p>

      {questions.length === 0 ? <p className="muted">Nenhuma pergunta: adicione a primeira acima, ou escolha um exemplo pronto.</p> : null}

      <ol className="questions" id="questions">
        {questions.map((question, index) => {
          const min = question.type === 'choice' ? LIMITS.choiceMin : question.type === 'score' ? LIMITS.scoreMin : 0;
          const max = question.type === 'choice' ? LIMITS.choiceMax : question.type === 'score' ? LIMITS.scoreMax : 0;
          const base = `q-${slug(question.key)}`;
          return (
            <li className="question" key={question.key} data-question-index={index} data-question-key={question.key} data-type={question.type}>
              <div className="question-head">
                <span className="badge">{`Pergunta ${index + 1} · ${TYPE_LABELS[question.type] ?? question.type}`}</span>
                <span className="question-actions">
                  <button type="button" data-action="move-question-up" disabled={index === 0} aria-label={`Mover a pergunta ${index + 1} para cima`} onClick={() => moveQuestion(index, -1)}>↑</button>
                  <button type="button" data-action="move-question-down" disabled={index === questions.length - 1} aria-label={`Mover a pergunta ${index + 1} para baixo`} onClick={() => moveQuestion(index, 1)}>↓</button>
                  <button type="button" data-action="remove-question" aria-label={`Remover a pergunta ${index + 1}`} onClick={() => onQuestions(questions.filter((_, i) => i !== index))}>Remover</button>
                </span>
              </div>

              <div className="grid-2">
                <div>
                  <label htmlFor={`${base}-id`}>id</label>
                  <input
                    id={`${base}-id`}
                    data-field="id"
                    value={question.id}
                    onChange={(event) => patchQuestion(index, { id: event.target.value })}
                    spellCheck="false"
                  />
                </div>
                <div>
                  <label htmlFor={`${base}-type`}>tipo</label>
                  <select
                    id={`${base}-type`}
                    data-field="type"
                    value={question.type}
                    onChange={(event) => patchQuestion(index, changeType(question, /** @type {any} */ (event.target.value)))}
                  >
                    {TYPES.map((type) => <option key={type} value={type}>{TYPE_LABELS[type]}</option>)}
                  </select>
                </div>
              </div>

              <label htmlFor={`${base}-prompt`}>Prompt (a pergunta)</label>
              <input
                id={`${base}-prompt`}
                data-field="prompt"
                value={question.prompt}
                onChange={(event) => patchQuestion(index, { prompt: event.target.value })}
              />

              {question.type === 'boolean' ? (
                <p className="muted small">Pergunta <code>boolean</code>: as respostas são <code>"true"</code> e <code>"false"</code>, como no Chrome —
                  ela não tem opções.</p>
              ) : (
                <fieldset className="options">
                  <legend>Opções ({question.options.length} de {min}–{max})</legend>
                  {question.options.map((candidate, optionIndex) => (
                    <div className="option-row" key={candidate.key} data-option-index={optionIndex}>
                      <div>
                        <label htmlFor={`${base}-option-${optionIndex}-label`}>rótulo</label>
                        <input
                          id={`${base}-option-${optionIndex}-label`}
                          data-field="label"
                          value={candidate.label}
                          onChange={(event) => patchOption(index, optionIndex, { label: event.target.value })}
                        />
                      </div>
                      <div>
                        <label htmlFor={`${base}-option-${optionIndex}-description`}>descrição (opcional)</label>
                        <input
                          id={`${base}-option-${optionIndex}-description`}
                          data-field="description"
                          value={candidate.description}
                          onChange={(event) => patchOption(index, optionIndex, { description: event.target.value })}
                        />
                      </div>
                      <span className="option-actions">
                        <button type="button" data-action="move-option-up" disabled={optionIndex === 0} aria-label={`Mover a opção ${optionIndex + 1} para cima`} onClick={() => moveOption(index, optionIndex, -1)}>↑</button>
                        <button type="button" data-action="move-option-down" disabled={optionIndex === question.options.length - 1} aria-label={`Mover a opção ${optionIndex + 1} para baixo`} onClick={() => moveOption(index, optionIndex, 1)}>↓</button>
                        <button type="button" data-action="remove-option" aria-label={`Remover a opção ${optionIndex + 1}`} onClick={() => patchQuestion(index, { options: question.options.filter((_, j) => j !== optionIndex) })}>×</button>
                      </span>
                    </div>
                  ))}
                  <button
                    type="button"
                    data-action="add-option"
                    disabled={!canAddOption(question)}
                    onClick={() => patchQuestion(index, {
                      options: [...question.options, {
                        key: `${question.key}-option-${question.options.length + 1}`,
                        label: question.type === 'score' ? String(question.options.length + 1) : `opção ${question.options.length + 1}`,
                        description: '',
                      }],
                    })}
                  >
                    Adicionar opção
                  </button>
                </fieldset>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
