#!/usr/bin/env node
// Runs a device lab session end to end in a browser on an Android emulator or device, from this
// computer (ADR 0007: the Acer's stand-in for a round on a phone). No dependencies (Node >= 22).
//
//   node bench/spike-mobile/lab/run-lab-android.mjs --perfil harness --package org.chromium.chrome \
//        --flags "--enable-unsafe-webgpu --enable-features=Vulkan --ignore-gpu-blocklist"
//        [--apenas <tag>] [--label emulador] [--serial emulator-5554] [--porta 8390] [--timeout 3600]
//
// - The lab server: serve.mjs in lab mode (a token made for this session only, never printed or
//   written) on 127.0.0.1; the device reaches it through `adb reverse`, and http://localhost is a
//   secure context, so no certificate is needed.
// - Entry: the lab cookie is set through the DevTools protocol (adb forward to the browser's devtools
//   socket): the token never appears in a URL, the browser history or a command line. The lab runs
//   with ?auto=1, every step a navigation of the same tab, as on the phone.
// - Gesture: when a step page shows its "#go" button (the model download needs a user gesture), the
//   runner clicks it through the protocol with user activation — the stand-in for the owner's tap.
// - The browser's data is cleared first (a true first visit; --keep-data keeps it).
// - Memory: PSS of the browser's processes every --sample seconds, labelled with the running step,
//   in bench/results/<SESSION>-android.json. At the end: lab/analyze.py <SESSION>.

import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = resolve(fileURLToPath(new URL('.', import.meta.url)));
const SPIKE = resolve(HERE, '..');
const RESULTS = resolve(SPIKE, '..', 'results');
const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback;
};
const fail = (what, how) => {
  console.error(`Erro: ${what} — Solução: ${how}`);
  process.exit(1);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = opt('perfil', 'harness');
const label = opt('label', 'emulador').toLowerCase().replace(/[^a-z0-9-]/g, '-');
const serial = opt('serial', 'emulator-5554');
const port = Number(opt('porta', '8390'));
const devtoolsPort = Number(opt('devtools', '9231'));
const timeout = Number(opt('timeout', '3600')) * 1000;
const sampleEvery = Number(opt('sample', '5')) * 1000;
const PKG = opt('package', 'com.android.chrome');
const flags = opt('flags', '');
const only = opt('apenas', '');
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk');
const ADB = join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
if (!existsSync(ADB)) fail(`adb não encontrado em ${ADB}`, 'instale o platform-tools ou defina ANDROID_HOME');
const adb = (...args) => execFileSync(ADB, ['-s', serial, ...args], { encoding: 'utf8', timeout: 60000 }).trim();

// The session, named as start-lab.sh names it, and its initial state (no token in it).
const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const session = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${label}-${pad(now.getHours())}${pad(now.getMinutes())}`;
writeFileSync(join(RESULTS, `${session}-lab.json`), JSON.stringify({ session, label, profile, mode: 'local-http', runner: 'run-lab-android.mjs', createdAt: now.toISOString() }, null, 2));
const token = randomBytes(16).toString('hex');
const cookie = `som_lab=${token}`;

// The lab server.
const run = mkdtempSync(join(tmpdir(), 'som-lab-android-'));
const serverLog = join(run, 'serve.log');
const server = spawn(process.execPath, [join(SPIKE, 'serve.mjs'), '--port', String(port), '--host', '127.0.0.1'], {
  env: { ...process.env, SOM_LAB_TOKEN: token, SOM_LAB_SESSION: session },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverOut = '';
server.stdout.on('data', (d) => { serverOut += d; });
server.stderr.on('data', (d) => { serverOut += d; });
for (let i = 0; i < 120 && !serverOut.includes('ready on'); i += 1) await sleep(500);
if (!serverOut.includes('ready on')) {
  server.kill();
  fail(`o servidor do laboratório não subiu: ${serverOut.slice(-300)}`, `veja se a porta ${port} está livre (--porta)`);
}
const stopServer = () => {
  try { writeFileSync(serverLog, serverOut); } catch { /* ignore */ }
  server.kill();
};
const labState = async () => {
  const r = await fetch(`http://127.0.0.1:${port}/api/lab/state`, { headers: { Cookie: cookie } });
  return r.ok ? r.json() : null;
};

// The device: a fresh browser profile, the flags, the reverse port.
function browserMemory() {
  const lines = adb('shell', 'dumpsys', 'meminfo', '--package', PKG).split(/\r?\n/);
  /** @type {Record<string, number>} */
  const processes = {};
  let current = null;
  for (const line of lines) {
    const head = line.match(/^\*\* MEMINFO in pid (\d+) \[([^\]]+)\] \*\*/);
    if (head) { current = `${head[2]}#${head[1]}`; continue; }
    const total = line.match(/^\s*TOTAL\s+(\d+)\s/);
    if (current && total && !(current in processes)) processes[current] = Number(total[1]) * 1024;
  }
  return processes;
}
const device = {
  serial,
  fingerprint: adb('shell', 'getprop', 'ro.build.fingerprint'),
  androidRelease: adb('shell', 'getprop', 'ro.build.version.release'),
  model: adb('shell', 'getprop', 'ro.product.model'),
  emulatorGpuMode: adb('shell', 'getprop', 'ro.boot.qemu.gles') || null,
  browserPackage: PKG,
  browserVersion: (adb('shell', 'dumpsys', 'package', PKG).match(/versionName=(\S+)/) || [])[1] || null,
  browserFlags: flags,
  dataCleared: !argv.includes('--keep-data'),
};
if (device.dataCleared) adb('shell', 'pm', 'clear', PKG);
// Android 13+: without the notification permission, the first run shows a prompt over the page.
try { adb('shell', 'pm', 'grant', PKG, 'android.permission.POST_NOTIFICATIONS'); } catch { /* older Android */ }
const tmp = mkdtempSync(join(tmpdir(), 'som-android-flags-'));
writeFileSync(join(tmp, 'chrome-command-line'), `_ --disable-fre --no-default-browser-check --no-first-run ${flags}\n`);
adb('shell', 'am', 'set-debug-app', '--persistent', PKG);
adb('push', join(tmp, 'chrome-command-line'), '/data/local/tmp/chrome-command-line');
rmSync(tmp, { recursive: true, force: true });
adb('reverse', `tcp:${port}`, `tcp:${port}`);
adb('shell', 'am', 'force-stop', PKG);
await sleep(1000);
// Any page of the origin: without the cookie the lab answers 404; the protocol then sets the cookie.
adb('shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `'http://localhost:${port}/'`, PKG);
await sleep(4000);

// DevTools protocol over adb forward.
adb('forward', `tcp:${devtoolsPort}`, 'localabstract:chrome_devtools_remote');
let ws = null;
let nextId = 1;
const waiting = new Map();
async function connect() {
  for (let i = 0; i < 30; i += 1) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${devtoolsPort}/json`)).json();
      const page = targets.find((t) => t.type === 'page' && t.url.startsWith(`http://localhost:${port}/`)) ?? targets.find((t) => t.type === 'page');
      if (page) {
        const socket = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((ok, no) => { socket.addEventListener('open', ok, { once: true }); socket.addEventListener('error', no, { once: true }); });
        socket.addEventListener('message', (event) => {
          const message = JSON.parse(String(event.data));
          if (message.id && waiting.has(message.id)) {
            waiting.get(message.id)(message);
            waiting.delete(message.id);
          }
        });
        socket.addEventListener('close', () => { if (ws === socket) ws = null; });
        ws = socket;
        return;
      }
    } catch { /* the browser is starting */ }
    await sleep(1000);
  }
  fail('a página não apareceu no protocolo de depuração', 'confira o pacote do navegador (--package) e o adb forward');
}
async function send(method, params = {}) {
  if (!ws) await connect();
  const id = nextId;
  nextId += 1;
  const reply = new Promise((ok) => waiting.set(id, ok));
  ws.send(JSON.stringify({ id, method, params }));
  return Promise.race([reply, sleep(15000).then(() => ({ error: { message: 'timeout' } }))]);
}
await connect();
await send('Network.setCookie', { name: 'som_lab', value: token, url: `http://localhost:${port}/`, httpOnly: true, sameSite: 'Lax' });
const labUrl = `http://localhost:${port}/lab/lab.html?auto=1${only ? `&apenas=${encodeURIComponent(only)}` : ''}`;
await send('Page.navigate', { url: labUrl });
console.log(`sessão ${session} · perfil ${profile} · ${device.browserPackage} ${device.browserVersion} em ${serial}`);

// The run: the lab's state, the clicks a step waits for, the memory samples.
const CLICK = `(() => { const b = document.querySelector('#go'); if (!b || b.hidden || !location.pathname.startsWith('/harness/')) return null; b.click(); return location.pathname + location.search; })()`;
const samples = [];
const clicks = [];
const start = Date.now();
let lastSample = -Infinity;
let state = null;
let lastLine = '';
while (Date.now() - start < timeout) {
  try { state = await labState(); } catch { /* server busy */ }
  if (state?.done) break;
  const running = state?.steps?.find((s) => s.status === 'running')?.id ?? null;
  const line = (state?.steps ?? []).map((s) => `${s.id}:${s.status}`).join(' ');
  if (line && line !== lastLine) {
    console.log(`[${Math.round((Date.now() - start) / 1000)} s] ${line}`);
    lastLine = line;
  }
  try {
    const result = await send('Runtime.evaluate', { expression: CLICK, userGesture: true, returnByValue: true });
    const where = result?.result?.result?.value;
    if (where) {
      clicks.push({ t: Date.now() - start, step: running, page: where.replace(/([?&])t=[^&]*/g, '$1t=…') });
      console.log(`clicou #go em ${running} (ativação do usuário pelo protocolo)`);
    }
  } catch {
    ws = null; // the page went away (navigation or crash): reconnect next time
  }
  if (sampleEvery > 0 && Date.now() - lastSample >= sampleEvery) {
    lastSample = Date.now();
    try { samples.push({ t: Date.now() - start, step: running, pss: browserMemory() }); } catch { /* device busy */ }
  }
  await sleep(2000);
}
const finished = Boolean(state?.done);
writeFileSync(join(RESULTS, `${session}-android.json`), JSON.stringify({
  kind: 'device-lab-android', session, profile, finished, durationS: Math.round((Date.now() - start) / 1000), device, clicks,
  androidMemory: { method: `dumpsys meminfo --package ${PKG} (Total PSS by process), bytes, every ${sampleEvery / 1000} s, labelled with the running step`, samples },
}, null, 2));
try { ws?.close(); } catch { /* ignore */ }
try { adb('forward', '--remove', `tcp:${devtoolsPort}`); } catch { /* ignore */ }
try { adb('reverse', '--remove', `tcp:${port}`); } catch { /* ignore */ }
stopServer();
rmSync(run, { recursive: true, force: true });
if (!finished) fail(`a sessão ${session} não terminou em ${timeout / 1000} s`, `veja bench/results/${session}-lab.json e a tela do aparelho`);
console.log(`sessão ${session} concluída; relatório: python3 bench/spike-mobile/lab/analyze.py ${session}`);
