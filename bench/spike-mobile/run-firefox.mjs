#!/usr/bin/env node
// Opens a page in Firefox with its own profile and waits for the page to post its result to
// serve.mjs — run-desktop.mjs for Firefox, driven through WebDriver BiDi (Firefox's remote protocol;
// it has no Chrome DevTools Protocol). No dependencies (Node >= 22: global WebSocket).
//
//   node bench/spike-mobile/run-firefox.mjs --result <name> \
//        --url "http://localhost:8377/harness/?engine=core-som&name=<name>" [--click "#go"]
//
// --firefox   the executable (default: %LOCALAPPDATA%\Programs\Firefox\firefox.exe, then the usual places)
// --profile   profile folder (default: <tmpdir>/som-decisions-firefox) — never the everyday profile
// --fresh     delete the profile first
// --click     CSS selector clicked through BiDi input actions (a real pointer click, so the page
//             gets transient user activation) after the first result; then waits for a second post
// --prefs     JSON of extra preferences written to the profile's user.js
// --timeout   seconds to wait for each result (default 300)
// --port      the BiDi port (default 9223)
// --keep      leave the browser open at the end

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeTimeoutResult } from "./timeout-result.mjs";

const HERE = resolve(fileURLToPath(new URL(".", import.meta.url)));
const RESULTS = resolve(HERE, "..", "results");
const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback; };
const flag = (name) => argv.includes(`--${name}`);
function fail(what, how) { console.error(`Erro: ${what} — Solução: ${how}`); process.exit(1); }

const LOCAL = process.env.LOCALAPPDATA || "";
const CANDIDATES = [
  join(LOCAL, "Programs", "Firefox", "firefox.exe"),
  "C:\\Program Files\\Mozilla Firefox\\firefox.exe",
  "/Applications/Firefox.app/Contents/MacOS/firefox",
  "/usr/bin/firefox",
];
const exe = opt("firefox", CANDIDATES.find(existsSync));
const url = opt("url");
const resultName = opt("result");
const timeout = Number(opt("timeout", "300")) * 1000;
const port = Number(opt("port", "9223"));
const profile = opt("profile", join(tmpdir(), "som-decisions-firefox"));
if (!url || !resultName) fail("faltam --url ou --result", "passe a URL da página e o nome do arquivo de resultado");
if (!exe || !existsSync(exe)) fail("Firefox não encontrado", "instale-o ou passe o caminho em --firefox");
if (flag("fresh") && existsSync(profile)) rmSync(profile, { recursive: true, force: true });
mkdirSync(profile, { recursive: true });
// No first-run pages, no default-browser question, no update in the middle of a measurement.
const prefs = {
  "browser.shell.checkDefaultBrowser": false,
  "browser.aboutwelcome.enabled": false,
  "datareporting.policy.dataSubmissionEnabled": false,
  "app.update.auto": false,
  "app.update.enabled": false,
  ...JSON.parse(opt("prefs", "{}")),
};
writeFileSync(join(profile, "user.js"), Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join("\n") + "\n");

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

/** A WebDriver BiDi session over the browser's WebSocket. */
async function bidi() {
  let ws = null;
  for (let i = 0; i < 120 && !ws; i += 1) {
    try {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/session`);
      await new Promise((ok, ko) => { socket.addEventListener("open", ok, { once: true }); socket.addEventListener("error", ko, { once: true }); });
      ws = socket;
    } catch {
      await sleep(500);
    }
  }
  if (!ws) fail("o Firefox não abriu o WebDriver BiDi", "confira --firefox e se a porta está livre (--port)");
  let next = 0;
  const waiting = new Map();
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id && waiting.has(m.id)) {
      const { ok, ko } = waiting.get(m.id);
      waiting.delete(m.id);
      m.type === "error" ? ko(new Error(`${m.error}: ${m.message}`)) : ok(m.result);
    }
  });
  const send = (method, params = {}) => new Promise((ok, ko) => {
    next += 1;
    waiting.set(next, { ok, ko });
    ws.send(JSON.stringify({ id: next, method, params }));
  });
  return { ws, send };
}

const before = mtime();
console.log(`launch ${exe}\n  ${url}`);
const child = spawn(exe, [`--remote-debugging-port=${port}`, "-no-remote", "-profile", profile, "about:blank"], { stdio: "ignore", detached: false });
child.on("error", (e) => fail(`não foi possível abrir o Firefox (${e.message})`, "confira o caminho"));
const session = await bidi();
const created = await session.send("session.new", { capabilities: {} });
const version = created.capabilities?.browserVersion ?? null;
const tree = await session.send("browsingContext.getTree", {});
const context = tree.contexts[0].context;
await session.send("browsingContext.navigate", { context, url, wait: "none" });

// A real pointer click on the element's center: the page gets transient user activation.
async function click(selector) {
  const box = await session.send("script.evaluate", {
    expression: `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]; })()`,
    target: { context },
    awaitPromise: false,
  });
  const [x, y] = box.result.value.map((v) => v.value);
  await session.send("input.performActions", {
    context,
    actions: [{ type: "pointer", id: "mouse", parameters: { pointerType: "mouse" }, actions: [
      { type: "pointerMove", x, y }, { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 },
    ] }],
  });
}

let ok = await waitForResult(before, "first result");
if (ok) console.log(`result: ${resultFile}`);
const selector = opt("click");
if (ok && selector) {
  const first = mtime();
  await sleep(1000);
  await click(selector);
  console.log(`clicked ${selector} through WebDriver BiDi (user activation)`);
  ok = await waitForResult(first, "result after click");
  if (ok) console.log(`result (after click): ${resultFile}`);
}
if (!ok) {
  await writeTimeoutResult({ resultFile, resultName, pageUrl: url, seconds: timeout / 1000, runner: "run-firefox.mjs", extra: { browser: exe } });
  console.error(`wrote a failure result (timeout): ${resultFile}`);
}
if (existsSync(resultFile)) {
  const data = JSON.parse(readFileSync(resultFile, "utf8"));
  data.browser = { name: "firefox", version, executable: exe, prefs };
  writeFileSync(resultFile, JSON.stringify(data, null, 1) + "\n");
}
if (!flag("keep")) {
  try { await session.send("browser.close", {}); } catch { /* already closing */ }
  await sleep(1500);
  try { child.kill(); } catch { /* ignore */ }
}
process.exit(ok ? 0 : 1);
