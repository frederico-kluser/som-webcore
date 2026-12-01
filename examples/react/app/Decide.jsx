'use client';
// The quick start in React: only the Decisions API, the same code that runs on Chrome's native
// DecisionModel. Where the browser has none, @som-web/core gives one, with the models of its catalog.
import { useEffect, useRef, useState } from 'react';

import { DecisionModel } from '@som-web/core';

const options = {
  expectedInputs: [{ type: 'text', languages: ['en'] }],
  questions: [
    { id: 'refund', type: 'boolean', prompt: 'Does the customer ask for a refund?' },
    { id: 'topic', type: 'choice', prompt: 'What is the message about?', options: [{ label: 'billing' }, { label: 'delivery' }, { label: 'other' }] },
  ],
};

export default function Decide() {
  const [input, setInput] = useState('I was charged twice for my order and I want my money back.');
  const [state, setState] = useState({ name: 'checking', text: 'Checking this device…' });
  const model = useRef(null);

  useEffect(() => {
    DecisionModel.availability(options).then(
      (availability) => setState(availability === 'unavailable'
        ? { name: 'unavailable', text: 'This device cannot run the model: decide some other way.' }
        : { name: 'ready', text: availability === 'available' ? 'Ready.' : 'The model downloads on the first click.' }),
      (error) => setState({ name: 'error', text: `${error.name}: ${error.message}` }),
    );
    return () => model.current?.destroy();
  }, []);

  async function decide() {
    try {
      // Before the model is stored, create() needs a user gesture, as in Chrome: this click.
      model.current ??= await DecisionModel.create({
        ...options,
        monitor: (m) => m.addEventListener('downloadprogress', (e) => setState({ name: 'loading', text: `Loading the model… ${Math.round(e.loaded * 100)}%` })),
      });
      const result = await model.current.decide(input);
      setState({ name: 'decided', text: `refund: ${result.refund.label} (${result.refund.confidence.toFixed(2)}) · topic: ${result.topic.label} (${result.topic.confidence.toFixed(2)})` });
    } catch (error) {
      setState({ name: 'error', text: `${error.name}: ${error.message}` });
    }
  }

  return (
    <main data-state={state.name}>
      <h1>Decisions API</h1>
      <textarea id="input" value={input} onChange={(e) => setInput(e.target.value)} />
      <button id="decide" type="button" disabled={state.name === 'checking' || state.name === 'unavailable'} onClick={decide}>Decide</button>
      <output id="out">{state.text}</output>
    </main>
  );
}
