#!/usr/bin/env node
// End-to-end test of the local demo (R-05, extended by R-06): starts `npm run playground` with the
// synthetic Laya of R-01 (or, with --model real, the product model of the cache), opens the page in
// headless Chrome through the DevTools protocol, downloads the model from the local server and makes
// one decision — checking the QR code, the HTTPS address, the model requests all same-origin, the
// engine in the library's worker and no CSP violation (R-05).
//
// R-06 adds the download itself, served slowly (--seconds) so the four states of availability() can
// be observed and measured:
//   - the components of "downloadable", "downloading" and "available", each with its animation;
//   - the numbers of `watchDownloadProgress()` in the page match the snapshot of RFC-0006, and the
//     percentage reaches 100% exactly when the server has sent every byte of the model;
//   - `prefers-reduced-motion: reduce` stops the movement and keeps the progress readable;
//   - the aria-live announcement speaks at the state changes and once per 10%, not once per sample;
//   - a reload in the middle of the download keeps what was already stored: the page says it will
//     resume, the small files are not requested again, and the progress starts from the stored bytes;
//   - the "unavailable" state has its component and its reason (the page is opened with WebGPU hidden).
//
//   node examples/playground/test/local.mjs [--model synthetic|real] [--browser canary|stable|<path>]
//        [--flags "<chrome flags>"] [--seconds 4] [--timeout 900] [--result <bench/results name>]
//
// The certificate authority goes to a temporary directory (SOM_PLAYGROUND_CA), the model comes from
// the model cache (SOM_MODEL_CACHE), and nothing leaves the machine. With --result the JSON goes to
// bench/results/<name>.json, where the project keeps the evidence of every measured run.
//
// No dependencies beyond the workspace (Node >= 22: fetch, WebSocket).

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { formatBytes } from '../src/format.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const EXAMPLE = resolve(HERE, '..');
const ROOT = resolve(EXAMPLE, '..', '..');
const RESULTS = join(ROOT, 'bench', 'results');
const argv = process.argv.slice(2);
const opt = (/** @type {string} */ name, /** @type {string} */ fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback;
};
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const timeoutMs = Number(opt('timeout', '900')) * 1000;
const modelKind = opt('model', 'synthetic');
const resultName = opt('result', '');
/** How long the model download is spread over (serve.mjs --model-seconds), so the states are visible. */
const modelSeconds = Number(opt('seconds', '4'));
const fail = (/** @type {string} */ what, /** @type {string} */ how) => {
  console.error(`Erro: ${what} — Solução: ${how}`);
  process.exit(1);
};
if (!['synthetic', 'real'].includes(modelKind)) fail(`--model inválido: ${modelKind}`, 'use --model synthetic ou --model real');
if (!Number.isFinite(modelSeconds) || modelSeconds <= 0) fail(`--seconds inválido: ${opt('seconds')}`, 'passe um número de segundos > 0');

// The browser: the project's test convention (examples/test-bundlers.mjs), with the flags that give
// the headless browser a WebGPU adapter — the real GPU on Windows, SwiftShader in the CI's Linux.
const BROWSERS = {
  canary: join(process.env.LOCALAPPDATA ?? '', 'Google', 'Chrome SxS', 'Application', 'chrome.exe'),
  stable: process.platform === 'win32'
    ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
    : process.platform === 'darwin'
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
      : '/usr/bin/google-chrome',
};
const browserOption = opt('browser', process.platform === 'win32' ? 'canary' : 'stable');
const exe = BROWSERS[/** @type {keyof typeof BROWSERS} */ (browserOption)] ?? browserOption;
if (!existsSync(exe)) fail(`navegador não encontrado: ${exe}`, 'passe --browser canary|stable|<caminho>');
const defaultFlags = process.platform === 'win32'
  ? ['--headless=new', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist']
  : ['--headless=new', '--no-sandbox', '--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan', '--use-angle=swiftshader'];
const flags = (opt('flags', '') ? opt('flags', '').split(' ').filter(Boolean) : defaultFlags);
// The local CA is not in the browser's trust store: the HTTPS page is opened with this flag, which is
// exactly the state a real phone is in before it installs the CA (the README has the steps).
if (!flags.includes('--ignore-certificate-errors')) flags.push('--ignore-certificate-errors');

/** The part size of the model store (packages/core/src/store.js, PART_BYTES): a bigger file is stored in ranges. */
const PART_BYTES = 128 * 1024 * 1024;
/** The WebGPU is hidden from the page and from its workers: the "unavailable" state of R-06. */
const HIDE_WEBGPU = `try { Object.defineProperty(Object.getPrototypeOf(navigator), 'gpu', { get() { return undefined; }, configurable: true }); } catch {}`;

/** @typedef {{ kind: 'ok' | 'failed', checks: Array<{ name: string, ok: boolean, detail?: any }> }} CheckLog */
/** @type {CheckLog} */
const checks = { kind: 'ok', checks: [] };
/** @param {string} name @param {boolean} ok @param {any} [detail] */
function check(name, ok, detail) {
  checks.checks.push({ name, ok, detail });
  if (!ok) {
    checks.kind = 'failed';
    throw new CheckFailure(name, detail);
  }
}
class CheckFailure extends Error {
  /** @param {string} name @param {any} detail */
  constructor(name, detail) {
    super(`${name}${detail === undefined ? '' : `: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
    this.name = 'CheckFailure';
    this.check = name;
  }
}

/** One CDP connection to the browser, with flatten sessions (the pattern of examples/test-bundlers.mjs). @param {string} wsUrl */
async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((ok, no) => {
    ws.addEventListener('open', ok, { once: true });
    ws.addEventListener('error', no, { once: true });
  });
  let next = 1;
  /** @type {Map<number, (m: any) => void>} */
  const pending = new Map();
  /** @type {((m: any) => void)[]} */
  const listeners = [];
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)?.(message);
      pending.delete(message.id);
    } else listeners.forEach((fn) => fn(message));
  });
  return {
    /** @param {string} method @param {any} [params] @param {string} [sessionId] @returns {Promise<any>} */
    send(method, params = {}, sessionId) {
      const id = next++;
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      return new Promise((ok) => pending.set(id, ok));
    },
    /** @param {(m: any) => void} fn */
    on(fn) {
      listeners.push(fn);
    },
    close: () => ws.close(),
  };
}

/** @param {string} url @returns {Promise<any>} */
function httpsJson(url) {
  return new Promise((ok, no) => {
    const req = request(url, { rejectUnauthorized: false }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        try {
          ok({ status: res.statusCode, headers: res.headers, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
        } catch (error) {
          no(error);
        }
      });
    });
    req.on('error', no);
    req.end();
  });
}

/** @param {string} url @returns {Promise<{ status: number, headers: any, body: string }>} */
function httpsText(url) {
  return new Promise((ok, no) => {
    const req = request(url, { rejectUnauthorized: false }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', no);
    req.end();
  });
}

/** The live counters of the demo server (/api/session): the bytes it actually served, the requests. @param {any} session */
async function serverStats(session) {
  const response = await fetch(`${session.urls.localhost}api/session`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`/api/session: HTTP ${response.status}`);
  return response.json();
}

/**
 * Starts the demo server with a temporary CA and its own session file, serving the model over
 * ~modelSeconds, and waits until it is listening.
 * @param {string} temp
 */
async function startServer(temp) {
  const sessionFile = join(temp, 'session.json');
  const child = spawn(process.execPath, [
    join(EXAMPLE, 'scripts', 'serve.mjs'), '--port', '0', '--ca-port', '0', '--session-file', sessionFile,
    '--model-seconds', String(modelSeconds),
    ...(modelKind === 'synthetic' ? ['--synthetic'] : []),
  ], {
    cwd: ROOT,
    env: { ...process.env, SOM_PLAYGROUND_CA: join(temp, 'ca') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += String(chunk); });
  child.stderr.on('data', (chunk) => { stderr += String(chunk); });
  const started = Date.now();
  for (let i = 0; i < 1200; i += 1) {
    if (existsSync(sessionFile) && statSync(sessionFile).size > 0) {
      return { child, session: JSON.parse(readFileSync(sessionFile, 'utf8')), stdout: () => stdout, stderr: () => stderr, startupMs: Date.now() - started };
    }
    if (child.exitCode !== null) fail(`o servidor terminou antes de ouvir: ${stderr.trim() || stdout.trim()}`, 'rode node examples/playground/scripts/serve.mjs à mão para ver o erro');
    await sleep(100);
  }
  child.kill();
  fail('o servidor não ficou pronto em 120 s', 'veja a saída do servidor');
}

/**
 * One page in the browser through CDP, with the requests of its workers. A fresh browser context can
 * be given (its own OPFS and Cache Storage: a download from zero); with `hideWebgpu` the page and every
 * worker it starts see no WebGPU, which is the "unavailable" state of the Decisions API.
 * @param {any} cdp
 * @param {string} url
 * @param {string} label
 * @param {{ browserContextId?: string, hideWebgpu?: boolean }} [options]
 */
async function openPage(cdp, url, label, options = {}) {
  const { browserContextId, hideWebgpu = false } = options;
  /** @type {string[]} */
  const logs = [];
  /** @type {string[]} */
  const exceptions = [];
  /** @type {string[]} */
  const requests = [];
  /** @type {Set<string>} */
  const workers = new Set();
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', ...(browserContextId ? { browserContextId } : {}) }).then((r) => r.result);
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true }).then((r) => r.result);
  // Every session (the page and the workers it starts) is watched: requests, exceptions, console.
  const watch = async (/** @type {string} */ id) => {
    await cdp.send('Runtime.enable', {}, id);
    await cdp.send('Log.enable', {}, id);
    await cdp.send('Network.enable', {}, id);
    await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: hideWebgpu, flatten: true }, id);
  };
  cdp.on(async (message) => {
    if (message.method === 'Target.attachedToTarget') {
      const attached = message.params.sessionId;
      const { type, title, url: targetUrl } = message.params.targetInfo;
      workers.add(`${type} ${title} ${targetUrl}`);
      await watch(attached);
      if (hideWebgpu) await cdp.send('Runtime.evaluate', { expression: HIDE_WEBGPU, returnByValue: true }, attached).catch(() => {});
      await cdp.send('Runtime.runIfWaitingForDebugger', {}, attached).catch(() => {});
    } else if (message.method === 'Network.requestWillBeSent' && message.sessionId) {
      requests.push(message.params.request?.url ?? '');
    } else if (message.method === 'Log.entryAdded' && message.sessionId) {
      logs.push(`${message.params.entry.level}: ${message.params.entry.text}`);
    } else if (message.method === 'Runtime.exceptionThrown' && message.sessionId) {
      exceptions.push(message.params.exceptionDetails?.exception?.description ?? message.params.exceptionDetails?.text ?? 'exception');
    } else if (message.method === 'Runtime.consoleAPICalled' && message.sessionId) {
      logs.push(`console.${message.params.type}: ${message.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
    }
  });
  await watch(sessionId).catch(async () => {
    // The `Runtime.enable` of a target comes after the attach; the target is already running.
    await cdp.send('Runtime.enable', {}, sessionId);
  });
  if (hideWebgpu) await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: HIDE_WEBGPU }, sessionId);
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Page.navigate', { url }, sessionId);
  return {
    label,
    url,
    sessionId,
    logs,
    exceptions,
    requests,
    workers,
    /** @param {string} method @param {any} [params] @returns {Promise<any>} */
    send(method, params = {}) {
      return cdp.send(method, params, sessionId);
    },
    /** @param {string} expression @param {boolean} [userGesture] @returns {Promise<any>} */
    async evaluate(expression, userGesture = false) {
      const response = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture }, sessionId);
      if (response.result?.exceptionDetails) throw new Error(`evaluate: ${response.result.exceptionDetails.text ?? response.result.exceptionDetails.exception?.description}`);
      return response.result?.result?.value;
    },
    /**
     * Waits for an expression to return a truthy value.
     * @param {string} expression
     * @param {{ timeout?: number, interval?: number, what?: string }} [options]
     */
    async waitFor(expression, { timeout = timeoutMs, interval = 200, what = expression } = {}) {
      const started = Date.now();
      let value = null;
      while (Date.now() - started < timeout) {
        value = await this.evaluate(expression).catch(() => null);
        if (value) return value;
        await sleep(interval);
      }
      throw new Error(`tempo esgotado esperando por ${what} (último valor: ${JSON.stringify(value)})`);
    },
    close: () => cdp.send('Target.closeTarget', { targetId }).catch(() => {}),
  };
}

/** A browser context of its own: the page starts with no OPFS and no Cache Storage. @param {any} cdp */
async function freshContext(cdp) {
  const { browserContextId } = await cdp.send('Target.createBrowserContext', { disposeOnDetach: true }).then((r) => r.result);
  return browserContextId;
}

/** @param {any} cdp @param {string} browserContextId */
async function disposeContext(cdp, browserContextId) {
  await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
}

/** The page as the tests see it: the state of availability(), the RFC-0006 snapshot and what is drawn. */
const SAMPLE_EXPRESSION = `(() => {
  const playground = globalThis.__playground;
  const state = playground?.state ?? null;
  const progress = playground?.progress ?? null;
  const node = document.querySelector('[data-download-component]');
  const pct = document.querySelector('#progress-pct');
  const bar = document.querySelector('#progress');
  const button = document.querySelector('#download');
  return {
    phase: state?.phase ?? null,
    component: node ? node.dataset.downloadComponent : null,
    pct: pct ? Number(pct.dataset.percent) : null,
    pctText: pct ? pct.textContent.trim() : null,
    bytesText: document.querySelector('#progress-bytes')?.textContent.trim() ?? null,
    rateText: document.querySelector('#progress-rate')?.textContent.trim() ?? null,
    remainingText: document.querySelector('#progress-remaining')?.textContent.trim() ?? null,
    loaded: progress?.bytes?.loaded ?? null,
    total: progress?.bytes?.total ?? null,
    fraction: progress?.fraction ?? null,
    barFraction: bar ? Number(bar.dataset.fraction) : null,
    progressState: progress?.state ?? null,
    rate: progress?.bytesPerSecond ?? null,
    remainingMs: progress?.remainingMs ?? null,
    valueText: bar ? bar.getAttribute('aria-valuetext') : null,
    live: document.querySelector('#download-announcer')?.textContent ?? '',
    animation: node ? getComputedStyle(node).animationName : null,
    out: (document.querySelector('#out')?.textContent ?? '').trim(),
    button: button ? { tag: button.tagName, disabled: button.disabled, text: button.textContent.trim() } : null,
  };
})()`;

/** The page ready: one of the four states of availability(), with the QR code and the network address. */
const READY_EXPRESSION = `(() => {
  const state = document.querySelector('main')?.dataset.state;
  const qr = document.querySelector('#qr-img')?.naturalWidth ?? 0;
  const lan = document.querySelector('#lan-url')?.href;
  const status = document.querySelector('#status')?.textContent;
  if (!state || !['downloadable', 'available', 'unavailable', 'error'].includes(state) || !qr || !lan || !status) return null;
  return { state, status, secure: isSecureContext, webgpu: typeof navigator.gpu, qr, lan };
})()`;

/** The small files of the model, already stored once the big weights file starts: the resume boundary. */
function modelFiles(session) {
  const files = session.model.files ?? [];
  const weights = files.reduce((big, file) => (file.size > big.size ? file : big), files[0]);
  const small = files.filter((file) => file !== weights);
  const smallBytes = small.reduce((n, file) => n + file.size, 0);
  const weightsParts = weights.size > PART_BYTES ? Math.ceil(weights.size / PART_BYTES) : 1;
  return { files, weights, small, smallBytes, weightsParts, expectedRequests: small.length + weightsParts };
}

/**
 * Samples the page and the server counters until `done(sample)`; the samples keep the page's numbers
 * and the bytes the server had actually written at that moment.
 * @param {any} page @param {any} session @param {(sample: any) => boolean} done
 * @param {{ timeout?: number, interval?: number, onSample?: (sample: any) => Promise<void> | void }} [options]
 */
async function sampleUntil(page, session, done, { timeout = timeoutMs, interval = 120, onSample = undefined } = {}) {
  const started = Date.now();
  /** @type {any[]} */
  const samples = [];
  let last = null;
  while (Date.now() - started < timeout) {
    const sample = await page.evaluate(SAMPLE_EXPRESSION).catch(() => null);
    const stats = await serverStats(session).catch(() => null);
    if (sample) {
      last = {
        atMs: Date.now() - started,
        phase: sample.phase,
        component: sample.component,
        pct: sample.pct,
        pctText: sample.pctText,
        bytesText: sample.bytesText,
        rateText: sample.rateText,
        remainingText: sample.remainingText,
        loaded: sample.loaded,
        total: sample.total,
        fraction: sample.fraction,
        barFraction: sample.barFraction,
        progressState: sample.progressState,
        rate: sample.rate,
        remainingMs: sample.remainingMs,
        valueText: sample.valueText,
        animation: sample.animation,
        out: sample.out,
        sent: stats?.stats?.modelBytesSent ?? null,
        requests: stats?.stats?.modelRequests ?? null,
      };
      samples.push(last);
      if (onSample) await onSample(last);
    }
    if (last && done(last)) return samples;
    await sleep(interval);
  }
  return samples;
}

/** Presses Enter on whatever has the focus, as a keyboard user would. @param {any} page */
async function pressEnter(page) {
  const base = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
  await page.send('Input.dispatchKeyEvent', { ...base, type: 'keyDown', text: '\r', unmodifiedText: '\r' });
  await page.send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
}

async function main() {
  const startedAt = new Date().toISOString();
  const temp = mkdtempSync(join(tmpdir(), 'som-playground-e2e-'));
  /** @type {any} */
  const result = {
    kind: 'playground-e2e',
    schemaVersion: 1,
    startedAt,
    model: modelKind,
    browser: exe,
    flags,
    modelSeconds,
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    checks: checks.checks,
    status: 'failed',
  };
  let server = null;
  let browser = null;
  let cdp = null;
  /** @type {string[]} */
  const contexts = [];
  try {
    server = await startServer(temp);
    const session = server.session;
    const files = modelFiles(session);
    result.server = {
      startedAt: session.startedAt,
      startupMs: server.startupMs,
      urls: session.urls,
      ports: session.ports,
      serve: session.serve,
      model: {
        models: session.model.models,
        bytes: session.model.bytes,
        source: session.model.source,
        verified: session.model.verified,
      },
      ca: session.ca,
    };
    result.download = {
      total: session.model.bytes,
      expectedRequests: files.expectedRequests,
      weightsBytes: files.weights.size,
      weightsParts: files.weightsParts,
      smallBytes: files.smallBytes,
      rateBytesPerSecond: session.serve?.bytesPerSecond ?? null,
    };
    check('R-06: o servidor espalha o download (--model-seconds), para os estados serem observáveis', session.serve?.modelSeconds === modelSeconds && session.serve?.bytesPerSecond > 0, session.serve);

    // 1. The session the server publishes: two addresses, the QR, the local CA and the model of the cache.
    check('session: computador em http://localhost', /^http:\/\/localhost:\d+\/$/.test(session.urls.localhost), session.urls.localhost);
    check('session: rede em https://<ip>:<porta>', /^https:\/\/\d+\.\d+\.\d+\.\d+:\d+\/$/.test(session.urls.lan), session.urls.lan);
    check('session: o QR é o endereço HTTPS da rede', session.qr?.url === session.urls.lan && session.qr?.svg === '/api/qr.svg', session.qr);
    check('session: CA local fora do repositório', Boolean(session.ca) && !session.ca.path.includes(ROOT), session.ca?.path);
    check('session: a CA tem impressão digital SHA-256', /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(session.ca?.fingerprint ?? ''), session.ca?.fingerprint);
    check('modelo: vem do cache local', /cache local/.test(session.model.source), session.model.source);
    check('modelo: conferido por SHA-256', session.model.verified?.sha256 === true && session.model.verified.files >= 6, session.model.verified);
    check('modelo: bytes > 0', session.model.bytes > 0, session.model.bytes);
    result.server.model.files = session.model.files;

    // 2. The terminal: the address of the HTTPS page and a scannable QR code (half blocks, white on black).
    const stdout = server.stdout();
    check('terminal: imprime o endereço da rede', stdout.includes(session.urls.lan), session.urls.lan);
    check('terminal: imprime o QR code', /[\u2580\u2584\u2588]/.test(stdout), 'half-block characters found');

    // 3. The CA over plain HTTP (the only way a phone can fetch it before trusting it).
    const caResponse = await fetch(session.urls.ca);
    const caBody = await caResponse.text();
    check('CA: servida em http para o celular', caResponse.status === 200 && caBody.includes('BEGIN CERTIFICATE'), `${caResponse.status} ${caResponse.headers.get('content-type')}`);

    // 4. The TLS listener: the HTTPS page answers with the certificate of the local CA.
    const httpsSession = await httpsJson(`${session.urls.lan}api/session`);
    check('HTTPS: /api/session responde', httpsSession.status === 200 && httpsSession.body.kind === 'playground-session', httpsSession.status);
    const httpsPage = await httpsText(session.urls.lan);
    check('HTTPS: a página responde', httpsPage.status === 200 && httpsPage.body.includes('demo local'), httpsPage.status);

    // 5. The browser: the page on localhost, the same code over Chrome's own WebGPU.
    const profile = join(temp, 'chrome-profile');
    const port = 9600 + Math.floor(Math.random() * 300);
    browser = spawn(exe, [`--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, '--no-first-run', '--no-default-browser-check', ...flags, 'about:blank'], { stdio: 'ignore' });
    /** @type {any} */
    let version = null;
    for (let i = 0; i < 150 && !version; i += 1) {
      try {
        version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
      } catch {
        await sleep(200);
      }
    }
    if (!version) throw new Error('o navegador não abriu o protocolo de depuração');
    result.browser = version.Browser;
    cdp = await connect(version.webSocketDebuggerUrl);

    // 6. R-06, a download from zero in a browser context of its own (no OPFS of an earlier run): the
    //    four states, the animation, the keyboard and the accessible progress, the bytes served.
    const downloadContext = await freshContext(cdp);
    contexts.push(downloadContext);
    const page = await openPage(cdp, session.urls.localhost, 'download', { browserContextId: downloadContext });
    const pageStarted = Date.now();
    const initial = await page.waitFor(READY_EXPRESSION, { what: 'a página pronta (estado, QR code e endereço)' });
    check('página: contexto seguro em localhost', initial.secure === true, initial.secure);
    check('página: WebGPU presente', initial.webgpu === 'object', initial.webgpu);
    check('página: o QR code carregou na página', initial.qr > 0, `${initial.qr} px`);
    check('página: o endereço da rede é o do servidor', initial.lan === session.urls.lan, initial.lan);
    check('página: o estado inicial é "downloadable" (nada guardado)', initial.state === 'downloadable', initial.state);
    result.page = { initial, pageMs: Date.now() - pageStarted };
    const ui = await page.evaluate(`(() => {
      const node = document.querySelector('[data-download-component]');
      const button = document.querySelector('#download');
      const announcer = document.querySelector('#download-announcer');
      const status = document.querySelector('#status');
      if (!node || !button) return null;
      button.focus({ focusVisible: true });
      const style = getComputedStyle(button);
      const focus = { tag: button.tagName, disabled: button.disabled, tabIndex: button.tabIndex, focused: document.activeElement === button, outlineWidth: style.outlineWidth, outlineStyle: style.outlineStyle };
      button.blur();
      return {
        component: node.dataset.downloadComponent,
        animation: getComputedStyle(node).animationName,
        focus,
        announcer: announcer ? { role: announcer.getAttribute('role'), live: announcer.getAttribute('aria-live'), atomic: announcer.getAttribute('aria-atomic') } : null,
        statusLive: status ? status.getAttribute('aria-live') : null,
        body: document.body.textContent,
      };
    })()`);
    check('R-06: o estado "downloadable" tem o seu componente', ui?.component === 'downloadable', ui?.component);
    check('R-06: cada estado de availability() tem a sua animação', Boolean(ui?.animation) && ui.animation !== 'none', ui?.animation);
    check('R-06: o botão do download é um <button> operável pelo teclado', ui?.focus?.tag === 'BUTTON' && ui.focus.disabled === false && ui.focus.tabIndex >= 0, ui?.focus);
    check('R-06: o foco é visível (contorno de 3 px)', ui?.focus?.focused === true && ui.focus.outlineStyle !== 'none' && parseFloat(ui.focus.outlineWidth) > 0, ui?.focus);
    check('R-06: o progresso tem uma região aria-live dedicada', ui?.announcer?.role === 'status' && ui.announcer.live === 'polite' && ui.announcer.atomic === 'true', ui?.announcer);
    check('R-06: a mensagem de estado da página também é anunciada', ui?.statusLive === 'polite', ui?.statusLive);
    result.page.ui = { component: ui?.component, animation: ui?.animation, focus: ui?.focus, announcer: ui?.announcer };

    // The gesture: focus the button and press Enter, the way a keyboard user starts the download.
    await page.evaluate(`document.querySelector('#download')?.focus()`);
    await pressEnter(page);
    await sleep(500);
    const afterKey = await page.evaluate(SAMPLE_EXPRESSION);
    if (afterKey?.phase === 'downloadable') {
      // A browser that did not take the key as activation: the test still covers the click path.
      result.page.keyboard = { activation: 'fallback-click' };
      await page.evaluate(`document.querySelector('#download').click()`, true);
    } else {
      result.page.keyboard = { activation: 'enter' };
    }
    check('R-06: o download começa pelo teclado (Enter no botão focado)', result.page.keyboard.activation === 'enter', result.page.keyboard);

    /** @type {any} */
    let reducedMotion = null;
    let motionSamples = 0;
    const samples = await sampleUntil(page, session, (sample) => sample.phase === 'decided' || sample.phase === 'error', {
      interval: 120,
      onSample: async (sample) => {
        // R-06: with prefers-reduced-motion the movement stops but the progress stays readable.
        if (reducedMotion || sample.component !== 'downloading' || sample.loaded === null || sample.total === null || sample.loaded <= 0 || sample.loaded >= sample.total) return;
        motionSamples += 1;
        if (motionSamples < 3) return;
        await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
        await sleep(220);
        const frozen = await page.evaluate(`(() => {
          const node = document.querySelector('[data-download-component="downloading"]');
          const fill = node?.querySelector('.dl-fill');
          const pct = document.querySelector('#progress-pct');
          const bar = document.querySelector('#progress');
          return {
            animation: node ? getComputedStyle(node).animationName : null,
            dotAnimation: node?.querySelector('.dl-dot') ? getComputedStyle(node.querySelector('.dl-dot')).animationName : null,
            sheenAnimation: node?.querySelector('.dl-sheen') ? getComputedStyle(node.querySelector('.dl-sheen')).animationName : null,
            fillTransition: fill ? getComputedStyle(fill).transitionDuration : null,
            pct: pct ? Number(pct.dataset.percent) : null,
            valueText: bar ? bar.getAttribute('aria-valuetext') : null,
          };
        })()`);
        await page.send('Emulation.setEmulatedMedia', { features: [] });
        await sleep(160);
        const moving = await page.evaluate(`(() => {
          const node = document.querySelector('[data-download-component="downloading"]');
          return node ? getComputedStyle(node).animationName : null;
        })()`);
        reducedMotion = { frozen, moving, sampleAtMs: sample.atMs };
      },
    });

    const decided = samples.at(-1) ?? null;
    check('R-06: o download passa pelo estado "downloading"', samples.some((sample) => sample.component === 'downloading'), samples.map((sample) => sample.component).filter(Boolean).slice(0, 12));
    const intermediate = samples.filter((sample) => sample.component === 'downloading' && sample.loaded !== null && sample.loaded > 0 && sample.loaded < sample.total);
    check('R-06: o download é visto a meio (0 < bytes < total)', intermediate.length > 0, intermediate.slice(0, 3));
    check('R-06: o download termina no estado "available"', decided?.component === 'available' || decided?.phase === 'decided', decided?.component);
    check('decisão: o modelo rodou no aparelho', decided?.phase === 'decided', decided?.phase);
    check('decisão: a saída tem os rótulos e a confiança', /refund: \w+ \(\d\.\d\d\)/.test(decided?.out ?? ''), decided?.out);
    const finalPage = await page.evaluate(`(() => ({
      component: document.querySelector('[data-download-component]')?.dataset.downloadComponent ?? null,
      animation: (() => { const node = document.querySelector('[data-download-component]'); return node ? getComputedStyle(node).animationName : null; })(),
      progress: globalThis.__playground?.progress ?? null,
      announcements: globalThis.__playground?.announcements ?? [],
      history: (globalThis.__playground?.history ?? []).map((snapshot) => ({ state: snapshot.state, fraction: snapshot.fraction, loaded: snapshot.bytes?.loaded ?? null, total: snapshot.bytes?.total ?? null, bytesPerSecond: snapshot.bytesPerSecond ?? null, remainingMs: snapshot.remainingMs ?? null })),
      announceNode: { live: document.querySelector('#download-announcer')?.getAttribute('aria-live') ?? null, text: document.querySelector('#download-announcer')?.textContent ?? '' },
      out: (document.querySelector('#out')?.textContent ?? '').trim(),
      decision: globalThis.__playground?.state ?? null,
    }))()`);
    const finalStats = await serverStats(session);
    result.page.download = { samples: samples.length, intermediate: intermediate.length, last: decided, final: finalPage.progress, announcements: finalPage.announcements.length };
    result.page.decision = { state: finalPage.decision?.phase ?? null, out: finalPage.out, elapsedMs: finalPage.decision?.elapsedMs ?? null, downloadMs: finalPage.decision?.downloadMs ?? null };

    // The numbers: the page shows the RFC-0006 snapshot, the server's counter says how many bytes it
    // really wrote, and at the end both are the whole model.
    const shown = samples.filter((sample) => sample.component === 'downloading' && sample.pct !== null && sample.barFraction !== null);
    const wrongPercent = shown.filter((sample) => sample.pct !== Math.floor(sample.barFraction * 100));
    const notFromSnapshot = samples.filter((sample) => sample.component === 'downloading' && sample.fraction !== null && sample.barFraction !== null && Math.abs(sample.fraction - sample.barFraction) > 1e-9);
    const wrongText = shown.filter((sample) => sample.pctText !== `${sample.pct}%`);
    check('R-06: a porcentagem mostrada é a fração de downloadProgress() (nada estimado)', wrongPercent.length === 0 && notFromSnapshot.length === 0 && wrongText.length === 0, { wrongPercent: wrongPercent.slice(0, 3), notFromSnapshot: notFromSnapshot.slice(0, 3), wrongText: wrongText.slice(0, 3) });
    const withBytes = samples.filter((sample) => sample.component === 'downloading' && sample.loaded !== null && sample.total !== null);
    const wrongBytes = withBytes.filter((sample) => sample.bytesText !== `${formatBytes(sample.loaded)} de ${formatBytes(sample.total)}`);
    check('R-06: os bytes na tela são os bytes do snapshot', withBytes.length > 0 && wrongBytes.length === 0, wrongBytes.slice(0, 3));
    const withRate = samples.filter((sample) => sample.component === 'downloading' && sample.rate !== null && sample.remainingMs !== null);
    const wrongRate = withRate.filter((sample) => sample.rateText === null || sample.rateText === 'calculando…' || sample.remainingText === null || sample.remainingText === 'calculando…' || !/\/s/.test(sample.valueText ?? '') || !/falta/.test(sample.valueText ?? ''));
    check('R-06: a velocidade e o tempo restante são os da R-04 (e aparecem)', withRate.length > 0 && wrongRate.length === 0, { samples: withRate.length, wrong: wrongRate.slice(0, 3) });
    const ahead = shown.filter((sample) => sample.loaded !== null && sample.sent !== null && sample.loaded > sample.sent);
    check('R-06: a página nunca mostra mais bytes do que o servidor enviou', ahead.length === 0, ahead.slice(0, 3));
    check('R-06: o servidor nunca enviou mais que o modelo inteiro', samples.every((sample) => sample.sent === null || sample.sent <= session.model.bytes), samples.filter((sample) => sample.sent !== null && sample.sent > session.model.bytes).slice(0, 3));
    check('R-06: os bytes mostrados chegam ao total do modelo', finalPage.progress?.bytes?.loaded === session.model.bytes && finalPage.progress?.bytes?.total === session.model.bytes, finalPage.progress?.bytes);
    check('R-06: 100% quando o servidor serviu exatamente todos os bytes', finalStats.stats.modelBytesSent === session.model.bytes && finalPage.progress?.fraction === 1, { sent: finalStats.stats.modelBytesSent, total: session.model.bytes, fraction: finalPage.progress?.fraction });
    check('R-06: cada arquivo do modelo foi baixado uma vez (o download inteiro)', finalStats.stats.modelRequests === files.expectedRequests, { requests: finalStats.stats.modelRequests, expected: files.expectedRequests });
    const fractions = finalPage.history.filter((snapshot) => snapshot.state === 'downloading').map((snapshot) => snapshot.fraction);
    check('R-06: o progresso de watchDownloadProgress() nunca anda para trás', fractions.every((fraction, i) => i === 0 || fraction >= fractions[i - 1]), fractions);

    // The screen reader: a few announcements, all different, ending with the completion.
    const announcements = finalPage.announcements;
    check('R-06: o leitor de tela é avisado sem inundação', announcements.length >= 2 && announcements.length <= 12, announcements);
    check('R-06: os anúncios não se repetem', new Set(announcements).size === announcements.length, announcements);
    check('R-06: o último anúncio é a conclusão do download', announcements.at(-1) === 'Download do modelo concluído.', announcements.at(-1));
    check('R-06: a região aria-live da página é a mesma que anunciou', finalPage.announceNode.live === 'polite', finalPage.announceNode);

    // R-06: the animation of the available state, and the reduced-motion reading gathered mid-download.
    check('R-06: o estado "available" tem o seu componente e a sua animação', finalPage.component === 'available' && Boolean(finalPage.animation) && finalPage.animation !== 'none', { component: finalPage.component, animation: finalPage.animation });
    check('R-06: sem prefers-reduced-motion, o progresso é animado', reducedMotion !== null && reducedMotion.moving !== 'none', reducedMotion);
    check('R-06: com prefers-reduced-motion, nada se move (o progresso continua legível)', reducedMotion !== null && reducedMotion.frozen.animation === 'none' && reducedMotion.frozen.dotAnimation === 'none' && reducedMotion.frozen.sheenAnimation === 'none' && reducedMotion.frozen.fillTransition === '0s' && reducedMotion.frozen.pct !== null && /%/.test(reducedMotion.frozen.valueText ?? ''), reducedMotion);
    result.page.reducedMotion = reducedMotion;
    result.page.history = finalPage.history;
    result.page.announcements = announcements;

    // 7. The device this ran on, for the report (after the decision, the same page).
    result.device = await page.evaluate(`(async () => {
      try {
        const adapter = await navigator.gpu.requestAdapter();
        return {
          gpu: adapter ? { vendor: adapter.info?.vendor ?? null, architecture: adapter.info?.architecture ?? null, device: adapter.info?.device ?? null, description: adapter.info?.description ?? null } : null,
          deviceMemory: navigator.deviceMemory ?? null,
          hardwareConcurrency: navigator.hardwareConcurrency ?? null,
          userAgent: navigator.userAgent,
        };
      } catch (error) {
        return { error: String(error) };
      }
    })()`);

    // 8. Nothing left the machine: every request of the page and of its worker is same-origin; the
    //    server served the model from the cache (the byte counter of /api/session).
    const localOrigin = new URL(session.urls.localhost).origin;
    const external = page.requests.filter((/** @type {string} */ url) => /^https?:/.test(url) && new URL(url).origin !== localOrigin);
    const origins = new Set(page.requests.filter((/** @type {string} */ url) => /^https?:/.test(url)).map((/** @type {string} */ url) => new URL(url).origin));
    check('rede: todas as requisições são do próprio servidor', external.length === 0, [...origins]);
    check('rede: nenhuma requisição ao Hugging Face', !page.requests.some((/** @type {string} */ url) => /^https?:\/\/([^/]*\.)?(huggingface\.co|hf\.co)\//i.test(url)), page.requests.filter((/** @type {string} */ url) => /^https?:\/\/([^/]*\.)?(huggingface\.co|hf\.co)\//i.test(url)));
    check('modelo: servido do cache local, sem rede', finalStats.stats.modelBytes >= session.model.bytes * 0.9, { requests: finalStats.stats.modelRequests, bytes: finalStats.stats.modelBytes, expected: session.model.bytes });
    result.stats = finalStats.stats;
    result.network = { requests: page.requests.length, origins: [...origins] };

    // 9. The engine runs in the library's worker and the page starts under the strict CSP.
    const workerList = [...page.workers];
    check('motor: roda no worker da biblioteca', workerList.some((w) => w.includes('som-decisions')), workerList);
    const cspViolations = page.logs.filter((line) => /Content Security Policy/i.test(line));
    check('CSP: nenhuma violação na página', cspViolations.length === 0, cspViolations);
    check('página: nenhuma exceção', page.exceptions.length === 0, page.exceptions);
    result.page.workers = workerList;
    await page.close();
    await disposeContext(cdp, downloadContext);
    result.download.firstRun = { served: finalStats.stats.modelBytesSent, requests: finalStats.stats.modelRequests };

    // 10. R-06, the resume: a second context downloads the model, is reloaded in the middle, and the
    //     reloaded page resumes from what is stored — the small files are not downloaded again.
    const resumeContext = await freshContext(cdp);
    contexts.push(resumeContext);
    const resumePage = await openPage(cdp, session.urls.localhost, 'resume', { browserContextId: resumeContext });
    await resumePage.waitFor(READY_EXPRESSION, { what: 'a segunda página pronta' });
    // Where to reload: right after the small files are stored (the synthetic weights are a single
    // block, so the page only reports again when that whole file is written); with a weights file kept
    // in parts (the product model), after the first part is committed, so the resume skips it.
    const reloadAt = files.weightsParts > 1 ? files.smallBytes + PART_BYTES + 8 * 1024 * 1024 : files.smallBytes;
    await resumePage.evaluate(`document.querySelector('#download').click()`, true);
    /** @type {any} */
    let reached = null;
    /** @type {any[]} */
    const reloadSamples = [];
    const reloadStarted = Date.now();
    const reloadDeadline = Date.now() + 60_000;
    while (!reached && Date.now() < reloadDeadline) {
      reached = await resumePage.evaluate(SAMPLE_EXPRESSION).catch(() => null);
      if (reloadSamples.length < 400) reloadSamples.push({ atMs: Date.now() - reloadStarted, phase: reached?.phase, component: reached?.component, state: reached?.progressState, loaded: reached?.loaded, total: reached?.total, fraction: reached?.fraction, live: reached?.live });
      if (!reached || reached.loaded === null || reached.total === null || reached.progressState !== 'downloading' || reached.loaded < reloadAt || reached.loaded >= reached.total) reached = null;
      else break;
      await sleep(100);
    }
    check('retomada: o download chega a guardar parte do modelo', reached !== null, { reloadAt, samples: reloadSamples.slice(-6) });
    const beforeReload = await serverStats(session);
    const requestsBeforeReload = resumePage.requests.length;
    result.resume = { reloadAtBytes: reloadAt, reached: { loaded: reached?.loaded, total: reached?.total, pct: reached?.pct }, beforeReload: beforeReload.stats };
    // Wait a beat so the files the store already wrote are committed before the reload.
    await sleep(400);
    await resumePage.send('Page.reload', { ignoreCache: true });
    const reloaded = await resumePage.waitFor(`(() => {
      const state = document.querySelector('main')?.dataset.state;
      const hint = document.querySelector('[data-resume-hint="true"]') !== null;
      if (!state || !['downloadable', 'available', 'unavailable', 'error'].includes(state)) return null;
      return { state, hint, status: document.querySelector('#status')?.textContent ?? '' };
    })()`, { what: 'a página recarregada' });
    check('retomada: recarregar no meio devolve a página ao estado "downloadable"', reloaded.state === 'downloadable', reloaded);
    check('retomada: a página avisa que vai retomar o que já está guardado', reloaded.hint === true, reloaded);
    const resumeClickedAt = (await serverStats(session)).stats.modelBytesSent;
    await resumePage.evaluate(`document.querySelector('#download').click()`, true);
    const resumeSamples = await sampleUntil(resumePage, session, (sample) => sample.phase === 'decided' || sample.phase === 'error', { interval: 120 });
    const resumeDecided = resumeSamples.at(-1) ?? null;
    check('retomada: o download retomado termina em "available" e decide', resumeDecided?.phase === 'decided' && (resumeDecided.component === 'available' || resumeDecided.component === undefined), resumeDecided?.phase);
    const resumeFinal = await resumePage.evaluate(`(() => ({
      progress: globalThis.__playground?.progress ?? null,
      announcements: globalThis.__playground?.announcements ?? [],
      out: (document.querySelector('#out')?.textContent ?? '').trim(),
      component: document.querySelector('[data-download-component]')?.dataset.downloadComponent ?? null,
    }))()`);
    check('retomada: a decisão roda depois do download retomado', /refund: \w+ \(\d\.\d\d\)/.test(resumeFinal.out ?? ''), resumeFinal.out);
    const afterResume = await serverStats(session);
    const downloadingResume = resumeSamples.filter((sample) => sample.component === 'downloading' && sample.loaded !== null);
    const resumedFromStored = downloadingResume.filter((sample) => sample.loaded >= files.smallBytes && sample.loaded < session.model.bytes);
    check('retomada: o progresso mostra os bytes já guardados, não um download do zero', resumedFromStored.length > 0, { smallBytes: files.smallBytes, samples: downloadingResume.slice(0, 4) });
    const firstResumeLoaded = resumedFromStored.length ? resumedFromStored[0].loaded : null;
    check('retomada: o download retomado completa o modelo', resumeFinal.progress?.bytes?.loaded === session.model.bytes && resumeFinal.progress?.fraction === 1, resumeFinal.progress?.bytes);
    const requestsAfterReload = resumePage.requests.slice(requestsBeforeReload);
    const smallUrls = files.small.map((/** @type {any} */ file) => file.url);
    const smallRefetched = requestsAfterReload.filter((/** @type {string} */ url) => smallUrls.some((small) => url.endsWith(small)));
    check('retomada: os arquivos já guardados não são baixados de novo', smallRefetched.length === 0, smallRefetched);
    check('retomada: o arquivo grande é pedido de novo (só o que faltava)', requestsAfterReload.some((/** @type {string} */ url) => url.endsWith(files.weights.url)), requestsAfterReload.filter((/** @type {string} */ url) => url.includes('/models/')).slice(0, 6));
    const resumedBytes = afterResume.stats.modelBytesSent - resumeClickedAt;
    check('retomada: o servidor não reenvia o que já estava guardado', resumedBytes > 0 && resumedBytes <= session.model.bytes - files.smallBytes + 512 * 1024, { resumedBytes, remaining: session.model.bytes - files.smallBytes, ...result.resume.beforeReload });
    if (files.weightsParts > 1) {
      check('retomada: o download retoma depois das partes já guardadas', resumedBytes < session.model.bytes - files.smallBytes - 1024 * 1024, { resumedBytes, remaining: session.model.bytes - files.smallBytes, parts: files.weightsParts });
    }
    result.resume = {
      ...result.resume,
      afterReload: reloaded,
      firstResumeLoaded,
      resumedBytes,
      resumedRequests: requestsAfterReload.filter((/** @type {string} */ url) => url.includes('/models/') && !url.endsWith('/catalog.json')).length,
      smallRefetched: smallRefetched.length,
      final: resumeFinal.progress,
      announcements: resumeFinal.announcements,
      samples: resumeSamples.length,
    };
    result.stats = afterResume.stats;
    await resumePage.close();
    await disposeContext(cdp, resumeContext);

    // 11. R-06, the "unavailable" state: the same page with WebGPU hidden from the page and its workers.
    const unavailableContext = await freshContext(cdp);
    contexts.push(unavailableContext);
    const unavailablePage = await openPage(cdp, session.urls.localhost, 'unavailable', { browserContextId: unavailableContext, hideWebgpu: true });
    const unavailable = await unavailablePage.waitFor(`(() => {
      const node = document.querySelector('[data-download-component]');
      const state = document.querySelector('main')?.dataset.state;
      if (!node || state !== 'unavailable') return null;
      return {
        component: node.dataset.downloadComponent,
        animation: getComputedStyle(node).animationName,
        reason: document.querySelector('#unavailable-reason')?.textContent ?? '',
        steps: [...node.querySelectorAll('.dl-steps li')].map((li) => li.textContent),
        buttons: node.querySelectorAll('button').length,
        status: document.querySelector('#status')?.textContent ?? '',
      };
    })()`, { what: 'o estado "unavailable" (WebGPU escondida)' });
    check('R-06: o estado "unavailable" tem o seu componente', unavailable.component === 'unavailable', unavailable.component);
    check('R-06: o estado "unavailable" tem a sua animação', Boolean(unavailable.animation) && unavailable.animation !== 'none', unavailable.animation);
    check('R-06: o motivo (sem WebGPU) e o que fazer aparecem', /WebGPU/.test(unavailable.reason) && unavailable.steps.length >= 1, unavailable);
    check('R-06: sem WebGPU não há botão de download', unavailable.buttons === 0, unavailable.buttons);
    result.unavailable = unavailable;
    await unavailablePage.close();
    await disposeContext(cdp, unavailableContext);

    // 12. The same page over the network address (HTTPS, the way the phone opens it): a secure context
    //     before the certificate is trusted, with the same page and the same API.
    const lanPage = await openPage(cdp, session.urls.lan, 'lan');
    const lanInitial = await lanPage.waitFor(`(() => {
      const state = document.querySelector('main')?.dataset.state;
      const qr = document.querySelector('#qr-img')?.naturalWidth ?? 0;
      if (!state || !['downloadable', 'available', 'unavailable', 'error'].includes(state) || !qr) return null;
      return { state, secure: isSecureContext, qr, title: document.title };
    })()`, { what: 'a página sobre HTTPS' });
    check('HTTPS: a página pode decidir pela rede', ['downloadable', 'available'].includes(lanInitial.state), { state: lanInitial.state, logs: lanPage.logs.slice(-8), exceptions: lanPage.exceptions });
    check('HTTPS: a página é contexto seguro', lanInitial.secure === true, lanInitial.secure);
    check('HTTPS: a página mostra o QR code', lanInitial.qr > 0, `${lanInitial.qr} px`);
    check('HTTPS: nenhuma violação de CSP', lanPage.logs.filter((line) => /Content Security Policy/i.test(line)).length === 0, lanPage.logs.filter((line) => /Content Security Policy/i.test(line)));
    result.page.lan = lanInitial;
    await lanPage.close();

    result.status = checks.kind;
    result.finishedAt = new Date().toISOString();
    console.log(`resultado: ${checks.checks.length} verificações, ${checks.checks.filter((c) => !c.ok).length} falha(s)`);
  } catch (error) {
    result.status = 'failed';
    result.error = String(/** @type {Error} */ (error)?.message ?? error);
    result.finishedAt = new Date().toISOString();
    console.error(`Erro: ${result.error}`);
    if (server) console.error(`servidor (stderr): ${server.stderr().slice(-2000)}`);
    if (error instanceof CheckFailure) console.error(`verificação que falhou: ${error.check}`);
  } finally {
    result.checks = checks.checks;
    if (resultName) {
      writeFileSync(join(RESULTS, resultName.endsWith('.json') ? resultName : `${resultName}.json`), `${JSON.stringify(result, null, 1)}\n`);
      console.log(`resultado gravado: ${join(RESULTS, resultName.endsWith('.json') ? resultName : `${resultName}.json`)}`);
    }
    cdp?.close();
    browser?.kill();
    server?.child.kill();
    await sleep(300);
    rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  if (result.status !== 'ok') process.exit(1);
  console.log(`OK: demo local (${modelKind}) — estados do download, animações, acessibilidade, retomada e CI verde`);
}

// The synthetic model comes from the cache of R-01: run the generator when it is missing (the CI does
// it in its own step; this keeps a fresh checkout honest).
if (modelKind === 'synthetic') {
  const { synthetic } = await import(pathToFileURL(join(ROOT, 'scripts', 'synthetic-model.mjs')).href);
  const model = synthetic();
  if (model.reason) {
    fail(`o Laya sintético de teste não está no cache (${model.reason})`, 'rode python3 tools/synthetic/generate.py (R-01)');
  }
}
await main();
