// The question schema of the playground (R-07): presets in pt-BR and English, the JSON document
// (schema and input) and the sharing of a schema through the URL.
//
// The validation is NOT reimplemented here: `validateDocument()` asks the Decisions API itself
// (`availability()` of the library's DecisionModel) with the schema being edited, so every message the
// page shows is the library's — the same wording, prefix and order as Chrome's
// (docs/spec/decisions-api-surface.md §4). The limits below only drive the editor's hints and
// buttons; the API still has the final word.
//
// It is the library's class (`LibraryDecisionModel`), not the browser's: the playground runs the
// catalog model the user picked, and the verdict must be about that model (configure({ model })).
//
// Nothing here talks to a server: a document is a JSON object and a share link is its hash.

import { LibraryDecisionModel } from '@som-web/core';

/** The limits of the Decisions API (packages/core/src/validate.js, LIMITS): the editor shows them. */
export const LIMITS = Object.freeze({ questions: 16, choiceMin: 2, choiceMax: 26, scoreMin: 2, scoreMax: 11 });

/** The question types of the API, in the order the editor offers them. */
export const TYPES = Object.freeze(['boolean', 'choice', 'score']);

/**
 * The Laya scores at most 16 options per question (packages/engine/src/models/laya.js), although the
 * API accepts up to 26 for `choice`. The editor says so; the create() error is the library's.
 */
export const LAYA_MAX_OPTIONS = 16;

/** The expected inputs of a document that did not carry them: pt-BR text, as the demo starts. */
export const DEFAULT_INPUTS = Object.freeze([Object.freeze({ type: 'text', languages: Object.freeze(['pt']) })]);

/** The preset the demo opens with; it carries the `refund` question of R-05/R-06. */
export const DEFAULT_PRESET = 'atendimento';

/** The document format written by "Export" and accepted by "Import". */
export const SCHEMA_VERSION = 1;

let counter = 0;
/** A React key for a question or an option, never exported. @param {string} prefix */
const nextKey = (prefix) => `${prefix}-${(counter += 1)}`;

/** @param {unknown} value @returns {any} */
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/** @param {string} label */
function option(label) {
  return { key: nextKey('o'), label, description: '' };
}

/** The initial options of a question type: choice starts with 2 labels, score with 2 explicit levels. @param {'boolean'|'choice'|'score'} type */
function initialOptions(type) {
  if (type === 'choice') return [option('option 1'), option('option 2')];
  if (type === 'score') return [option('1'), option('2')];
  return [];
}

/** @param {{ id: string }[]} questions @param {string} base @returns {string} */
function uniqueId(questions, base) {
  const taken = new Set(questions.map((question) => question.id));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** A new question of the given type, with a unique id. @param {any[]} questions @param {'boolean'|'choice'|'score'} type */
export function addQuestion(questions, type) {
  const base = type === 'boolean' ? 'question' : type === 'choice' ? 'choice' : 'score';
  return [...questions, { key: nextKey('q'), id: uniqueId(questions, base), type, prompt: '', options: initialOptions(type) }];
}

/**
 * The question with another type, keeping what still makes sense. A boolean question has no options,
 * so the ones it drops are kept aside (`stash`, an editor-only key) and come back if the type returns
 * to choice or score: going through the type control with the arrow keys loses nothing.
 * @param {any} question @param {'boolean'|'choice'|'score'} type
 */
export function changeType(question, type) {
  if (question.type === type) return question;
  if (type === 'boolean') return { ...question, type, options: [], stash: question.options.length > 0 ? question.options : question.stash };
  if (question.options.length > 0) return { ...question, type };
  if (Array.isArray(question.stash) && question.stash.length > 0) return { ...question, type, options: question.stash, stash: undefined };
  return { ...question, type, options: initialOptions(type) };
}

/** Whether the "add option" button may add another option. @param {{ type: string, options: any[] }} question */
export function canAddOption(question) {
  if (question.type === 'choice') return question.options.length < LIMITS.choiceMax;
  if (question.type === 'score') return question.options.length < LIMITS.scoreMax;
  return false;
}

/**
 * The editor's questions in the document form: the JSON the API receives. Boolean questions carry no
 * options, choice and score carry their explicit options, and an empty description is omitted.
 * @param {any[]} questions
 */
export function questionsFromEditor(questions) {
  return questions.map((question) => {
    /** @type {any} */
    const out = { id: question.id, type: question.type, prompt: question.prompt };
    if (question.type !== 'boolean') {
      out.options = question.options.map((/** @type {any} */ candidate) => (
        candidate.description ? { label: candidate.label, description: candidate.description } : { label: candidate.label }
      ));
    }
    return out;
  });
}

/**
 * The editor's questions from a document of the API form. Only call it after `validateDocument()` said
 * yes: the types and the options are then the API's (already converted from what the user wrote).
 * @param {any[]} questions
 */
export function questionsToEditor(questions) {
  return questions.map((question) => {
    const options = question.type === 'boolean' ? [] : (Array.isArray(question.options) ? question.options : []);
    return {
      key: nextKey('q'),
      id: String(question.id ?? ''),
      type: question.type,
      prompt: String(question.prompt ?? ''),
      options: options.map((/** @type {any} */ candidate) => ({
        key: nextKey('o'),
        label: String(candidate?.label ?? ''),
        description: candidate?.description === undefined || candidate?.description === null ? '' : String(candidate.description),
      })),
    };
  });
}

/**
 * The document the page exports, imports and shares. `results` (the decisions of the session) is
 * optional and left out of a share link, which carries only the schema and the input.
 * @param {{ name: string, expectedInputs: any[], questions: any[], input: string, results?: any[] }} state
 */
export function documentFromEditor({ name, expectedInputs, questions, input, results = [] }) {
  /** @type {any} */
  const document = {
    schemaVersion: SCHEMA_VERSION,
    name,
    expectedInputs: clone(expectedInputs),
    questions: questionsFromEditor(questions),
    input: String(input ?? ''),
  };
  if (results.length > 0) {
    document.results = results.map((/** @type {any} */ entry) => ({
      at: entry.at,
      input: entry.input,
      questions: entry.questions ?? [],
      result: entry.result,
      elapsedMs: entry.elapsedMs,
      // The model that decided (the playground lets the user pick one): id and name.
      ...(entry.model && typeof entry.model === 'object' ? { model: { id: String(entry.model.id ?? ''), name: String(entry.model.name ?? entry.model.id ?? '') } } : {}),
    }));
  }
  return document;
}

/** The text "Export" fills the textarea with. @param {any} document */
export function serializeDocument(document) {
  return `${JSON.stringify(document, null, 2)}\n`;
}

/**
 * Parses the JSON of the textarea or of a share link: only the shape is checked here; the API says
 * whether the schema is valid (`validateDocument`). Returns the raw questions, exactly as read, so
 * the API sees (and reports on) what the user wrote.
 * @param {unknown} text
 */
export function parseDocument(text) {
  /** @type {any} */
  let value;
  try {
    value = JSON.parse(String(text));
  } catch (error) {
    return { ok: /** @type {const} */ (false), error: `Invalid JSON: ${/** @type {Error} */ (error).message}` };
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: /** @type {const} */ (false), error: 'The JSON must be an object with "questions" and "input".' };
  }
  if (!Array.isArray(value.questions)) {
    return { ok: /** @type {const} */ (false), error: 'The JSON needs a "questions" array with the schema.' };
  }
  const badQuestion = value.questions.findIndex((/** @type {unknown} */ question) => question === null || typeof question !== 'object' || Array.isArray(question));
  if (badQuestion >= 0) {
    return { ok: /** @type {const} */ (false), error: `Question ${badQuestion + 1} of the JSON is not an object.` };
  }
  const expectedInputs = value.expectedInputs === undefined ? clone(DEFAULT_INPUTS) : value.expectedInputs;
  if (!Array.isArray(expectedInputs)) {
    return { ok: /** @type {const} */ (false), error: 'The "expectedInputs" of the JSON must be an array.' };
  }
  if (value.input !== undefined && typeof value.input !== 'string') {
    return { ok: /** @type {const} */ (false), error: 'The "input" of the JSON must be a string.' };
  }
  const results = Array.isArray(value.results)
    ? value.results.filter((/** @type {any} */ entry) => entry !== null && typeof entry === 'object' && entry.result !== null && typeof entry.result === 'object')
    : [];
  return {
    ok: /** @type {const} */ (true),
    document: {
      schemaVersion: SCHEMA_VERSION,
      name: typeof value.name === 'string' && value.name.trim() !== '' ? value.name : 'Imported',
      expectedInputs,
      questions: value.questions,
      input: value.input ?? '',
      results,
    },
  };
}

/**
 * The API's own verdict on a document: `availability()` validates the questions with Chrome's
 * `ValidateQuestions` before anything else, so a refusal carries the exact message the page shows.
 * A valid schema is ok even when the device answers "unavailable" (that is the model, not the JSON).
 * @param {{ expectedInputs: any[], questions: any[] }} document
 */
export async function validateDocument(document) {
  try {
    const availability = await LibraryDecisionModel.availability({ expectedInputs: document.expectedInputs, questions: document.questions });
    return { ok: /** @type {const} */ (true), availability };
  } catch (error) {
    return {
      ok: /** @type {const} */ (false),
      name: /** @type {Error} */ (error)?.name ?? 'Error',
      message: String(/** @type {Error} */ (error)?.message ?? error),
    };
  }
}

/**
 * A share link is the document (schema and input, no results) in the hash: the page never sends it to
 * a server. @param {any} document
 */
export function shareHash(document) {
  /** @type {any} */
  const shared = { schemaVersion: SCHEMA_VERSION, name: document.name, expectedInputs: document.expectedInputs, questions: document.questions, input: document.input };
  return `#s=${encodeURIComponent(JSON.stringify(shared))}`;
}

/**
 * The document of a share link in `location.hash`, or null when there is none. The same shape checks
 * of `parseDocument` apply; the API validation happens before the page uses it.
 * @param {string} hash
 */
export function readShare(hash) {
  const prefix = '#s=';
  const value = String(hash ?? '');
  if (!value.startsWith(prefix)) return null;
  try {
    return parseDocument(decodeURIComponent(value.slice(prefix.length)));
  } catch {
    return { ok: /** @type {const} */ (false), error: 'The link does not carry a readable schema.' };
  }
}

// ---------------------------------------------------------------------------------------------
// The presets: the four themes of C-09 (customer support, healthcare, commerce and casual messages) in pt-BR
// and in English. Every preset has the three question types, the explicit options score requires,
// and a sample input the visitor can decide right away.

/** @type {Array<{ id: string, label: string, document: any }>} */
const PRESETS = [
  {
    id: 'atendimento',
    label: 'Customer support (pt-BR)',
    document: {
      name: 'Atendimento',
      expectedInputs: [{ type: 'text', languages: ['pt'] }],
      input: 'Fui cobrado duas vezes pelo meu pedido e quero o meu dinheiro de volta.',
      questions: [
        { id: 'refund', type: 'boolean', prompt: 'O cliente está pedindo reembolso?' },
        {
          id: 'topic',
          type: 'choice',
          prompt: 'Sobre o que é a mensagem?',
          options: [
            { label: 'cobrança', description: 'cobrança indevida, pagamento duplicado ou problema com a fatura' },
            { label: 'entrega', description: 'prazo, rastreio ou pedido que não chegou' },
            { label: 'defeito no produto', description: 'produto com defeito, danificado ou incompleto' },
            { label: 'cancelamento', description: 'o cliente quer cancelar o pedido ou a assinatura' },
            { label: 'troca', description: 'o cliente quer trocar o produto' },
            { label: 'outro' },
          ],
        },
        {
          id: 'urgency',
          type: 'score',
          prompt: 'Qual é a urgência da mensagem?',
          options: [
            { label: '1', description: 'pode esperar, é só uma dúvida ou um elogio' },
            { label: '2', description: 'pouca urgência' },
            { label: '3', description: 'precisa de resposta nos próximos dias' },
            { label: '4', description: 'urgente, o cliente está prejudicado' },
            { label: '5', description: 'precisa de resposta imediata, há prejuízo grave ou risco' },
          ],
        },
      ],
    },
  },
  {
    id: 'saude',
    label: 'Healthcare — triage (pt-BR)',
    document: {
      name: 'Saúde — triagem',
      expectedInputs: [{ type: 'text', languages: ['pt'] }],
      input: 'Estou com dor no peito desde ontem à noite e falta de ar. Preciso de atendimento hoje.',
      questions: [
        { id: 'emergencia', type: 'boolean', prompt: 'A pessoa descreve uma situação de emergência médica?' },
        {
          id: 'pedido',
          type: 'choice',
          prompt: 'O que a pessoa está pedindo?',
          options: [
            { label: 'marcar consulta' },
            { label: 'resultado de exame' },
            { label: 'remarcar ou cancelar' },
            { label: 'preparo de exame' },
            { label: 'receita ou medicamento' },
          ],
        },
        {
          id: 'especialidade',
          type: 'choice',
          prompt: 'Que especialidade médica a mensagem pede?',
          options: [
            { label: 'cardiologia' },
            { label: 'dermatologia' },
            { label: 'ortopedia' },
            { label: 'pediatria' },
            { label: 'ginecologia' },
            { label: 'oftalmologia' },
            { label: 'clínica geral' },
          ],
        },
        {
          id: 'dor',
          type: 'score',
          prompt: 'Qual é a intensidade da dor ou do desconforto descrito?',
          options: [
            { label: '1', description: 'nenhuma dor ou incômodo leve' },
            { label: '2', description: 'incômodo que não atrapalha o dia' },
            { label: '3', description: 'dor moderada, atrapalha algumas atividades' },
            { label: '4', description: 'dor forte, difícil de aguentar' },
            { label: '5', description: 'dor insuportável' },
          ],
        },
      ],
    },
  },
  {
    id: 'comercio',
    label: 'Commerce (pt-BR)',
    document: {
      name: 'Comércio',
      expectedInputs: [{ type: 'text', languages: ['pt'] }],
      input: 'O produto chegou antes do prazo e é exatamente como na foto. Adorei!',
      questions: [
        { id: 'positiva', type: 'boolean', prompt: 'A avaliação do produto é positiva?' },
        {
          id: 'aspecto',
          type: 'choice',
          prompt: 'Qual aspecto a avaliação critica?',
          options: [
            { label: 'preço' },
            { label: 'qualidade' },
            { label: 'entrega' },
            { label: 'atendimento' },
            { label: 'nenhum, a avaliação não critica nada' },
          ],
        },
        {
          id: 'nota',
          type: 'score',
          prompt: 'Que nota, de 1 a 5 estrelas, o comprador daria?',
          options: [
            { label: '1', description: 'uma estrela' },
            { label: '2', description: 'duas estrelas' },
            { label: '3', description: 'três estrelas' },
            { label: '4', description: 'quatro estrelas' },
            { label: '5', description: 'cinco estrelas' },
          ],
        },
      ],
    },
  },
  {
    id: 'informal',
    label: 'Casual messages (pt-BR)',
    document: {
      name: 'Mensagens informais',
      expectedInputs: [{ type: 'text', languages: ['pt'] }],
      input: 'Bora jogar bola no sábado? O time tá completo, só falta você!',
      questions: [
        { id: 'convite', type: 'boolean', prompt: 'A mensagem é um convite para fazer algo junto?' },
        {
          id: 'tom',
          type: 'choice',
          prompt: 'Qual é o tom da mensagem?',
          options: [{ label: 'alegre' }, { label: 'triste' }, { label: 'irritado' }, { label: 'neutro' }],
        },
        {
          id: 'tema',
          type: 'choice',
          prompt: 'Sobre o que é a mensagem?',
          options: [
            { label: 'futebol' },
            { label: 'trabalho' },
            { label: 'família' },
            { label: 'comida' },
            { label: 'viagem' },
            { label: 'estudos' },
            { label: 'saúde' },
            { label: 'outro' },
          ],
        },
        {
          id: 'positividade',
          type: 'score',
          prompt: 'Quão positiva é a mensagem?',
          options: [
            { label: '1', description: 'muito negativa' },
            { label: '2', description: 'negativa' },
            { label: '3', description: 'neutra' },
            { label: '4', description: 'positiva' },
            { label: '5', description: 'muito positiva' },
          ],
        },
      ],
    },
  },
  {
    id: 'support',
    label: 'Customer support (English)',
    document: {
      name: 'Customer support',
      expectedInputs: [{ type: 'text', languages: ['en'] }],
      input: 'I was charged twice for my order and I want my money back.',
      questions: [
        { id: 'refund', type: 'boolean', prompt: 'Is the customer asking for a refund?' },
        {
          id: 'topic',
          type: 'choice',
          prompt: 'What is the message about?',
          options: [
            { label: 'billing', description: 'wrong charge, duplicate payment or an invoice problem' },
            { label: 'delivery', description: 'deadline, tracking or an order that did not arrive' },
            { label: 'product defect', description: 'a broken, damaged or incomplete product' },
            { label: 'cancellation', description: 'the customer wants to cancel the order or the subscription' },
            { label: 'exchange', description: 'the customer wants to exchange the product' },
            { label: 'other' },
          ],
        },
        {
          id: 'urgency',
          type: 'score',
          prompt: 'How urgent is the message?',
          options: [
            { label: '1', description: 'it can wait, it is just a question or a compliment' },
            { label: '2', description: 'little urgency' },
            { label: '3', description: 'needs an answer in the next few days' },
            { label: '4', description: 'urgent, the customer is being harmed' },
            { label: '5', description: 'needs an immediate answer, there is serious harm or risk' },
          ],
        },
      ],
    },
  },
  {
    id: 'healthcare',
    label: 'Healthcare — triage (English)',
    document: {
      name: 'Healthcare — triage',
      expectedInputs: [{ type: 'text', languages: ['en'] }],
      input: 'I have had chest pain since last night and I am short of breath. I need to be seen today.',
      questions: [
        { id: 'emergency', type: 'boolean', prompt: 'Is the person describing a medical emergency?' },
        {
          id: 'request',
          type: 'choice',
          prompt: 'What is the person asking for?',
          options: [
            { label: 'book an appointment' },
            { label: 'test result' },
            { label: 'reschedule or cancel' },
            { label: 'test preparation' },
            { label: 'prescription or medication' },
          ],
        },
        {
          id: 'specialty',
          type: 'choice',
          prompt: 'Which medical specialty does the message ask for?',
          options: [
            { label: 'cardiology' },
            { label: 'dermatology' },
            { label: 'orthopedics' },
            { label: 'pediatrics' },
            { label: 'gynecology' },
            { label: 'ophthalmology' },
            { label: 'general practice' },
          ],
        },
        {
          id: 'pain',
          type: 'score',
          prompt: 'How intense is the pain or discomfort described?',
          options: [
            { label: '1', description: 'no pain or a mild discomfort' },
            { label: '2', description: 'a discomfort that does not get in the way of the day' },
            { label: '3', description: 'moderate pain, some activities are harder' },
            { label: '4', description: 'severe pain, hard to bear' },
            { label: '5', description: 'unbearable pain' },
          ],
        },
      ],
    },
  },
  {
    id: 'commerce',
    label: 'Commerce (English)',
    document: {
      name: 'Commerce',
      expectedInputs: [{ type: 'text', languages: ['en'] }],
      input: 'The product arrived before the deadline and it looks exactly like the picture. I love it!',
      questions: [
        { id: 'positive', type: 'boolean', prompt: 'Is the product review positive?' },
        {
          id: 'aspect',
          type: 'choice',
          prompt: 'Which aspect does the review criticize?',
          options: [
            { label: 'price' },
            { label: 'quality' },
            { label: 'delivery' },
            { label: 'customer service' },
            { label: 'none, the review does not criticize anything' },
          ],
        },
        {
          id: 'rating',
          type: 'score',
          prompt: 'What rating, from 1 to 5 stars, would the buyer give?',
          options: [
            { label: '1', description: 'one star' },
            { label: '2', description: 'two stars' },
            { label: '3', description: 'three stars' },
            { label: '4', description: 'four stars' },
            { label: '5', description: 'five stars' },
          ],
        },
      ],
    },
  },
  {
    id: 'casual',
    label: 'Casual messages (English)',
    document: {
      name: 'Casual messages',
      expectedInputs: [{ type: 'text', languages: ['en'] }],
      input: 'Want to play soccer on Saturday? The team is almost complete, we only need you!',
      questions: [
        { id: 'invitation', type: 'boolean', prompt: 'Is the message an invitation to do something together?' },
        {
          id: 'tone',
          type: 'choice',
          prompt: 'What is the tone of the message?',
          options: [{ label: 'happy' }, { label: 'sad' }, { label: 'annoyed' }, { label: 'neutral' }],
        },
        {
          id: 'subject',
          type: 'choice',
          prompt: 'What is the message about?',
          options: [
            { label: 'soccer' },
            { label: 'work' },
            { label: 'family' },
            { label: 'food' },
            { label: 'travel' },
            { label: 'studies' },
            { label: 'health' },
            { label: 'other' },
          ],
        },
        {
          id: 'positivity',
          type: 'score',
          prompt: 'How positive is the message?',
          options: [
            { label: '1', description: 'very negative' },
            { label: '2', description: 'negative' },
            { label: '3', description: 'neutral' },
            { label: '4', description: 'positive' },
            { label: '5', description: 'very positive' },
          ],
        },
      ],
    },
  },
];

/** The presets the editor offers, in the order of the list. */
export function presetList() {
  return PRESETS.map(({ id, label }) => ({ id, label }));
}

/**
 * The editor state of a preset: the questions with their editor keys, the sample input and the
 * expected inputs of the language. @param {string} id
 */
export function presetDocument(id) {
  const preset = PRESETS.find((candidate) => candidate.id === id) ?? PRESETS[0];
  const document = clone(preset.document);
  return {
    presetId: preset.id,
    name: document.name,
    expectedInputs: document.expectedInputs,
    input: document.input,
    questions: questionsToEditor(document.questions),
  };
}
