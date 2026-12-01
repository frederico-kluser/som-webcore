#!/usr/bin/env node
// End-to-end test of the local demo (R-05, and the base of R-06/R-07): starts `npm run playground`
// with the synthetic Laya of R-01 (or, with --model real, the product model of the cache), opens the
// page in headless Chrome through the DevTools protocol, downloads the model from the local server,
// makes one decision and checks the evidence — the QR code, the HTTPS address, the model requests all
// same-origin, the engine in the library's worker, and no CSP violation.
//
//   node examples/playground/test/local.mjs [--model synthetic|real] [--browser canary|stable|<path>]
//        [--flags "<chrome flags>"] [--timeout 900] [--result <bench/results name>]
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
const fail = (/** @type {string} */ what, /** @type {string} */ how) => {
  console.error(`Erro: ${what} — Solução: ${how}`);
  process.exit(1);
};
if (!['synthetic', 'real'].includes(modelKind)) fail(`--model inválido: ${modelKind}`, 'use --model synthetic ou --model real');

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

/**
 * Starts the demo server with a temporary CA and its own session file, and waits until it is listening.
 * @param {string} temp
 */
async function startServer(temp) {
  const sessionFile = join(temp, 'session.json');
  const child = spawn(process.execPath, [join(EXAMPLE, 'scripts', 'serve.mjs'), '--port', '0', '--ca-port', '0', '--session-file', sessionFile, ...(modelKind === 'synthetic' ? ['--synthetic'] : [])], {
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
 * One page in the browser through CDP, with the requests of its workers.
 * @param {any} cdp
 * @param {string} url
 * @param {string} label
 */
async function openPage(cdp, url, label) {
  /** @type {string[]} */
  const logs = [];
  /** @type {string[]} */
  const exceptions = [];
  /** @type {string[]} */
  const requests = [];
  /** @type {Set<string>} */
  const workers = new Set();
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' }).then((r) => r.result);
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true }).then((r) => r.result);
  // Every session (the page and the workers it starts) is watched: requests, exceptions, console.
  const watch = async (/** @type {string} */ id) => {
    await cdp.send('Runtime.enable', {}, id);
    await cdp.send('Log.enable', {}, id);
    await cdp.send('Network.enable', {}, id);
    await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, id);
  };
  cdp.on(async (message) => {
    if (message.method === 'Target.attachedToTarget') {
      const attached = message.params.sessionId;
      const { type, title, url } = message.params.targetInfo;
      workers.add(`${type} ${title} ${url}`);
      await watch(attached);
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
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Page.navigate', { url }, sessionId);
  return {
    label,
    url,
    logs,
    exceptions,
    requests,
    workers,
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
    async waitFor(expression, { timeout = timeoutMs, interval = 250, what = expression } = {}) {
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
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    checks: checks.checks,
    status: 'failed',
  };
  let server = null;
  let browser = null;
  let cdp = null;
  try {
    server = await startServer(temp);
    const session = server.session;
    result.server = {
      startedAt: session.startedAt,
      startupMs: server.startupMs,
      urls: session.urls,
      ports: session.ports,
      model: {
        models: session.model.models,
        bytes: session.model.bytes,
        source: session.model.source,
        verified: session.model.verified,
      },
      ca: session.ca,
    };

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
    const lanBase = session.urls.lan;
    const httpsSession = await httpsJson(`${lanBase}api/session`);
    check('HTTPS: /api/session responde', httpsSession.status === 200 && httpsSession.body.kind === 'playground-session', httpsSession.status);
    const httpsPage = await httpsText(lanBase);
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

    const page = await openPage(cdp, session.urls.localhost, 'localhost');
    const pageStarted = Date.now();
    const initial = await page.waitFor(`(() => {
      const state = document.querySelector('main')?.dataset.state;
      const qr = document.querySelector('#qr-img')?.naturalWidth ?? 0;
      const lan = document.querySelector('#lan-url')?.href;
      const status = document.querySelector('#status')?.textContent;
      if (!state || !['downloadable', 'available', 'unavailable', 'error'].includes(state) || !qr || !lan || !status) return null;
      return { state, status, secure: isSecureContext, webgpu: typeof navigator.gpu, qr, lan };
    })()`, { what: 'a página pronta (estado, QR code e endereço)' });
    check('página: contexto seguro em localhost', initial.secure === true, initial.secure);
    check('página: WebGPU presente', initial.webgpu === 'object', initial.webgpu);
    check('página: o QR code carregou na página', initial.qr > 0, `${initial.qr} px`);
    check('página: o endereço da rede é o do servidor', initial.lan === session.urls.lan, initial.lan);
    check('página: o estado é um dos de availability()', ['downloadable', 'available'].includes(initial.state), initial.state);
    result.page = { initial, pageMs: Date.now() - pageStarted };

    // 6. The model downloads on a click (the gesture Chrome requires) and one decision happens.
    const clicked = await page.evaluate(`(() => {
      const button = document.querySelector('#download');
      if (!button || button.disabled) return document.querySelector('#decide') ? 'decide' : null;
      button.click();
      return 'download';
    })()`, true);
    check('página: o botão do download existe', clicked !== null, clicked);
    const decisionStarted = Date.now();
    const decided = await page.waitFor(`(() => {
      const state = __playground?.state;
      if (state?.phase === 'decided') return { state: state.phase, out: document.querySelector('#out')?.textContent, elapsedMs: state.elapsedMs, downloadMs: state.downloadMs ?? null };
      if (state?.phase === 'error') return { state: state.phase, out: state.text };
      return null;
    })()`, { timeout: timeoutMs, interval: 500, what: 'a decisão' });
    check('decisão: o modelo rodou no aparelho', decided.state === 'decided', decided);
    check('decisão: a saída tem os rótulos e a confiança', /refund: \w+ \(\d\.\d\d\)/.test(decided.out ?? ''), decided.out);
    result.page.decision = { ...decided, wallMs: Date.now() - decisionStarted };
    // The device this ran on, for the report: the adapter, the memory Chrome reports and the cores.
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

    // 7. Nothing left the machine: every request of the page and of its worker is same-origin; the
    //    server served the model from the cache (the byte counter of /api/session).
    const localOrigin = new URL(session.urls.localhost).origin;
    const external = page.requests.filter((/** @type {string} */ url) => /^https?:/.test(url) && new URL(url).origin !== localOrigin);
    const origins = new Set(page.requests.filter((/** @type {string} */ url) => /^https?:/.test(url)).map((/** @type {string} */ url) => new URL(url).origin));
    check('rede: todas as requisições são do próprio servidor', external.length === 0, [...origins]);
    check('rede: nenhuma requisição ao Hugging Face', !page.requests.some((/** @type {string} */ url) => /^https?:\/\/([^/]*\.)?(huggingface\.co|hf\.co)\//i.test(url)), page.requests.filter((/** @type {string} */ url) => /^https?:\/\/([^/]*\.)?(huggingface\.co|hf\.co)\//i.test(url)));
    const after = await (await fetch(`${session.urls.localhost}api/session`)).json();
    check('modelo: servido do cache local, sem rede', after.stats.modelBytes >= session.model.bytes * 0.9, { requests: after.stats.modelRequests, bytes: after.stats.modelBytes, expected: session.model.bytes });
    result.stats = after.stats;
    result.network = { requests: page.requests.length, origins: [...origins] };

    // 8. The engine runs in the library's worker and the page starts under the strict CSP.
    const workerList = [...page.workers];
    check('motor: roda no worker da biblioteca', workerList.some((w) => w.includes('som-decisions')), workerList);
    const cspViolations = page.logs.filter((line) => /Content Security Policy/i.test(line));
    check('CSP: nenhuma violação na página', cspViolations.length === 0, cspViolations);
    check('página: nenhuma exceção', page.exceptions.length === 0, page.exceptions);
    result.page.workers = workerList;
    await page.close();

    // 9. The same page over the network address (HTTPS, the way the phone opens it): a secure context
    //    before the certificate is trusted, with the same page and the same API.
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
  console.log(`OK: demo local (${modelKind}) — servidor, QR, modelo do cache, decisão no worker e HTTPS`);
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
