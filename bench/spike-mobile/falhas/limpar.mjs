// Removes the A-04 test demotions (localStorage som-webcore:*) of http://localhost:8392 in a Canary
// profile, or (with "android") in the emulator's Chromium through its DevTools socket.
// Usage: node bench/spike-mobile/falhas/limpar.mjs canary <chrome.exe> <profile> | node bench/spike-mobile/falhas/limpar.mjs android
import { execFileSync, spawn } from 'node:child_process';
import { join } from 'node:path';

const [mode, exe, profile] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ORIGIN = 'http://localhost:8392';
const CLEAR = `(() => { const before = Object.keys(localStorage).filter((k) => k.startsWith('som-webcore:')); before.forEach((k) => localStorage.removeItem(k)); return JSON.stringify({ removed: before, left: Object.keys(localStorage) }); })()`;

async function evaluate(listUrl, prefix) {
  for (let i = 0; i < 100; i += 1) {
    try {
      const t = (await (await fetch(listUrl)).json()).find((x) => x.type === 'page' && x.url.startsWith(prefix));
      if (t && !t.url.startsWith("about:")) {
        await sleep(800);
        const ws = new WebSocket(t.webSocketDebuggerUrl);
        await new Promise((r) => ws.addEventListener('open', r, { once: true }));
        const reply = new Promise((r) => ws.addEventListener('message', (e) => r(JSON.parse(String(e.data))), { once: true }));
        ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: CLEAR, returnByValue: true } }));
        const m = await reply;
        ws.close();
        return m.result?.result?.value;
      }
    } catch {
      /* not up yet */
    }
    await sleep(300);
  }
  return 'no page';
}

if (mode === 'canary') {
  const child = spawn(exe, [`--user-data-dir=${profile}`, '--remote-debugging-port=9451', '--no-first-run', '--no-default-browser-check', `${ORIGIN}/corpus.json`], { stdio: 'ignore' });
  console.log(profile, await evaluate('http://127.0.0.1:9451/json/list', `${ORIGIN}/corpus.json`));
  child.kill();
} else {
  const adb = (...a) => execFileSync(join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk', 'platform-tools', 'adb.exe'), ['-s', 'emulator-5554', ...a], { encoding: 'utf8' });
  adb('shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `'${ORIGIN}/corpus.json'`, 'org.chromium.chrome');
  adb('forward', 'tcp:9231', 'localabstract:chrome_devtools_remote');
  console.log('emulator', await evaluate('http://127.0.0.1:9231/json', `${ORIGIN}/corpus.json`));
  adb('forward', '--remove', 'tcp:9231');
}
process.exit(0);
