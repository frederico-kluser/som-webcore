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

/** Examples in Portuguese and in English: the model is multilingual (ADR 0014). */
const PRESETS = [
  {
    name: 'Atendimento: pedido de reembolso',
    input: 'Fui cobrado duas vezes na última compra e preciso resolver isso hoje, senão vou cancelar a minha conta.',
    questions: [
      { type: 'boolean', prompt: 'O cliente pede reembolso?' },
      { type: 'choice', prompt: 'Qual é o assunto da mensagem?', options: [['pagamento', 'Cobrança, fatura ou estorno'], ['entrega', 'Prazo, rastreio ou extravio'], ['conta', 'Login, senha, perfil ou cadastro'], ['outro', 'Qualquer outro assunto']] },
      { type: 'score', prompt: 'De 1 (baixa) a 5 (alta), qual é a urgência da mensagem?' },
    ],
  },
  {
    name: 'Avaliação de produto',
    input: 'O fone tem um som ótimo e a bateria dura a semana toda, mas as almofadas começaram a descascar em um mês.',
    questions: [
      { type: 'choice', prompt: 'Qual é o sentimento geral da avaliação?', options: [['positivo', ''], ['negativo', ''], ['misto', 'Pontos bons e ruins']] },
      { type: 'boolean', prompt: 'A avaliação menciona um problema de qualidade?' },
      { type: 'score', prompt: 'De 1 (péssimo) a 5 (ótimo), que nota o avaliador daria?' },
    ],
  },
  {
    name: 'Agenda: pedido de reunião',
    input: 'Podemos passar a reunião de quinta para a semana que vem? Apareceu algo urgente com o lançamento.',
    questions: [
      { type: 'boolean', prompt: 'O remetente quer remarcar uma reunião?' },
      { type: 'choice', prompt: 'Qual resposta serve melhor?', options: [['aceitar', 'Concordar com a mudança'], ['propor', 'Sugerir outro horário'], ['recusar', 'Manter o horário original']] },
    ],
  },
  {
    name: 'English: support ticket',
    input: 'I was charged twice for my last order and I need this fixed today.',
    questions: [
      { type: 'boolean', prompt: 'Does the customer ask for a refund?' },
      { type: 'choice', prompt: 'What is the message mainly about?', options: [['billing', 'Charges, invoices or refunds'], ['delivery', 'Shipping time or tracking'], ['other', 'Anything else']] },
    ],
  },
];

const TYPE_NAMES = { boolean: 'sim ou não', choice: 'escolha', score: 'nota de 1 a 5' };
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
    // RFC-0003: the API's score is 0-based (0 … 4); the demo shows it on the 1–5 scale of its options.
    main.textContent = q.type === 'score' && typeof r.score === 'number'
      ? `${label} (nível esperado ${(r.score + 1).toFixed(2)} de ${SCORE_LEVELS.length}) · confiança ${(r.confidence * 100).toFixed(0)}%`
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
  await refresh();
}

/** The state of the chosen model on this device: ready, to download, or unavailable. */
async function refresh() {
  $('download').textContent = `Baixar o modelo (${SIZE}) e decidir`;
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
