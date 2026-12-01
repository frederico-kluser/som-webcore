// A-04 in Canary, on a profile whose OPFS holds both Laya models.
//   dead-tab <url1> <url2> <result2>: the harness loads (url1); the renderer is crashed (Page.crash, no
//     pagehide) as soon as the loading marker is there; url2 opens in a new tab and runs.
//   ended <url> <result>: a marker left without its lock whose load is journaled as ended (what a
//     browser killed before it committed the marker's removal leaves); the harness must not demote.
// Usage: node bench/spike-mobile/falhas/canary.mjs <chrome.exe> <profile> <mode> ...
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';

const [exe, profile, mode, ...rest] = process.argv.slice(2);
const port = 9453;
const ORIGIN = 'http://localhost:8392';
const child = spawn(exe, [`--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, '--no-first-run', '--no-default-browser-check', '--hide-crash-restore-bubble', `${ORIGIN}/corpus.json`], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mtimeOf = (f) => (existsSync(f) ? statSync(f).mtimeMs : 0);

async function targets() {
  for (let i = 0; i < 100; i += 1) {
    try {
      return await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    } catch {
      await sleep(200);
    }
  }
  throw new Error('no DevTools endpoint');
}
async function send(target, method, params = {}) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => {
    ws.addEventListener('open', r, { once: true });
    ws.addEventListener('error', j, { once: true });
  });
  const reply = new Promise((r) => {
    ws.addEventListener('message', (e) => r(JSON.parse(String(e.data))), { once: true });
    ws.addEventListener('close', () => r({ closed: true }), { once: true });
  });
  ws.send(JSON.stringify({ id: 1, method, params }));
  const m = await Promise.race([reply, sleep(15000).then(() => ({ timeout: true }))]);
  try {
    ws.close();
  } catch {
    /* gone */
  }
  return m;
}
const evaluate = async (t, expression, userGesture = false) => (await send(t, 'Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture }))?.result?.result?.value;
const pageOf = async (url) => {
  for (let i = 0; i < 300; i += 1) {
    const t = (await targets()).find((x) => x.type === 'page' && x.url === url && !x.url.startsWith('about:'));
    if (t) return t;
    await sleep(100);
  }
  throw new Error(`no page ${url}`);
};
const open = (url) => fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' });

// The journal of the library (IndexedDB som-webcore / loads-ended), read or written from a page.
const JOURNAL = `new Promise((resolve) => {
  const r = indexedDB.open('som-webcore', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('loads-ended');
  r.onerror = () => resolve('error');
  r.onsuccess = () => {
    const db = r.result;
    const q = db.transaction('loads-ended', 'readonly').objectStore('loads-ended').getAllKeys();
    q.onsuccess = () => { resolve(q.result); db.close(); };
  };
})`;
const STATE = `(async () => ({
  visibility: document.visibilityState,
  markers: Object.keys(localStorage).filter((k) => k.startsWith('som-webcore:loading:')).map((k) => ({ key: k, value: JSON.parse(localStorage.getItem(k)) })),
  demoted: JSON.parse(localStorage.getItem('som-webcore:demoted') ?? '{}'),
  locks: (await navigator.locks.query()).held.map((l) => l.name),
  journal: await ${JOURNAL},
}))()`;
const RESET = `(async () => {
  for (const k of Object.keys(localStorage)) if (k.startsWith('som-webcore:')) localStorage.removeItem(k);
  await new Promise((resolve) => { const d = indexedDB.deleteDatabase('som-webcore'); d.onsuccess = d.onerror = d.onblocked = () => resolve(); });
  return Object.keys(localStorage).length;
})()`;
/** Waits for a post; clicks #go if the page waits for the gesture. */
async function result(page, file, since) {
  for (let i = 0; i < 3600 && mtimeOf(file) <= since; i += 1) await sleep(500);
  let report = JSON.parse(readFileSync(file, 'utf8'));
  if (report.waiting === 'gesture') {
    const again = mtimeOf(file);
    await evaluate(page, `document.getElementById('go').click()`, true);
    console.log('clicked #go');
    for (let i = 0; i < 3600 && mtimeOf(file) <= again; i += 1) await sleep(500);
    report = JSON.parse(readFileSync(file, 'utf8'));
  }
  return report;
}

const probe = await pageOf(`${ORIGIN}/corpus.json`);
await sleep(800);
console.log('reset:', await evaluate(probe, RESET));

if (mode === 'dead-tab') {
  const [url1, url2, file] = rest;
  await open(url1);
  const page = await pageOf(url1);
  let before = null;
  for (let i = 0; i < 2400; i += 1) {
    before = await evaluate(page, STATE).catch(() => null);
    if (before?.markers?.length) break;
    await sleep(25);
  }
  console.log('visit 1, marker:', JSON.stringify(before));
  console.log('Page.crash:', JSON.stringify(await send(page, 'Page.crash')).slice(0, 100));
  await sleep(2000);
  console.log('after the crash:', JSON.stringify(await evaluate(probe, STATE)));
  const since = mtimeOf(file);
  await open(url2);
  const report = await result(await pageOf(url2), file, since);
  console.log('visit 2:', report.status, '| tier', report.engineInfo?.tier, '| failures', JSON.stringify(report.failures).slice(0, 200));
  await sleep(1500);
  console.log('after visit 2:', JSON.stringify(await evaluate(probe, STATE)));
} else if (mode === 'ended') {
  const [url, file] = rest;
  const key = 'som-webcore:loading:mx00000000-ended00';
  console.log('left behind:', await evaluate(probe, `(async () => {
    localStorage.setItem(${JSON.stringify(key)}, JSON.stringify({ tier: 'laya-multilingual/original', at: Date.now() - 60000, hidden: false }));
    await new Promise((resolve) => {
      const r = indexedDB.open('som-webcore', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('loads-ended');
      r.onsuccess = () => { const db = r.result; const t = db.transaction('loads-ended', 'readwrite'); t.objectStore('loads-ended').put(Date.now() - 55000, ${JSON.stringify(key)}); t.oncomplete = () => { db.close(); resolve(); }; };
    });
    return JSON.stringify(await ${STATE.replace(/^\(async \(\) => /, '(async () => ')});
  })()`));
  const since = mtimeOf(file);
  await open(url);
  const report = await result(await pageOf(url), file, since);
  console.log('the harness:', report.status, '| tier', report.engineInfo?.tier, '| failures', JSON.stringify(report.failures).slice(0, 200));
  await sleep(1500);
  console.log('after:', JSON.stringify(await evaluate(probe, STATE)));
} else {
  throw new Error('mode: dead-tab | ended');
}
child.kill();
process.exit(0);
