#!/usr/bin/env node
// The demo makes no network request while it decides (P-13). It builds the site, serves it under a
// subpath like GitHub Pages does (/som-webcore/), opens it in a desktop Chromium with a profile of
// its own and records every request of the page AND of its workers (DevTools protocol, Network
// domain on each attached session). Then:
//   1. the first visit: the download, through a click with user activation (the model must come);
//   2. the measured part: decisions with other texts, and with other questions (a new create(), the
//      model already loaded) — zero requests in the page and in the workers is the pass.
// No dependencies (Node >= 22: fetch and WebSocket).
//
//   node examples/decision-demo/test/no-network.mjs [--browser canary|stable|<path>] [--decisions 20]
//        [--site <built folder>] [--result <bench/results name>] [--keep]
//   node examples/decision-demo/test/no-network.mjs --serve 8395   # only build and serve (e.g. for the
//        Android emulator through adb reverse), until stopped

import { spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEMO = resolve(HERE, '..');
const ROOT = resolve(DEMO, '..', '..');
const argv = process.argv.slice(2);
const opt = (/** @type {string} */ name, /** @type {string} */ fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback;
};
const fail = (/** @type {string} */ what, /** @type {string} */ how) => {
  console.error(`Error: ${what} — Fix: ${how}`);
  process.exit(1);
};
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const decisions = Number(opt('decisions', '20'));
const BASE = '/som-webcore/';

// 1. The site.
let site = opt('site', '');
const temp = mkdtempSync(join(tmpdir(), 'som-demo-test-'));
if (!site) {
  site = join(temp, 'site');
  execFileSync(process.execPath, [join(DEMO, 'build.mjs'), '--out', site], { stdio: 'inherit' });
}

// 2. A static server like GitHub Pages: the site under /som-webcore/.
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.safetensors': 'application/octet-stream' };
const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (!url.pathname.startsWith(BASE)) {
    res.writeHead(404).end();
    return;
  }
  let rel = decodeURIComponent(url.pathname.slice(BASE.length)) || 'index.html';
  if (rel.endsWith('/')) rel += 'index.html';
  const file = normalize(join(site, rel));
  if (!file.startsWith(normalize(site) + sep) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[/** @type {keyof typeof TYPES} */ (extname(file))] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
  createReadStream(file).pipe(res);
});
await new Promise((ok) => server.listen(Number(opt('serve', '0')), '127.0.0.1', () => ok(null)));
const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
const pageUrl = `http://localhost:${port}${BASE}`;
if (opt('serve', '')) {
  console.log(`serving ${site} at ${pageUrl}`);
  await new Promise(() => {}); // until stopped
}

// 3. The browser, with a profile of its own (never the everyday one).
const LOCAL = process.env.LOCALAPPDATA ?? '';
const BROWSERS = process.platform === 'win32'
  ? { canary: join(LOCAL, 'Google', 'Chrome SxS', 'Application', 'chrome.exe'), stable: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' }
  : process.platform === 'darwin'
    ? { canary: '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary', stable: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' }
    : { canary: '/usr/bin/google-chrome-unstable', stable: '/usr/bin/google-chrome' };
const which = opt('browser', 'canary');
const exe = BROWSERS[/** @type {keyof typeof BROWSERS} */ (which)] ?? which;
  if (!existsSync(exe)) fail(`browser not found: ${exe}`, 'install Chrome (Canary or stable) or pass --browser <path>');
const devtools = 9300 + Math.floor(Math.random() * 500);
const profile = join(temp, 'profile');
const browser = spawn(exe, [`--user-data-dir=${profile}`, `--remote-debugging-port=${devtools}`, '--no-first-run', '--no-default-browser-check', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--mute-audio', 'about:blank'], { stdio: 'ignore' });
const cleanup = () => {
  try { browser.kill(); } catch { /* gone */ }
  server.close();
  if (!argv.includes('--keep')) setTimeout(() => rmSync(temp, { recursive: true, force: true }), 1500);
};

// 4. The DevTools protocol: the page, its workers (auto-attach, flattened) and the Network domain on each.
let target = null;
for (let i = 0; i < 60 && !target; i += 1) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${devtools}/json`)).json();
    target = list.find((/** @type {any} */ t) => t.type === 'page');
  } catch { /* starting */ }
  if (!target) await sleep(500);
}
if (!target) {
  cleanup();
    fail('the page did not show up in the DevTools protocol', 'check the browser');
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((ok) => ws.addEventListener('open', ok, { once: true }));
let nextId = 0;
const waiting = new Map();
/** @type {{ t: number, session: string, url: string, phase: string }[]} */
const requests = [];
let phase = 'load';
const workers = new Map();
const send = (/** @type {string} */ method, params = {}, /** @type {string | undefined} */ sessionId = undefined) => new Promise((ok) => {
  nextId += 1;
  waiting.set(nextId, ok);
  ws.send(JSON.stringify({ id: nextId, method, params, ...(sessionId ? { sessionId } : {}) }));
});
ws.addEventListener('message', (event) => {
  const m = JSON.parse(String(event.data));
  if (m.id && waiting.has(m.id)) {
    waiting.get(m.id)(m);
    waiting.delete(m.id);
    return;
  }
  if (m.method === 'Network.requestWillBeSent') {
    requests.push({ t: Date.now(), session: m.sessionId ? workers.get(m.sessionId) ?? 'worker' : 'page', url: m.params.request.url, phase });
  } else if (m.method === 'Target.attachedToTarget') {
    const sessionId = m.params.sessionId;
    workers.set(sessionId, `${m.params.targetInfo.type} ${m.params.targetInfo.url.split('/').pop()}`);
    send('Network.enable', {}, sessionId).then(() => send('Runtime.runIfWaitingForDebugger', {}, sessionId));
  }
});
await send('Network.enable');
await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
const evaluate = async (/** @type {string} */ expression, gesture = false) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: gesture })).result?.result?.value;
const state = () => evaluate('document.body.dataset.state');
const waitFor = async (/** @type {(s: string) => boolean} */ ok, /** @type {number} */ seconds) => {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    const s = await state();
    if (ok(s)) return s;
    if (Date.now() > until) return s;
    await sleep(200);
  }
};

await send('Page.navigate', { url: pageUrl });
const first = await waitFor((s) => ['needs-download', 'ready', 'unavailable', 'error'].includes(s), 60);
const result = { kind: 'demo-no-network', startedAt: new Date().toISOString(), browser: exe, page: pageUrl, firstState: first, decisions, phases: /** @type {Record<string, any>} */ ({}), status: 'running', failures: /** @type {string[]} */ ([]) };
if (first === 'unavailable' || first === 'error') {
  result.status = 'failed';
  result.failures.push(`the page says ${first}: ${await evaluate("document.getElementById('status').textContent")}`);
} else {
  // The first visit: the download (a click with user activation), the first create() and decide().
  phase = 'download';
  if (first === 'needs-download') await evaluate("document.getElementById('download').click()", true);
  else await evaluate("document.getElementById('decide').click()", true);
  const afterDownload = await waitFor((s) => s === 'decided' || s === 'error', 180);
  const dialogOpened = Boolean(await evaluate("document.getElementById('run-dialog')?.open"));
  result.phases.download = { state: afterDownload, dialog: dialogOpened, requests: requests.filter((r) => r.phase === 'download').length, weights: requests.some((r) => r.phase === 'download' && r.url.endsWith('.safetensors')) };
  if (afterDownload !== 'decided') result.failures.push(`the first decision did not finish: ${afterDownload}`);
  if (!result.phases.download.weights) result.failures.push('the download did not fetch the weights: the test would prove nothing');
  if (!dialogOpened) result.failures.push('the results dialog did not open');
  await evaluate("document.getElementById('run-dialog')?.open && document.getElementById('run-dialog').close()");

  // The measured part: other texts, then other questions (a new create(), the model loaded).
  await sleep(1000); // late responses of the download belong to it
  phase = 'decide';
  const texts = ['My parcel never arrived and the tracking page shows nothing since Monday.', 'How do I change the email of my account?', 'Thanks, the replacement arrived and works perfectly.', 'I want my money back for the broken charger, today please.'];
  const t0 = Date.now();
  for (let i = 0; i < decisions; i += 1) {
    // The results dialog is modal: close it before touching the page again, as a user would.
    await evaluate("document.getElementById('run-dialog')?.open && document.getElementById('run-dialog').close()");
    const before = Number(await evaluate('document.body.dataset.decisions ?? 0'));
    const text = JSON.stringify(texts[i % texts.length]);
    if (i === Math.floor(decisions / 2)) await evaluate("document.getElementById('add-boolean').click()"); // new questions: create() again
    await evaluate(`(() => { const box = document.getElementById('input'); box.value = ${text}; box.dispatchEvent(new Event('input')); document.getElementById('decide').click(); })()`);
    const until = Date.now() + 30000;
    while (Number(await evaluate('document.body.dataset.decisions ?? 0')) <= before && Date.now() < until) await sleep(50);
    if (Number(await evaluate('document.body.dataset.decisions ?? 0')) <= before) {
      result.failures.push(`decision ${i + 1} did not finish: ${await state()}`);
      break;
    }
  }
  await sleep(1000); // a request started by a decision would show up by now
  const during = requests.filter((r) => r.phase === 'decide');
  result.phases.decide = { decisions: Number(await evaluate('document.body.dataset.decisions')) - 1, seconds: (Date.now() - t0) / 1000, requests: during.length, urls: during.map((r) => `${r.session}: ${r.url}`) };
  if (during.length) result.failures.push(`${during.length} request(s) while deciding: ${during.slice(0, 5).map((r) => r.url).join(', ')}`);
  result.phases.sessions = [...workers.values()];
  result.status = result.failures.length ? 'failed' : 'ok';
}
result.finishedAt = new Date().toISOString();
const name = opt('result', '');
if (name) writeFileSync(join(ROOT, 'bench', 'results', `${name}.json`), `${JSON.stringify(result, null, 2)}\n`);
ws.close();
cleanup();
console.log(JSON.stringify({ status: result.status, download: result.phases.download, decide: result.phases.decide && { ...result.phases.decide, urls: result.phases.decide.urls.slice(0, 5) }, workers: result.phases.sessions, failures: result.failures }, null, 1));
process.exit(result.status === 'ok' ? 0 : 1);
