// [REPORTADO] Chrome 160.0.8195.0 (RFC-0003): the two "score" changes of the alignment P1 and P2,
// read in the Chromium source on 2026-12-01 — third_party/blink/renderer/modules/ai/decision_model.cc
// (ValidateQuestions: one condition for no options, fewer than 2 or more than 11, and one message) and
// chrome/browser/ai/decision_model_schema_compiler.cc (DecodeResult: `score += i * probs[i]`, over the
// 0-based positions; the labels are display-only).
//
// The runtime captures of 2026-11-21 (bench/results/2026-11-21-surface-*.json) are from 160.0.8174.2
// and predate the change. Until a capture of the reference build exists, these cases supersede them
// (RFC-0003 §3; ROADMAP A-12, step 5).

/** The new validation message (CR ValidateQuestions; RFC-0003). */
export const SCORE_LEVELS_MESSAGE = 'Score DecisionModelQuestion requires between 2 and 11 levels.';

/**
 * The outcome the source gives a "score" question with no options, one level or more than eleven levels:
 * a TypeError with the same message, in availability() and in create().
 * @param {'availability' | 'create'} method
 * @returns {[string, string, string]} [status, error name, message], as conformance.test.js records it
 */
export function scoreLevelsError(method) {
  return ['error', 'TypeError', `Failed to execute '${method}' on 'DecisionModel': ${SCORE_LEVELS_MESSAGE}`];
}

/** The two outcomes of one capture case. */
const changed = Object.freeze({ availability: scoreLevelsError('availability'), create: scoreLevelsError('create') });

/**
 * The capture cases whose outcome changed with 160.0.8195.0, keyed by the case name of
 * bench/spike-mobile/surface.js. Every one now fails validation with the new message.
 * @type {Readonly<Record<string, { availability: [string, string, string], create: [string, string, string] }>>}
 */
export const REPORTED_OUTCOMES = Object.freeze({
  'roadmap-example': changed,
  'score-no-options': changed,
  'score-empty-options': changed,
  'score-1-level': changed,
  'score-12-levels': changed,
});

/** The cases where the source now rejects a schema the capture accepted (the others were rejected already). */
export const REPORTED_REJECTS = Object.freeze(new Set(['roadmap-example', 'score-no-options']));

/**
 * A decision member by member, as the WebIDL dictionary converts it: lexicographic order, with `score`
 * in place of `expectedScore` (RFC-0003).
 */
export const REPORTED_DECISION = Object.freeze({
  boolean: Object.freeze({ keys: ['confidence', 'id', 'label', 'probabilities'], types: Object.freeze({ confidence: 'number', id: 'string', label: 'string', probabilities: 'object' }) }),
  choice: Object.freeze({ keys: ['confidence', 'id', 'label', 'probabilities'], types: Object.freeze({ confidence: 'number', id: 'string', label: 'string', probabilities: 'object' }) }),
  score: Object.freeze({ keys: ['confidence', 'id', 'label', 'probabilities', 'score'], types: Object.freeze({ confidence: 'number', id: 'string', label: 'string', probabilities: 'object', score: 'number' }) }),
});
