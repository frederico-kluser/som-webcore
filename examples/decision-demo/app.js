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

/** Examples in English, the language the model declares. */
const PRESETS = [
  {
    name: 'Atendimento: pedido de reembolso',
    input: 'I was charged twice for my last order and I need this fixed today, otherwise I will cancel my account.',
    questions: [
      { type: 'boolean', prompt: 'Does the customer ask for a refund?' },
      { type: 'choice', prompt: 'What is the message mainly about?', options: [['billing', 'Charges, invoices, payments or refunds'], ['delivery', 'Shipping time, tracking, lost or damaged parcels'], ['account', 'Login, password, profile or account settings'], ['other', 'Anything else']] },
      { type: 'score', prompt: 'From 1 (low) to 5 (high), how urgent is the message?' },
    ],
  },
  {
    name: 'Avaliação de produto',
    input: 'The headphones sound great and the battery lasts all week, but the ear cushions started peeling after a month.',
    questions: [
      { type: 'choice', prompt: 'What is the overall sentiment of the review?', options: [['positive', ''], ['negative', ''], ['mixed', 'Both good and bad points']] },
      { type: 'boolean', prompt: 'Does the review mention a quality problem?' },
      { type: 'score', prompt: 'From 1 (worst) to 5 (best), what rating would the reviewer give?' },
    ],
  },
  {
    name: 'Agenda: pedido de reunião',
    input: 'Can we move our Thursday call to next week? Something urgent came up with the launch.',
    questions: [
      { type: 'boolean', prompt: 'Does the sender want to reschedule a meeting?' },
      { type: 'choice', prompt: 'Which reply fits best?', options: [['accept', 'Agree to the change'], ['propose', 'Suggest another time'], ['decline', 'Keep the original time']] },
    ],
  },
];

const TYPE_NAMES = { boolean: 'sim ou não', choice: 'escolha', score: 'nota de 1 a 5' };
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
    prompt.setAttribute('aria-label', `Pergunta ${index + 1}`);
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
      options.setAttribute('aria-label', `Opções da pergunta ${index + 1}, uma por linha (rótulo: descrição)`);
      options.addEventListener('input', () => {
        q.options = options.value.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
          const at = line.indexOf(':');
          return at < 0 ? [line, ''] : [line.slice(0, at).trim(), line.slice(at + 1).trim()];
        });
        changed();
      });
      const hint = document.createElement('small');
      hint.textContent = 'Uma opção por linha: rótulo, ou rótulo: descrição.';
      card.append(options, hint);
    }
    card.append(remove);
    box.append(card);
  });
}

/** The model the page asks for: "speed" (the default, the smallest) or "multilingual" (the Laya, ADR 0014). */
const chosen = () => /** @type {HTMLSelectElement} */ ($('model')).value;
const SIZES = { speed: '≈ 22 MB', multilingual: '≈ 644 MB' };

/** The create() options for the current questions. */
function schema() {
  const model = chosen();
  return {
    // Portuguese among the expected languages: the library picks a model that covers it (laya-multilingual).
    expectedInputs: [{ type: 'text', languages: model === 'multilingual' ? ['pt', 'en'] : ['en'] }],
    // preference: "capability" picks the largest model that covers the languages; the default stays the smallest.
    ...(model === 'speed' ? {} : { preference: 'capability' }),
    questions: questions.map((q, index) => ({
      id: `q${index + 1}`,
      type: q.type,
      prompt: q.prompt,
      ...(q.type === 'choice' ? { options: (q.options ?? []).map(([label, description]) => (description ? { label, description } : { label })) } : {}),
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
  $('results').replaceChildren(Object.assign(document.createElement('p'), { className: 'muted', textContent: 'As respostas aparecem aqui.' }));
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
    setState('unavailable', 'O modelo não está disponível neste aparelho (é preciso WebGPU).');
    return null;
  }
  if ((availability === 'downloadable' || availability === 'downloading') && !gesture) {
    setState('needs-download', 'O modelo ainda não está neste aparelho: toque em “Baixar o modelo”.');
    $('download').hidden = false;
    return null;
  }
  const progress = /** @type {HTMLProgressElement} */ ($('progress'));
  if (availability !== 'available') {
    setState('downloading', 'Baixando o modelo…');
    progress.hidden = false;
  }
  session = await DecisionModel.create({
    ...options,
    monitor(m) {
      m.addEventListener('downloadprogress', (/** @type {any} */ e) => {
        progress.value = e.loaded;
        if (availability !== 'available') status.textContent = `Baixando o modelo… ${Math.round(e.loaded * 100)}%`;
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
    const label = q.type === 'boolean' ? (r.label === 'true' ? 'sim' : 'não') : r.label;
    main.textContent = q.type === 'score' && typeof r.expectedScore === 'number'
      ? `${label} (esperado ${r.expectedScore.toFixed(2)}) · confiança ${(r.confidence * 100).toFixed(0)}%`
      : `${label} · confiança ${(r.confidence * 100).toFixed(0)}%`;
    const bars = document.createElement('div');
    bars.className = 'bars';
    for (const [name, p] of Object.entries(/** @type {Record<string, number>} */ (r.probabilities))) {
      const row = document.createElement('div');
      row.className = 'bar';
      const tag = document.createElement('span');
      tag.textContent = q.type === 'boolean' ? (name === 'true' ? 'sim' : 'não') : name;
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
    setState('deciding', 'Decidindo…');
    const input = /** @type {HTMLTextAreaElement} */ ($('input')).value;
    const t0 = performance.now();
    const result = await model.decide(input);
    const ms = performance.now() - t0;
    showResults(result);
    document.body.dataset.decisions = String(Number(document.body.dataset.decisions ?? 0) + 1);
    $('timing').textContent = `Decidido em ${ms.toFixed(0)} ms, neste aparelho.`;
    setState('decided', 'Pronto. Mude o texto ou as perguntas e decida de novo.');
  } catch (error) {
    const e = /** @type {any} */ (error);
    setState('error', `${e?.name ?? 'Erro'}: ${e?.message ?? e}`);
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
    setState('unavailable', 'Este navegador não tem a Decisions API e a biblioteca não carregou.');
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
  const model = /** @type {HTMLSelectElement} */ ($('model'));
  const asked = new URLSearchParams(location.search).get('modelo');
  // ?modelo=laya was the English Laya, which left the catalog (ADR 0014): both links now open the multilingual one.
  if (asked === 'laya' || asked === 'laya-multilingue') model.value = 'multilingual';
  model.addEventListener('change', () => {
    session?.destroy();
    session = null;
    sessionKey = '';
    changed();
    refresh().catch((error) => setState('error', String(error)));
  });
  await refresh();
}

/** The state of the chosen model on this device: ready, to download, or unavailable. */
async function refresh() {
  $('download').textContent = `Baixar o modelo (${SIZES[/** @type {keyof typeof SIZES} */ (chosen())] ?? SIZES.speed}) e decidir`;
  const availability = await DecisionModel.availability(schema());
  if (availability === 'unavailable') {
    /** @type {HTMLButtonElement} */ ($('decide')).disabled = true;
    $('download').hidden = true;
    setState('unavailable', 'O modelo não está disponível neste aparelho (é preciso WebGPU).');
    return;
  }
  /** @type {HTMLButtonElement} */ ($('decide')).disabled = false;
  if (availability === 'available') {
    $('download').hidden = true;
    setState('ready', 'Modelo neste aparelho. Toque em “Decidir”.');
  } else {
    $('download').hidden = false;
    setState('needs-download', 'O modelo ainda não está neste aparelho: toque em “Baixar o modelo”.');
  }
}

main().catch((error) => setState('error', String(error)));
