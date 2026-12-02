// The question editor of the playground (R-07): boolean, choice and score questions with id, prompt
// and options (label and description), adding/removing/reordering both, and the limits of the API on
// screen. The validation line is the Decisions API's own verdict — `DecisionModel.availability()`
// over the schema being edited — so the message is exactly the library's, prefix included. Nothing
// here decides whether a schema is valid by itself; it only offers the fields.
//
// The interface of the demo is in English, so the editor's own labels are English; the API's messages
// (and the ready-made examples, which are data) stay exactly as the library and the data have them.
import { useState } from 'react';

import { addQuestion, canAddOption, changeType, LIMITS, LAYA_MAX_OPTIONS, presetList, TYPES } from './schema.js';

/** The line of a question, in English. */
const TYPE_LABELS = Object.freeze({ boolean: 'boolean', choice: 'choice', score: 'score' });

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
          <label htmlFor="preset">Ready-made examples (pt-BR and English)</label>
          <select id="preset" value={presetId} onChange={(event) => onPreset(event.target.value)}>
            {presetId === '' ? <option value="" disabled>Custom</option> : null}
            {presetList().map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="new-question-type">New question</label>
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
              Add question
            </button>
          </span>
        </div>
      </div>

      <details className="limits advanced">
        <summary>API limits the editor enforces</summary>
        <p className="muted small">
          Up to {LIMITS.questions} questions · <code>choice</code> with {LIMITS.choiceMin}–{LIMITS.choiceMax} options ·
          {' '}<code>score</code> with {LIMITS.scoreMin}–{LIMITS.scoreMax} explicit levels (there is no default scale) ·
          unique ids · unique labels in each question · prompts and labels not empty. Laya scores at most
          {' '}{LAYA_MAX_OPTIONS} options per question; above that <code>create()</code> refuses, even if the API accepts
          {' '}the schema.
        </p>
      </details>

      <p
        id="validation"
        className={validation.pending ? 'validation' : validation.ok ? 'validation ok' : 'validation bad'}
        data-valid={validation.pending ? 'pending' : String(validation.ok)}
        role="status"
        aria-live="polite"
      >
        {validation.pending ? 'Checking the schema with the API…' : validation.ok
          ? `Schema valid: ${questions.length} question(s). The API answered "${validation.availability ?? '—'}".`
          : <><strong>The schema does not pass the API:</strong> <code id="validation-message">{validation.message}</code></>}
      </p>

      <p className="muted small" id="question-count">
        Questions: {questions.length} of {LIMITS.questions} · the schema is validated by <code>DecisionModel.availability()</code> before
        any decision.
      </p>

      {questions.length === 0 ? <p className="muted">No questions: add the first one above, or pick a ready-made example.</p> : null}

      <ol className="questions" id="questions">
        {questions.map((question, index) => {
          const min = question.type === 'choice' ? LIMITS.choiceMin : question.type === 'score' ? LIMITS.scoreMin : 0;
          const max = question.type === 'choice' ? LIMITS.choiceMax : question.type === 'score' ? LIMITS.scoreMax : 0;
          const base = `q-${slug(question.key)}`;
          return (
            <li className="question" key={question.key} data-question-index={index} data-question-key={question.key} data-type={question.type}>
              <div className="question-head">
                <span className="badge">{`Question ${index + 1} · ${TYPE_LABELS[question.type] ?? question.type}`}</span>
                <span className="question-actions">
                  <button type="button" data-action="move-question-up" disabled={index === 0} aria-label={`Move question ${index + 1} up`} onClick={() => moveQuestion(index, -1)}>↑</button>
                  <button type="button" data-action="move-question-down" disabled={index === questions.length - 1} aria-label={`Move question ${index + 1} down`} onClick={() => moveQuestion(index, 1)}>↓</button>
                  <button type="button" data-action="remove-question" aria-label={`Remove question ${index + 1}`} onClick={() => onQuestions(questions.filter((_, i) => i !== index))}>Remove</button>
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
                  <label htmlFor={`${base}-type`}>type</label>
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

              <label htmlFor={`${base}-prompt`}>Prompt (the question)</label>
              <input
                id={`${base}-prompt`}
                data-field="prompt"
                value={question.prompt}
                onChange={(event) => patchQuestion(index, { prompt: event.target.value })}
              />

              {question.type === 'boolean' ? (
                <p className="muted small"><code>boolean</code> question: the answers are <code>&quot;true&quot;</code> and <code>&quot;false&quot;</code>, as in Chrome —
                  it has no options.</p>
              ) : (
                <fieldset className="options">
                  <legend>Options ({question.options.length} of {min}–{max})</legend>
                  {question.options.map((candidate, optionIndex) => (
                    <div className="option-row" key={candidate.key} data-option-index={optionIndex}>
                      <div>
                        <label htmlFor={`${base}-option-${optionIndex}-label`}>label</label>
                        <input
                          id={`${base}-option-${optionIndex}-label`}
                          data-field="label"
                          value={candidate.label}
                          onChange={(event) => patchOption(index, optionIndex, { label: event.target.value })}
                        />
                      </div>
                      <div>
                        <label htmlFor={`${base}-option-${optionIndex}-description`}>description (optional)</label>
                        <input
                          id={`${base}-option-${optionIndex}-description`}
                          data-field="description"
                          value={candidate.description}
                          onChange={(event) => patchOption(index, optionIndex, { description: event.target.value })}
                        />
                      </div>
                      <span className="option-actions">
                        <button type="button" data-action="move-option-up" disabled={optionIndex === 0} aria-label={`Move option ${optionIndex + 1} up`} onClick={() => moveOption(index, optionIndex, -1)}>↑</button>
                        <button type="button" data-action="move-option-down" disabled={optionIndex === question.options.length - 1} aria-label={`Move option ${optionIndex + 1} down`} onClick={() => moveOption(index, optionIndex, 1)}>↓</button>
                        <button type="button" data-action="remove-option" aria-label={`Remove option ${optionIndex + 1}`} onClick={() => patchQuestion(index, { options: question.options.filter((_, j) => j !== optionIndex) })}>×</button>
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
                        label: question.type === 'score' ? String(question.options.length + 1) : `option ${question.options.length + 1}`,
                        description: '',
                      }],
                    })}
                  >
                    Add option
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
