/* global DecisionModel -- the Decisions API: the browser's own, or the one decisions.js installs */
// The demo page. Only the Decisions API: DecisionModel.availability(), DecisionModel.create() (with
// the download monitor), model.decide() and model.destroy(). The same code runs on the browser's own
// DecisionModel; decisions.js gives one to browsers that have none.
//
// Interaction rules (the UX audit, docs/reports/ux-demo.md):
//   - one decision at a time: every control is disabled while a run is in flight, a second request is
//     queued (never dropped), and a run always waits for the previous one;
//   - the run and its results live in a modal <dialog>: progress, errors, timing and answers are in
//     one place, the page behind stays put, and none of the model/model-download detail is inline;
//   - one session at a time: before a new session is created (different questions), the old one is
//     destroyed and the page yields a task, so the GPU memory is actually released before the next
//     model load; pagehide also destroys the session;
//   - <body data-state> says where the page is (loading, unavailable, needs-download, downloading,
//     ready, deciding, decided, error) and <body data-decisions> how many decisions it made: the
//     automated tests (test/no-network.mjs, test/limits.mjs) read them.

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const status = $('status');
const dialog = /** @type {HTMLDialogElement} */ ($('run-dialog'));
const stage = $('stage');
const progress = /** @type {HTMLProgressElement} */ ($('progress'));

const setState = (/** @type {string} */ state, /** @type {string} */ text) => {
  document.body.dataset.state = state;
  status.textContent = text;
};

/** Examples in English and in Portuguese: the default model is multilingual (ADR 0014). */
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

function syncQuestionCount() {
  const count = problemsWithSchema();
  $('question-count').textContent = `${questions.length} question${questions.length === 1 ? '' : 's'}${count ? ` · ${count}` : ''}`;
}

/** Human-readable problems the API would report, before a run: keeps the primary action honest. */
function problemsWithSchema() {
  if (questions.length === 0) return 'add one';
  if (questions.length > 16) return 'too many (max 16)';
  if (questions.some((q) => !q.prompt.trim())) return 'fill every prompt';
  if (questions.some((q) => q.type === 'choice' && (q.options ?? []).filter(([label]) => label.trim()).length < 2)) return 'choice needs 2 options';
  return '';
}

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
    prompt.setAttribute('aria-label', `Question ${index + 1} prompt`);
    prompt.addEventListener('input', () => {
      q.prompt = prompt.value;
      changed();
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'link';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', `Remove question ${index + 1}`);
    remove.addEventListener('click', () => {
      questions.splice(index, 1);
      renderQuestions();
      changed();
    });
    card.append(legend, prompt);
    if (q.type === 'choice') {
      const options = document.createElement('textarea');
      options.rows = Math.max(3, (q.options ?? []).length + 1);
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
  syncQuestionCount();
}

/** The library's default model (ADR 0019): the multilingual Laya, which the default licence policy picks from the catalog. */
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
/** 'unknown' | 'unavailable' | 'downloadable' | 'downloading' | 'available' */
let modelState = 'unknown';
let busy = false;
let queued = false;
/** @type {AbortController | null} */
let controller = null;
/** 'checking' | 'downloading' | 'loading' | 'deciding' | 'done' */
let phase = 'checking';
/** A sticky hint (waiting, rebuild) that the default hint must not overwrite. */
let stickyHint = '';

const form = /** @type {HTMLFormElement} */ ($('decide-form'));

function setHint(/** @type {string} */ text, /** @type {boolean} */ sticky = false) {
  $('hint').textContent = text;
  stickyHint = sticky ? text : '';
}

/** Every control of the form, so a run can lock the page (and only the page) while it works. */
function formControls() {
  return /** @type {(HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement)[]} */ (
    [...form.querySelectorAll('button, input, select, textarea')]
  );
}

/** The primary action depends on the model and on the text: one visible primary at a time. */
function applyButtons() {
  const needsDownload = modelState === 'downloadable' || modelState === 'downloading';
  const unavailable = modelState === 'unavailable';
  const text = /** @type {HTMLTextAreaElement} */ ($('input')).value.trim();
  const schemaProblem = problemsWithSchema();
  $('download').hidden = !needsDownload;
  $('decide').hidden = needsDownload;
  $('decide').disabled = busy || unavailable || !text || Boolean(schemaProblem);
  $('download').disabled = busy;
  $('download').textContent = `Download the model (${SIZE}) and decide`;
  if (stickyHint) return;
  if (schemaProblem) setHint(`Fix the questions first: ${schemaProblem}.`);
  else if (!text) setHint('Write a text first.');
  else setHint('One decision at a time. The answers open in a dialog.');
}

function lock(locked) {
  busy = locked;
  form.setAttribute('aria-busy', String(locked));
  for (const control of formControls()) control.disabled = locked;
  if (!locked) applyButtons();
}

/** The questions or the text changed: the next decision needs a new session. */
function changed() {
  $('timing').textContent = '';
  const missing = !/** @type {HTMLTextAreaElement} */ ($('input')).value.trim() || Boolean(problemsWithSchema());
  if (session && !missing) setHint('Input changed — the next decision rebuilds the session.', true);
  else setHint('');
  syncQuestionCount();
  if (!busy) applyButtons();
}

/** @param {boolean} gesture */
async function sessionFor(gesture) {
  const options = schema();
  const key = JSON.stringify(options);
  if (session && key === sessionKey) return session;
  if (session) await releaseSession('Rebuilding the session to match the new questions…');
  const availability = await DecisionModel.availability(options);
  modelState = availability;
  if (availability === 'unavailable') {
    setState('unavailable', 'The model is not available on this device (WebGPU is required).');
    return null;
  }
  if ((availability === 'downloadable' || availability === 'downloading') && !gesture) {
    setState('needs-download', 'The model is not on this device yet: download it once and decide.');
    return null;
  }
  const downloading = availability !== 'available';
  if (downloading) {
    phase = 'downloading';
    setState('downloading', 'Downloading the model…');
    setStage('Downloading the model…');
    progress.hidden = false;
    progress.value = 0;
  }
  phase = 'loading';
  setStage(downloading ? 'Starting the model…' : 'Loading the model…');
  try {
    session = await DecisionModel.create({
      ...options,
      ...(controller ? { signal: controller.signal } : {}),
      monitor(m) {
        m.addEventListener('downloadprogress', (/** @type {any} */ e) => {
          progress.value = e.loaded;
          const percent = Math.round(e.loaded * 100);
          if (downloading) setStage(`Downloading the model… ${percent}%`);
        });
      },
    });
  } catch (error) {
    progress.hidden = true;
    throw error;
  }
  sessionKey = key;
  modelState = 'available';
  progress.hidden = true;
  phase = 'deciding';
  return session;
}

/**
 * Destroys the current session and yields one task, so the engine has time to release the GPU
 * memory before a new model load starts. Every session rebuild goes through here.
 * @param {string} [what]
 */
async function releaseSession(what) {
  if (!session) return;
  if (what && phase !== 'done') setStage(what);
  try {
    session.destroy();
  } catch {
    /* the session is being dropped anyway */
  }
  session = null;
  sessionKey = '';
  progress.hidden = true;
  // Let the worker process the unload before the next create() asks for the GPU again.
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function setStage(/** @type {string} */ text) {
  stage.textContent = text;
}

function setTitle(/** @type {string} */ title, /** @type {string} */ eyebrow) {
  $('run-title').textContent = title;
  $('run-eyebrow').textContent = eyebrow;
}

function openDialog(/** @type {string} */ title, /** @type {string} */ text) {
  setTitle(title, 'Decision');
  setStage(text);
  $('results').replaceChildren();
  $('results-note').hidden = true;
  $('timing').textContent = '';
  progress.hidden = true;
  progress.value = 0;
  $('cancel-run').hidden = false;
  $('cancel-run').disabled = false;
  $('again').hidden = true;
  $('close-run').disabled = true;
  $('close-x').disabled = true;
  document.body.classList.add('dialog-open');
  if (!dialog.open) dialog.showModal();
  /** @type {HTMLButtonElement} */ ($('cancel-run')).focus();
}

function finishDialog(/** @type {string} */ title, /** @type {string} */ eyebrow) {
  setTitle(title, eyebrow);
  $('cancel-run').hidden = true;
  $('again').hidden = false;
  $('close-run').disabled = false;
  $('close-x').disabled = false;
  /** @type {HTMLButtonElement} */ ($('close-run')).focus();
}

function closeDialog() {
  if (busy || !dialog.open) return;
  dialog.close();
}

function notice(/** @type {string} */ text, /** @type {string} */ kind) {
  const box = $('results');
  const p = document.createElement('p');
  p.className = `notice ${kind}`;
  p.textContent = text;
  box.replaceChildren(p);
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

function isAbort(/** @type {any} */ error) {
  return error?.name === 'AbortError';
}

/** @param {boolean} gesture */
async function decide(gesture) {
  const input = /** @type {HTMLTextAreaElement} */ ($('input'));
  const text = input.value.trim();
  if (!text) {
    applyButtons();
    input.focus();
    return;
  }
  if (busy) {
    queued = true;
    setHint('Waiting for the current decision to finish…', true);
    return;
  }
  controller = new AbortController();
  phase = 'checking';
  lock(true);
  openDialog('Running the decision', 'Checking the model…');
  setState('deciding', 'Running the decision…');
  try {
    const model = await sessionFor(gesture);
    if (!model) {
      // No model on this device (or no gesture): the dialog explains what to do, no error is thrown.
      phase = 'done';
      notice(modelState === 'unavailable'
        ? 'This device cannot run the model: WebGPU is required.'
        : 'The model is not on this device yet. Close this dialog and use “Download the model”.', 'warning');
      $('timing').textContent = '';
      finishDialog('Model not ready', 'Decision');
      setState(modelState === 'unavailable' ? 'unavailable' : 'needs-download', modelState === 'unavailable' ? 'The model is not available on this device (WebGPU is required).' : 'The model is not on this device yet: download it once and decide.');
      progress.hidden = true;
      return;
    }
    setStage('Deciding on this device…');
    setState('deciding', 'Deciding…');
    const t0 = performance.now();
    const result = await model.decide(text, controller ? { signal: controller.signal } : {});
    const ms = performance.now() - t0;
    phase = 'done';
    showResults(result);
    $('results-note').hidden = false;
    $('timing').textContent = `Decided in ${ms.toFixed(0)} ms, on this device.`;
    document.body.dataset.decisions = String(Number(document.body.dataset.decisions ?? 0) + 1);
    setState('decided', 'Decision finished. The results are in the dialog.');
    setStage('Results are ready.');
    finishDialog('Results', 'Decision');
  } catch (error) {
    const e = /** @type {any} */ (error);
    phase = 'done';
    if (isAbort(e)) {
      progress.hidden = true;
      // A canceled download or model load cannot be reused: free it. A canceled decision keeps the
      // loaded session, so "Run again" is cheap.
      if (!session || sessionKey === '') await releaseSession();
      notice('The decision was canceled. Nothing was kept from it.', 'warning');
      $('timing').textContent = '';
      finishDialog('Decision canceled', 'Decision');
      setState(modelState === 'available' ? 'ready' : 'needs-download', 'Decision canceled.');
    } else {
      progress.hidden = true;
      // Errors can be a GPU reset or an out-of-memory: free the session so the next attempt starts clean.
      await releaseSession();
      modelState = 'unknown';
      notice(`The decision failed: ${e?.message ?? e}. The session was freed; try again.`, 'error');
      $('timing').textContent = '';
      finishDialog('Something went wrong', 'Decision');
      setState('error', `Error: ${e?.message ?? e}`);
    }
  } finally {
    controller = null;
    stickyHint = '';
    lock(false);
    if (queued) {
      queued = false;
      setTimeout(() => decide(true), 0);
    }
  }
}

function addQuestion(/** @type {string} */ type) {
  questions.push(type === 'choice' ? { type, prompt: 'Which option fits best?', options: [['first', ''], ['second', '']] } : { type, prompt: type === 'score' ? 'From 1 (low) to 5 (high), how strong is it?' : 'Is it true?' });
  renderQuestions();
  changed();
}

async function main() {
  if (!('DecisionModel' in globalThis)) {
    modelState = 'unavailable';
    setState('unavailable', 'This browser does not have the Decisions API and the library did not load.');
    applyButtons();
    return;
  }
  const presets = /** @type {HTMLSelectElement} */ ($('presets'));
  PRESETS.forEach((p, i) => presets.append(new Option(p.name, String(i))));
  presets.addEventListener('change', () => loadPreset(Number(presets.value)));
  $('add-boolean').addEventListener('click', () => addQuestion('boolean'));
  $('add-choice').addEventListener('click', () => addQuestion('choice'));
  $('add-score').addEventListener('click', () => addQuestion('score'));
  /** @type {HTMLTextAreaElement} */ ($('input')).addEventListener('input', changed);
  $('download').addEventListener('click', () => decide(true));
  $('decide').addEventListener('click', () => decide(true));
  $('cancel-run').addEventListener('click', () => {
    if (!controller) return;
    setStage('Canceling…');
    $('cancel-run').disabled = true;
    controller.abort();
  });
  $('close-run').addEventListener('click', closeDialog);
  $('close-x').addEventListener('click', closeDialog);
  $('again').addEventListener('click', () => {
    // The session is already loaded and warm: run the same inputs again.
    void decide(true);
  });
  dialog.addEventListener('cancel', (event) => {
    if (busy) event.preventDefault();
  });
  dialog.addEventListener('close', () => {
    document.body.classList.remove('dialog-open');
    if (document.body.dataset.state === 'decided') {
      setState('ready', 'Model ready on this device. Change the text or questions and decide again.');
    }
    if (!$('decide').hidden && !$('decide').disabled) $('decide').focus();
    else if (!$('download').hidden) $('download').focus();
  });
  globalThis.addEventListener('pagehide', () => {
    try {
      session?.destroy();
    } catch {
      /* page is going away */
    }
  });
  loadPreset(0);
  await refresh();
}

/** The state of the chosen model on this device: ready, to download, or unavailable. */
async function refresh() {
  try {
    modelState = await DecisionModel.availability(schema());
  } catch (error) {
    setState('error', `Could not ask the browser for the model: ${/** @type {any} */ (error)?.message ?? error}`);
    applyButtons();
    return;
  }
  if (modelState === 'unavailable') {
    setState('unavailable', 'The model is not available on this device (WebGPU is required).');
  } else if (modelState === 'available') {
    setState('ready', 'Model ready on this device. Write a text and decide.');
  } else {
    setState('needs-download', `The model downloads once (${SIZE}) on the first decision.`);
  }
  applyButtons();
}

main().catch((error) => {
  modelState = 'unknown';
  setState('error', String(error));
  applyButtons();
});
