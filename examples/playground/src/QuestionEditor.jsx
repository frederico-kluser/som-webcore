// The question editor of the playground (R-07): boolean, choice and score questions with id, prompt
// and options (label and description), adding/removing/reordering both, and the limits of the API on
// screen. The validation line is the Decisions API's own verdict — `availability()` of the library's
// DecisionModel over the schema being edited — so the message is exactly the library's, prefix
// included. Nothing here decides whether a schema is valid by itself; it only offers the fields.
//
// The layout keeps every question scannable: the type is a segmented control (three values, one tap),
// the id and the prompt share a row, and each option is one row of two fields with its own icon
// buttons. Going through the types with the arrow keys loses no option (schema.js changeType).
//
// The interface of the demo is in English, so the editor's own labels are English; the API's messages
// (and the ready-made examples, which are data) stay exactly as the library and the data have them.
//
// With a Crivo model chosen, each yes/no question says to write a statement: Crivo's yes/no type
// scores a claim (models.js statementHint). The text is never rewritten, and no other model shows it.
import { useState } from 'react';

import { statementHint } from './models.js';
import { addQuestion, canAddOption, changeType, LIMITS, LAYA_MAX_OPTIONS, presetList, TYPES } from './schema.js';

/** The names of the question types on screen. */
const TYPE_LABELS = Object.freeze({ boolean: 'Yes / no', choice: 'Choice', score: 'Score' });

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
 *   model?: import('./models.js').ServedModel | null,
 * }} props
 */
export default function QuestionEditor({ presetId, questions, validation, onPreset, onQuestions, model = null }) {
  const [newType, setNewType] = useState('boolean');

  /** @param {number} index @param {any} patch */
  const patchQuestion = (index, patch) => {
    onQuestions(questions.map((question, i) => (i === index ? { ...question, ...patch } : question)));
  };
  /** @param {number} index @param {any} next */
  const replaceQuestion = (index, next) => {
    onQuestions(questions.map((question, i) => (i === index ? next : question)));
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
  const verdict = validation.pending ? 'pending' : validation.ok ? 'ok' : 'bad';

  return (
    <div className="editor">
      <div className="editor-toolbar">
        <div className="field">
          <label htmlFor="preset">Example</label>
          <span className="select">
            <select id="preset" value={presetId} onChange={(event) => onPreset(event.target.value)}>
              {presetId === '' ? <option value="" disabled>Custom</option> : null}
              {presetList().map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
            </select>
          </span>
        </div>
        <div className="field">
          <label htmlFor="new-question-type">New question</label>
          <span className="inline">
            <span className="select">
              <select id="new-question-type" value={newType} onChange={(event) => setNewType(event.target.value)}>
                {TYPES.map((type) => <option key={type} value={type}>{TYPE_LABELS[type]}</option>)}
              </select>
            </span>
            <button
              id="add-question"
              type="button"
              className="button-secondary"
              disabled={questionLimitReached}
              onClick={() => onQuestions(addQuestion(questions, newType))}
            >
              Add question
            </button>
          </span>
        </div>
      </div>

      <p id="validation" className={`validation validation--${verdict}`} data-valid={validation.pending ? 'pending' : String(validation.ok)} role="status" aria-live="polite">
        <span className="validation-icon" aria-hidden="true">{verdict === 'ok' ? '✓' : verdict === 'bad' ? '!' : '…'}</span>
        <span className="validation-text">
          {validation.pending ? 'Checking the schema with the API…' : validation.ok
            ? `The schema passes the API: ${questions.length} question(s), and availability() answered "${validation.availability ?? '—'}".`
            : <><strong>The schema does not pass the API:</strong> <code id="validation-message">{validation.message}</code></>}
        </span>
      </p>

      {questions.length === 0 ? <p className="empty">No questions yet: add one above, or pick an example.</p> : null}

      <ol className="questions" id="questions">
        {questions.map((question, index) => {
          const min = question.type === 'choice' ? LIMITS.choiceMin : question.type === 'score' ? LIMITS.scoreMin : 0;
          const max = question.type === 'choice' ? LIMITS.choiceMax : question.type === 'score' ? LIMITS.scoreMax : 0;
          const base = `q-${slug(question.key)}`;
          const hint = statementHint(model, question.type);
          return (
            <li className="question" key={question.key} data-question-index={index} data-question-key={question.key} data-type={question.type}>
              <div className="question-head">
                <span className="question-number">{`Question ${index + 1}`}</span>
                <span className="question-actions">
                  <button type="button" className="icon-button" data-action="move-question-up" disabled={index === 0} aria-label={`Move question ${index + 1} up`} title="Move up" onClick={() => moveQuestion(index, -1)}>↑</button>
                  <button type="button" className="icon-button" data-action="move-question-down" disabled={index === questions.length - 1} aria-label={`Move question ${index + 1} down`} title="Move down" onClick={() => moveQuestion(index, 1)}>↓</button>
                  <button type="button" className="icon-button icon-button--remove" data-action="remove-question" aria-label={`Remove question ${index + 1}`} title="Remove" onClick={() => onQuestions(questions.filter((_, i) => i !== index))}>✕</button>
                </span>
              </div>

              <div className="segmented" role="radiogroup" aria-label={`Type of question ${index + 1}`}>
                {TYPES.map((type) => (
                  <label className="segment" key={type}>
                    <input
                      type="radio"
                      name={`${base}-type`}
                      value={type}
                      data-field="type"
                      checked={question.type === type}
                      onChange={() => replaceQuestion(index, changeType(question, /** @type {any} */ (type)))}
                    />
                    <span>{TYPE_LABELS[type]}</span>
                  </label>
                ))}
              </div>

              <div className="question-fields">
                <div className="field field--id">
                  <label htmlFor={`${base}-id`}>id</label>
                  <input
                    id={`${base}-id`}
                    data-field="id"
                    value={question.id}
                    onChange={(event) => patchQuestion(index, { id: event.target.value })}
                    spellCheck="false"
                    autoCapitalize="off"
                    autoCorrect="off"
                  />
                </div>
                <div className="field field--prompt">
                  <label htmlFor={`${base}-prompt`}>Question</label>
                  <input
                    id={`${base}-prompt`}
                    data-field="prompt"
                    aria-describedby={hint ? `${base}-statement` : undefined}
                    value={question.prompt}
                    onChange={(event) => patchQuestion(index, { prompt: event.target.value })}
                  />
                </div>
              </div>

              {question.type === 'boolean' ? (
                <>
                  {hint ? <p className="footnote statement-hint" id={`${base}-statement`} data-role="statement-hint">{hint}</p> : null}
                  <p className="footnote">The answers are <code>true</code> and <code>false</code>, as in Chrome: a yes/no question has no options.</p>
                </>
              ) : (
                <div className="options" role="group" aria-labelledby={`${base}-options`}>
                  <p className="options-head" id={`${base}-options`}>
                    {question.type === 'score' ? 'Levels' : 'Options'}
                    <span className="options-count">{`${question.options.length} of ${min}–${max}`}</span>
                  </p>
                  {question.options.length > 0 ? (
                    <p className="option-columns" aria-hidden="true">
                      <span>Label</span>
                      <span>Description (optional)</span>
                    </p>
                  ) : null}
                  {question.options.map((candidate, optionIndex) => (
                    <div className="option-row" key={candidate.key} data-option-index={optionIndex}>
                      <input
                        className="option-label"
                        data-field="label"
                        value={candidate.label}
                        placeholder="Label"
                        aria-label={`Option ${optionIndex + 1} of question ${index + 1}: label`}
                        onChange={(event) => patchOption(index, optionIndex, { label: event.target.value })}
                      />
                      <input
                        className="option-description"
                        data-field="description"
                        value={candidate.description}
                        placeholder="Description (optional)"
                        aria-label={`Option ${optionIndex + 1} of question ${index + 1}: description (optional)`}
                        onChange={(event) => patchOption(index, optionIndex, { description: event.target.value })}
                      />
                      <span className="option-actions">
                        <button type="button" className="icon-button" data-action="move-option-up" disabled={optionIndex === 0} aria-label={`Move option ${optionIndex + 1} up`} title="Move up" onClick={() => moveOption(index, optionIndex, -1)}>↑</button>
                        <button type="button" className="icon-button" data-action="move-option-down" disabled={optionIndex === question.options.length - 1} aria-label={`Move option ${optionIndex + 1} down`} title="Move down" onClick={() => moveOption(index, optionIndex, 1)}>↓</button>
                        <button type="button" className="icon-button icon-button--remove" data-action="remove-option" aria-label={`Remove option ${optionIndex + 1}`} title="Remove" onClick={() => patchQuestion(index, { options: question.options.filter((_, j) => j !== optionIndex) })}>✕</button>
                      </span>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="button-plain add-option"
                    data-action="add-option"
                    disabled={!canAddOption(question)}
                    onClick={() => patchQuestion(index, {
                      options: [...question.options, {
                        key: `${question.key}-option-${question.options.length + 1}-${Date.now().toString(36)}`,
                        label: question.type === 'score' ? String(question.options.length + 1) : `option ${question.options.length + 1}`,
                        description: '',
                      }],
                    })}
                  >
                    + Add {question.type === 'score' ? 'level' : 'option'}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      <p className="footnote" id="question-count">
        {`${questions.length} of ${LIMITS.questions} questions · validated by `}<code>availability()</code>{' before any decision.'}
      </p>
      <details className="disclosure limits">
        <summary>API limits the editor follows</summary>
        <p className="footnote">
          Up to {LIMITS.questions} questions · <code>choice</code> with {LIMITS.choiceMin}–{LIMITS.choiceMax} options ·
          {' '}<code>score</code> with {LIMITS.scoreMin}–{LIMITS.scoreMax} explicit levels (there is no default scale) ·
          unique ids · unique labels in each question · prompts and labels not empty. Laya scores at most
          {' '}{LAYA_MAX_OPTIONS} options per question; above that <code>create()</code> refuses, even if the API accepts
          {' '}the schema.
        </p>
      </details>
    </div>
  );
}
