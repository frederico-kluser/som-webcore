// A-04 on the Android emulator (Chromium 160, org.chromium.chrome), keeping the browser's data (the
// models stay in its OPFS):
//   background <url> <result file> [seconds hidden] [stage] — the harness runs; once it reaches the
//       stage (default "warm"), the HOME key sends the browser to the background, and after N seconds
//       it comes back.
//   dead-tab <url1> <url2> <result file of url2> — the harness loads; the renderer is crashed
//       (Page.crash) as soon as the loading marker is there; then url2 opens in a new tab.
// Chromium on Android restores the tabs of its last session when it restarts, and a restored harness
// page runs again (next to the measured one, and over its result file): every tab is closed before
// and after.
// Usage: MSYS_NO_PATHCONV=1 node bench/spike-mobile/falhas/android.mjs <mode> ...
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [mode, ...rest] = process.argv.slice(2);
const ADB = join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk', 'platform-tools', 'adb.exe');
const PKG = 'org.chromium.chrome';
const FLAGS = '--enable-unsafe-webgpu --enable-features=Vulkan --ignore-gpu-blocklist';
const PORT = 8392;
const adb = (...args) => execFileSync(ADB, ['-s', 'emulator-5554', ...args], { encoding: 'utf8' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mtimeOf = (f) => (existsSync(f) ? statSync(f).mtimeMs : 0);

// The browser, with its flags, its data kept.
const tmp = mkdtempSync(join(tmpdir(), 'som-a04-'));
writeFileSync(join(tmp, 'chrome-command-line'), `_ --disable-fre --no-default-browser-check --no-first-run ${FLAGS}\n`);
adb('shell', 'am', 'set-debug-app', '--persistent', PKG);
adb('push', join(tmp, 'chrome-command-line'), '/data/local/tmp/chrome-command-line');
rmSync(tmp, { recursive: true, force: true });
adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`);
adb('shell', 'am', 'force-stop', PKG);
await sleep(1000);

async function targets() {
  adb('forward', 'tcp:9229', 'localabstract:chrome_devtools_remote');
  return (await fetch('http://127.0.0.1:9229/json')).json();
}
async function pageOf(url) {
  for (let i = 0; i < 300; i += 1) {
    try {
      const t = (await targets()).find((x) => x.type === 'page' && x.url === url);
      if (t) return t;
    } catch {
      /* the browser is starting */
    }
    await sleep(300);
  }
  throw new Error(`no page ${url}`);
}
async function send(target, method, params = {}, timeoutMs = 10000) {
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
  const m = await Promise.race([reply, sleep(timeoutMs).then(() => ({ timeout: true }))]);
  try {
    ws.close();
  } catch {
    /* gone */
  }
  return m;
}
const evaluate = async (t, expression, userGesture = false) => (await send(t, 'Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture }))?.result?.result?.value;
// Chromium on Android refuses DevTools' /json/new ("Could not create new page"): a VIEW intent opens
// the page in a new tab instead.
const openTab = async (url) => {
  adb('shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `'${url}'`, PKG);
};
const closeOthers = async (keep) => {
  for (const t of (await targets()).filter((x) => x.type === 'page' && x.url !== keep)) {
    await fetch(`http://127.0.0.1:9229/json/close/${t.id}`);
  }
};
const closeAll = async () => {
  try {
    await closeOthers(null);
  } catch {
    /* no browser */
  }
};
/** Waits for a post to the result file; clicks #go if the page waits for the gesture. */
async function result(page, file, since) {
  for (let i = 0; i < 7200 && mtimeOf(file) <= since; i += 1) await sleep(500);
  let report = JSON.parse(readFileSync(file, 'utf8'));
  if (report.waiting === 'gesture') {
    const again = mtimeOf(file);
    await evaluate(page, `document.getElementById('go').click()`, true);
    console.log('clicked #go (the model was not stored here)');
    for (let i = 0; i < 7200 && mtimeOf(file) <= again; i += 1) await sleep(500);
    report = JSON.parse(readFileSync(file, 'utf8'));
  }
  return report;
}
// The library's journal of ended loads (IndexedDB som-webcore / loads-ended).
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
  locks: navigator.locks ? (await navigator.locks.query()).held.map((l) => l.name) : null,
  journal: await ${JOURNAL},
}))()`;
const device = { chromium: (adb('shell', 'dumpsys', 'package', PKG).match(/versionName=(\S+)/) || [])[1] ?? null, flags: FLAGS, emulator: 'jev_playstore_36, -gpu host -feature Vulkan,GLDirectMem' };

if (mode === 'background') {
  const [url, file, secondsArg, stageArg] = rest;
  const hiddenMs = Number(secondsArg ?? 60) * 1000;
  const hideAt = stageArg ?? 'warm';
  const since = mtimeOf(file);
  adb('shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `'${url}'`, PKG);
  const page = await pageOf(url);
  await closeOthers(url);
  // Once the warm decisions run (or after 15 minutes), HOME; the browser comes back after N seconds.
  for (let i = 0; i < 1800; i += 1) {
    const s = await evaluate(page, 'window.__harness.stage + "|" + (document.querySelector("#go")?.hidden === false)').catch(() => null);
    if (s?.endsWith('|true')) await evaluate(page, `document.getElementById('go').click()`, true);
    if (s?.startsWith(hideAt)) break;
    await sleep(500);
  }
  console.log('stage before HOME:', await evaluate(page, 'window.__harness.stage'));
  adb('shell', 'input', 'keyevent', 'KEYCODE_HOME');
  const t0 = Date.now();
  await sleep(hiddenMs);
  const during = await send(page, 'Runtime.evaluate', { expression: 'document.visibilityState + "|" + window.__harness.stage', returnByValue: true }, 5000);
  console.log(`after ${(Date.now() - t0) / 1000} s in the background:`, JSON.stringify(during?.result?.result?.value ?? during));
  adb('shell', 'monkey', '-p', PKG, '-c', 'android.intent.category.LAUNCHER', '1');
  const report = await result(page, file, since);
  report.device = device;
  writeFileSync(file, JSON.stringify(report, null, 2));
  console.log('status', report.status, '| visibility', JSON.stringify(report.visibility).slice(0, 500));
} else if (mode === 'dead-tab') {
  const [url1, url2, file] = rest;
  const origin = new URL(url1).origin;
  adb('shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `'${origin}/corpus.json'`, PKG);
  const probe = await pageOf(`${origin}/corpus.json`);
  await closeOthers(`${origin}/corpus.json`);
  console.log('reset:', await evaluate(probe, `(async () => {
    for (const k of Object.keys(localStorage)) if (k.startsWith('som-webcore:')) localStorage.removeItem(k);
    await new Promise((resolve) => { const d = indexedDB.deleteDatabase('som-webcore'); d.onsuccess = d.onerror = d.onblocked = () => resolve(); });
    return Object.keys(localStorage).length;
  })()`));
  await openTab(url1);
  const page = await pageOf(url1);
  let before = null;
  for (let i = 0; i < 2400; i += 1) {
    before = await evaluate(page, STATE).catch(() => null);
    if (before?.markers?.length) break;
    await sleep(25);
  }
  console.log('visit 1, marker:', JSON.stringify(before));
  console.log('Page.crash:', JSON.stringify(await send(page, 'Page.crash')).slice(0, 120));
  await sleep(3000);
  console.log('after the crash:', JSON.stringify(await evaluate(probe, STATE)));
  const since = mtimeOf(file);
  await openTab(url2);
  const second = await pageOf(url2);
  const report = await result(second, file, since);
  report.device = device;
  writeFileSync(file, JSON.stringify(report, null, 2));
  console.log('visit 2:', report.status, '| tier', report.engineInfo?.tier, '| state', JSON.stringify(await evaluate(probe, STATE)));
} else {
  throw new Error('mode: background | dead-tab');
}
await closeAll(); // no harness page left to come back with the next session
adb('forward', '--remove', 'tcp:9229');
process.exit(0);
