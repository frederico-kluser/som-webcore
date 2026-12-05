// The playground's schema module (R-07): the presets of the four themes in pt-BR and English, the JSON
// document (schema and input) round-tripped through export/import, the share link, and — the point —
// that the validation the page shows is the Decisions API's own: `validateDocument()` calls
// `availability()` of the library's DecisionModel, and these tests pin the exact messages it returns.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LIMITS as API_LIMITS, convertOptions, validateQuestions } from '../../../packages/core/src/validate.js';
import {
  addQuestion,
  canAddOption,
  changeType,
  documentFromEditor,
  LIMITS,
  parseDocument,
  presetDocument,
  presetList,
  questionsFromEditor,
  questionsToEditor,
  readShare,
  serializeDocument,
  shareHash,
  validateDocument,
} from '../src/schema.js';

/** The library's own validation, without the browser: the same functions availability() calls first. */
function validateWithLibrary(document) {
  const options = convertOptions(document, 'availability');
  validateQuestions(options.questions, false, 'availability');
}

test('the editor limits are the ones of the library', () => {
  assert.deepEqual(LIMITS, API_LIMITS);
});

test('every preset passes the API validation, with the three question types', () => {
  const presets = presetList();
  assert.equal(presets.length, 8, 'four themes in pt-BR and in English');
  for (const preset of presets) {
    const document = documentFromEditor({ ...presetDocument(preset.id), results: [] });
    assert.doesNotThrow(() => validateWithLibrary(document), `preset ${preset.id}`);
    const types = new Set(document.questions.map((/** @type {any} */ question) => question.type));
    assert.deepEqual([...types].sort(), ['boolean', 'choice', 'score'], `preset ${preset.id} has the three types`);
    const languages = document.expectedInputs.flatMap((/** @type {any} */ expected) => expected.languages ?? []);
    assert.ok(languages.includes('pt') || languages.includes('en'), `preset ${preset.id} declares its language`);
    for (const question of document.questions) {
      if (question.type === 'boolean') {
        assert.equal(question.options, undefined, 'boolean carries no options');
        continue;
      }
      const min = question.type === 'choice' ? LIMITS.choiceMin : LIMITS.scoreMin;
      const max = question.type === 'choice' ? LIMITS.choiceMax : LIMITS.scoreMax;
      assert.ok(question.options.length >= min && question.options.length <= max, `${preset.id}/${question.id} options`);
      assert.equal(new Set(question.options.map((/** @type {any} */ option) => option.label)).size, question.options.length);
      assert.ok(question.options.every((/** @type {any} */ option) => String(option.label).trim() !== ''));
    }
  }
  const ids = presets.map((preset) => preset.id);
  assert.ok(ids.includes('atendimento') && ids.includes('saude') && ids.includes('comercio') && ids.includes('informal'), 'pt-BR themes');
  assert.ok(ids.includes('support') && ids.includes('healthcare') && ids.includes('commerce') && ids.includes('casual'), 'English themes');
  // The select of the editor is in English (the interface language); the presets themselves stay data.
  assert.ok(presets.every((preset) => /\((pt-BR|English)\)$/.test(preset.label)), 'labels in English, marked with the language of the example');
  const pt = documentFromEditor({ ...presetDocument('atendimento'), results: [] });
  assert.deepEqual(pt.expectedInputs, [{ type: 'text', languages: ['pt'] }]);
  assert.ok(pt.questions.some((question) => question.id === 'refund'), 'the default preset carries the refund question of R-05/R-06');
  const en = documentFromEditor({ ...presetDocument('support'), results: [] });
  assert.deepEqual(en.expectedInputs, [{ type: 'text', languages: ['en'] }]);
});

test('export and import are a faithful round trip (schema, input and results)', () => {
  const editor = presetDocument('atendimento');
  /** @type {any} */
  const decision = {
    at: '2026-12-01T12:00:00.000Z',
    input: 'Fui cobrado duas vezes.',
    questions: questionsFromEditor(editor.questions),
    result: {
      refund: { confidence: 0.75, id: 'refund', label: 'true', probabilities: { true: 0.75, false: 0.25 } },
    },
    elapsedMs: 123.4,
    downloadMs: 0,
    model: { id: 'laya-multilingual', name: 'Laya (multilingual)', tier: 'not exported' },
  };
  const first = documentFromEditor({ ...editor, results: [decision] });
  assert.deepEqual(first.results[0].model, { id: 'laya-multilingual', name: 'Laya (multilingual)' }, 'each decision names the model that made it');
  assert.equal('model' in documentFromEditor({ ...editor, results: [{ ...decision, model: undefined }] }).results[0], false, 'an older decision without a model stays without one');
  const firstText = serializeDocument(first);
  const parsed = parseDocument(firstText);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.doesNotThrow(() => validateWithLibrary(parsed.document), 'the imported document passes the API validation');
  assert.deepEqual(parsed.document.questions, first.questions);
  assert.equal(parsed.document.input, editor.input);
  assert.equal(parsed.document.name, 'Atendimento');
  assert.equal(parsed.document.results.length, 1);
  const second = documentFromEditor({
    name: parsed.document.name,
    expectedInputs: parsed.document.expectedInputs,
    questions: questionsToEditor(parsed.document.questions),
    input: parsed.document.input,
    results: parsed.document.results,
  });
  assert.equal(serializeDocument(second), firstText, 'serialize(import(serialize(doc))) === serialize(doc)');
});

test('a shared link carries the schema and the input, and comes back the same', () => {
  const editor = presetDocument('support');
  const document = documentFromEditor({ ...editor, results: [] });
  const hash = shareHash(document);
  assert.ok(hash.startsWith('#s='));
  const shared = readShare(hash);
  assert.ok(shared && shared.ok);
  if (!shared || !shared.ok) return;
  assert.deepEqual(shared.document.questions, document.questions);
  assert.equal(shared.document.input, document.input);
  assert.deepEqual(shared.document.expectedInputs, document.expectedInputs);
  assert.equal(shared.document.name, document.name);
  assert.equal(readShare(''), null);
  assert.equal(readShare('?s=abc'), null);
  const broken = readShare('#s=%ZZ');
  assert.ok(broken && !broken.ok);
});

test('parseDocument rejects what is not a document, and keeps the raw questions for the API', () => {
  assert.equal(parseDocument('not json').ok, false);
  assert.equal(parseDocument('[]').ok, false);
  assert.equal(parseDocument('{"input":"x"}').ok, false);
  assert.equal(parseDocument('{"questions":[null]}').ok, false);
  assert.equal(parseDocument('{"questions":[],"expectedInputs":"pt"}').ok, false);
  assert.equal(parseDocument('{"questions":[],"input":3}').ok, false);
  const ok = parseDocument('{"questions":[{"id":"x","type":"boolean","prompt":"É?"}],"input":"oi"}');
  assert.equal(ok.ok, true);
  if (!ok.ok) return;
  assert.deepEqual(ok.document.expectedInputs, [{ type: 'text', languages: ['pt'] }], 'the pt-BR default');
  assert.equal(ok.document.name, 'Imported');
  assert.deepEqual(ok.document.results, []);
});

test('the validation shown to the user is the API\'s, with Chrome\'s messages and prefix', async () => {
  const prefix = "Failed to execute 'availability' on 'DecisionModel': ";
  const invalid = [
    [[], 'DecisionModel requires a non-empty questions array.'],
    [
      Array.from({ length: 17 }, (_, i) => ({ id: `q${i}`, type: 'boolean', prompt: `Pergunta ${i}` })),
      'DecisionModel supports at most 16 questions per schema.',
    ],
    [[{ id: 'a', type: 'boolean', prompt: '' }], 'Each DecisionModelQuestion must have a non-empty prompt.'],
    [[{ id: ' ', type: 'boolean', prompt: 'É?' }], 'Each DecisionModelQuestion must have a non-empty id.'],
    [
      [{ id: 'a', type: 'boolean', prompt: 'A?' }, { id: 'a', type: 'boolean', prompt: 'B?' }],
      "Duplicate DecisionModelQuestion id: 'a'.",
    ],
    [[{ id: 'a', type: 'choice', prompt: 'Qual?', options: [{ label: 'x' }] }], 'Choice DecisionModelQuestion requires between 2 and 26 options.'],
    [[{ id: 'a', type: 'score', prompt: 'Quanto?', options: [{ label: '1' }] }], 'Score DecisionModelQuestion requires between 2 and 11 levels.'],
    [[{ id: 'a', type: 'score', prompt: 'Quanto?' }], 'Score DecisionModelQuestion requires between 2 and 11 levels.'],
    [[{ id: 'a', type: 'boolean', prompt: 'É?', options: [{ label: 'x' }] }], 'Boolean DecisionModelQuestion must not specify options.'],
    [
      [{ id: 'a', type: 'choice', prompt: 'Qual?', options: [{ label: 'x' }, { label: ' ' }] }],
      'Each DecisionModelOption must have a non-empty label.',
    ],
    [
      [{ id: 'a', type: 'choice', prompt: 'Qual?', options: [{ label: 'x' }, { label: 'x' }] }],
      "Duplicate DecisionModelOption label: 'x'.",
    ],
    [
      [{ type: 'boolean', prompt: 'É?' }],
      "Failed to read the 'questions' property from 'DecisionModelCreateCoreOptions': Failed to read the 'id' property from 'DecisionModelQuestion': Required member is undefined.",
    ],
    [
      [{ id: 'a', type: 'booleano', prompt: 'É?' }],
      "Failed to read the 'questions' property from 'DecisionModelCreateCoreOptions': Failed to read the 'type' property from 'DecisionModelQuestion': The provided value 'booleano' is not a valid enum value of type DecisionModelQuestionType.",
    ],
  ];
  for (const [questions, message] of invalid) {
    const verdict = await validateDocument({ expectedInputs: [{ type: 'text', languages: ['pt'] }], questions: /** @type {any} */ (questions) });
    assert.equal(verdict.ok, false, message);
    if (verdict.ok) continue;
    assert.equal(verdict.name, 'TypeError');
    assert.equal(verdict.message, `${prefix}${message}`);
  }
});

test('type changes and additions keep the schema explicit and the ids unique', () => {
  const edited = questionsToEditor([{ id: 'a', type: 'boolean', prompt: 'É?' }]);
  const asChoice = changeType(edited[0], 'choice');
  assert.equal(asChoice.options.length, 2);
  const asScore = changeType(asChoice, 'score');
  assert.equal(asScore.options.length, 2, 'score starts with explicit levels, never the removed default scale');
  assert.equal(changeType(asScore, 'boolean').options.length, 0);
  // Through boolean and back, the options a user wrote come back (the type control is a segmented
  // control: the arrow keys go through every type), and the stash never reaches the document.
  const written = { ...asChoice, options: [...asChoice.options, { key: 'o-extra', label: 'third', description: 'kept' }] };
  const viaBoolean = changeType(changeType(written, 'boolean'), 'choice');
  assert.deepEqual(viaBoolean.options.map((/** @type {any} */ option) => option.label), written.options.map((/** @type {any} */ option) => option.label));
  assert.deepEqual(changeType(changeType(written, 'boolean'), 'score').options.length, 3);
  assert.deepEqual(Object.keys(questionsFromEditor([changeType(written, 'boolean')])[0]).sort(), ['id', 'prompt', 'type']);
  let questions = addQuestion([], 'choice');
  assert.equal(questions[0].id, 'choice');
  questions = addQuestion(questions, 'choice');
  assert.equal(questions[1].id, 'choice-2');
  assert.notEqual(questions[0].key, questions[1].key);
  assert.equal(canAddOption(changeType(questions[0], 'choice')), true);
  const score = addQuestion([], 'score')[0];
  assert.equal(score.options.length, 2);
});
