// The quick start: only the Decisions API, the same code that runs on Chrome's native DecisionModel.
// Where the browser has none, @som-web/core gives one, with the models of its catalog.
import { DecisionModel } from '@som-web/core';

const options = {
  expectedInputs: [{ type: 'text', languages: ['en'] }],
  questions: [
    { id: 'refund', type: 'boolean', prompt: 'Does the customer ask for a refund?' },
    { id: 'topic', type: 'choice', prompt: 'What is the message about?', options: [{ label: 'billing' }, { label: 'delivery' }, { label: 'other' }] },
  ],
};

const input = /** @type {HTMLTextAreaElement} */ (document.querySelector('#input'));
const button = /** @type {HTMLButtonElement} */ (document.querySelector('#decide'));
const out = /** @type {HTMLElement} */ (document.querySelector('#out'));
/** @param {string} state @param {string} text */
const show = (state, text) => {
  document.body.dataset.state = state;
  out.textContent = text;
};

/** @type {any} */
let model = null;

async function start() {
  const availability = await DecisionModel.availability(options);
  if (availability === 'unavailable') {
    show('unavailable', 'This device cannot run the model: decide some other way.');
    return;
  }
  show('ready', availability === 'available' ? 'Ready.' : 'The model downloads on the first click.');
  button.disabled = false;
  button.addEventListener('click', async () => {
    try {
      // Before the model is stored, create() needs a user gesture, as in Chrome: this click.
      model ??= await DecisionModel.create({
        ...options,
        monitor: (m) => m.addEventListener('downloadprogress', (/** @type {any} */ e) => show('loading', `Loading the model… ${Math.round(e.loaded * 100)}%`)),
      });
      const result = await model.decide(input.value);
      show('decided', `refund: ${result.refund.label} (${result.refund.confidence.toFixed(2)}) · topic: ${result.topic.label} (${result.topic.confidence.toFixed(2)})`);
    } catch (error) {
      const e = /** @type {Error} */ (error);
      show('error', `${e.name}: ${e.message}`);
    }
  });
}

start().catch((error) => show('error', `${error.name}: ${error.message}`));
