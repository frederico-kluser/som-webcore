#!/usr/bin/env node
// End-to-end test of the local demo (R-05, extended by R-06 and R-07): starts `npm run playground`
// with the synthetic Laya of R-01 (or, with --model real, the product model of the cache), opens the
// page in headless Chrome through the DevTools protocol, downloads the model from the local server
// and makes one decision — checking the QR code, the HTTPS address, the model requests all
// same-origin, the engine in the library's worker and no CSP violation (R-05).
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
// R-07 adds the playground itself, on the same page and the same model (no second download):
//   - the editor opens with the pt-BR preset and carries the three question types; the English and
//     the pt-BR presets fill it;
//   - the validation messages on screen are the API's own (duplicate id, blank prompt, choice and
//     score bounds, the 16-question limit through an import), with Chrome's prefix and wording;
//   - a schema built through the editor (new question, new option and a reorder) decides the text:
//     one decision per question, probabilities summing 1, label = top probability and confidence =
//     its probability, and score = Σ i·pᵢ over the 0-based positions (RFC-0003);
//   - the time and the diagnostic are on screen (availability(), the model and its variant, where
//     the engine ran, the device band, the GPU adapter when the page sees one);
//   - export, import and the share link round-trip the schema and the input exactly, validated by
//     the API on the way in, and a fresh page of the same browser context decides from the link.
//
// The model picker, on the same page (the synthetic run serves two more fixtures over the same files,
// --synthetic-variants, so nothing is downloaded again):
//   - the sheet lists every served model with its size, languages, licence and storage, marks the
//     chosen one, takes the focus and gives it back on Esc;
//   - choosing a model configures the library (its licence admitted) and keeps the choice in the
//     address (?model=); an English-only model with pt-BR questions says why and offers the English
//     example; a model over the device's memory budget runs only after the explicit "Run anyway";
//   - each decision names its model, and the model's attribution shows under the answers and in the
//     footer; an unknown ?model= falls back to the default with a notice.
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
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { formatBytes, formatMs } from '../src/format.js';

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
/** Where to write the screenshots of the run (a folder, outside git by choice); empty = no captures. */
const captureDir = opt('capture', '');
/** Also open the page as an iPhone (390×844, DPR 3, touch, iPhone Safari user agent) over the LAN HTTPS address. */
const iphone = argv.includes('--iphone');
/** How long the model download is spread over (serve.mjs --model-seconds), so the states are visible. */
const modelSeconds = Number(opt('seconds', '4'));
const fail = (/** @type {string} */ what, /** @type {string} */ how) => {
  console.error(`Error: ${what} — Solution: ${how}`);
  process.exit(1);
};
if (!['synthetic', 'real'].includes(modelKind)) fail(`invalid --model: ${modelKind}`, 'use --model synthetic or --model real');
if (!Number.isFinite(modelSeconds) || modelSeconds <= 0) fail(`invalid --seconds: ${opt('seconds')}`, 'pass a number of seconds > 0');

/** The user agent a current iPhone Safari presents; the page does not sniff it, this is for the records. */
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
/** The iPhone viewport: the CSS pixels of a 6.1" phone, DPR 3. */
const IPHONE_VIEWPORT = { width: 390, height: 844, deviceScaleFactor: 3, mobile: true, screenWidth: 390, screenHeight: 844 };
/** The same phone turned sideways. */
const IPHONE_LANDSCAPE = { ...IPHONE_VIEWPORT, width: 844, height: 390, screenWidth: 844, screenHeight: 390 };
/** @type {{ file: string, label: string }[]} */
const captures = [];
let captureSeq = 0;
/**
 * Saves a PNG of the page and records it in the result. Without --capture nothing is written (the CI
 * run does not need the images); with it, every named moment of the run leaves a screenshot.
 * @param {any} page @param {string} name @param {{ full?: boolean }} [options]
 */
async function screenshot(page, name, options = {}) {
  if (!captureDir) return null;
  mkdirSync(captureDir, { recursive: true });
  const shot = await page.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: options.full === true }).then((message) => message.result);
  const file = join(captureDir, `${String(++captureSeq).padStart(2, '0')}-${name}.png`);
  writeFileSync(file, Buffer.from(shot.data, 'base64'));
  captures.push({ file, label: name });
  return file;
}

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
if (!existsSync(exe)) fail(`browser not found: ${exe}`, 'pass --browser canary|stable|<path>');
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
    ...(modelKind === 'synthetic' ? ['--synthetic-variants'] : []),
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
    if (child.exitCode !== null) fail(`the server exited before listening: ${stderr.trim() || stdout.trim()}`, 'run node examples/playground/scripts/serve.mjs by hand to see the error');
    await sleep(100);
  }
  child.kill();
  fail('the server was not ready in 120 s', 'check the server output');
}

/**
 * One page in the browser through CDP, with the requests of its workers. A fresh browser context can
 * be given (its own OPFS and Cache Storage: a download from zero); with `hideWebgpu` the page and every
 * worker it starts see no WebGPU, which is the "unavailable" state of the Decisions API.
 * @param {any} cdp
 * @param {string} url
 * @param {string} label
 * @param {{ browserContextId?: string, hideWebgpu?: boolean, iphone?: boolean }} [options]
 */
async function openPage(cdp, url, label, options = {}) {
  const { browserContextId, hideWebgpu = false, iphone: asIphone = false } = options;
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
  // The page as the iPhone sees it: CSS viewport, DPR, touch and the Safari user agent, before the load.
  if (asIphone) {
    await cdp.send('Emulation.setDeviceMetricsOverride', IPHONE_VIEWPORT, sessionId);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, sessionId);
    await cdp.send('Emulation.setUserAgentOverride', { userAgent: IPHONE_UA, platform: 'iPhone', acceptLanguage: 'pt-BR,pt' }, sessionId);
  }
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
      throw new Error(`timed out waiting for ${what} (last value: ${JSON.stringify(value)})`);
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
  return { state, status, secure: isSecureContext, webgpu: typeof navigator.gpu, qr, lan, lang: document.documentElement.lang || null };
})()`;

/** The model the page opens with (the server's default): the one the download checks measure. @param {any} session */
function defaultModel(session) {
  const models = session.model.models ?? [];
  return models.find((/** @type {any} */ m) => m.id === session.model.default) ?? models[0];
}

/** The small files of the model, already stored once the big weights file starts: the resume boundary. */
function modelFiles(session) {
  const files = defaultModel(session)?.files ?? session.model.files ?? [];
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

/**
 * Writes into an input, textarea or select the way a user would: the native value setter plus the
 * input/change events React listens to. Returns the value the field ended up with.
 * @param {any} page @param {string} selector @param {string} value
 */
async function setField(page, selector, value) {
  const result = await page.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('missing field: ' + ${JSON.stringify(selector)});
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return el.value;
  })()`);
  if (result !== value) throw new Error(`could not write to ${selector}: ${JSON.stringify(result)}`);
  return result;
}

/** Clicks the first element that matches `selector`, the way a user would. @param {any} page @param {string} selector */
async function click(page, selector) {
  return page.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('missing element: ' + ${JSON.stringify(selector)});
    if (el.disabled) throw new Error('disabled element: ' + ${JSON.stringify(selector)});
    el.click();
    return true;
  })()`);
}

/**
 * Taps the first element that matches `selector` the way a finger does: CDP touch events (a trusted
 * tap, which counts as activation for create()). @param {any} page @param {string} selector
 */
async function tap(page, selector) {
  const point = await page.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
  })()`);
  if (!point) throw new Error(`elemento ausente: ${selector}`);
  await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: point.x, y: point.y }] });
  await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  return point;
}

/**
 * The playground as the R-07 tests see it: the editor's document (what export would write), the
 * validation verdict of the API, the questions drawn as cards, the last decision and its view, the
 * session history, the JSON toolbox and the share link.
 */
const PLAYGROUND_EXPRESSION = `(() => {
  const playground = globalThis.__playground ?? null;
  const editor = playground?.editor ?? null;
  const validation = playground?.validation ?? null;
  const diagnostic = playground?.diagnostic ?? null;
  const text = (selector) => document.querySelector(selector)?.textContent?.trim() ?? '';
  return {
    presetId: editor?.presetId ?? null,
    source: editor?.source ?? null,
    name: editor?.name ?? null,
    input: editor?.input ?? null,
    expectedInputs: editor?.expectedInputs ?? [],
    languages: (editor?.expectedInputs ?? []).flatMap((expected) => expected.languages ?? []),
    questions: editor?.questions ?? [],
    pending: validation?.pending ?? null,
    valid: validation ? validation.pending === false && validation.ok !== false : null,
    message: validation?.message ?? '',
    availability: validation?.availability ?? null,
    phase: playground?.state?.phase ?? null,
    decisions: (playground?.decisions ?? []).length,
    diagnostic,
    hash: location.hash,
    cards: [...document.querySelectorAll('[data-question-index]')].map((card) => ({
      index: Number(card.dataset.questionIndex),
      type: card.dataset.type,
      id: card.querySelector('[data-field="id"]')?.value ?? null,
      prompt: card.querySelector('[data-field="prompt"]')?.value ?? null,
      options: [...card.querySelectorAll('[data-option-index]')].map((row) => ({
        label: row.querySelector('[data-field="label"]')?.value ?? null,
        description: row.querySelector('[data-field="description"]')?.value ?? null,
      })),
    })),
    validationNode: (() => {
      const node = document.querySelector('#validation');
      return node ? { text: node.textContent?.trim() ?? '', valid: node.dataset.valid ?? null } : null;
    })(),
    jsonStatus: text('#json-status'),
    json: document.querySelector('#json')?.value ?? '',
    out: text('#out'),
    timing: text('#timing'),
    diagnosticText: text('#diagnostic'),
    answers: [...document.querySelectorAll('[data-answer]')].map((article) => ({
      id: article.dataset.answer,
      type: article.dataset.type,
      label: article.querySelector('[data-role="label"]')?.textContent?.trim() ?? '',
      confidence: article.querySelector('[data-role="confidence"]')?.textContent?.trim() ?? '',
      score: article.querySelector('[data-role="score"]')?.textContent?.trim() ?? null,
      bars: article.querySelectorAll('.bar').length,
    })),
  };
})()`;

/**
 * Polls the playground until `done(snapshot)` says so; every `snapshot` is the PLAYGROUND_EXPRESSION
 * of the page. @param {any} page @param {(snapshot: any) => boolean} done @param {string} what
 */
async function untilPlayground(page, done, what) {
  const started = Date.now();
  let snapshot = null;
  while (Date.now() - started < timeoutMs) {
    snapshot = await page.evaluate(PLAYGROUND_EXPRESSION).catch(() => null);
    if (snapshot && done(snapshot)) return snapshot;
    await sleep(120);
  }
  throw new Error(`timed out waiting for ${what} (last state: ${JSON.stringify(snapshot)?.slice(0, 1200)})`);
}

/** The model picker and the chosen model as the tests see them. */
// WCAG 1.4.3: the contrast of the visible texts that carry meaning, against the surface they sit on
// (the backgrounds of the ancestors composited over the page). 4.5:1, or 3:1 for large text.
const CONTRAST_EXPRESSION = `(() => {
  const parse = (value) => {
    const match = /rgba?\\(([^)]+)\\)/.exec(value);
    if (!match) return null;
    const parts = match[1].split(/[\\s,\\/]+/).filter(Boolean).map(Number);
    return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
  };
  const over = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
  const surface = (node) => {
    const layers = [];
    for (let n = node; n; n = n.parentElement) {
      const color = parse(getComputedStyle(n).backgroundColor);
      if (color && color.a > 0) { layers.push(color); if (color.a >= 1) break; }
    }
    let base = { r: 255, g: 255, b: 255, a: 1 };
    for (const layer of layers.reverse()) base = over(layer, base);
    return base;
  };
  const channel = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const luminance = ({ r, g, b }) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  const ratio = (x, y) => { const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05); };
  const selector = '.lede, .section-lede, .footnote, .field-label, .eyebrow, .option-columns, .status, .trust li, .nav-sub, .glossary dd, .model-row p, .summary, .question-head, .options-head, .validation, .history li, .footer p, .footer li';
  const out = [];
  for (const node of document.querySelectorAll(selector)) {
    const box = node.getBoundingClientRect();
    if (box.width <= 1 || box.height <= 1 || node.closest('.sr-only, [hidden], details:not([open]) > :not(summary)')) continue;
    const style = getComputedStyle(node);
    if (style.visibility === 'hidden' || style.display === 'none' || !node.textContent.trim()) continue;
    const back = surface(node);
    const fore = parse(style.color);
    if (!fore) continue;
    const size = parseFloat(style.fontSize);
    const large = size >= 24 || (Number(style.fontWeight) >= 700 && size >= 18.66);
    out.push({ node: node.className || node.tagName.toLowerCase(), ratio: Math.round(ratio(over(fore, back), back) * 100) / 100, need: large ? 3 : 4.5 });
  }
  return out;
})()`;

// Crivo's yes/no hint: the hints on screen, the question each belongs to and whether the question's
// field points at it (aria-describedby); the yes/no questions; and the prompts as written.
const HINTS_EXPRESSION = `(() => ({
  hints: [...document.querySelectorAll('[data-role="statement-hint"]')].map((hint) => {
    const card = hint.closest('[data-question-index]');
    return {
      index: Number(card?.dataset.questionIndex ?? -1),
      type: card?.dataset.type ?? null,
      text: hint.textContent.trim(),
      describes: Boolean(hint.id) && card?.querySelector('[data-field="prompt"]')?.getAttribute('aria-describedby') === hint.id,
    };
  }),
  booleans: [...document.querySelectorAll('[data-question-index][data-type="boolean"]')].map((card) => Number(card.dataset.questionIndex)),
  prompts: [...document.querySelectorAll('[data-question-index] [data-field="prompt"]')].map((input) => input.value),
}))()`;

const PICKER_EXPRESSION = `(() => {
  const dialog = document.querySelector('#model-picker');
  const playground = globalThis.__playground ?? null;
  const action = document.querySelector('[data-action-id]');
  const rect = dialog?.getBoundingClientRect();
  return {
    open: Boolean(dialog?.open),
    settled: dialog ? dialog.getAnimations().every((animation) => animation.playState !== 'running') : true,
    focusInside: Boolean(dialog && dialog.contains(document.activeElement)),
    focusId: document.activeElement?.id ?? null,
    sheet: rect ? { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) } : null,
    rows: [...document.querySelectorAll('[data-model-option]')].map((row) => ({
      id: row.dataset.modelOption,
      current: row.getAttribute('aria-current') === 'true',
      disabled: row.disabled,
      text: row.textContent.trim(),
      stored: row.querySelector('[data-stored]')?.dataset.stored ?? null,
      notes: [...row.querySelectorAll('[data-note]')].map((note) => note.dataset.note),
      width: Math.round(row.getBoundingClientRect().width),
      height: Math.round(row.getBoundingClientRect().height),
    })),
    skipped: [...document.querySelectorAll('[data-model-skipped]')].map((row) => row.dataset.modelSkipped),
    selection: playground?.model ?? null,
    presetId: playground?.editor?.presetId ?? null,
    valid: playground?.validation ? playground.validation.pending === false && playground.validation.ok !== false : null,
    phase: playground?.state?.phase ?? null,
    reason: document.querySelector('[data-download-component="unavailable"]')?.dataset.reason ?? null,
    action: action ? { id: action.dataset.actionId, text: action.textContent.trim(), warning: document.querySelector('#action-warning')?.textContent ?? '' } : null,
    search: location.search,
    pill: document.querySelector('#model-pill')?.textContent.trim() ?? '',
    name: document.querySelector('#model-name')?.textContent.trim() ?? '',
    notice: document.querySelector('[data-role="model-notice"]')?.textContent ?? '',
    runAnyway: document.querySelector('[data-run-anyway="true"]') !== null,
    attribution: document.querySelector('#attribution')?.textContent ?? '',
    license: document.querySelector('#model-license')?.textContent ?? '',
    decisions: (playground?.decisions ?? []).length,
    lastModel: playground?.decisions?.at(-1)?.model ?? null,
    historyModel: document.querySelector('#history li:last-child')?.dataset.model ?? null,
    out: (document.querySelector('#out')?.textContent ?? '').trim(),
  };
})()`;

/** Polls the picker view until `done(view)`. @param {any} page @param {(view: any) => boolean} done @param {string} what */
async function untilPicker(page, done, what) {
  const started = Date.now();
  let view = null;
  while (Date.now() - started < timeoutMs) {
    view = await page.evaluate(PICKER_EXPRESSION).catch(() => null);
    if (view && done(view)) return view;
    await sleep(120);
  }
  throw new Error(`timed out waiting for ${what} (last state: ${JSON.stringify(view)?.slice(0, 1500)})`);
}

/** Presses Escape on whatever has the focus. @param {any} page */
async function pressEscape(page) {
  const base = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 };
  await page.send('Input.dispatchKeyEvent', { ...base, type: 'keyDown' });
  await page.send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
}

/** Opens the picker from the card's "Change" button, focused first as a keyboard user would. @param {any} page @param {number} rows */
async function openPicker(page, rows) {
  await page.evaluate(`document.querySelector('#change-model')?.focus()`);
  await click(page, '#change-model');
  return untilPicker(page, (view) => view.open && view.settled && view.rows.length === rows, 'the model picker open');
}

/**
 * The model picker (the owner's "the user chooses whichever model they want"), on the page that has
 * already downloaded the default model. With the synthetic fixtures (--synthetic-variants) the whole
 * flow runs — the English-only model and its language reason, the oversized model and "Run anyway",
 * a decision with each, the address and the fallback of an unknown ?model=; with the real models it
 * checks the sheet and, with a Crivo and a GLiDE model chosen, the statement hint of the yes/no
 * questions — choosing downloads nothing —, so the run does not download gigabytes of other models.
 * @param {any} cdp @param {any} page @param {any} session @param {string} browserContextId
 */
async function checkPicker(cdp, page, session, browserContextId) {
  const models = session.model.models ?? [];
  const defaultId = session.model.default;
  /** @type {any} */
  const record = { models: models.map((/** @type {any} */ m) => m.id), skipped: (session.model.skipped ?? []).map((/** @type {any} */ m) => m.id) };
  check('picker: the server lists the models it serves and the default one', models.length >= 1 && models.some((/** @type {any} */ m) => m.id === defaultId), record);
  if (models.length < 2) return record;

  await setField(page, '#preset', 'atendimento');
  await untilPlayground(page, (snapshot) => snapshot.presetId === 'atendimento' && snapshot.valid === true, 'the customer support example before the picker');
  const layaHints = await page.evaluate(HINTS_EXPRESSION);
  check('picker: with a Laya model, no yes/no question shows the statement hint of Crivo', layaHints.booleans.length > 0 && layaHints.hints.length === 0, layaHints);
  const sheet = await openPicker(page, models.length);
  check('picker: the sheet lists every model the server serves', JSON.stringify(sheet.rows.map((/** @type {any} */ row) => row.id).sort()) === JSON.stringify(models.map((/** @type {any} */ m) => m.id).sort()), sheet.rows.map((/** @type {any} */ row) => row.id));
  check('picker: the chosen model is marked and takes the focus', sheet.rows.find((/** @type {any} */ row) => row.current)?.id === defaultId && sheet.focusInside, { current: sheet.rows.find((/** @type {any} */ row) => row.current)?.id, focus: sheet.focusId });
  const described = sheet.rows.every((/** @type {any} */ row) => {
    const m = models.find((/** @type {any} */ candidate) => candidate.id === row.id);
    return row.text.includes(formatBytes(m.bytes)) && /Multilingual|English only|Reads /.test(row.text) && /commercial|licen/i.test(row.text) && /GPU memory/.test(row.text);
  });
  check('picker: each row says the size, the languages, the licence and the GPU memory', described, sheet.rows.map((/** @type {any} */ row) => row.text.slice(0, 220)));
  check('picker: the stored model says it is on this device', sheet.rows.find((/** @type {any} */ row) => row.id === defaultId)?.stored === 'stored', sheet.rows.map((/** @type {any} */ row) => ({ id: row.id, stored: row.stored })));
  check('picker: every row is a 44 px target at least', sheet.rows.every((/** @type {any} */ row) => row.height >= 44), sheet.rows.map((/** @type {any} */ row) => row.height));
  await screenshot(page, 'picker-aberto');
  await pressEscape(page);
  const closed = await untilPicker(page, (view) => !view.open, 'the picker closed by Esc');
  check('picker: Esc closes the sheet and the focus goes back to the button', !closed.open && closed.focusId === 'change-model', { open: closed.open, focus: closed.focusId });
  record.sheet = { rows: sheet.rows.map((/** @type {any} */ row) => ({ id: row.id, stored: row.stored, notes: row.notes })) };

  // Crivo's yes/no type scores a statement (its model card: the probability that the claim is true):
  // with a Crivo model chosen, each yes/no question says to write the claim, tied to its field, and the
  // questions stay as written; with a GLiDE model and back on the default, no hint. No download.
  const crivo = models.find((/** @type {any} */ m) => m.format === 'crivo');
  if (crivo) {
    const sentBeforeChoice = (await serverStats(session)).stats.modelBytesSent;
    const asWritten = await page.evaluate(HINTS_EXPRESSION);
    await openPicker(page, models.length);
    await click(page, `[data-model-option="${crivo.id}"]`);
    await untilPicker(page, (view) => !view.open && view.selection?.id === crivo.id && ['unavailable', 'downloadable'].includes(view.phase ?? ''), 'a Crivo model chosen');
    const withCrivo = await page.evaluate(HINTS_EXPRESSION);
    const hinted = withCrivo.hints.map((/** @type {any} */ hint) => hint.index);
    check('picker: with Crivo, each yes/no question says to write a statement, tied to its field', withCrivo.booleans.length > 0 && JSON.stringify(hinted) === JSON.stringify(withCrivo.booleans) && withCrivo.hints.every((/** @type {any} */ hint) => hint.type === 'boolean' && hint.describes && /statement/.test(hint.text) && hint.text.includes('The customer is asking for their money back.')), withCrivo);
    check('picker: the hint does not rewrite the questions', JSON.stringify(withCrivo.prompts) === JSON.stringify(asWritten.prompts), { before: asWritten.prompts, after: withCrivo.prompts });
    // The capture shows the hint under the question it belongs to.
    await page.evaluate(`document.querySelector('[data-role="statement-hint"]')?.closest('[data-question-index]')?.scrollIntoView({ block: 'center', behavior: 'instant' })`);
    await sleep(300);
    await screenshot(page, 'picker-crivo-afirmacao');
    await page.evaluate(`scrollTo({ top: 0, behavior: 'instant' })`);
    const glide = models.find((/** @type {any} */ m) => String(m.format ?? '').startsWith('glide'));
    if (glide) {
      await openPicker(page, models.length);
      await click(page, `[data-model-option="${glide.id}"]`);
      await untilPicker(page, (view) => !view.open && view.selection?.id === glide.id && ['unavailable', 'downloadable'].includes(view.phase ?? ''), 'a GLiDE model chosen');
      const withGlide = await page.evaluate(HINTS_EXPRESSION);
      check('picker: with GLiDE, no yes/no question shows the statement hint', withGlide.booleans.length > 0 && withGlide.hints.length === 0, withGlide);
    }
    await openPicker(page, models.length);
    await click(page, `[data-model-option="${defaultId}"]`);
    await untilPicker(page, (view) => !view.open && view.selection?.id === defaultId && view.phase === 'available', 'the default model chosen again');
    const back = await page.evaluate(HINTS_EXPRESSION);
    check('picker: back on the default model, the hint is gone', back.hints.length === 0, back.hints);
    const sentAfterChoice = (await serverStats(session)).stats.modelBytesSent;
    check('picker: choosing a model downloads nothing before the click', sentAfterChoice === sentBeforeChoice, { before: sentBeforeChoice, after: sentAfterChoice });
    record.statementHint = { crivo: crivo.id, glide: glide?.id ?? null, booleans: withCrivo.booleans, hinted, text: withCrivo.hints[0]?.text ?? null };
  }

  const english = models.find((/** @type {any} */ m) => m.id === 'laya-synthetic-en');
  const oversized = models.find((/** @type {any} */ m) => m.id === 'laya-synthetic-big');
  if (!english || !oversized) return record;
  const sheetRow = (/** @type {string} */ id) => sheet.rows.find((/** @type {any} */ row) => row.id === id);
  check('picker: the English-only model warns that it does not read the questions', sheetRow(english.id)?.notes.includes('language') === true, sheetRow(english.id));
  check('picker: the oversized model warns that it is over the memory budget', sheetRow(oversized.id)?.notes.includes('memory') === true, sheetRow(oversized.id));

  // The English-only, non-commercial fixture with the pt-BR questions: the reason and its action.
  const sentBefore = (await serverStats(session)).stats.modelBytesSent;
  await openPicker(page, models.length);
  await click(page, `[data-model-option="${english.id}"]`);
  const chosen = await untilPicker(page, (view) => !view.open && view.selection?.id === english.id && view.phase === 'unavailable', 'the English-only model chosen');
  check('picker: choosing a model keeps it in the address (?model=)', new URLSearchParams(chosen.search).get('model') === english.id, chosen.search);
  check('picker: a non-commercial model is configured with its licence admitted', JSON.stringify(chosen.selection?.licenses) === JSON.stringify(['permissive', 'non-commercial']), chosen.selection);
  check('picker: the card and the top bar name the chosen model', chosen.name === english.name && chosen.pill.includes(english.name), { name: chosen.name, pill: chosen.pill });
  check('picker: an English-only model with pt-BR questions says why, with the English example', chosen.reason === 'language' && chosen.action?.id === 'english' && chosen.action.text === 'Use the English example', { reason: chosen.reason, action: chosen.action });
  await screenshot(page, 'picker-modelo-so-ingles');
  await click(page, '#action-english');
  const englishReady = await untilPicker(page, (view) => view.presetId === 'support' && view.valid === true && ['available', 'downloadable'].includes(view.phase ?? ''), 'the English example on the English-only model');
  check('picker: the English example makes the English-only model ready (its files are already stored)', englishReady.phase === 'available', englishReady.phase);
  const decisionsBefore = englishReady.decisions;
  await page.evaluate(`document.querySelector('#decide').click()`, true);
  const englishDecided = await untilPicker(page, (view) => view.decisions > decisionsBefore && view.phase === 'decided', 'the decision of the English-only model');
  check('picker: the decision names its model (result and history)', englishDecided.lastModel?.id === english.id && englishDecided.historyModel === english.id && /refund: \w+ \(\d\.\d\d\)/.test(englishDecided.out), { model: englishDecided.lastModel, history: englishDecided.historyModel, out: englishDecided.out });
  check('picker: the attribution of the model shows under the answers', englishDecided.attribution === english.attribution, englishDecided.attribution);

  // The oversized fixture: it does not fit the device band, and runs only after "Run anyway".
  await openPicker(page, models.length);
  await click(page, `[data-model-option="${oversized.id}"]`);
  const tooBig = await untilPicker(page, (view) => !view.open && view.selection?.id === oversized.id && view.phase === 'unavailable', 'the oversized model chosen');
  check('picker: a model over the memory budget says so and offers "Run anyway" with its risk', tooBig.reason === 'memory' && tooBig.action?.id === 'run-anyway' && /crash|7 days/i.test(tooBig.action.warning), { reason: tooBig.reason, action: tooBig.action });
  check('picker: a custom-licence model is configured with its licence admitted', JSON.stringify(tooBig.selection?.licenses) === JSON.stringify(['permissive', 'custom']), tooBig.selection);
  await click(page, '#action-run-anyway');
  const anyway = await untilPicker(page, (view) => view.selection?.id === oversized.id && view.selection?.runAnyway === true && ['available', 'downloadable'].includes(view.phase ?? ''), 'the oversized model after "Run anyway"');
  check('picker: "Run anyway" raises the memory budget to what the model needs', anyway.phase === 'available' && Number(anyway.selection?.memoryBudgetBytes) >= 64 * 1024 ** 3 && anyway.runAnyway === true, { phase: anyway.phase, selection: anyway.selection, warning: anyway.runAnyway });
  const beforeBig = anyway.decisions;
  await page.evaluate(`document.querySelector('#decide').click()`, true);
  const bigDecided = await untilPicker(page, (view) => view.decisions > beforeBig && view.phase === 'decided', 'the decision of the oversized model');
  check('picker: the oversized model decides after "Run anyway"', bigDecided.lastModel?.id === oversized.id && bigDecided.historyModel === oversized.id, { model: bigDecided.lastModel, history: bigDecided.historyModel });
  check('picker: its attribution shows under the answers and in the footer', bigDecided.attribution === oversized.attribution && bigDecided.license.includes(oversized.attribution), { attribution: bigDecided.attribution, footer: bigDecided.license });
  const sentAfter = (await serverStats(session)).stats.modelBytesSent;
  check('picker: the fixtures share the stored files: nothing was downloaded again', sentAfter === sentBefore, { before: sentBefore, after: sentAfter });
  await screenshot(page, 'picker-run-anyway-decisao', { full: true });

  // The address: ?model= opens that model; an unknown id falls back to the default with a notice.
  const linked = await openPage(cdp, `${session.urls.localhost}?model=${encodeURIComponent(english.id)}`, 'picker-link', { browserContextId });
  await linked.waitFor(READY_EXPRESSION, { what: 'the page opened with ?model=' });
  const linkedView = await untilPicker(linked, (view) => view.selection?.id === english.id && view.phase === 'unavailable', 'the model of the address');
  check('picker: ?model= opens the page on that model', linkedView.selection?.id === english.id && linkedView.reason === 'language', { selection: linkedView.selection, reason: linkedView.reason });
  await linked.close();
  const unknown = await openPage(cdp, `${session.urls.localhost}?model=no-such-model`, 'picker-unknown', { browserContextId });
  await unknown.waitFor(READY_EXPRESSION, { what: 'the page opened with an unknown ?model=' });
  const unknownView = await untilPicker(unknown, (view) => view.selection?.id === defaultId, 'the default model after an unknown ?model=');
  check('picker: an unknown ?model= falls back to the default, with a notice', unknownView.selection?.id === defaultId && unknownView.notice.includes('no-such-model'), { selection: unknownView.selection?.id, notice: unknownView.notice });
  check('picker: the pages of the picker have no exception', page.exceptions.length === 0 && linked.exceptions.length === 0 && unknown.exceptions.length === 0, { page: page.exceptions, linked: linked.exceptions, unknown: unknown.exceptions });
  await unknown.close();
  record.flow = {
    english: { reason: chosen.reason, action: chosen.action?.text, decided: englishDecided.lastModel },
    oversized: { reason: tooBig.reason, warning: tooBig.action?.warning, budget: anyway.selection?.memoryBudgetBytes, decided: bigDecided.lastModel },
    unknownNotice: unknownView.notice,
  };
  return record;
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
    /** The bytes of the model the page downloads (the default; the server may serve more models). */
    const total = files.files.reduce((/** @type {number} */ n, /** @type {any} */ file) => n + file.size, 0);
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
      model: defaultModel(session)?.id ?? null,
      total,
      expectedRequests: files.expectedRequests,
      weightsBytes: files.weights.size,
      weightsParts: files.weightsParts,
      smallBytes: files.smallBytes,
      rateBytesPerSecond: session.serve?.bytesPerSecond ?? null,
    };
    check('R-06: the server spreads the download (--model-seconds), so the states are observable', session.serve?.modelSeconds === modelSeconds && session.serve?.bytesPerSecond > 0, session.serve);

    // 1. The session the server publishes: two addresses, the QR, the local CA and the model of the cache.
    check('session: computer at http://localhost', /^http:\/\/localhost:\d+\/$/.test(session.urls.localhost), session.urls.localhost);
    check('session: network at https://<ip>:<port>', /^https:\/\/\d+\.\d+\.\d+\.\d+:\d+\/$/.test(session.urls.lan), session.urls.lan);
    check('session: the QR code is the HTTPS address of the network', session.qr?.url === session.urls.lan && session.qr?.svg === '/api/qr.svg', session.qr);
    check('session: local CA outside the repository', Boolean(session.ca) && !session.ca.path.includes(ROOT), session.ca?.path);
    check('session: the CA has a SHA-256 fingerprint', /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(session.ca?.fingerprint ?? ''), session.ca?.fingerprint);
    check('model: comes from the local cache', /local cache/.test(session.model.source), session.model.source);
    check('model: verified by SHA-256', session.model.verified?.sha256 === true && session.model.verified.files >= 6, session.model.verified);
    check('model: bytes > 0', session.model.bytes > 0 && total > 0, { served: session.model.bytes, model: total });
    result.server.model.files = session.model.files;
    if (captureDir) {
      mkdirSync(captureDir, { recursive: true });
      const qrFile = join(captureDir, '00-qr-code.svg');
      writeFileSync(qrFile, (await httpsText(new URL(session.qr.svg, session.urls.lan).href)).body);
      captures.push({ file: qrFile, label: 'qr-code' });
    }

    // 2. The terminal: the address of the HTTPS page and a scannable QR code (half blocks, white on black).
    const stdout = server.stdout();
    check('terminal: prints the network address', stdout.includes(session.urls.lan), session.urls.lan);
    check('terminal: prints the QR code', /[\u2580\u2584\u2588]/.test(stdout), 'half-block characters found');

    // 3. The CA over plain HTTP (the only way a phone can fetch it before trusting it).
    const caResponse = await fetch(session.urls.ca);
    const caBody = await caResponse.text();
    check('CA: served over http for the phone', caResponse.status === 200 && caBody.includes('BEGIN CERTIFICATE'), `${caResponse.status} ${caResponse.headers.get('content-type')}`);

    // 4. The TLS listener: the HTTPS page answers with the certificate of the local CA.
    const httpsSession = await httpsJson(`${session.urls.lan}api/session`);
    check('HTTPS: /api/session responds', httpsSession.status === 200 && httpsSession.body.kind === 'playground-session', httpsSession.status);
    const httpsPage = await httpsText(session.urls.lan);
    check('HTTPS: the page responds', httpsPage.status === 200 && httpsPage.body.includes('local demo'), httpsPage.status);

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
    if (!version) throw new Error('the browser did not open the DevTools protocol');
    result.browser = version.Browser;
    cdp = await connect(version.webSocketDebuggerUrl);

    // 6. R-06, a download from zero in a browser context of its own (no OPFS of an earlier run): the
    //    four states, the animation, the keyboard and the accessible progress, the bytes served.
    const downloadContext = await freshContext(cdp);
    contexts.push(downloadContext);
    const page = await openPage(cdp, session.urls.localhost, 'download', { browserContextId: downloadContext });
    const pageStarted = Date.now();
    const initial = await page.waitFor(READY_EXPRESSION, { what: 'the page ready (state, QR code and address)' });
    check('page: secure context on localhost', initial.secure === true, initial.secure);
    check('page: WebGPU present', initial.webgpu === 'object', initial.webgpu);
    check('page: the QR code loaded in the page', initial.qr > 0, `${initial.qr} px`);
    check('page: the network address is the server address', initial.lan === session.urls.lan, initial.lan);
    check('page: the initial state is "downloadable" (nothing stored)', initial.state === 'downloadable', initial.state);
    check('page: the declared language is English (lang="en")', initial.lang === 'en', initial.lang);
    result.page = { initial, pageMs: Date.now() - pageStarted };
    await screenshot(page, 'pagina-inicial-390x844');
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
      const rect = button.getBoundingClientRect();
      const input = document.querySelector('#input');
      const trust = document.querySelector('[data-role="trust"]');
      const steps = [...document.querySelectorAll('.step')].map((step) => step.textContent.trim());
      const headingOrder = [...document.querySelectorAll('h1, h2')].map((heading) => heading.textContent.trim());
      return {
        component: node.dataset.downloadComponent,
        animation: getComputedStyle(node).animationName,
        focus,
        announcer: announcer ? { role: announcer.getAttribute('role'), live: announcer.getAttribute('aria-live'), atomic: announcer.getAttribute('aria-atomic') } : null,
        statusLive: status ? status.getAttribute('aria-live') : null,
        body: document.body.textContent,
        primaryBeforeInput: Boolean(input && (button.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING)),
        primaryAboveFold: rect.top + rect.height <= innerHeight,
        decideCardHasModel: Boolean(document.querySelector('#decide-card [data-download-component]') && document.querySelector('#decide-card #input')),
        steps,
        trust: trust ? trust.textContent : '',
        jsonDisclosure: Boolean(document.querySelector('#json')?.closest('details')),
        headingOrder,
      };
    })()`);
    check('R-06: the "downloadable" state has its component', ui?.component === 'downloadable', ui?.component);
    check('R-06: every availability() state has its animation', Boolean(ui?.animation) && ui.animation !== 'none', ui?.animation);
    check('R-06: the download button is a <button> operable by the keyboard', ui?.focus?.tag === 'BUTTON' && ui.focus.disabled === false && ui.focus.tabIndex >= 0, ui?.focus);
    check('R-06: the focus is visible (3 px outline)', ui?.focus?.focused === true && ui.focus.outlineStyle !== 'none' && parseFloat(ui.focus.outlineWidth) > 0, ui?.focus);
    check('R-06: the progress has a dedicated aria-live region', ui?.announcer?.role === 'status' && ui.announcer.live === 'polite' && ui.announcer.atomic === 'true', ui?.announcer);
    check('R-06: the page status message is announced too', ui?.statusLive === 'polite', ui?.statusLive);
    // The UX pass: the primary action is the first thing after the title, with the message field it
    // acts on; the page is in English; the advanced JSON is behind a disclosure; the trust panel says
    // where the data stays; the numbered order is 1 decide, 2 questions, 3 answers.
    const leftoverPt = ['Baixar o modelo', 'Decidir de novo', 'Copiar link do esquema', 'Exportar', 'Importar', 'Adicionar pergunta', 'Adicionar opção', 'Conferindo o esquema', 'Histórico desta sessão', 'Nenhuma pergunta', 'O modelo', 'Perguntas —'];
    const foundPt = leftoverPt.filter((text) => (ui?.body ?? '').includes(text));
    check('UX: the visible interface is in English (no pt-BR interface text)', foundPt.length === 0, foundPt);
    check('UX: the primary button comes before the text field and above the fold', ui?.primaryBeforeInput === true && ui?.primaryAboveFold === true, { before: ui?.primaryBeforeInput, aboveFold: ui?.primaryAboveFold });
    check('UX: the main card joins the model state and the message', ui?.decideCardHasModel === true, ui?.decideCardHasModel);
    check('UX: the page numbers the steps (decide, questions, answers)', Array.isArray(ui?.steps) && ui.steps.join(',') === '1,2,3', ui?.steps);
    check('UX: the trust panel says what never leaves the device', /never leave/.test(ui?.trust ?? ''), ui?.trust);
    check('UX: the advanced JSON is behind a disclosure', ui?.jsonDisclosure === true, ui?.jsonDisclosure);
    check('UX: the heading order follows the task (decide → questions → answers)', Array.isArray(ui?.headingOrder) && ui.headingOrder[1] === '1 Decide a message' && ui.headingOrder[2] === '2 Questions' && ui.headingOrder[3] === '3 Answers', ui?.headingOrder);
    result.page.ui = { component: ui?.component, animation: ui?.animation, focus: ui?.focus, announcer: ui?.announcer, hierarchy: { primaryBeforeInput: ui?.primaryBeforeInput, primaryAboveFold: ui?.primaryAboveFold, steps: ui?.steps } };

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
    check('R-06: the download starts from the keyboard (Enter on the focused button)', result.page.keyboard.activation === 'enter', result.page.keyboard);

    /** @type {any} */
    let reducedMotion = null;
    let capturedDownloading = false;
    let motionSamples = 0;
    const samples = await sampleUntil(page, session, (sample) => sample.phase === 'decided' || sample.phase === 'error', {
      interval: 120,
      onSample: async (sample) => {
        // The capture of the download in flight: the first sample with bytes in and bytes still to come.
        if (!capturedDownloading && sample.component === 'downloading' && sample.loaded !== null && sample.loaded > 0 && sample.loaded < sample.total) {
          capturedDownloading = true;
          await screenshot(page, 'download-em-curso');
        }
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
    check('R-06: the download goes through the "downloading" state', samples.some((sample) => sample.component === 'downloading'), samples.map((sample) => sample.component).filter(Boolean).slice(0, 12));
    const intermediate = samples.filter((sample) => sample.component === 'downloading' && sample.loaded !== null && sample.loaded > 0 && sample.loaded < sample.total);
    check('R-06: the download is seen midway (0 < bytes < total)', intermediate.length > 0, intermediate.slice(0, 3));
    check('R-06: the download ends in the "available" state', decided?.component === 'available' || decided?.phase === 'decided', decided?.component);
    check('decision: the model ran on the device', decided?.phase === 'decided', decided?.phase);
    check('decision: the output has the labels and the confidence', /refund: \w+ \(\d\.\d\d\)/.test(decided?.out ?? ''), decided?.out);
    // Fitts: the outcome of the main action shows next to it, not only after the editor.
    const glance = await page.evaluate(`(() => { const out = document.querySelector('#decide-card #out'); const button = document.querySelector('#decide'); if (!out || !button) return null; return { gap: Math.round(out.getBoundingClientRect().top - button.getBoundingClientRect().bottom), link: document.querySelector('#decide-card a[href="#h-answers"]') !== null }; })()`);
    check('UX: the answer at a glance shows in the decide card, under the button, with a link to the bars', glance !== null && glance.link && glance.gap > 0 && glance.gap < 600, glance);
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
    await screenshot(page, 'modelo-disponivel-com-decisao', { full: true });

    // The numbers: the page shows the RFC-0006 snapshot, the server's counter says how many bytes it
    // really wrote, and at the end both are the whole model.
    const shown = samples.filter((sample) => sample.component === 'downloading' && sample.pct !== null && sample.barFraction !== null);
    const wrongPercent = shown.filter((sample) => sample.pct !== Math.floor(sample.barFraction * 100));
    const notFromSnapshot = samples.filter((sample) => sample.component === 'downloading' && sample.fraction !== null && sample.barFraction !== null && Math.abs(sample.fraction - sample.barFraction) > 1e-9);
    const wrongText = shown.filter((sample) => sample.pctText !== `${sample.pct}%`);
    check('R-06: the percentage shown is the fraction of downloadProgress() (nothing estimated)', wrongPercent.length === 0 && notFromSnapshot.length === 0 && wrongText.length === 0, { wrongPercent: wrongPercent.slice(0, 3), notFromSnapshot: notFromSnapshot.slice(0, 3), wrongText: wrongText.slice(0, 3) });
    const withBytes = samples.filter((sample) => sample.component === 'downloading' && sample.loaded !== null && sample.total !== null);
    const wrongBytes = withBytes.filter((sample) => sample.bytesText !== `${formatBytes(sample.loaded)} of ${formatBytes(sample.total)}`);
    check('R-06: the bytes on screen are the bytes of the snapshot', withBytes.length > 0 && wrongBytes.length === 0, wrongBytes.slice(0, 3));
    const withRate = samples.filter((sample) => sample.component === 'downloading' && sample.rate !== null && sample.remainingMs !== null);
    const wrongRate = withRate.filter((sample) => sample.rateText === null || sample.rateText === 'calculating…' || sample.remainingText === null || sample.remainingText === 'calculating…' || !/\/s/.test(sample.valueText ?? '') || !/left/.test(sample.valueText ?? ''));
    check('R-06: the speed and the time left are the ones of R-04 (and they show)', withRate.length > 0 && wrongRate.length === 0, { samples: withRate.length, wrong: wrongRate.slice(0, 3) });
    const ahead = shown.filter((sample) => sample.loaded !== null && sample.sent !== null && sample.loaded > sample.sent);
    check('R-06: the page never shows more bytes than the server sent', ahead.length === 0, ahead.slice(0, 3));
    check('R-06: the server never sent more than the whole model', samples.every((sample) => sample.sent === null || sample.sent <= total), samples.filter((sample) => sample.sent !== null && sample.sent > total).slice(0, 3));
    check('R-06: the bytes shown reach the total of the model', finalPage.progress?.bytes?.loaded === total && finalPage.progress?.bytes?.total === total, finalPage.progress?.bytes);
    check('R-06: 100% when the server served exactly every byte', finalStats.stats.modelBytesSent === total && finalPage.progress?.fraction === 1, { sent: finalStats.stats.modelBytesSent, total, fraction: finalPage.progress?.fraction });
    check('R-06: every model file was downloaded once (the whole download)', finalStats.stats.modelRequests === files.expectedRequests, { requests: finalStats.stats.modelRequests, expected: files.expectedRequests });
    const fractions = finalPage.history.filter((snapshot) => snapshot.state === 'downloading').map((snapshot) => snapshot.fraction);
    check('R-06: the progress of watchDownloadProgress() never goes back', fractions.every((fraction, i) => i === 0 || fraction >= fractions[i - 1]), fractions);

    // The screen reader: a few announcements, all different, ending with the completion.
    const announcements = finalPage.announcements;
    check('R-06: the screen reader is told without a flood', announcements.length >= 2 && announcements.length <= 12, announcements);
    check('R-06: the announcements do not repeat', new Set(announcements).size === announcements.length, announcements);
    check('R-06: the last announcement is the download completion', announcements.at(-1) === 'Model download complete.', announcements.at(-1));
    check('R-06: the page aria-live region is the one that announced', finalPage.announceNode.live === 'polite', finalPage.announceNode);

    // R-06: the animation of the available state, and the reduced-motion reading gathered mid-download.
    check('R-06: the "available" state has its component and its animation', finalPage.component === 'available' && Boolean(finalPage.animation) && finalPage.animation !== 'none', { component: finalPage.component, animation: finalPage.animation });
    check('R-06: without prefers-reduced-motion, the progress is animated', reducedMotion !== null && reducedMotion.moving !== 'none', reducedMotion);
    check('R-06: with prefers-reduced-motion, nothing moves (the progress stays readable)', reducedMotion !== null && reducedMotion.frozen.animation === 'none' && reducedMotion.frozen.dotAnimation === 'none' && reducedMotion.frozen.sheenAnimation === 'none' && reducedMotion.frozen.fillTransition === '0s' && reducedMotion.frozen.pct !== null && /%/.test(reducedMotion.frozen.valueText ?? ''), reducedMotion);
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
    check('network: every request is to the server itself', external.length === 0, [...origins]);
    check('network: no request to Hugging Face', !page.requests.some((/** @type {string} */ url) => /^https?:\/\/([^/]*\.)?(huggingface\.co|hf\.co)\//i.test(url)), page.requests.filter((/** @type {string} */ url) => /^https?:\/\/([^/]*\.)?(huggingface\.co|hf\.co)\//i.test(url)));
    check('model: served from the local cache, no network', finalStats.stats.modelBytes >= total * 0.9, { requests: finalStats.stats.modelRequests, bytes: finalStats.stats.modelBytes, expected: total });
    result.stats = finalStats.stats;
    result.network = { requests: page.requests.length, origins: [...origins] };

    // 9. The engine runs in the library's worker and the page starts under the strict CSP.
    const workerList = [...page.workers];
    check('engine: runs in the library worker', workerList.some((w) => w.includes('som-decisions')), workerList);
    const cspViolations = page.logs.filter((line) => /Content Security Policy/i.test(line));
    check('CSP: no violation in the page', cspViolations.length === 0, cspViolations);
    check('page: no exception', page.exceptions.length === 0, page.exceptions);
    result.page.workers = workerList;

    // 9b. R-07, the playground of the Decisions API: the editor (boolean, choice and score, in pt-BR
    //     and in English), the API's own validation messages, a schema built through the page, the
    //     decision's shape (probabilities summing 1, score = Σ i·pᵢ), the diagnostic, the
    //     export/import and the share link — on the model already downloaded, without a new one.
    const opening = await untilPlayground(page, (snapshot) => snapshot.valid === true && snapshot.cards.length === 3, 'the playground ready (editor and model)');
    /** The decisions already in the history before R-07 (R-06 made one on this page). */
    const decisionsBefore = opening.decisions;
    check('R-07: the page opens with the customer support example (pt-BR)', opening.presetId === 'atendimento' && opening.languages.includes('pt') && opening.cards.length === 3, { presetId: opening.presetId, languages: opening.languages, questions: opening.cards.length });
    check('R-07: the example has the three question types', ['boolean', 'choice', 'score'].every((type) => opening.cards.some((card) => card.type === type)), opening.cards.map((card) => card.type));
    check('R-07: the schema of the example is valid in the API', opening.valid === true && opening.message === '', { valid: opening.valid, message: opening.message });
    result.r07 = {
      activity: 'R-07',
      label: 'Decisions API playground: the question editor, the API validation, the result with the diagnostic, the export/import and the link',
      initial: { presetId: opening.presetId, questions: opening.cards.length, types: opening.cards.map((card) => card.type) },
    };
    await screenshot(page, 'playground-editor', { full: true });

    // The presets in English and in pt-BR fill the editor (the four themes of C-09, both languages).
    await setField(page, '#preset', 'support');
    const english = await untilPlayground(page, (snapshot) => snapshot.presetId === 'support' && snapshot.valid === true, 'the English example');
    check('R-07: the English examples fill the editor', english.languages.includes('en') && english.cards.length === 3 && /refund/i.test(english.cards.map((card) => card.prompt).join(' ')), { languages: english.languages, prompts: english.cards.map((card) => card.prompt) });
    await setField(page, '#preset', 'saude');
    const health = await untilPlayground(page, (snapshot) => snapshot.presetId === 'saude' && snapshot.valid === true, 'the pt-BR healthcare example');
    check('R-07: the pt-BR examples fill the editor', health.languages.includes('pt') && health.cards.length === 4 && health.cards.some((card) => card.type === 'score'), { languages: health.languages, questions: health.cards.length });
    await setField(page, '#preset', 'atendimento');
    await untilPlayground(page, (snapshot) => snapshot.presetId === 'atendimento' && snapshot.valid === true, 'the customer support example back');

    // The validation messages are the API's: the same text, Chrome's prefix and all.
    await setField(page, '[data-question-index="1"] [data-field="id"]', 'refund');
    const duplicate = await untilPlayground(page, (snapshot) => snapshot.valid === false && snapshot.validationNode?.valid === 'false', 'the refusal of a duplicate id');
    check('R-07: duplicate id — the real API message on screen', duplicate.validationNode.text.includes("Failed to execute 'availability' on 'DecisionModel': Duplicate DecisionModelQuestion id: 'refund'."), duplicate.validationNode);
    await setField(page, '[data-question-index="1"] [data-field="id"]', 'topic');
    await untilPlayground(page, (snapshot) => snapshot.valid === true, 'the valid schema again');

    await setField(page, '[data-question-index="0"] [data-field="prompt"]', '');
    const blankPrompt = await untilPlayground(page, (snapshot) => snapshot.valid === false, 'the refusal of a blank prompt');
    check('R-07: blank prompt — the real API message on screen', blankPrompt.validationNode.text.includes("Failed to execute 'availability' on 'DecisionModel': Each DecisionModelQuestion must have a non-empty prompt."), blankPrompt.validationNode);
    await setField(page, '[data-question-index="0"] [data-field="prompt"]', 'O cliente está pedindo reembolso?');
    await untilPlayground(page, (snapshot) => snapshot.valid === true, 'the valid schema again');

    // Removing options below the API's minimum is refused with the message of each type.
    let cards = (await page.evaluate(PLAYGROUND_EXPRESSION)).cards;
    while ((cards.find((card) => card.index === 1)?.options.length ?? 0) > 1) {
      await click(page, '[data-question-index="1"] [data-action="remove-option"]');
      cards = (await page.evaluate(PLAYGROUND_EXPRESSION)).cards;
    }
    const fewChoice = await untilPlayground(page, (snapshot) => snapshot.valid === false, 'the refusal of a choice with 1 option');
    check('R-07: choice requires 2 to 26 options — the real API message', fewChoice.validationNode.text.includes('Choice DecisionModelQuestion requires between 2 and 26 options.'), fewChoice.validationNode);
    await setField(page, '#preset', 'atendimento');
    await untilPlayground(page, (snapshot) => snapshot.presetId === 'atendimento' && snapshot.valid === true, 'the example back');

    cards = (await page.evaluate(PLAYGROUND_EXPRESSION)).cards;
    while ((cards.find((card) => card.index === 2)?.options.length ?? 0) > 1) {
      await click(page, '[data-question-index="2"] [data-action="remove-option"]');
      cards = (await page.evaluate(PLAYGROUND_EXPRESSION)).cards;
    }
    const fewLevels = await untilPlayground(page, (snapshot) => snapshot.valid === false, 'the refusal of a score with 1 level');
    check('R-07: score requires 2 to 11 explicit levels — the real API message', fewLevels.validationNode.text.includes('Score DecisionModelQuestion requires between 2 and 11 levels.'), fewLevels.validationNode);
    await setField(page, '#preset', 'atendimento');
    await untilPlayground(page, (snapshot) => snapshot.presetId === 'atendimento' && snapshot.valid === true, 'the example back');

    // The API's limit on the number of questions, through an imported JSON.
    const seventeen = JSON.stringify({
      schemaVersion: 1,
      expectedInputs: [{ type: 'text', languages: ['pt'] }],
      questions: Array.from({ length: 17 }, (_, index) => ({ id: `q${index}`, type: 'boolean', prompt: `Pergunta ${index}` })),
      input: 'texto',
    });
    await setField(page, '#json', seventeen);
    await click(page, '#import');
    const tooMany = await untilPlayground(page, (snapshot) => snapshot.jsonStatus.includes('at most 16 questions per schema'), 'the refusal of 17 questions');
    check('R-07: import validates with the API (17 questions refused)', tooMany.jsonStatus.includes('DecisionModel supports at most 16 questions per schema.') && tooMany.cards.length === 3, { status: tooMany.jsonStatus, questions: tooMany.cards.length });

    // The editor builds the schema of the test: a new boolean question, a new option in the choice
    // question and a reorder — all through the page's own controls.
    await setField(page, '#new-question-type', 'boolean');
    await click(page, '#add-question');
    const added = await untilPlayground(page, (snapshot) => snapshot.cards.length === 4, 'the new question in the editor');
    await setField(page, '[data-question-index="3"] [data-field="id"]', 'urgente');
    await setField(page, '[data-question-index="3"] [data-field="prompt"]', 'A mensagem pede resposta imediata?');
    const beforeOptions = added.cards.find((card) => card.index === 1)?.options.length ?? 0;
    await click(page, '[data-question-index="1"] [data-action="add-option"]');
    await setField(page, `[data-question-index="1"] [data-option-index="${beforeOptions}"] [data-field="label"]`, 'assinatura');
    await setField(page, `[data-question-index="1"] [data-option-index="${beforeOptions}"] [data-field="description"]`, 'cobrança da assinatura');
    await click(page, '[data-question-index="3"] [data-action="move-question-up"]');
    const built = await untilPlayground(page, (snapshot) => snapshot.valid === true && snapshot.cards.length === 4, 'the built schema valid');
    check('R-07: the editor builds the schema (new question, new option and a reorder)', built.cards.length === 4 && built.cards[2].id === 'urgente' && built.cards[1].options.some((option) => option.label === 'assinatura') && built.cards[2].type === 'boolean', { cards: built.cards.map((card) => ({ id: card.id, type: card.type, options: card.options.length })) });

    // Decide the text with the schema just built: the result shape is the contract of RFC-0001/0003.
    const decisionText = 'Fui cobrado duas vezes e a assinatura continua sendo cobrada; preciso de resposta hoje.';
    await setField(page, '#input', decisionText);
    await click(page, '#decide');
    const afterDecision = await untilPlayground(page, (snapshot) => snapshot.decisions > decisionsBefore, 'the decision of the built schema');
    const entry = await page.evaluate('globalThis.__playground.decisions.at(-1)');
    const resultQuestions = entry.questions;
    check('R-07: the result has one decision per question', Array.isArray(resultQuestions) && resultQuestions.length === 4 && resultQuestions.every((question) => entry.result[question.id]), Object.keys(entry.result));
    const sums = resultQuestions.map((question) => Object.values(entry.result[question.id].probabilities).reduce((total, probability) => total + probability, 0));
    check('R-07: the probabilities of each question sum to 1', sums.length === 4 && sums.every((sum) => Math.abs(sum - 1) <= 1e-4), sums);
    const shape = resultQuestions.every((question) => {
      const decision = entry.result[question.id];
      const probabilities = decision.probabilities;
      const labels = Object.keys(probabilities);
      const optionCount = question.type === 'boolean' ? 2 : (question.options ?? []).length;
      const top = labels.reduce((best, label) => (probabilities[label] > probabilities[best] ? label : best), labels[0]);
      return labels.length === optionCount && Math.abs(decision.confidence - probabilities[decision.label]) <= 1e-6 && probabilities[decision.label] >= probabilities[top] - 1e-9 && (question.type !== 'boolean' || (labels.includes('true') && labels.includes('false')));
    });
    check('R-07: label is the most likely option and confidence is its probability', shape, entry.result);
    const scoreQuestion = resultQuestions.find((question) => question.type === 'score');
    const scoreDecision = entry.result[scoreQuestion.id];
    const expectedScore = Object.entries(scoreDecision.probabilities).reduce((total, [, probability], index) => total + index * probability, 0);
    check('R-07: the score is Σ i·pᵢ over the 0-based positions (RFC-0003)', typeof scoreDecision.score === 'number' && Math.abs(scoreDecision.score - expectedScore) <= 1e-4, { score: scoreDecision.score, expected: expectedScore });
    check('R-07: the score has 2 to 11 explicit levels in the schema', scoreQuestion.options.length >= 2 && scoreQuestion.options.length <= 11, scoreQuestion.options.length);

    // What the page shows: the bars, the label, the confidence, the score, the time and the diagnostic.
    check('R-07: the screen shows the bars, the label and the confidence', afterDecision.answers.length === 4 && afterDecision.answers.every((answer) => answer.bars >= 2 && answer.label !== '' && /%$/.test(answer.confidence)), afterDecision.answers);
    const scoreAnswer = afterDecision.answers.find((answer) => answer.type === 'score');
    check('R-07: the screen shows the score of the score question', scoreAnswer !== undefined && scoreAnswer.score !== '—' && Math.abs(Number(String(scoreAnswer.score).replace(',', '.')) - scoreDecision.score) < 0.01, scoreAnswer);
    check('R-07: the decision time is measured and shown', entry.elapsedMs > 0 && afterDecision.timing.includes(`Decision in ${formatMs(entry.elapsedMs)}`), { elapsedMs: entry.elapsedMs, timing: afterDecision.timing });
    check('R-07: the page output has the ids of the built schema', afterDecision.out.includes('urgente:') && afterDecision.out.includes('refund:'), afterDecision.out);
    const diagnostic = afterDecision.diagnostic;
    const model = defaultModel(session);
    check('R-07: the diagnostic carries availability(), the model and the variant', diagnostic?.availability === 'available' && diagnostic.model?.id === model.id && diagnostic.model?.tier === model.tier, diagnostic);
    check('R-07: the diagnostic says where the engine ran', ['worker', 'page'].includes(diagnostic?.where) && afterDecision.diagnosticText.includes(diagnostic.where === 'worker' ? 'engine worker' : 'the page'), { where: diagnostic?.where, text: afterDecision.diagnosticText });
    check('R-07: the device band comes from the library (bytes and rule)', diagnostic?.band?.bytes > 0 && typeof diagnostic.band.rule === 'string' && afterDecision.diagnosticText.includes('Device band'), diagnostic?.band);
    check('R-07: the GPU adapter shows up when the page sees it', diagnostic?.gpu === null || (typeof diagnostic?.gpu === 'object' && afterDecision.diagnosticText.includes('GPU')), diagnostic?.gpu);
    const diagnosticDisclosure = await page.evaluate(`Boolean(document.querySelector('#diagnostic')?.closest('details'))`);
    check('UX: the technical diagnostic is behind a disclosure', diagnosticDisclosure === true, diagnosticDisclosure);
    await screenshot(page, 'playground-resultado', { full: true });

    // Export and import: the document of the editor, validated by the API on the way in, faithful on
    // the way back (schema, input and the decisions of the session).
    const editorBefore = await page.evaluate(PLAYGROUND_EXPRESSION);
    await click(page, '#export');
    const exported = await untilPlayground(page, (snapshot) => snapshot.json.length > 0, 'the exported JSON');
    const exportedDoc = JSON.parse(exported.json);
    check('R-07: export brings the schema, the input and the decisions', exportedDoc.schemaVersion === 1 && JSON.stringify(exportedDoc.questions) === JSON.stringify(editorBefore.questions) && exportedDoc.input === editorBefore.input && exportedDoc.results.length === decisionsBefore + 1, { questions: exportedDoc.questions?.length, input: exportedDoc.input, results: exportedDoc.results?.length });
    check('R-07: the schema JSON has no editor internal keys', exportedDoc.questions.every((question) => !('key' in question) && (question.type === 'boolean' || (question.options ?? []).every((option) => !('key' in option)))), exportedDoc.questions.map((question) => Object.keys(question)));

    await click(page, '#add-question');
    const mutated = await untilPlayground(page, (snapshot) => snapshot.cards.length === 5, 'the extra question before importing');
    check('R-07: the editor stays editable after exporting', mutated.cards.length === 5, mutated.cards.length);
    await click(page, '#import');
    const imported = await untilPlayground(page, (snapshot) => snapshot.source === 'import' && snapshot.cards.length === 4 && snapshot.valid === true, 'the imported JSON');
    check('R-07: import restores the schema, the input and the decisions', JSON.stringify(imported.questions) === JSON.stringify(exportedDoc.questions) && imported.input === exportedDoc.input && imported.decisions === decisionsBefore + 1, { questions: imported.questions?.length, input: imported.input, decisions: imported.decisions });
    await click(page, '#export');
    const exportedAgain = await untilPlayground(page, (snapshot) => snapshot.json.length > 0, 'the exported JSON again');
    check('R-07: exporting again gives exactly the same JSON (faithful round trip)', exportedAgain.json === exported.json, { antes: exported.json.length, depois: exportedAgain.json.length });
    await screenshot(page, 'playground-export-import', { full: true });

    await setField(page, '#json', 'this is not JSON');
    await click(page, '#import');
    const brokenJson = await untilPlayground(page, (snapshot) => snapshot.jsonStatus.startsWith('Error:'), 'the refusal of invalid JSON');
    check('R-07: import refuses invalid JSON with the fix', brokenJson.jsonStatus.includes('Invalid JSON') && brokenJson.cards.length === 4, brokenJson.jsonStatus);

    // The share link: the schema and the input in the hash of the page — no server, and a fresh page
    // of the same browser context (the model is already in the local storage) restores and decides.
    await click(page, '#share');
    const sharedLink = await untilPlayground(page, (snapshot) => snapshot.hash.startsWith('#s='), 'the schema link in the #');
    check('R-07: the schema link goes in the page # (nothing to a server)', sharedLink.hash.length > 40 && !sharedLink.hash.includes('http'), sharedLink.hash.slice(0, 120));
    const sharedPage = await openPage(cdp, `${session.urls.localhost}${sharedLink.hash}`, 'share', { browserContextId: downloadContext });
    const sharedView = await untilPlayground(sharedPage, (snapshot) => snapshot.source === 'url' && snapshot.cards.length === 4 && snapshot.valid === true, 'the schema restored from the link');
    check('R-07: opening the link restores the schema and the text', JSON.stringify(sharedView.questions) === JSON.stringify(exportedDoc.questions) && sharedView.input === exportedDoc.input, { questions: sharedView.questions?.length, input: sharedView.input });
    await sharedPage.waitFor(`(() => {
      const phase = globalThis.__playground?.state?.phase;
      return phase === 'available' || phase === 'downloadable' ? phase : null;
    })()`, { what: 'the link page ready to decide' });
    await sharedPage.evaluate(`(() => {
      const button = document.querySelector('#decide') ?? document.querySelector('#download');
      if (!button) throw new Error('no button to decide');
      button.click();
      return button.id;
    })()`);
    const sharedDecided = await untilPlayground(sharedPage, (snapshot) => snapshot.decisions >= 1, 'the decision in the link page');
    check('R-07: the link page decides the text with the same schema', sharedDecided.answers.length === 4 && sharedDecided.out.includes('urgente:'), { out: sharedDecided.out });
    check('R-07: the link page has no exception and no CSP violation', sharedPage.exceptions.length === 0 && sharedPage.logs.filter((line) => /Content Security Policy/i.test(line)).length === 0, { exceptions: sharedPage.exceptions, logs: sharedPage.logs.slice(-5) });
    await sharedPage.close();

    result.r07 = {
      ...result.r07,
      schema: { questions: entry.questions, input: entry.input },
      decision: { elapsedMs: entry.elapsedMs, downloadMs: entry.downloadMs, result: entry.result },
      diagnostic,
      validation: {
        duplicateId: duplicate.validationNode.text,
        blankPrompt: blankPrompt.validationNode.text,
        choiceOptions: fewChoice.validationNode.text,
        scoreLevels: fewLevels.validationNode.text,
        tooManyQuestions: tooMany.jsonStatus,
      },
      exportImport: { exportedBytes: exported.json.length, results: exportedDoc.results.length, roundTripEqual: exportedAgain.json === exported.json },
      share: { hashLength: sharedLink.hash.length, restored: sharedView.source === 'url', decidedAnswers: sharedDecided.answers.length, out: sharedDecided.out },
      checks: checks.checks.filter((item) => item.name.startsWith('R-07')).length,
    };

    // 9c. The model picker, on the same page and the same stored files.
    result.picker = await checkPicker(cdp, page, session, downloadContext);

    // 9d. The Decide of the top bar: with the decide card scrolled away (editing the questions), the
    //     bar offers "Decide"; it decides and brings the card back into view (Fitts).
    await page.evaluate(`document.querySelector('#h-schema').scrollIntoView({ block: 'start' })`);
    const barReady = await page.waitFor(`(() => { const b = document.querySelector('#nav-decide'); return b && !b.disabled ? b.textContent.trim() : null; })()`, { what: 'the Decide of the top bar', timeout: 15000 }).catch(() => null);
    check('UX: with the decide card out of view, the top bar offers Decide', barReady === 'Decide', barReady);
    const beforeBar = await page.evaluate('globalThis.__playground.decisions.length');
    await page.evaluate(`document.querySelector('#nav-decide').click()`, true);
    await untilPlayground(page, (snapshot) => snapshot.decisions > beforeBar && snapshot.phase === 'decided', 'the decision from the top bar');
    await sleep(900);
    const cardBack = await page.evaluate(`(() => { const r = document.querySelector('#decide-card').getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: innerHeight, bar: document.querySelector('#nav-decide') !== null, focus: document.activeElement?.id ?? null }; })()`);
    check('UX: the Decide of the top bar decides and brings the decide card back into view', cardBack.top < cardBack.height && cardBack.bottom > 0, cardBack);
    check('accessibility: after the Decide of the top bar, the focus is on the decide card title', cardBack.focus === 'h-decide', cardBack.focus);
    await page.evaluate('scrollTo(0, 0)');

    // 9e. Contrast (WCAG 1.4.3) of the texts that carry meaning, in both colour schemes.
    for (const scheme of ['light', 'dark']) {
      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      await sleep(200);
      const contrast = await page.evaluate(CONTRAST_EXPRESSION);
      const low = contrast.filter((entry) => entry.ratio < entry.need);
      check(`accessibility: the texts keep the WCAG AA contrast in the ${scheme} scheme`, contrast.length >= 20 && low.length === 0, { measured: contrast.length, lowest: [...contrast].sort((a, b) => a.ratio - b.ratio).slice(0, 3), low: low.slice(0, 6) });
    }
    await page.send('Emulation.setEmulatedMedia', { features: [] });

    await page.close();
    await disposeContext(cdp, downloadContext);
    result.download.firstRun = { served: finalStats.stats.modelBytesSent, requests: finalStats.stats.modelRequests };

    // 10. R-06, the resume: a second context downloads the model, is reloaded in the middle, and the
    //     reloaded page resumes from what is stored — the small files are not downloaded again.
    const resumeContext = await freshContext(cdp);
    contexts.push(resumeContext);
    const resumePage = await openPage(cdp, session.urls.localhost, 'resume', { browserContextId: resumeContext });
    await resumePage.waitFor(READY_EXPRESSION, { what: 'the second page ready' });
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
    check('resume: the download gets to store part of the model', reached !== null, { reloadAt, samples: reloadSamples.slice(-6) });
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
    })()`, { what: 'the reloaded page' });
    check('resume: reloading midway brings the page back to the "downloadable" state', reloaded.state === 'downloadable', reloaded);
    check('resume: the page says it will resume from what is already stored', reloaded.hint === true, reloaded);
    const resumeClickedAt = (await serverStats(session)).stats.modelBytesSent;
    await resumePage.evaluate(`document.querySelector('#download').click()`, true);
    const resumeSamples = await sampleUntil(resumePage, session, (sample) => sample.phase === 'decided' || sample.phase === 'error', { interval: 120 });
    const resumeDecided = resumeSamples.at(-1) ?? null;
    check('resume: the resumed download ends in "available" and decides', resumeDecided?.phase === 'decided' && (resumeDecided.component === 'available' || resumeDecided.component === undefined), resumeDecided?.phase);
    const resumeFinal = await resumePage.evaluate(`(() => ({
      progress: globalThis.__playground?.progress ?? null,
      announcements: globalThis.__playground?.announcements ?? [],
      out: (document.querySelector('#out')?.textContent ?? '').trim(),
      component: document.querySelector('[data-download-component]')?.dataset.downloadComponent ?? null,
    }))()`);
    check('resume: the decision runs after the resumed download', /refund: \w+ \(\d\.\d\d\)/.test(resumeFinal.out ?? ''), resumeFinal.out);
    const afterResume = await serverStats(session);
    const downloadingResume = resumeSamples.filter((sample) => sample.component === 'downloading' && sample.loaded !== null);
    const resumedFromStored = downloadingResume.filter((sample) => sample.loaded >= files.smallBytes && sample.loaded < total);
    check('resume: the progress shows the stored bytes, not a download from zero', resumedFromStored.length > 0, { smallBytes: files.smallBytes, samples: downloadingResume.slice(0, 4) });
    const firstResumeLoaded = resumedFromStored.length ? resumedFromStored[0].loaded : null;
    check('resume: the resumed download completes the model', resumeFinal.progress?.bytes?.loaded === total && resumeFinal.progress?.fraction === 1, resumeFinal.progress?.bytes);
    const requestsAfterReload = resumePage.requests.slice(requestsBeforeReload);
    const smallUrls = files.small.map((/** @type {any} */ file) => file.url);
    const smallRefetched = requestsAfterReload.filter((/** @type {string} */ url) => smallUrls.some((small) => url.endsWith(small)));
    check('resume: the stored files are not downloaded again', smallRefetched.length === 0, smallRefetched);
    check('resume: the large file is requested again (only what was missing)', requestsAfterReload.some((/** @type {string} */ url) => url.endsWith(files.weights.url)), requestsAfterReload.filter((/** @type {string} */ url) => url.includes('/models/')).slice(0, 6));
    const resumedBytes = afterResume.stats.modelBytesSent - resumeClickedAt;
    check('resume: the server does not resend what was already stored', resumedBytes > 0 && resumedBytes <= total - files.smallBytes + 512 * 1024, { resumedBytes, remaining: total - files.smallBytes, ...result.resume.beforeReload });
    if (files.weightsParts > 1) {
      check('resume: the download resumes after the stored parts', resumedBytes < total - files.smallBytes - 1024 * 1024, { resumedBytes, remaining: total - files.smallBytes, parts: files.weightsParts });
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
    })()`, { what: 'the "unavailable" state (WebGPU hidden)' });
    check('R-06: the "unavailable" state has its component', unavailable.component === 'unavailable', unavailable.component);
    check('R-06: the "unavailable" state has its animation', Boolean(unavailable.animation) && unavailable.animation !== 'none', unavailable.animation);
    check('R-06: the reason (no WebGPU) and what to do show up', /WebGPU/.test(unavailable.reason) && unavailable.steps.length >= 1, unavailable);
    check('R-06: without WebGPU there is no download button', unavailable.buttons === 0, unavailable.buttons);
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
    })()`, { what: 'the page over HTTPS' });
    check('HTTPS: the page can decide over the network', ['downloadable', 'available'].includes(lanInitial.state), { state: lanInitial.state, logs: lanPage.logs.slice(-8), exceptions: lanPage.exceptions });
    check('HTTPS: the page is a secure context', lanInitial.secure === true, lanInitial.secure);
    check('HTTPS: the page shows the QR code', lanInitial.qr > 0, `${lanInitial.qr} px`);
    check('HTTPS: no CSP violation', lanPage.logs.filter((line) => /Content Security Policy/i.test(line)).length === 0, lanPage.logs.filter((line) => /Content Security Policy/i.test(line)));
    result.page.lan = lanInitial;
    await screenshot(lanPage, 'https-na-rede', { full: true });
    await lanPage.close();

    // 13. The page as the iPhone on the network sees it: HTTPS over the LAN with the iPhone's CSS
    //     viewport (390×844, DPR 3), touch and Safari user agent; the layout, the touch targets, the
    //     QR, a touch download and decision, the English preset, and the landscape rotation. The
    //     screenshots are the record of the run for the test on the real phone.
    if (iphone) {
      const iphoneContext = await freshContext(cdp);
      contexts.push(iphoneContext);
      const iphonePage = await openPage(cdp, session.urls.lan, 'iphone', { browserContextId: iphoneContext, iphone: true });
      const ready = await iphonePage.waitFor(READY_EXPRESSION, { what: 'the page on the iPhone (network HTTPS)' });
      check('iPhone: secure context on the network HTTPS', ready.secure === true, ready.secure);
      check('iPhone: WebGPU present in the page', ready.webgpu === 'object', ready.webgpu);
      check('iPhone: the QR code loaded', ready.qr > 0, `${ready.qr} px`);
      check('iPhone: the initial state is "downloadable"', ready.state === 'downloadable', ready.state);
      const viewport = await iphonePage.evaluate(`(() => ({
        width: innerWidth, height: innerHeight, dpr: devicePixelRatio,
        ua: navigator.userAgent, touch: navigator.maxTouchPoints ?? 0,
        meta: document.querySelector('meta[name="viewport"]')?.content ?? null,
        scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth,
        title: document.title, lang: document.documentElement.lang || null,
      }))()`);
      check('iPhone: viewport of 390×844 with DPR 3', viewport.width === 390 && viewport.height === 844 && viewport.dpr === 3, viewport);
      check('iPhone: the page declares English (lang="en")', viewport.lang === 'en', viewport.lang);
      check('iPhone: meta viewport with width=device-width', /width=device-width/.test(viewport.meta ?? ''), viewport.meta);
      check('iPhone: iPhone Safari user agent', /iPhone/.test(viewport.ua) && /Safari/.test(viewport.ua), viewport.ua);
      check('iPhone: emulated touch (maxTouchPoints > 0)', Number(viewport.touch) > 0, viewport.touch);
      check('iPhone: no horizontal scrolling', viewport.scrollWidth <= viewport.clientWidth + 1, { scrollWidth: viewport.scrollWidth, clientWidth: viewport.clientWidth });
      const layout = await iphonePage.evaluate(`(() => {
        const rect = (selector) => { const el = document.querySelector(selector); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height), visible: r.width > 0 && r.height > 0 }; };
        const buttons = [...document.querySelectorAll('button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).map((b) => { const r = b.getBoundingClientRect(); return { text: b.textContent.trim().slice(0, 40), width: Math.round(r.width), height: Math.round(r.height) }; });
        const headings = [...document.querySelectorAll('h1, h2')].map((h) => ({ text: h.textContent.trim().slice(0, 60), size: parseFloat(getComputedStyle(h).fontSize) }));
        return {
          qr: rect('#qr-img'), lan: rect('#lan-url'), primary: rect('#download'), main: rect('main'),
          buttons, headings,
          fontSize: parseFloat(getComputedStyle(document.body).fontSize),
          overflow: [...document.querySelectorAll('main *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1); }).slice(0, 6).map((el) => el.tagName + '.' + String(el.className).slice(0, 40)),
        };
      })()`);
      check('iPhone: the QR code is large enough to read on screen', layout.qr !== null && layout.qr.width >= 120 && layout.qr.height >= 120, layout.qr);
      check('iPhone: the network address shows in the page', layout.lan !== null && layout.lan.visible === true, layout.lan);
      check('iPhone: the primary button has a touch target ≥ 44 px', layout.primary !== null && layout.primary.height >= 44 && layout.primary.width >= 44, layout.primary);
      check('iPhone: the primary button is above the fold', layout.primary !== null && layout.primary.y + layout.primary.height <= 844, layout.primary);
      check('iPhone: every visible button has a touch target ≥ 44×44 px', layout.buttons.length > 0 && layout.buttons.every((button) => button.width >= 44 && button.height >= 44), layout.buttons);
      check('iPhone: the centered content does not overflow the screen', layout.main !== null && layout.main.x >= 0 && layout.main.width <= 390, layout.main);
      check('iPhone: no element outside the viewport', layout.overflow.length === 0, layout.overflow);
      check('iPhone: the base text is at least 14 px', layout.fontSize >= 14, layout.fontSize);
      result.iphone = { viewport, layout };
      await screenshot(iphonePage, 'iphone-inicial');
      // The model picker on the phone: a bottom sheet inside the screen, with rows of 44 px or more.
      await tap(iphonePage, '#change-model');
      const phoneSheet = await untilPicker(iphonePage, (view) => view.open && view.settled && view.rows.length === (session.model.models ?? []).length, 'the model picker on the iPhone');
      check('iPhone: the model picker opens as a sheet inside the screen', phoneSheet.sheet !== null && phoneSheet.sheet.x >= 0 && phoneSheet.sheet.x + phoneSheet.sheet.width <= 390 && phoneSheet.sheet.y + phoneSheet.sheet.height <= 845, phoneSheet.sheet);
      check('iPhone: every model row is a touch target ≥ 44 px inside the width', phoneSheet.rows.every((/** @type {any} */ row) => row.height >= 44 && row.width <= 390), phoneSheet.rows.map((/** @type {any} */ row) => ({ id: row.id, width: row.width, height: row.height })));
      await screenshot(iphonePage, 'iphone-seletor-de-modelo');
      await tap(iphonePage, '.sheet-done');
      await untilPicker(iphonePage, (view) => !view.open, 'the picker closed on the iPhone');
      result.iphone.picker = { sheet: phoneSheet.sheet, rows: phoneSheet.rows.map((/** @type {any} */ row) => ({ id: row.id, height: row.height })) };
      await tap(iphonePage, '#download');
      await sleep(800);
      // A browser that did not take the synthetic touch as activation: the keyboard does it, as in the
      // main flow, so the download still happens and the rest of the iPhone run is covered.
      const afterTap = await iphonePage.evaluate(SAMPLE_EXPRESSION).catch(() => null);
      if (afterTap?.phase === 'downloadable') {
        await iphonePage.evaluate(`document.querySelector('#download')?.focus()`);
        await pressEnter(iphonePage);
      }
      let iphoneDownloading = false;
      /** @type {any} */
      let iphoneLast = null;
      const iphoneStarted = Date.now();
      while (Date.now() - iphoneStarted < Math.min(timeoutMs, 180_000)) {
        iphoneLast = await iphonePage.evaluate(SAMPLE_EXPRESSION).catch(() => null);
        if (!iphoneDownloading && iphoneLast?.component === 'downloading' && iphoneLast.loaded > 0 && iphoneLast.loaded < iphoneLast.total) {
          iphoneDownloading = true;
          await screenshot(iphonePage, 'iphone-download-em-curso');
        }
        if (iphoneLast?.phase === 'decided' || iphoneLast?.phase === 'error') break;
        await sleep(150);
      }
      check('iPhone: the tap starts the download, seen in flight', iphoneDownloading, iphoneLast);
      check('iPhone: the decision runs on the emulated iPhone', iphoneLast?.phase === 'decided', iphoneLast?.phase);
      check('iPhone: the decision output shows on screen', /refund: \w+ \(\d\.\d\d\)/.test(iphoneLast?.out ?? ''), iphoneLast?.out);
      const iphoneFinal = await iphonePage.evaluate(`(() => ({ progress: globalThis.__playground?.progress ?? null, out: (document.querySelector('#out')?.textContent ?? '').trim(), secure: isSecureContext, scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, elapsedMs: globalThis.__playground?.state?.elapsedMs ?? null }))()`);
      check('iPhone: the progress reaches 1 (model stored)', iphoneFinal.progress?.fraction === 1, iphoneFinal.progress?.fraction);
      check('iPhone: the page stays free of horizontal scrolling after the decision', iphoneFinal.scrollWidth <= iphoneFinal.clientWidth + 1, iphoneFinal);
      result.iphone.decision = { elapsedMs: iphoneFinal.elapsedMs, out: iphoneFinal.out, progress: iphoneFinal.progress };
      await iphonePage.evaluate(`document.querySelector('#out')?.scrollIntoView({ block: 'center' })`);
      await sleep(250);
      await screenshot(iphonePage, 'iphone-decisao');
      await setField(iphonePage, '#preset', 'support');
      const iphonePlayground = await untilPlayground(iphonePage, (snapshot) => snapshot.presetId === 'support' && snapshot.valid === true, 'the English example on the iPhone');
      check('iPhone: the English example fills the editor on the iPhone', iphonePlayground.languages.includes('en') && iphonePlayground.cards.length === 3, { languages: iphonePlayground.languages, cards: iphonePlayground.cards.length });
      await iphonePage.evaluate(`document.querySelector('.editor-toolbar')?.scrollIntoView({ block: 'start' })`);
      await sleep(250);
      await screenshot(iphonePage, 'iphone-playground');
      const iphoneBar = await iphonePage.waitFor(`(() => { const b = document.querySelector('#nav-decide'); if (!b) return null; const r = b.getBoundingClientRect(); const pill = document.querySelector('#model-pill .pill-label'); const title = document.querySelector('.nav-title'); return { right: Math.round(r.right), width: innerWidth, height: Math.round(r.height), pillCut: pill ? pill.scrollWidth > pill.clientWidth + 1 : null, titleShown: title ? getComputedStyle(title).display !== 'none' : null, titleCut: title ? title.scrollWidth > title.clientWidth + 1 : null }; })()`, { what: 'the Decide of the top bar on the iPhone', timeout: 15000 }).catch(() => null);
      check('iPhone: with the editor in view, the top bar offers Decide (≥ 44 px, on screen, no label cut)', iphoneBar !== null && iphoneBar.right <= iphoneBar.width && iphoneBar.height >= 44 && iphoneBar.pillCut === false && (iphoneBar.titleShown === false || iphoneBar.titleCut === false), iphoneBar);
      await iphonePage.send('Emulation.setDeviceMetricsOverride', IPHONE_LANDSCAPE);
      await sleep(350);
      const landscape = await iphonePage.evaluate(`(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio, scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, qr: (() => { const r = document.querySelector('#qr-img')?.getBoundingClientRect(); return r ? { width: Math.round(r.width), height: Math.round(r.height) } : null; })() }))()`);
      check('landscape iPhone: viewport of 844×390 with DPR 3', landscape.width === 844 && landscape.height === 390 && landscape.dpr === 3, landscape);
      check('landscape iPhone: no horizontal scrolling', landscape.scrollWidth <= landscape.clientWidth + 1, landscape);
      check('landscape iPhone: the QR code stays on screen', landscape.qr !== null && landscape.qr.width > 0, landscape.qr);
      await screenshot(iphonePage, 'iphone-deitado');
      await iphonePage.send('Emulation.setDeviceMetricsOverride', IPHONE_VIEWPORT);
      result.iphone.landscape = landscape;
      await iphonePage.close();
      await disposeContext(cdp, iphoneContext);
    }

    result.status = checks.kind;
    result.finishedAt = new Date().toISOString();
    console.log(`result: ${checks.checks.length} checks, ${checks.checks.filter((c) => !c.ok).length} failure(s)`);
  } catch (error) {
    result.status = 'failed';
    result.error = String(/** @type {Error} */ (error)?.message ?? error);
    result.finishedAt = new Date().toISOString();
    console.error(`Error: ${result.error}`);
    if (server) console.error(`server (stderr): ${server.stderr().slice(-2000)}`);
    if (error instanceof CheckFailure) console.error(`failed check: ${error.check}`);
  } finally {
    result.checks = checks.checks;
    result.captures = captures;
    if (resultName) {
      writeFileSync(join(RESULTS, resultName.endsWith('.json') ? resultName : `${resultName}.json`), `${JSON.stringify(result, null, 1)}\n`);
      console.log(`result saved: ${join(RESULTS, resultName.endsWith('.json') ? resultName : `${resultName}.json`)}`);
    }
    cdp?.close();
    browser?.kill();
    server?.child.kill();
    await sleep(300);
    // On Windows, Chrome's child processes can keep the profile's files locked for a few seconds after
    // the browser is gone (EBUSY): a temporary folder left behind is not a failure of the test.
    try {
      rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
    } catch (error) {
      console.warn(`warning: the temporary folder stays in ${temp} (${/** @type {any} */ (error)?.code ?? error})`);
    }
  }
  if (result.status !== 'ok') process.exit(1);
  console.log(`OK: local demo (${modelKind}) — download states, animations, accessibility, resume and the playground (R-07) green`);
}

// The synthetic model comes from the cache of R-01: run the generator when it is missing (the CI does
// it in its own step; this keeps a fresh checkout honest).
if (modelKind === 'synthetic') {
  const { synthetic } = await import(pathToFileURL(join(ROOT, 'scripts', 'synthetic-model.mjs')).href);
  const model = synthetic();
  if (model.reason) {
    fail(`the synthetic test Laya is not in the cache (${model.reason})`, 'run python3 tools/synthetic/generate.py (R-01)');
  }
}
await main();
