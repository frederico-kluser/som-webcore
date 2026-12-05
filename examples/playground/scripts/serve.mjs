#!/usr/bin/env node
// The local demo of the project (R-05): `npm run playground`, from the repository root.
//
// One command starts everything and prints what to open:
//   - the page on http://localhost:<port> — a secure context on this computer (WebGPU and the
//     Decisions API work; no certificate needed);
//   - the same page on https://<LAN IP>:<port> — for the phone on the network, with a local CA and a
//     server certificate generated once, outside the repository (~/.som-webcore/ca), never committed;
//   - the QR code of the HTTPS address, in the terminal and in the page;
//   - http://<LAN IP>:<ca port>/ca.crt — the one file a phone has to install and trust first.
//
// The models come from the local model cache: the runtime catalog of scripts/runtime-catalog.mjs
// (layout "cache") is built and served under /models/, and every file is checked by SHA-256 at
// startup (model.mjs; an unchanged file's digest comes from the verification cache in the cache's
// derived/ folder). A model whose files are not in the cache is skipped with the command that fetches
// it; the page lists the models served and the user picks one (?model=<id>). With the cache full
// nothing goes to the network (least of all to the Hugging Face), and the browser checks the same
// hashes again, file by file and block by block.
//
// Options: --port, --ca-port, --lan-ip, --no-https, --synthetic (or --model synthetic),
// --synthetic-variants, --rehash, --model-seconds, --session-file, --help. --model-seconds spreads
// the default model over about N seconds, so the R-06 animations can be seen (and tested) on a fast
// machine: the CI's synthetic model otherwise arrives before the first frame.
// README: examples/playground/README.md · CSP: docs/guides/security.md.

import { createReadStream, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { networkInterfaces, tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { createServer as createViteServer } from 'vite';

import { caDirectory, displayPath, ensureCertificates } from './certificates.mjs';
import { prepareModel } from './model.mjs';
import { qrSvg, qrTerminal } from './qr.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const EXAMPLE = resolve(HERE, '..');
const ROOT = resolve(EXAMPLE, '..', '..');
const RESULTS = join(ROOT, 'bench', 'results');
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;

// The page of the demo runs under this policy: nothing inline but the styles Vite injects in dev (a
// production build has its CSS in files); no eval, no WebAssembly. docs/guides/security.md.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "worker-src 'self'",
  "connect-src 'self'",
  "img-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const TYPES = {
  '.json': 'application/json; charset=utf-8',
  '.safetensors': 'application/octet-stream',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.crt': 'application/x-x509-ca-cert',
};

// Vite injects imports of its client module into every file it transforms — the page's CSS and the
// library's worker among them. Its client opens an HMR WebSocket, which the strict CSP forbids and
// this demo does not need (the page reloads through /api/reload, SSE). So /@vite/client is served
// from here instead: the same exported helpers Vite generates calls to, and no connection at all.
const VITE_CLIENT = `
const styles = new Map();
export function updateStyle(id, content) {
  if (typeof document === 'undefined') return;
  let style = styles.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    styles.set(id, style);
  }
  style.textContent = content;
}
export function removeStyle(id) {
  const style = styles.get(id);
  if (style) { style.remove(); styles.delete(id); }
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export function createHotContext() {
  return { data: {}, accept() {}, dispose() {}, prune() {}, decline() {}, invalidate() {}, on() {}, off() {}, send() {} };
}
export class ErrorOverlay extends HTMLElement {}
`;

const args = process.argv.slice(2);
const has = (name) => args.includes(`--${name}`);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
};
if (has('help')) {
  console.log(help());
  process.exit(0);
}

const PORT = Number(opt('port', '5173'));
const CA_PORT = opt('ca-port', '');
const HTTPS = !has('no-https');
const MODEL_OPTION = opt('model', '');
const VARIANTS = has('synthetic-variants');
const SYNTHETIC = has('synthetic') || MODEL_OPTION === 'synthetic' || VARIANTS;
const REHASH = has('rehash');
const MODEL_SECONDS = Number(opt('model-seconds', '0'));
const SESSION_FILE = opt('session-file', '');
if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) {
  fail(`invalid --port: ${opt('port')}`, 'pass a port between 0 and 65535 (0 = a free one)');
}
if (!Number.isFinite(MODEL_SECONDS) || MODEL_SECONDS < 0) {
  fail(`invalid --model-seconds: ${opt('model-seconds')}`, 'pass a number of seconds >= 0 (0 = no limit)');
}
if (MODEL_OPTION !== '' && MODEL_OPTION !== 'synthetic') {
  fail(`invalid --model: ${MODEL_OPTION}`, 'the server serves every model of the cache and the page picks one (?model=<id>); --model synthetic serves the synthetic test Laya');
}

/** @param {string} what @param {string} how @returns {never} */
function fail(what, how) {
  console.error(`Error: ${what} — Solution: ${how}`);
  process.exit(1);
}

function help() {
  return `SOM WebCore · local demo (R-05) — npm run playground

  --port <n>          port of the computer (HTTP) and of the network (HTTPS); 0 = free (default 5173)
  --ca-port <n>       HTTP port that serves the local CA (default: the demo port + 1)
  --lan-ip <ip>       local network address (default: the first private IPv4 of this machine)
  --no-https          localhost only: no certificate, no local network and no QR code (CI)
  --synthetic         serves the synthetic test Laya (R-01) instead of the product models (also --model synthetic)
  --synthetic-variants  the synthetic Laya plus two test fixtures over its files, for the model picker tests
  --rehash            hashes every model file again (ignores the verification cache of the model cache)
  --model-seconds <s> serves the default model spread over ~s seconds, to see the download animations (0 = no limit)
  --session-file <f>  writes the server state to JSON when it is listening (tests)
  --help              this help

  Example: npm run playground -- --port 8080 --lan-ip 192.168.0.10`;
}

/**
 * The IPv4 addresses a phone on the same network can reach, best first: Wi-Fi/Ethernet before the
 * virtual adapters of hypervisors, VPNs and containers.
 * @returns {string[]}
 */
function lanAddresses() {
  const found = [];
  for (const [name, addresses] of Object.entries(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family !== 'IPv4' || address.internal) continue;
      if (/vEthernet|Virtual|VMware|Hyper-V|Loopback|Bluetooth|Tailscale|ZeroTier|WSL|Docker|VPN/i.test(name)) continue;
      const score = address.address.startsWith('192.168.') ? 3 : address.address.startsWith('10.') ? 2 : address.address.startsWith('172.') ? 1 : 0;
      found.push({ address: address.address, score, name });
    }
  }
  return found.sort((a, b) => b.score - a.score).map((entry) => entry.address);
}

/** @param {import('node:http').Server} server @param {number} port @param {string} host */
function listen(server, port, host) {
  return new Promise((ok, no) => {
    const onError = (error) => {
      server.off('listening', onListening);
      no(error);
    };
    const onListening = () => {
      server.off('error', onError);
      ok(server.address());
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, headers);
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function sendJson(res, body, headers = {}) {
  send(res, 200, body, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
}

/** A pause of `ms` milliseconds. @param {number} ms */
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** @param {object} report */
function writeSessionFile(report) {
  if (!SESSION_FILE) return;
  writeFileSync(SESSION_FILE, `${JSON.stringify(report, null, 1)}\n`);
}

/** One entry per model file served (every model), as the page sees them. @param {Map<string, { size: number }>} files */
function fileList(files) {
  return [...files.entries()].map(([rel, file]) => ({ url: `/models/${rel}`, size: file.size })).sort((a, b) => a.url.localeCompare(b.url));
}

async function main() {
  const startedAt = new Date().toISOString();
  const temp = mkdtempSync(join(tmpdir(), 'som-playground-'));
  const catalogFile = join(temp, 'catalog.json');

  console.log('SOM WebCore · local demo (R-05)\n');
  const model = await prepareModel({ synthetic: SYNTHETIC, variants: VARIANTS, rehash: REHASH, catalogFile, log: (line) => console.log(`  ${line}`) });
  if (SYNTHETIC) console.log(`  warning: this is the CI SYNTHETIC test Laya (R-01)${VARIANTS ? ' and its two test fixtures' : ''}, not the product models`);
  const defaultModel = model.models.find((m) => m.id === model.defaultId) ?? model.models[0];
  /** Bytes per second of a response when --model-seconds is set: the default model over that time. */
  const modelRate = MODEL_SECONDS > 0 && defaultModel.bytes > 0 ? defaultModel.bytes / MODEL_SECONDS : 0;
  if (modelRate) console.log(`  download  ~${(modelRate / 1e6).toFixed(1)} MB/s (--model-seconds ${MODEL_SECONDS}: ${defaultModel.label} in ~${MODEL_SECONDS} s)`);

  const candidateLan = opt('lan-ip', '') || lanAddresses()[0] || '';
  const lanIp = HTTPS ? candidateLan : '';
  /** @type {Awaited<ReturnType<typeof ensureCertificates>> | null} */
  let certificates = null;
  if (HTTPS && !lanIp) {
    fail('no local network IPv4 address found', 'pass --lan-ip <ip>, or use --no-https for localhost only');
  }
  if (HTTPS) {
    certificates = ensureCertificates({ lanIp, log: (line) => console.log(`  ${line}`) });
  }

  // 1. Vite in middleware mode: it transforms the page and the library's worker; the HTTP and HTTPS
  //    servers below are ours, so both listeners serve the same app and the same API. The page is
  //    served by `servePage` (appType "custom"): Vite injects its HMR client into the HTML even with
  //    the WebSocket off, and that client would open a connection the strict CSP forbids — so the page
  //    is transformed by Vite and the tag is removed. The demo reloads through /api/reload (SSE).
  const vite = await createViteServer({
    configFile: join(EXAMPLE, 'vite.config.mjs'),
    root: EXAMPLE,
    appType: 'custom',
    logLevel: 'warn',
    server: { middlewareMode: true, hmr: false, ws: false, fs: { allow: [ROOT] } },
  });

  /** @type {Set<import('node:http').ServerResponse>} */
  const reloadClients = new Set();
  const token = randomBytes(16).toString('hex');
  const stats = { startedAt, catalog: 0, modelRequests: 0, modelBytes: 0, modelBytesSent: 0, session: 0, results: 0 };
  /** @type {Record<string, string>} */
  const urls = { localhost: '', lan: '', ca: '' };

  const session = () => ({
    schemaVersion: 1,
    kind: 'playground-session',
    version: VERSION,
    startedAt,
    token,
    urls,
    qr: urls.lan ? { url: urls.lan, svg: '/api/qr.svg' } : null,
    model: {
      // Every model served (the page's picker lists them), the one the page opens with, and the
      // catalog models the cache cannot serve, each with the command that fetches it.
      models: model.models,
      default: model.defaultId,
      skipped: model.skipped,
      bytes: model.bytes,
      source: defaultModel.source ?? 'local cache',
      cache: model.cacheDisplay,
      catalog: '/models/catalog.json',
      verified: { sha256: true, bytes: model.bytes, files: model.files.size, hashed: model.verification.hashed, cached: model.verification.cached, ms: model.verification.ms },
      files: fileList(model.files),
    },
    ca: certificates
      ? {
        path: displayPath(caDirectory()),
        fingerprint: certificates.caFingerprint,
        url: urls.ca,
        leafCreated: certificates.leafCreated,
        caCreated: certificates.created,
        names: certificates.names,
        ips: certificates.ips,
      }
      : null,
    ports: { http: Number(urls.localhost.split(':')[2]?.split('/')[0] ?? 0), https: Number(urls.lan.split(':')[2]?.split('/')[0] ?? 0), ca: Number(urls.ca.split(':')[2]?.split('/')[0] ?? 0) },
    serve: { modelSeconds: MODEL_SECONDS, bytesPerSecond: Math.round(modelRate) },
    stats,
  });

  /** The routes of the demo, served before Vite's middlewares; everything else is the page. @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res */
  async function route(req, res) {
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/@vite/client') {
      return send(res, 200, VITE_CLIENT, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
    }
    if (req.method === 'GET' && url.pathname === '/api/session') {
      stats.session += 1;
      return sendJson(res, session());
    }
    if (req.method === 'GET' && url.pathname === '/api/qr.svg') {
      const target = urls.lan || urls.localhost;
      return send(res, 200, qrSvg(target, { label: `QR code for ${target}` }), { 'Content-Type': TYPES['.svg'], 'Cache-Control': 'no-store' });
    }
    if (req.method === 'GET' && url.pathname === '/api/reload') return reloadStream(req, res);
    if (req.method === 'POST' && url.pathname === '/api/results') return await results(req, res, url);
    if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/models/catalog.json') {
      stats.catalog += 1;
      return sendJson(res, model.catalog);
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname.startsWith('/models/')) return serveModel(req, res, url);
    if ((req.method === 'GET' || req.method === 'HEAD') && (url.pathname === '/' || url.pathname === '/index.html')) return await servePage(req, res, url);
    if (url.pathname.startsWith('/api/')) return send(res, 404, { ok: false, error: 'not found' }, { 'Content-Type': TYPES['.json'] });
    vite.middlewares(req, res, () => send(res, 404, 'not found', { 'Content-Type': TYPES['.txt'] }));
  }

  /** The page: index.html transformed by Vite (the module URLs of the dev server), without its client. */
  async function servePage(req, res) {
    let html;
    try {
      html = await vite.transformIndexHtml('/', readFileSync(join(EXAMPLE, 'index.html'), 'utf8'));
    } catch (error) {
      return send(res, 500, `Error in the demo index: ${/** @type {Error} */ (error).message}`, { 'Content-Type': TYPES['.txt'] });
    }
    const body = html.replace(/<script type="module" src="\/@vite\/client"><\/script>\s*/g, '');
    send(res, 200, req.method === 'HEAD' ? '' : body, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  }

  function handler(req, res) {
    Promise.resolve(route(req, res)).catch((error) => {
      console.error(`Error: ${req.method} ${req.url}: ${/** @type {Error} */ (error)?.message ?? error}`);
      if (!res.headersSent) send(res, 500, { ok: false, error: String(/** @type {Error} */ (error)?.message ?? error) }, { 'Content-Type': TYPES['.json'] });
      else res.destroy();
    });
  }

  /**
   * Writes a model file (or a byte range of it) at the pace of --model-seconds, in pieces, counting
   * the bytes that actually went out (stats.modelBytesSent). The browser's store gets the same
   * download it would get from a static server; only the timing changes.
   * @param {import('node:http').ServerResponse} res
   * @param {string} path @param {number} start @param {number} end
   */
  async function sendThrottled(res, path, start, end) {
    const chunk = Math.max(1024, Math.min(4 * 1024 * 1024, Math.round(modelRate / 50)));
    const stream = createReadStream(path, { start, end, highWaterMark: chunk });
    // The client went away (a reload in the middle of the download): stop reading the cache file.
    res.on('close', () => stream.destroy());
    const began = Date.now();
    let sent = 0;
    try {
      for await (const piece of stream) {
        if (res.destroyed || res.writableEnded) break;
        const due = began + ((sent + piece.length) / modelRate) * 1000;
        const pause = due - Date.now();
        if (pause > 1) await wait(pause);
        if (res.destroyed) break;
        sent += piece.length;
        stats.modelBytesSent += piece.length;
        if (!res.write(piece)) {
          // Wait for the socket to drain (or go away), without leaving a listener behind on every write.
          await new Promise((resolve) => {
            const done = () => {
              res.off('drain', done);
              res.off('close', done);
              resolve();
            };
            res.on('drain', done);
            res.on('close', done);
            const timer = setTimeout(done, 1000);
            timer.unref?.();
          });
        }
      }
      if (!res.destroyed && !res.writableEnded) res.end();
    } catch {
      res.destroy();
    }
  }

  /** One model file of the cache, with byte ranges (the model store resumes a download) and the pace above. */
  function serveModel(req, res, url) {
    const rel = decodeURIComponent(url.pathname.slice('/models/'.length));
    const entry = model.files.get(rel);
    if (!entry) return send(res, 404, { ok: false, error: 'not found' }, { 'Content-Type': TYPES['.json'] });
    const stat = statSync(entry.path);
    const range = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range ?? ''));
    let start = 0;
    let end = stat.size - 1;
    const headers = {
      'Content-Type': TYPES[/** @type {keyof typeof TYPES} */ (extname(entry.path).toLowerCase())] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
      'Accept-Ranges': 'bytes',
    };
    if (range) {
      start = Number(range[1]);
      end = range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
      if (start >= stat.size || start > end) {
        res.writeHead(416, { ...headers, 'Content-Range': `bytes */${stat.size}` });
        return res.end();
      }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
    } else {
      res.writeHead(200, { ...headers, 'Content-Length': stat.size });
    }
    stats.modelRequests += 1;
    stats.modelBytes += end - start + 1;
    if (req.method === 'HEAD') return res.end();
    if (modelRate > 0) return void sendThrottled(res, entry.path, start, end);
    const body = createReadStream(entry.path, { start, end });
    body.on('data', (/** @type {Buffer} */ piece) => { stats.modelBytesSent += piece.length; });
    return body.pipe(res);
  }

  /** The page reloads when a file of the demo or of the library changes (Vite's watcher, SSE). */
  function reloadStream(req, res) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write('retry: 1000\n\n');
    reloadClients.add(res);
    req.on('close', () => reloadClients.delete(res));
  }

  let reloadTimer = 0;
  const reload = (file) => {
    if (/[\\/]node_modules[\\/]|[\\/]dist[\\/]/.test(file)) return;
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => {
      for (const client of reloadClients) client.write('data: reload\n\n');
    }, 120);
  };
  for (const event of /** @type {const} */ (['change', 'add', 'unlink'])) vite.watcher.on(event, reload);

  /** The evidence of a page (bench/results/): the automated tests post their results here. */
  async function results(req, res, url) {
    if (req.headers['x-playground-token'] !== token) return send(res, 403, { ok: false, error: 'invalid page token' }, { 'Content-Type': TYPES['.json'] });
    const name = String(url.searchParams.get('name') ?? '').replace(/[^A-Za-z0-9._-]/g, '');
    if (!name) return send(res, 400, { ok: false, error: 'missing ?name' }, { 'Content-Type': TYPES['.json'] });
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    try {
      JSON.parse(body.toString('utf8'));
    } catch {
      return send(res, 400, { ok: false, error: 'the body is not JSON' }, { 'Content-Type': TYPES['.json'] });
    }
    const target = join(RESULTS, name.endsWith('.json') ? name : `${name}.json`);
    writeFileSync(target, body);
    stats.results += 1;
    console.log(`  result saved: ${target}`);
    return sendJson(res, { ok: true, path: target });
  }

  // 2. The listeners: the computer over HTTP on loopback (already a secure context), the network over
  //    HTTPS on the LAN address, and a plain-HTTP port for the CA certificate (the one file a phone
  //    has to fetch before it can trust the HTTPS page).
  const httpServer = createHttpServer(handler);
  try {
    await listen(httpServer, PORT, '127.0.0.1');
  } catch (error) {
    fail(`could not open http://localhost:${PORT} (${/** @type {Error} */ (error).message})`, 'close the program using the port or pass --port <another>');
  }
  const httpPort = /** @type {import('node:net').AddressInfo} */ (httpServer.address()).port;
  urls.localhost = `http://localhost:${httpPort}/`;

  /** @type {import('node:https').Server | null} */
  let httpsServer = null;
  let httpsPort = 0;
  if (certificates) {
    httpsServer = createHttpsServer({ cert: certificates.certPem, key: certificates.keyPem }, handler);
    // The same port of localhost, on the LAN address; port 0 (tests) gets one of its own per listener.
    const tries = PORT === 0 ? [0] : [PORT, PORT + 1];
    let lastError = null;
    for (const port of tries) {
      try {
        await listen(httpsServer, port, lanIp);
        httpsPort = /** @type {import('node:net').AddressInfo} */ (httpsServer.address()).port;
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (lastError) fail(`could not open https://${lanIp}:${PORT} (${/** @type {Error} */ (lastError).message})`, 'pass --port <another> or --lan-ip <another address>');
    urls.lan = `https://${lanIp}:${httpsPort}/`;
  }

  /** @type {import('node:http').Server | null} */
  let caServer = null;
  if (certificates && httpsPort) {
    const requested = CA_PORT ? Number(CA_PORT) : httpsPort + 1;
    caServer = createHttpServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (req.method === 'GET' && url.pathname === '/ca.crt') {
        const body = readFileSync(certificates.caFile);
        console.log(`  local CA downloaded: ${String(req.headers['user-agent'] ?? '').slice(0, 120)}`);
        return send(res, 200, body, { 'Content-Type': TYPES['.crt'], 'Content-Length': body.length, 'Cache-Control': 'no-store' });
      }
      if (req.method === 'GET' && url.pathname === '/') {
        return send(res, 200, caPage(), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      }
      send(res, 404, 'not found', { 'Content-Type': TYPES['.txt'] });
    });
    try {
      await listen(caServer, requested, '0.0.0.0');
      const caPort = /** @type {import('node:net').AddressInfo} */ (caServer.address()).port;
      urls.ca = `http://${lanIp}:${caPort}/ca.crt`;
    } catch (error) {
      console.error(`  warning: the local CA could not start on port ${requested} (${/** @type {Error} */ (error).message}); copy the file ${certificates.caFile} to the phone`);
      caServer = null;
    }
  }

  function caPage() {
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>SOM WebCore local CA</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:38rem;margin:2rem auto;padding:0 1rem;color:#1b1d21;background:#fbfbfa}a{color:#2f5bd3}code{background:#eee;padding:.1rem .3rem;border-radius:.2rem}</style>
</head><body>
<h1>SOM WebCore local CA</h1>
<p>This is the certificate authority that signs the local demo server certificate. Install and trust it
<strong>on this device only</strong>, to open the page over HTTPS — WebGPU requires a secure context.</p>
<p><a href="/ca.crt">Download the CA certificate (ca.crt)</a></p>
<p>SHA-256 fingerprint: <code>${certificates?.caFingerprint ?? ''}</code></p>
<p>How to install and how to remove it: <code>examples/playground/README.md</code> in the project repository.</p>
</body></html>`;
  }

  // 3. What to open: the addresses, the model, the CA and the QR code of the HTTPS address.
  const report = session();
  console.log('');
  console.log(`  computer        ${urls.localhost}          (secure context)`);
  if (urls.lan) console.log(`  phone (network) ${urls.lan}          ← QR code`);
  if (urls.ca) console.log(`  local CA        ${urls.ca}`);
  console.log(`  models          ${model.models.length} served, SHA-256 verified — the page picks one (?model=<id>; default ${defaultModel.id})`);
  for (const served of model.models) console.log(`                  ${served.id.padEnd(20)} ${served.label}, ${(served.bytes / 1e6).toFixed(1)} MB`);
  for (const skipped of model.skipped) console.log(`                  ${skipped.id.padEnd(20)} not served — ${skipped.fix}`);
  if (certificates) console.log(`  certificates    ${displayPath(caDirectory())} (outside the repository)`);
  console.log('');
  if (urls.lan) {
    console.log(qrTerminal(urls.lan));
    console.log('');
    console.log('  phone: install the local CA (address above) and read the QR code — or, over USB,');
    console.log(`           adb reverse tcp:${httpPort} tcp:${httpPort} and http://localhost:${httpPort} on the device`);
  } else {
    console.log('  no local network: this computer only (use --lan-ip and no --no-https for the phone)');
  }
  console.log('  stop: Ctrl+C');
  console.log('');

  writeSessionFile({ ...report, sessionFile: SESSION_FILE });

  // 4. Shutdown: close every listener and the Vite server, remove the temporary catalog.
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    console.log('\n  stopping…');
    for (const client of reloadClients) client.end();
    await vite.close().catch(() => {});
    for (const server of [httpServer, httpsServer, caServer]) if (server) await new Promise((ok) => server.close(ok));
    rmSync(temp, { recursive: true, force: true });
  };
  process.on('SIGINT', () => close().then(() => process.exit(0)));
  process.on('SIGTERM', () => close().then(() => process.exit(0)));
  return close;
}

main().catch((error) => {
  console.error(`Error: ${/** @type {Error} */ (error)?.message ?? error} — Solution: see examples/playground/README.md`);
  process.exit(1);
});
