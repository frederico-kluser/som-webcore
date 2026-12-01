#!/usr/bin/env node
// The quick start under the bundlers (A-08): examples/vanilla built by Vite and by webpack, and
// examples/react built by Next, each opened in a desktop Chromium with a profile of its own:
//   - the page decides: a click with user activation downloads the model and runs one decision;
//   - the engine runs in the library's worker (a worker target named som-decisions);
//   - the JavaScript stays within the bundle budget (examples/bundle-budget.json), gzip;
//   - the vanilla builds (Vite, webpack) run under the strict CSP of docs/guides/security.md, with no
//     violation reported by the page or by its workers (A-09). Next inlines its bootstrap script, so
//     its page goes without: a Next application follows Next's own guide (nonces).
// The examples use only the Decisions API, so the library fetches its default catalog (the demo
// site). The test answers those requests itself, from the site examples/decision-demo/build.mjs builds
// with the synthetic Laya of R-01 (1.9 MB; the product model's 644 MB never reach a PR's CI): nothing
// leaves the machine, and the examples are not changed for the test.
// No dependencies beyond the examples' own (Node >= 22: fetch, WebSocket).
//
//   node examples/test-bundlers.mjs [--browser canary|stable|<path>] [--flags "<chromium flags>"]
//        [--only vite,webpack,next] [--skip-install] [--timeout 600] [--result <bench/results name>]
//        [--csp-policy "<policy>"]   (replaces the strict policy: a negative control must fail)

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const argv = process.argv.slice(2);
const opt = (/** @type {string} */ name, /** @type {string} */ fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback;
};
const fail = (/** @type {string} */ what, /** @type {string} */ how) => {
  console.error(`Erro: ${what} — Solução: ${how}`);
  process.exit(1);
};
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const timeoutMs = Number(opt('timeout', '600')) * 1000;
const only = opt('only', 'vite,webpack,next').split(',');
const SITE_BASE = 'https://frederico-kluser.github.io/som-webcore/';
const budget = JSON.parse(readFileSync(join(HERE, 'bundle-budget.json'), 'utf8'));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1' };
const run = (/** @type {string} */ cwd, /** @type {string[]} */ args) => execFileSync(npm, args, { cwd, stdio: 'inherit', env, shell: process.platform === 'win32' });

// 1. The demo site: the default catalog and the model files the library will ask for (the synthetic Laya).
const { synthetic } = await import(pathToFileURL(join(ROOT, 'scripts', 'synthetic-model.mjs')).href);
const model = synthetic();
if (model.reason) fail(model.reason, 'python3 tools/synthetic/generate.py (o modelo de teste da CI, R-01)');
const temp = mkdtempSync(join(tmpdir(), 'som-bundlers-'));
const site = join(temp, 'site');
execFileSync(process.execPath, [join(HERE, 'decision-demo', 'build.mjs'), '--out', site, '--synthetic', model.dir], { stdio: 'inherit' });

// 2. The builds.
const BUILDS = {
  vite: { dir: join(HERE, 'vanilla'), script: 'build:vite', out: join(HERE, 'vanilla', 'dist', 'vite'), csp: true },
  webpack: { dir: join(HERE, 'vanilla'), script: 'build:webpack', out: join(HERE, 'vanilla', 'dist', 'webpack'), csp: true },
  next: { dir: join(HERE, 'react'), script: 'build', out: join(HERE, 'react', 'dist'), csp: false },
};
for (const dir of new Set(only.map((b) => BUILDS[/** @type {keyof typeof BUILDS} */ (b)].dir))) {
  if (!argv.includes('--skip-install')) run(dir, ['ci', '--no-audit', '--no-fund']);
}
for (const b of only) run(BUILDS[/** @type {keyof typeof BUILDS} */ (b)].dir, ['run', BUILDS[/** @type {keyof typeof BUILDS} */ (b)].script]);

/** Every .js file under a folder, with its gzip size. @param {string} dir */
function jsFiles(dir) {
  /** @type {{ path: string, gzip: number }[]} */
  const files = [];
  const walk = (/** @type {string} */ d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.js')) files.push({ path: p, gzip: gzipSync(readFileSync(p)).length });
    }
  };
  walk(dir);
  return files;
}

// The strict policy of docs/guides/security.md: the page's own scripts, styles and worker; the
// models from the catalog's origin; no eval, no WebAssembly, nothing inline.
export const STRICT_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "worker-src 'self'",
  "connect-src 'self' https://frederico-kluser.github.io",
  "img-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');
const policy = opt('csp-policy', STRICT_CSP);

// 3. A static server for one build (with the strict CSP on every response, when asked).
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.txt': 'text/plain' };
/** @param {string} root @returns {Promise<{ url: string, close: () => void }>} */
function serve(root, csp = false) {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    let file = normalize(join(root, path));
    if (!file.startsWith(root + sep) && file !== root) return void res.writeHead(403).end();
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': TYPES[/** @type {keyof typeof TYPES} */ (extname(file))] ?? 'application/octet-stream', 'Cache-Control': 'no-store', ...(csp ? { 'Content-Security-Policy': policy } : {}) });
    res.end(readFileSync(file));
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/`, close: () => server.close() })));
}

// 4. The browser.
const BROWSERS = {
  canary: join(process.env.LOCALAPPDATA ?? '', 'Google', 'Chrome SxS', 'Application', 'chrome.exe'),
  stable: process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/google-chrome',
};
const browserOpt = opt('browser', process.platform === 'win32' ? 'canary' : 'stable');
const exe = BROWSERS[/** @type {keyof typeof BROWSERS} */ (browserOpt)] ?? browserOpt;
if (!existsSync(exe)) fail(`navegador não encontrado: ${exe}`, 'passe --browser canary|stable|<caminho>');
const extraFlags = opt('flags', '').split(' ').filter(Boolean);

/** One CDP connection to the browser, with sessions (flatten). */
async function connect(/** @type {string} */ wsUrl) {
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
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)?.(m);
      pending.delete(m.id);
    } else listeners.forEach((fn) => fn(m));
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

/** The default catalog and its files, answered from the built site (with byte ranges). */
function siteResponse(/** @type {string} */ url, /** @type {Record<string, string>} */ headers) {
  const path = normalize(join(site, decodeURIComponent(new URL(url).pathname.slice('/som-webcore/'.length))));
  if (!path.startsWith(site) || !existsSync(path) || statSync(path).isDirectory()) return { responseCode: 404, body: '' };
  const data = readFileSync(path);
  const range = Object.entries(headers).find(([k]) => k.toLowerCase() === 'range')?.[1];
  const type = path.endsWith('.json') ? 'application/json' : 'application/octet-stream';
  const cors = [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Content-Type', value: type }];
  const m = range && /bytes=(\d+)-(\d*)/.exec(range);
  if (m) {
    const start = Number(m[1]);
    const end = m[2] ? Math.min(Number(m[2]), data.length - 1) : data.length - 1;
    return { responseCode: 206, responseHeaders: [...cors, { name: 'Content-Range', value: `bytes ${start}-${end}/${data.length}` }, { name: 'Content-Length', value: String(end - start + 1) }], body: data.subarray(start, end + 1).toString('base64') };
  }
  return { responseCode: 200, responseHeaders: [...cors, { name: 'Content-Length', value: String(data.length) }], body: data.toString('base64') };
}

/** @param {string} name @param {string} root */
async function check(name, root, csp = false) {
  const { url, close } = await serve(root, csp);
  const profile = mkdtempSync(join(tmpdir(), `som-bundler-${name}-`));
  const port = 9600 + Math.floor(Math.random() * 300);
  const child = spawn(exe, [`--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, '--no-first-run', '--no-default-browser-check', ...extraFlags, 'about:blank'], { stdio: 'ignore' });
  /** @type {any} */
  const result = { bundler: name, ok: false };
  /** @type {string[]} */
  const errors = [];
  /** @type {string[]} */
  const violations = [];
  try {
    /** @type {any} */
    let version = null;
    for (let i = 0; i < 100 && !version; i += 1) {
      try {
        version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
      } catch {
        await sleep(200);
      }
    }
    if (!version) throw new Error('the browser did not open its DevTools port');
    result.browser = version.Browser;
    const cdp = await connect(version.webSocketDebuggerUrl);
    /** @type {Set<string>} */
    const workers = new Set();
    // Every target the page starts (its workers too) is paused at start, gets the catalog
    // interception, and runs.
    const intercept = async (/** @type {string} */ sessionId) => {
      await cdp.send('Fetch.enable', { patterns: [{ urlPattern: `${SITE_BASE}*` }] }, sessionId);
      await cdp.send('Runtime.enable', {}, sessionId);
      await cdp.send('Log.enable', {}, sessionId);
      await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId);
    };
    cdp.on(async (m) => {
      if (m.method === 'Target.attachedToTarget') {
        const { sessionId, targetInfo } = m.params;
        if (targetInfo.type === 'worker') workers.add(`${targetInfo.title || ''} ${targetInfo.url}`);
        await intercept(sessionId);
        await cdp.send('Runtime.runIfWaitingForDebugger', {}, sessionId);
      } else if (m.method === 'Fetch.requestPaused') {
        const { requestId, request } = m.params;
        await cdp.send('Fetch.fulfillRequest', { requestId, ...siteResponse(request.url, request.headers) }, m.sessionId);
      } else if (m.method === 'Log.entryAdded' && /Content Security Policy/i.test(m.params.entry?.text ?? '')) {
        violations.push(m.params.entry.text);
      } else if (m.method === 'Runtime.exceptionThrown') {
        errors.push(m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text);
      }
    });
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' }).then((r) => r.result);
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true }).then((r) => r.result);
    await intercept(sessionId);
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Page.navigate', { url }, sessionId);
    const evaluate = async (/** @type {string} */ expression, userGesture = false) => (await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture }, sessionId)).result?.result?.value;
    const stateOf = () => evaluate(`(document.querySelector('[data-state]')?.dataset.state ?? '') + '|' + (document.querySelector('#out')?.textContent ?? '')`);
    const until = async (/** @type {(s: string) => boolean} */ done) => {
      const t0 = Date.now();
      let s = '';
      while (Date.now() - t0 < timeoutMs) {
        s = String((await stateOf().catch(() => '')) ?? '');
        if (done(s)) return s;
        await sleep(250);
      }
      throw new Error(`timed out at "${s}"`);
    };
    const ready = await until((s) => /^(ready|unavailable|error)\|/.test(s));
    result.availability = ready;
    if (!ready.startsWith('ready|')) throw new Error(`the page is not ready: ${ready}`);
    await evaluate(`document.querySelector('#decide').click()`, true);
    const t0 = Date.now();
    const decided = await until((s) => /^(decided|error)\|/.test(s));
    result.decision = decided;
    result.decisionMs = Date.now() - t0;
    if (!decided.startsWith('decided|')) throw new Error(`no decision: ${decided}`);
    result.workers = [...workers];
    if (![...workers].some((w) => w.includes('som-decisions'))) throw new Error(`the engine did not run in the library's worker (workers: ${result.workers.join(', ') || 'none'})`);
    result.errors = errors;
    result.csp = csp ? { policy, violations } : null;
    if (violations.length) throw new Error(`CSP violations: ${violations.join(' | ')}`);
    const js = jsFiles(root);
    result.js = { files: js.length, gzipBytes: js.reduce((n, f) => n + f.gzip, 0) };
    const max = budget[name]?.gzipBytes;
    if (max && result.js.gzipBytes > max) throw new Error(`the JavaScript is ${result.js.gzipBytes} B gzip, above the budget of ${max} B (examples/bundle-budget.json)`);
    result.ok = true;
    cdp.close();
  } catch (error) {
    result.error = String(/** @type {Error} */ (error)?.message ?? error);
    result.csp = csp ? { policy, violations } : null;
  } finally {
    child.kill();
    close();
    await sleep(500);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  return result;
}

const startedAt = new Date().toISOString();
const results = [];
for (const b of only) {
  const r = await check(b, BUILDS[/** @type {keyof typeof BUILDS} */ (b)].out, BUILDS[/** @type {keyof typeof BUILDS} */ (b)].csp);
  console.log(JSON.stringify(r));
  results.push(r);
}
rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
const resultName = opt('result', '');
if (resultName) {
  const file = join(HERE, '..', 'bench', 'results', `${resultName}.json`);
  writeFileSync(file, `${JSON.stringify({ kind: 'bundlers-run', schemaVersion: 1, startedAt, finishedAt: new Date().toISOString(), flags: extraFlags, budget, results }, null, 1)}\n`);
  console.log(`result: ${file}`);
}
const failed = results.filter((r) => !r.ok);
if (failed.length) fail(`${failed.map((r) => r.bundler).join(', ')} não passou: ${failed.map((r) => r.error).join(' | ')}`, 'veja a linha JSON de cada um acima');
console.log(`OK: ${results.map((r) => `${r.bundler} (${r.js.gzipBytes} B gzip, decisão em ${r.decisionMs} ms)`).join(' · ')}`);
