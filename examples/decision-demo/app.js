/* global DecisionModel -- the Decisions API: the browser's own, or the one decisions.js installs */
// The demo page. Only the Decisions API: DecisionModel.availability(), DecisionModel.create() (with
// the download monitor), model.decide() and model.destroy(). The same code runs on the browser's own
// DecisionModel; decisions.js gives one to browsers that have none.
//
// <body data-state> says where the page is (loading, unavailable, needs-download, downloading, ready,
// deciding, decided, error) and <body data-decisions> how many decisions it made: the automated test
// (test/no-network.mjs) reads them.

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const status = $('status');
const setState = (/** @type {string} */ state, /** @type {string} */ text) => {
  document.body.dataset.state = state;
  status.textContent = text;
};

/** Examples in English and in Portuguese: the model is multilingual (ADR 0014). */
const PRESETS = [
  {
    name: 'Customer support: refund request',
    input: 'I was charged twice for my last purchase and I need this resolved today, otherwise I am cancelling my account.',
    questions: [
      { type: 'boolean', prompt: 'Is the customer asking for a refund?' },
      { type: 'choice', prompt: 'What is the message mainly about?', options: [['billing', 'Charges, invoices or refunds'], ['delivery', 'Shipping time or tracking'], ['account', 'Login, password, profile or sign-up'], ['other', 'Anything else']] },
      { type: 'score', prompt: 'From 1 (low) to 5 (high), how urgent is the message?' },
    ],
  },
  {
    name: 'Product review',
    input: 'The headphones sound great and the battery lasts all week, but the ear pads started peeling after a month.',
    questions: [
      { type: 'choice', prompt: 'What is the overall sentiment of the review?', options: [['positive', ''], ['negative', ''], ['mixed', 'Both good and bad points']] },
      { type: 'boolean', prompt: 'Does the review mention a quality problem?' },
      { type: 'score', prompt: 'From 1 (terrible) to 5 (excellent), how would the reviewer rate it?' },
    ],
  },
  {
    name: 'Calendar: meeting request',
    input: 'Can we move Thursday\'s meeting to next week? Something urgent came up with the launch.',
    questions: [
      { type: 'boolean', prompt: 'Does the sender want to reschedule a meeting?' },
      { type: 'choice', prompt: 'Which reply fits best?', options: [['accept', 'Agree to the change'], ['propose', 'Suggest another time'], ['decline', 'Keep the original time']] },
    ],
  },
  {
    name: 'Portuguese: support ticket',
    input: 'Fui cobrado duas vezes na última compra e preciso resolver isso hoje, senão vou cancelar a minha conta.',
    questions: [
      { type: 'boolean', prompt: 'O cliente pede reembolso?' },
      { type: 'choice', prompt: 'Qual é o assunto da mensagem?', options: [['pagamento', 'Cobrança, fatura ou estorno'], ['entrega', 'Prazo, rastreio ou extravio'], ['outro', 'Qualquer outro assunto']] },
    ],
  },
];

const TYPE_NAMES = { boolean: 'yes or no', choice: 'choice', score: 'score from 1 to 5' };
/** RFC-0003: a score question needs its explicit levels; there is no default "1"–"5" scale. */
const SCORE_LEVELS = ['1', '2', '3', '4', '5'];
/** @type {{ type: string, prompt: string, options?: string[][] }[]} */
let questions = [];

function renderQuestions() {
  const box = $('questions');
  box.replaceChildren();
  questions.forEach((q, index) => {
    const card = document.createElement('fieldset');
    card.className = 'question';
    const legend = document.createElement('legend');
    legend.textContent = `${index + 1}. ${TYPE_NAMES[/** @type {keyof typeof TYPE_NAMES} */ (q.type)]}`;
    const prompt = document.createElement('input');
    prompt.type = 'text';
    prompt.value = q.prompt;
    prompt.setAttribute('aria-label', `Question ${index + 1}`);
    prompt.addEventListener('input', () => {
      q.prompt = prompt.value;
      changed();
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'link';
    remove.textContent = 'remover';
    remove.addEventListener('click', () => {
      questions.splice(index, 1);
      renderQuestions();
      changed();
    });
    card.append(legend, prompt);
    if (q.type === 'choice') {
      const options = document.createElement('textarea');
      options.rows = Math.max(2, (q.options ?? []).length);
      options.value = (q.options ?? []).map(([label, description]) => (description ? `${label}: ${description}` : label)).join('\n');
      options.setAttribute('aria-label', `Options for question ${index + 1}, one per line (label: description)`);
      options.addEventListener('input', () => {
        q.options = options.value.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
          const at = line.indexOf(':');
          return at < 0 ? [line, ''] : [line.slice(0, at).trim(), line.slice(at + 1).trim()];
        });
        changed();
      });
      const hint = document.createElement('small');
      hint.textContent = 'One option per line: label, or label: description.';
      card.append(options, hint);
    }
    card.append(remove);
    box.append(card);
  });
}

/** The one model of the project (ADR 0014/0015): the multilingual Laya, from the catalog. */
const SIZE = '≈ 644 MB';

/** The create() options for the current questions. */
function schema() {
  return {
    // Portuguese among the expected languages: the library picks a model that covers it (laya-multilingual).
    expectedInputs: [{ type: 'text', languages: ['pt', 'en'] }],
    questions: questions.map((q, index) => ({
      id: `q${index + 1}`,
      type: q.type,
      prompt: q.prompt,
      ...(q.type === 'choice'
        ? { options: (q.options ?? []).map(([label, description]) => (description ? { label, description } : { label })) }
        : q.type === 'score' ? { options: SCORE_LEVELS.map((label) => ({ label })) } : {}),
    })),
  };
}

function loadPreset(index) {
  const preset = PRESETS[index];
  /** @type {HTMLTextAreaElement} */ ($('input')).value = preset.input;
  questions = preset.questions.map((q) => ({ ...q, options: q.options?.map((o) => [...o]) }));
  renderQuestions();
  changed();
}

/** @type {any} */
let session = null;
let sessionKey = '';
let busy = false;

/** The questions changed: the next decision needs a new session. */
function changed() {
  $('results').replaceChildren(Object.assign(document.createElement('p'), { className: 'muted', textContent: 'The answers appear here.' }));
}

/**
 * A session for the current questions; a new one when they changed. With `gesture`, a model that is
 * not here yet is downloaded (Chrome asks for a user gesture to start a download).
 * @param {boolean} gesture
 */
async function sessionFor(gesture) {
  const options = schema();
  const key = JSON.stringify(options);
  if (session && key === sessionKey) return session;
  session?.destroy();
  session = null;
  const availability = await DecisionModel.availability(options);
  if (availability === 'unavailable') {
    setState('unavailable', 'The model is not available on this device (WebGPU is required).');
    return null;
  }
  if ((availability === 'downloadable' || availability === 'downloading') && !gesture) {
    setState('needs-download', 'The model is not on this device yet: tap “Download the model”.');
    $('download').hidden = false;
    return null;
  }
  const progress = /** @type {HTMLProgressElement} */ ($('progress'));
  if (availability !== 'available') {
    setState('downloading', 'Downloading the model…');
    progress.hidden = false;
  }
  session = await DecisionModel.create({
    ...options,
    monitor(m) {
      m.addEventListener('downloadprogress', (/** @type {any} */ e) => {
        progress.value = e.loaded;
        if (availability !== 'available') status.textContent = `Downloading the model… ${Math.round(e.loaded * 100)}%`;
      });
    },
  });
  sessionKey = key;
  progress.hidden = true;
  $('download').hidden = true;
  return session;
}

/** @param {Record<string, any>} result */
function showResults(result) {
  const box = $('results');
  box.replaceChildren();
  const asked = schema().questions;
  for (const q of asked) {
    const r = result[q.id];
    if (!r) continue;
    const card = document.createElement('article');
    card.className = 'answer';
    const title = document.createElement('h3');
    title.textContent = q.prompt;
    const main = document.createElement('p');
    main.className = 'pick';
    const label = q.type === 'boolean' ? (r.label === 'true' ? 'yes' : 'no') : r.label;
    // RFC-0003: the API's score is 0-based (0 … 4); the demo shows it on the 1–5 scale of its options.
    main.textContent = q.type === 'score' && typeof r.score === 'number'
      ? `${label} (expected level ${(r.score + 1).toFixed(2)} of ${SCORE_LEVELS.length}) · confidence ${(r.confidence * 100).toFixed(0)}%`
      : `${label} · confidence ${(r.confidence * 100).toFixed(0)}%`;
    const bars = document.createElement('div');
    bars.className = 'bars';
    for (const [name, p] of Object.entries(/** @type {Record<string, number>} */ (r.probabilities))) {
      const row = document.createElement('div');
      row.className = 'bar';
      const tag = document.createElement('span');
      tag.textContent = q.type === 'boolean' ? (name === 'true' ? 'yes' : 'no') : name;
      const meter = document.createElement('meter');
      meter.min = 0;
      meter.max = 1;
      meter.value = p;
      const value = document.createElement('span');
      value.textContent = `${(p * 100).toFixed(1)}%`;
      row.append(tag, meter, value);
      bars.append(row);
    }
    card.append(title, main, bars);
    box.append(card);
  }
}

/** @param {boolean} gesture */
async function decide(gesture) {
  if (busy) return;
  busy = true;
  /** @type {HTMLButtonElement} */ ($('decide')).disabled = true;
  try {
    const model = await sessionFor(gesture);
    if (!model) return;
    setState('deciding', 'Deciding…');
    const input = /** @type {HTMLTextAreaElement} */ ($('input')).value;
    const t0 = performance.now();
    const result = await model.decide(input);
    const ms = performance.now() - t0;
    showResults(result);
    document.body.dataset.decisions = String(Number(document.body.dataset.decisions ?? 0) + 1);
    $('timing').textContent = `Decided in ${ms.toFixed(0)} ms, on this device.`;
    setState('decided', 'Ready. Change the text or the questions and decide again.');
  } catch (error) {
    const e = /** @type {any} */ (error);
    setState('error', `${e?.name ?? 'Error'}: ${e?.message ?? e}`);
  } finally {
    busy = false;
    /** @type {HTMLButtonElement} */ ($('decide')).disabled = false;
  }
}

function addQuestion(/** @type {string} */ type) {
  questions.push(type === 'choice' ? { type, prompt: 'Which option fits best?', options: [['first', ''], ['second', '']] } : { type, prompt: type === 'score' ? 'From 1 (low) to 5 (high), how strong is it?' : 'Is it true?' });
  renderQuestions();
  changed();
}

async function main() {
  if (!('DecisionModel' in globalThis)) {
    setState('unavailable', 'This browser does not have the Decisions API and the library did not load.');
    return;
  }
  const presets = /** @type {HTMLSelectElement} */ ($('presets'));
  PRESETS.forEach((p, i) => presets.append(new Option(p.name, String(i))));
  presets.addEventListener('change', () => loadPreset(Number(presets.value)));
  $('add-boolean').addEventListener('click', () => addQuestion('boolean'));
  $('add-choice').addEventListener('click', () => addQuestion('choice'));
  $('add-score').addEventListener('click', () => addQuestion('score'));
  $('input').addEventListener('input', changed);
  $('download').addEventListener('click', () => decide(true));
  $('decide').addEventListener('click', () => decide(false));
  loadPreset(0);
  await refresh();
}

/** The state of the chosen model on this device: ready, to download, or unavailable. */
async function refresh() {
  $('download').textContent = `Download the model (${SIZE}) and decide`;
  const availability = await DecisionModel.availability(schema());
  if (availability === 'unavailable') {
    /** @type {HTMLButtonElement} */ ($('decide')).disabled = true;
    $('download').hidden = true;
    setState('unavailable', 'The model is not available on this device (WebGPU is required).');
    return;
  }
  /** @type {HTMLButtonElement} */ ($('decide')).disabled = false;
  if (availability === 'available') {
    $('download').hidden = true;
    setState('ready', 'Model on this device. Tap “Decide”.');
  } else {
    $('download').hidden = false;
    setState('needs-download', 'The model is not on this device yet: tap “Download the model”.');
  }
}

main().catch((error) => setState('error', String(error)));
