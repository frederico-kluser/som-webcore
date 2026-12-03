#!/usr/bin/env node
// G1, functional, in a desktop browser: the demo (the library's DecisionModel) with a choice of 16
// options next to the page's own questions, on an input of at least 1,024 tokens. Through the page's
// UI only: the questions editor, the text box and the buttons. The demo must already be served
// (test/no-network.mjs --serve <port>). No dependencies (Node >= 22).
//
//   node examples/decision-demo/test/limits.mjs --url http://localhost:8395/som-webcore/ [--browser stable|canary|<path>] [--result <name>]
//
// The input repeats a paragraph of 48 tokens of the model's tokenizer 22 times: 1,056 tokens
// (packages/core/test/limits.webgpu.js counts them with the tokenizer itself).

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const argv = process.argv.slice(2);
const opt = (/** @type {string} */ name, /** @type {string} */ fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback;
};
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const url = opt('url', 'http://localhost:8395/som-webcore/');
const LOCAL = process.env.LOCALAPPDATA ?? '';
const BROWSERS = { canary: join(LOCAL, 'Google', 'Chrome SxS', 'Application', 'chrome.exe'), stable: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' };
const which = opt('browser', 'stable');
const exe = BROWSERS[/** @type {keyof typeof BROWSERS} */ (which)] ?? which;
if (!existsSync(exe)) {
  console.error(`Error: browser not found: ${exe} — Fix: pass --browser <path>`);
  process.exit(1);
}
const temp = mkdtempSync(join(tmpdir(), 'som-demo-limits-'));
const port = 9300 + Math.floor(Math.random() * 500);
const browser = spawn(exe, [`--user-data-dir=${join(temp, 'profile')}`, `--remote-debugging-port=${port}`, '--no-first-run', '--no-default-browser-check', '--disable-renderer-backgrounding', url], { stdio: 'ignore' });
let target = null;
for (let i = 0; i < 60 && !target; i += 1) {
  try {
    target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((/** @type {any} */ t) => t.type === 'page' && t.url.startsWith(url));
  } catch { /* starting */ }
  if (!target) await sleep(500);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((ok) => ws.addEventListener('open', ok, { once: true }));
let id = 0;
const waiting = new Map();
ws.addEventListener('message', (e) => {
  const m = JSON.parse(String(e.data));
  if (m.id && waiting.has(m.id)) {
    waiting.get(m.id)(m);
    waiting.delete(m.id);
  }
});
const evaluate = (/** @type {string} */ expression, gesture = false) => new Promise((ok) => {
  id += 1;
  waiting.set(id, (/** @type {any} */ m) => ok(m.result?.result?.value));
  ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, userGesture: gesture } }));
});
const until = async (/** @type {string} */ expression, /** @type {number} */ seconds) => {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const v = await evaluate(expression);
    if (v || Date.now() > end) return v;
    await sleep(200);
  }
};

const result = { kind: 'demo-limits', startedAt: new Date().toISOString(), browser: exe, version: await evaluate('navigator.userAgent'), page: url, status: 'running', checks: /** @type {Record<string, any>} */ ({}) };
await until("['needs-download', 'ready'].includes(document.body.dataset.state)", 60);
// The first decision (download with a gesture when needed), with the preset questions.
await evaluate("(document.getElementById('download').hidden ? document.getElementById('decide') : document.getElementById('download')).click()", true);
await until("document.body.dataset.decisions === '1'", 180);
// The results dialog is modal: close it before touching the page again, as a user would.
await evaluate("document.getElementById('run-dialog')?.open && document.getElementById('run-dialog').close()");
// A choice of 16 options, through the editor, and an input of 1,056 tokens.
const options = Array.from({ length: 16 }, (_, i) => `option-${i + 1}: Reason number ${i + 1} for writing to support`).join('\\n');
const paragraph = 'The customer wrote again about the order that arrived late, asked whether the invoice could be corrected, mentioned that the tracking page stopped updating on Monday, and said the support chat closed before anyone answered. ';
await evaluate(`(() => {
  document.getElementById('add-choice').click();
  const boxes = document.querySelectorAll('#questions textarea');
  const box = boxes[boxes.length - 1];
  box.value = '${options}';
  box.dispatchEvent(new Event('input'));
  const prompts = document.querySelectorAll('#questions input[type=text]');
  const prompt = prompts[prompts.length - 1];
  prompt.value = 'Which reason fits the message best?';
  prompt.dispatchEvent(new Event('input'));
  const text = document.getElementById('input');
  text.value = ${JSON.stringify(paragraph)}.repeat(22);
  text.dispatchEvent(new Event('input'));
  document.getElementById('decide').click();
})()`);
await until("document.body.dataset.decisions === '2' || document.body.dataset.state === 'error'", 120);
const read = await evaluate(`JSON.stringify({
  state: document.body.dataset.state,
  dialogOpen: Boolean(document.getElementById('run-dialog')?.open),
  status: document.getElementById('status').textContent,
  timing: document.getElementById('timing').textContent,
  answers: [...document.querySelectorAll('.answer')].map((a) => ({ question: a.querySelector('h3').textContent, pick: a.querySelector('.pick').textContent, options: a.querySelectorAll('.bar').length, sum: [...a.querySelectorAll('meter')].reduce((s, m) => s + m.value, 0) })),
  inputChars: document.getElementById('input').value.length,
})`);
result.checks = JSON.parse(String(read));
const sixteen = result.checks.answers.find((/** @type {any} */ a) => a.options === 16);
const ok = result.checks.state === 'decided' && sixteen && Math.abs(sixteen.sum - 1) < 1e-6 && result.checks.answers.length === 4;
result.status = ok ? 'ok' : 'failed';
result.finishedAt = new Date().toISOString();
const name = opt('result', '');
if (name) writeFileSync(join(ROOT, 'bench', 'results', `${name}.json`), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 1));
ws.close();
browser.kill();
setTimeout(() => rmSync(temp, { recursive: true, force: true }), 1500);
process.exit(ok ? 0 : 1);
