#!/usr/bin/env node
// Builds the public benchmark corpus from the project's reviewed English evaluation set (R-08,
// tools/eval-en). The corpus and its answer key are public on purpose: this benchmark measures
// latency and agreement, not a hidden exam.
//
//   node examples/benchmark-demo/build-corpus.mjs [--out examples/benchmark-demo/corpus.json]

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = at >= 0 ? resolve(args[at + 1]) : join(HERE, 'corpus.json');

const questionsFile = JSON.parse(readFileSync(join(ROOT, 'tools', 'eval-en', 'questions.json'), 'utf8'));
const decisionsDir = join(ROOT, 'tools', 'eval-en', 'decisions');
const themes = readdirSync(decisionsDir).filter((name) => name.endsWith('.json')).sort();
const questions = questionsFile.questions;

if (!questions || typeof questions !== 'object') throw new Error('questions.json has no questions');
const items = [];
for (const themeFile of themes) {
  const theme = JSON.parse(readFileSync(join(decisionsDir, themeFile), 'utf8'));
  theme.items.forEach((item, index) => {
    const question = questions[item.q];
    if (!question) throw new Error(`${themeFile}: unknown question ${item.q}`);
    if (item.revisado !== true) throw new Error(`${themeFile}: item ${index} is not reviewed`);
    if (question.type === 'boolean') {
      if (!['true', 'false'].includes(item.gold)) throw new Error(`${themeFile}: bad boolean gold ${item.gold}`);
    } else if (!(question.options ?? []).some((option) => option.label === item.gold)) {
      throw new Error(`${themeFile}: gold ${item.gold} is not an option of ${item.q}`);
    }
    items.push({
      id: `${theme.tema}-${item.q}-${String(index + 1).padStart(3, '0')}`,
      theme: theme.tema,
      question: item.q,
      input: item.input,
      expected: item.gold,
    });
  });
}

// The page groups by question and keeps this order for both engines.
items.sort((a, b) => (a.question === b.question ? (a.id < b.id ? -1 : 1) : a.question < b.question ? -1 : 1));

const corpus = {
  protocol: 'som-webcore-benchmark-v1',
  version: '2026-12-03.1',
  license: 'Apache-2.0',
  source: 'tools/eval-en — the reviewed English evaluation set of the SOM WebCore project (R-08), written for the project.',
  generatedAt: '2026-12-03',
  questions,
  items,
};
// A canonical hash the page and the API can compare without trusting the client.
const canonical = JSON.stringify({ questions: corpus.questions, items: corpus.items, protocol: corpus.protocol, version: corpus.version });
corpus.hash = createHash('sha256').update(canonical).digest('hex');
writeFileSync(out, JSON.stringify(corpus, null, 1) + '\n');
console.log(`${out}: ${items.length} items, ${Object.keys(questions).length} questions, hash ${corpus.hash}`);
