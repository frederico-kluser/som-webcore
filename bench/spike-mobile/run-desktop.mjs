#!/usr/bin/env node
// Opens a page in a desktop Chromium browser with its own profile and waits for the page to
// post its result to serve.mjs. No dependencies (Node >= 22: global WebSocket and fetch).
//
//   node bench/spike-mobile/run-desktop.mjs --browser canary --result 2026-11-21-surface-canary \
//        --url "http://localhost:8377/surface.html?name=2026-11-21-surface-canary" [--click "#go"]
//
// --browser   stable | canary | edge | edge-canary | <path to the executable> (default: canary);
//             Windows paths, or on macOS the apps in /Volumes/Ext2TB/Applications or /Applications
// --profile   user-data-dir (default: <tmpdir>/som-decisions-<browser>) — never the everyday profile
// --fresh     delete the profile first
// --headless  run headless (default: a real, visible window)
// --flags     extra command-line flags (default adds --enable-features=AIDecisionModelAPI)
// --no-api    do not enable the Decisions API flag
// --click     CSS selector clicked through the DevTools protocol after the first result,
//             which gives the page real transient user activation; then waits for a second post
// --timeout   seconds to wait for each result (default 300)
// --keep      leave the browser open at the end
// --no-memory do not sample the browser's processes (by default: RSS of the browser, GPU and renderer
//             processes of this profile every 500 ms and, on macOS, their phys_footprint every 2 s,
//             in the result as desktopMemory — desktop-memory.mjs)
// --extension an unpacked extension to load before the page opens (the Cross-Origin Storage polyfill,
//             A-11). Branded Chrome ignores --load-extension since 137, so it goes through the DevTools
//             pipe (Extensions.loadUnpacked, with --enable-unsafe-extension-debugging); the page then
//             opens in a new tab, after the extension's content scripts are registered
// --extension-storage  JSON set in the extension's chrome.storage.local first, from its options page
//             (e.g. '{"workerPatchEnabled":true}': the polyfill reaches workers only with it)

import { spawn } from "node:child_process";
import { existsSync, rmSync, statSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeTimeoutResult } from "./timeout-result.mjs";
import { peaks, startDesktopMemorySampler } from "./desktop-memory.mjs";

const HERE = resolve(fileURLToPath(new URL(".", import.meta.url)));
const RESULTS = resolve(HERE, "..", "results");
const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback; };
const flag = (name) => argv.includes(`--${name}`);

const LOCAL = process.env.LOCALAPPDATA || "";
// macOS: apps in /Applications, or on the Mac mini's external disk (MACMINI.md: everything new lives there).
const macApp = (name, binary = name) => {
  const app = [join("/Volumes/Ext2TB/Applications", `${name}.app`), join("/Applications", `${name}.app`)].find(existsSync) ?? join("/Applications", `${name}.app`);
  return join(app, "Contents", "MacOS", binary);
};
const BROWSERS = process.platform === "darwin" ? {
  stable: macApp("Google Chrome"),
  canary: macApp("Google Chrome Canary"),
  edge: macApp("Microsoft Edge"),
  "edge-canary": macApp("Microsoft Edge Canary"),
} : {
  stable: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  canary: join(LOCAL, "Google", "Chrome SxS", "Application", "chrome.exe"),
  edge: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "edge-canary": join(LOCAL, "Microsoft", "Edge SxS", "Application", "msedge.exe"),
};

const browser = opt("browser", "canary");
const exe = BROWSERS[browser] || browser;
const url = opt("url");
const resultName = opt("result");
const timeout = Number(opt("timeout", "300")) * 1000;
const port = Number(opt("port", "9333"));
const profile = opt("profile", join(tmpdir(), `som-decisions-${browser.replace(/[^a-z-]/gi, "")}`));

function fail(what, how) { console.error(`Erro: ${what} — Solução: ${how}`); process.exit(1); }
if (!url || !resultName) fail("faltam --url ou --result", "passe a URL da página e o nome do arquivo de resultado");
if (!existsSync(exe)) fail(`navegador não encontrado: ${exe}`, "instale-o ou passe o caminho em --browser");
if (flag("fresh") && existsSync(profile)) rmSync(profile, { recursive: true, force: true });
mkdirSync(profile, { recursive: true });

const resultFile = join(RESULTS, resultName.endsWith(".json") ? resultName : `${resultName}.json`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mtime = () => (existsSync(resultFile) ? statSync(resultFile).mtimeMs : 0);

async function waitForResult(after, label) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (mtime() > after) return true;
    await sleep(500);
  }
  console.error(`timeout waiting for ${label}`);
  return false;
}

class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); ws.onmessage = (m) => this.onMessage(m); }
  static async connect(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = ko; });
    return new Cdp(ws);
  }
  onMessage(m) {
    const msg = JSON.parse(m.data);
    if (msg.id && this.pending.has(msg.id)) { const { ok, ko } = this.pending.get(msg.id); this.pending.delete(msg.id); msg.error ? ko(new Error(msg.error.message)) : ok(msg.result); }
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((ok, ko) => this.pending.set(id, { ok, ko }));
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

async function pageTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === "page" && t.url.startsWith(url.split("?")[0]));
      if (page) return page;
    } catch { /* not up yet */ }
    await sleep(500);
  }
  return null;
}

// Clicks through the DevTools protocol with `userGesture: true`, which Chrome treats as a
// user-initiated action: the page gets transient user activation, as with a real click.
async function click(selector) {
  const target = await pageTarget();
  if (!target) throw new Error("page target not found");
  const cdp = await Cdp.connect(target.webSocketDebuggerUrl);
  await cdp.send("Runtime.evaluate", {
    expression: `document.querySelector(${JSON.stringify(selector)}).click()`,
    userGesture: true,
  });
  cdp.close();
}

// Collects the page console and browser log entries (Log.enable replays earlier entries),
// so warnings the browser writes to the page console end up next to the result.
async function collectConsole() {
  const target = await pageTarget();
  if (!target) return null;
  const cdp = await Cdp.connect(target.webSocketDebuggerUrl);
  const entries = [];
  const original = cdp.onMessage.bind(cdp);
  cdp.onMessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.method === "Log.entryAdded") entries.push({ source: msg.params.entry.source, level: msg.params.entry.level, text: msg.params.entry.text });
    if (msg.method === "Runtime.consoleAPICalled") entries.push({ source: "console", level: msg.params.type, text: msg.params.args.map((a) => a.value ?? a.description ?? "").join(" ") });
    if (msg.method === "Runtime.exceptionThrown") entries.push({ source: "exception", level: "error", text: msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text });
    original(m);
  };
  cdp.ws.onmessage = (m) => cdp.onMessage(m);
  await cdp.send("Log.enable");
  await cdp.send("Runtime.enable");
  return { entries, cdp };
}

async function attachConsole(collector) {
  if (!collector || !existsSync(resultFile)) return;
  const data = JSON.parse(readFileSync(resultFile, "utf8"));
  data.browserConsole = collector.entries;
  writeFileSync(resultFile, JSON.stringify(data, null, 2));
}

// The browser and the command-line flags of the run, next to the page's own result, with the memory
// of the browser's processes.
function attachBrowser(desktopMemory) {
  if (!existsSync(resultFile)) return;
  const data = JSON.parse(readFileSync(resultFile, "utf8"));
  data.browser = { name: browser, executable: exe, flags: flags.filter((f) => !f.startsWith("--user-data-dir=")), headless: flag("headless") };
  if (desktopMemory) data.desktopMemory = { ...desktopMemory, peaks: peaks(desktopMemory) };
  writeFileSync(resultFile, JSON.stringify(data, null, 2));
}

async function closeBrowser() {
  try {
    const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const cdp = await Cdp.connect(version.webSocketDebuggerUrl);
    await cdp.send("Browser.close").catch(() => {});
    cdp.close();
  } catch { /* already closed */ }
}

/**
 * Through the DevTools pipe (fd 3 out, fd 4 in; messages end in NUL): loads the unpacked extension,
 * sets its chrome.storage.local from its options page when asked, then opens the page in a new tab.
 * @param {import("node:child_process").ChildProcess} proc @param {string} dir @param {string | undefined} storage @param {string} page
 */
async function loadExtensionThenOpen(proc, dir, storage, page) {
  const out = /** @type {import("node:stream").Writable} */ (proc.stdio[3]);
  const inp = /** @type {import("node:stream").Readable} */ (proc.stdio[4]);
  let buffer = "";
  let next = 0;
  const waiting = new Map();
  inp.on("data", (d) => {
    buffer += d.toString();
    for (let i = buffer.indexOf("\0"); i >= 0; i = buffer.indexOf("\0")) {
      const message = JSON.parse(buffer.slice(0, i));
      buffer = buffer.slice(i + 1);
      if (message.id && waiting.has(message.id)) {
        waiting.get(message.id)(message);
        waiting.delete(message.id);
      }
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((done) => {
    next += 1;
    waiting.set(next, done);
    out.write(JSON.stringify({ id: next, method, params, ...(sessionId ? { sessionId } : {}) }) + "\0");
  });
  const loaded = await send("Extensions.loadUnpacked", { path: resolve(dir) });
  if (!loaded.result?.id) fail(`a extensão não carregou: ${JSON.stringify(loaded.error ?? loaded)}`, "confira a pasta e a versão do navegador (Extensions.loadUnpacked)");
  console.log(`extension ${loaded.result.id} loaded from ${dir}`);
  if (storage) {
    const { result: { targetId } } = await send("Target.createTarget", { url: `chrome-extension://${loaded.result.id}/options.html` });
    const { result: { sessionId } } = await send("Target.attachToTarget", { targetId, flatten: true });
    await sleep(1000);
    const set = await send("Runtime.evaluate", { expression: `chrome.storage.local.set(${storage}).then(() => true)`, awaitPromise: true, returnByValue: true }, sessionId);
    if (set.result?.result?.value !== true) fail(`chrome.storage.local da extensão: ${JSON.stringify(set.result ?? set.error)}`, "confira o JSON de --extension-storage");
    await send("Target.closeTarget", { targetId });
  }
  await send("Target.createTarget", { url: page });
}

const flags = [
  `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, "--no-first-run", "--no-default-browser-check",
  "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
  // The bench runs on the Mac mini, and the owner's rule is that nothing this project starts may be
  // audible there. The emulator already runs with -no-audio; this is the browser's half of the rule.
  "--mute-audio",
];
// macOS: a new profile asks the login Keychain for "Chrome Safe Storage", and a browser started from
// an SSH session can hang on that prompt (seen on the Mac mini, 2026-11-21); automation uses a mock.
if (process.platform === "darwin") flags.push("--use-mock-keychain");
if (!flag("no-api")) flags.push("--enable-features=AIDecisionModelAPI");
if (flag("headless")) flags.push("--headless=new");
const extra = opt("flags");
if (extra) flags.push(...extra.split(/\s+/).filter(Boolean));

const extension = opt("extension");
if (extension) flags.push("--remote-debugging-pipe", "--enable-unsafe-extension-debugging");

const before = mtime();
console.log(`launch ${exe}\n  ${flags.join(" ")}\n  ${url}`);
// The executable itself, also on macOS. Opened through LaunchServices (`open -a`), the browser runs
// under its own privacy permissions and, with the profile on the Mac mini's external disk, stopped
// before creating it (waiting for the removable-volume prompt, 2026-11-21); started directly from the
// SSH session, it inherits the session's disk access and still opens a window on the Mac's desktop.
const child = extension
  ? spawn(exe, [...flags, "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], detached: false })
  : spawn(exe, [...flags, url], { stdio: "ignore", detached: false });
child.on("error", (e) => fail(`não foi possível abrir o navegador (${e.message})`, "confira o caminho"));
if (extension) await loadExtensionThenOpen(child, extension, opt("extension-storage"), url);
const sampler = flag("no-memory") ? null : startDesktopMemorySampler({ rootPid: child.pid });

const collector = flag("console") ? await collectConsole().catch(() => null) : null;
let ok = await waitForResult(before, "first result");
if (ok) console.log(`result: ${resultFile}`);
const selector = opt("click");
// The harness posts first while it waits for the gesture (waiting: "gesture"); a model already stored
// needs none, and its first post is the result. Other pages always get the click.
const waitsForClick = () => {
  try {
    const posted = JSON.parse(readFileSync(resultFile, "utf8"));
    return posted.kind !== "som-bench-report" || posted.waiting === "gesture";
  } catch {
    return true;
  }
};
if (ok && selector && !waitsForClick()) console.log(`no click: the page did not wait for a gesture`);
else if (ok && selector) {
  const first = mtime();
  await sleep(1000);
  await click(selector);
  console.log(`clicked ${selector} through CDP (user activation)`);
  ok = await waitForResult(first, "result after click");
  if (ok) console.log(`result (after click): ${resultFile}`);
}
if (!ok) {
  await writeTimeoutResult({ resultFile, resultName, pageUrl: url, seconds: timeout / 1000, runner: "run-desktop.mjs", extra: { browser: exe } });
  console.error(`wrote a failure result (timeout): ${resultFile}`);
}
if (collector) { await sleep(500); await attachConsole(collector); collector.cdp.close(); }
attachBrowser(sampler ? await sampler.stop() : null);
if (!flag("keep")) { await closeBrowser(); await sleep(1500); try { child.kill(); } catch { /* ignore */ } }
process.exit(ok ? 0 : 1);
