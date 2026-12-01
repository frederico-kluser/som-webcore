// The harness in a tab that goes to the background (A-04): Canary with its normal throttling (no
// --disable-renderer-backgrounding), on a profile that keeps its models; another tab is put in front
// a moment after the harness opens, so the load and the decisions run hidden.
// Usage: node bench/spike-mobile/falhas/aba-oculta.mjs <chrome.exe> <profile dir> <harness url> <result file> [ms before hiding]
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';

const [exe, profile, url, resultFile, hideArg] = process.argv.slice(2);
const hideAfterMs = Number(hideArg ?? 2000);
const port = 9447;
const child = spawn(exe, [`--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, '--no-first-run', '--no-default-browser-check', '--hide-crash-restore-bubble', url], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mtime = () => (existsSync(resultFile) ? statSync(resultFile).mtimeMs : 0);
async function harness() {
  for (let i = 0; i < 200; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const t = list.find((x) => x.type === 'page' && x.url === url);
      if (t) return t;
    } catch {
      /* not up yet */
    }
    await sleep(200);
  }
  throw new Error('no harness page');
}
const evalIn = async (t, expression, userGesture = false) => {
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  const reply = new Promise((r) => ws.addEventListener('message', (e) => r(JSON.parse(String(e.data))), { once: true }));
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, userGesture, returnByValue: true } }));
  const m = await Promise.race([reply, sleep(10000).then(() => ({}))]);
  ws.close();
  return m.result?.result?.value;
};
const start = mtime();
const page = await harness();
await sleep(hideAfterMs);
await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
await sleep(1000);
console.log('harness tab:', await evalIn(page, 'document.visibilityState + " | stage " + window.__harness.stage'));
for (let i = 0; i < 3600 && mtime() <= start; i += 1) await sleep(500);
let report = JSON.parse(readFileSync(resultFile, 'utf8'));
if (report.waiting === 'gesture') {
  const again = mtime();
  await evalIn(page, `document.getElementById('go').click()`, true);
  console.log('clicked #go (the model was not stored)');
  for (let i = 0; i < 3600 && mtime() <= again; i += 1) await sleep(500);
  report = JSON.parse(readFileSync(resultFile, 'utf8'));
}
console.log('status', report.status, '| visibility', JSON.stringify(report.visibility).slice(0, 400));
child.kill();
process.exit(0);
