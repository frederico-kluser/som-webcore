#!/usr/bin/env node
// Opens a page in Chrome on an Android device or emulator and waits for the page to post its
// result to serve.mjs (running on this computer). No dependencies.
//
//   node bench/spike-mobile/run-android.mjs --result 2026-11-21-emulador-probe \
//        --path "/probe.html?name=2026-11-21-emulador-probe" [--flags "--enable-unsafe-webgpu"]
//
// --serial   adb serial (default: emulator-5554)
// --path     page path on the local server (the device opens http://localhost:<port><path>)
// --flags    Chrome command-line flags (written to /data/local/tmp/chrome-command-line; Chrome
//            reads it because the runner marks it as the debug app). "" = no extra flags.
// --timeout  seconds to wait for the result (default 900)
// --sample   seconds between memory samples of the Chrome processes (default 5; 0 = off)
// --keep-data keep Chrome's data (by default it is cleared before the run: no restored tabs, no cache)
// --click    CSS selector clicked through the DevTools protocol (adb forward to the browser's
//            devtools socket) after the first result, giving the page real transient user
//            activation; then the runner waits for a second post (like run-desktop.mjs --click)
// --package  browser package (default com.android.chrome; org.chromium.chrome for a Chromium
//            snapshot build installed with adb install — see EMULADOR.md, section 7)
//
// After the page posts its result, the runner adds `device` (build, Chrome version, flags) and
// `androidMemory` (PSS of every Chrome process over time, from `dumpsys meminfo`) to the JSON.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeTimeoutResult } from "./timeout-result.mjs";

const HERE = resolve(fileURLToPath(new URL(".", import.meta.url)));
const RESULTS = resolve(HERE, "..", "results");
const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback; };

const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || join(process.env.LOCALAPPDATA || "", "Android", "Sdk");
const ADB = join(sdk, "platform-tools", process.platform === "win32" ? "adb.exe" : "adb");
const serial = opt("serial", "emulator-5554");
const path = opt("path");
const resultName = opt("result");
const flags = opt("flags", "");
const port = Number(opt("port", "8377"));
const timeout = Number(opt("timeout", "900")) * 1000;
const sampleEvery = Number(opt("sample", "5")) * 1000;
const CHROME = opt("package", "com.android.chrome");

function fail(what, how) { console.error(`Erro: ${what} — Solução: ${how}`); process.exit(1); }
if (!path || !resultName) fail("faltam --path ou --result", "passe o caminho da página e o nome do arquivo de resultado");
if (!existsSync(ADB)) fail(`adb não encontrado em ${ADB}`, "instale o platform-tools ou defina ANDROID_HOME");

const adb = (...args) => execFileSync(ADB, ["-s", serial, ...args], { encoding: "utf8", timeout: 60000 }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const resultFile = join(RESULTS, resultName.endsWith(".json") ? resultName : `${resultName}.json`);
const mtime = () => (existsSync(resultFile) ? statSync(resultFile).mtimeMs : 0);

function chromeMemory() {
  // `dumpsys meminfo --package com.android.chrome`: one block per Chrome process,
  //   "** MEMINFO in pid 13190 [com.android.chrome:privileged_process0] **" ... "        TOTAL    40593 ..."
  // (Pss Total in KB). Only Chrome's processes: the full `dumpsys meminfo` every few seconds
  // froze the emulator under load on 2026-11-21.
  const lines = adb("shell", "dumpsys", "meminfo", "--package", CHROME).split(/\r?\n/);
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

// Command line of the emulator process on this computer, to record the GPU mode in use.
function emulatorCommandLine() {
  if (!serial.startsWith("emulator-")) return null;
  try {
    if (process.platform === "win32") {
      const out = execFileSync("powershell", ["-NoProfile", "-Command",
        "Get-CimInstance Win32_Process -Filter \"name like 'qemu-system%'\" | Select-Object -ExpandProperty CommandLine"], { encoding: "utf8", timeout: 30000 }).trim();
      return out || null;
    }
    // macOS and Linux: the qemu process of this serial's virtual device (`adb emu avd name`).
    const avd = adb("emu", "avd", "name").split(/\r?\n/)[0].trim();
    const lines = execFileSync("ps", ["-axww", "-o", "command="], { encoding: "utf8", timeout: 30000 }).split("\n")
      .filter((line) => /^\S*qemu-system/.test(line) && line.includes(avd));
    return lines.join("\n") || null;
  } catch { return null; }
}

const device = {
  serial,
  emulatorCommandLine: emulatorCommandLine(),
  fingerprint: adb("shell", "getprop", "ro.build.fingerprint"),
  androidRelease: adb("shell", "getprop", "ro.build.version.release"),
  sdk: adb("shell", "getprop", "ro.build.version.sdk"),
  model: adb("shell", "getprop", "ro.product.model"),
  emulatorGpuMode: adb("shell", "getprop", "ro.boot.qemu.gles") || null,
  vulkan: adb("shell", "getprop", "ro.hardware.vulkan") || null,
  chrome: (adb("shell", "dumpsys", "package", CHROME).match(/versionName=(\S+)/) || [])[1] || null,
  chromeFlags: flags,
};

// Fresh Chrome data before every run (unless --keep-data): Chrome on Android restores the tabs of the
// previous session, and on 2026-11-21 restored test pages ran again next to the run being measured,
// overwrote older result files and piled up until the emulator ran out of memory. A cleared profile
// is also a true first visit (no HTTP or code cache).
device.chromeDataCleared = !argv.includes("--keep-data");
if (device.chromeDataCleared) adb("shell", "pm", "clear", CHROME);
// Android 13+: without the notification permission, the browser's first run shows its own prompt
// over the page ("notifications make things easier"), which also slowed the measured page down.
try { adb("shell", "pm", "grant", CHROME, "android.permission.POST_NOTIFICATIONS"); } catch { /* older Android */ }

// Chrome flags: mark Chrome as the debug app so it reads the command-line file.
const tmp = mkdtempSync(join(tmpdir(), "som-android-"));
const local = join(tmp, "chrome-command-line");
writeFileSync(local, `_ --disable-fre --no-default-browser-check --no-first-run ${flags}\n`);
adb("shell", "am", "set-debug-app", "--persistent", CHROME);
adb("push", local, "/data/local/tmp/chrome-command-line");
rmSync(tmp, { recursive: true, force: true });
adb("reverse", `tcp:${port}`, `tcp:${port}`);
adb("shell", "am", "force-stop", CHROME);
await sleep(1000);

const url = `http://localhost:${port}${path}`;
const before = mtime();
console.log(`open ${url} on ${serial} (Chrome ${device.chrome}, flags: ${flags || "none"})`);
adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'${url}'`, CHROME);

// The DevTools protocol of the browser (adb forward to its devtools socket).
async function devtoolsTargets() {
  adb("forward", "tcp:9229", "localabstract:chrome_devtools_remote");
  return (await fetch("http://127.0.0.1:9229/json")).json();
}
// This run's page: the exact URL first (a kept profile restores the tabs of earlier runs, whose URLs
// share the path), then the one carrying this result's name.
const ownPage = (targets) => targets.find((t) => t.type === "page" && t.url === url)
  ?? targets.find((t) => t.type === "page" && t.url.includes(`name=${resultName}`))
  ?? targets.find((t) => t.type === "page" && t.url.startsWith(url.split("?")[0]));
// With --keep-data the browser restores the tabs of the previous session: test pages that run again
// next to this one (2026-11-21). Close every other page.
// A restored tab can appear (and start running) seconds after the browser does: the pages are closed
// for 20 s, not once (2026-12-01: a restored harness page ran next to the measured one).
if (!device.chromeDataCleared) {
  for (let t0 = Date.now(); Date.now() - t0 < 20_000;) {
    await sleep(1000);
    try {
      const targets = await devtoolsTargets();
      const mine = ownPage(targets);
      for (const t of targets.filter((t) => t.type === "page" && t !== mine)) {
        await fetch(`http://127.0.0.1:9229/json/close/${t.id}`);
        console.log(`closed a restored tab: ${t.url.slice(0, 120)}`);
      }
    } catch { /* no devtools socket yet */ }
  }
  try { adb("forward", "--remove", "tcp:9229"); } catch { /* none */ }
}

const samples = [];
const start = Date.now();
let ok = false;
while (Date.now() - start < timeout) {
  if (sampleEvery > 0 && (samples.length === 0 || Date.now() - start >= samples.length * sampleEvery)) {
    try { samples.push({ t: Date.now() - start, pss: chromeMemory() }); } catch { /* device busy */ }
  }
  if (mtime() > before) { ok = true; break; }
  await sleep(500);
}
// --click: the second phase of a page that waits for a gesture (surface.html?activate=1).
const clickSelector = opt("click", "");
if (ok && clickSelector) {
  const targets = await devtoolsTargets();
  const target = ownPage(targets);
  if (!target) fail("a página não apareceu no protocolo de depuração", "confira o adb forward e o pacote do navegador");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  const clicked = new Promise((r) => ws.addEventListener("message", r, { once: true }));
  ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: `document.querySelector(${JSON.stringify(clickSelector)}).click()`, userGesture: true } }));
  await clicked;
  ws.close();
  adb("forward", "--remove", "tcp:9229");
  console.log(`clicked ${clickSelector} through CDP (user activation)`);
  const second = mtime();
  ok = false;
  const t1 = Date.now();
  while (Date.now() - t1 < timeout) {
    // Memory samples go on after the click: the measured part of the page comes after it.
    if (sampleEvery > 0 && Date.now() - start >= samples.length * sampleEvery) {
      try { samples.push({ t: Date.now() - start, pss: chromeMemory() }); } catch { /* device busy */ }
    }
    if (mtime() > second) { ok = true; break; }
    await sleep(500);
  }
}
if (!ok) {
  await writeTimeoutResult({ resultFile, resultName, pageUrl: url, seconds: timeout / 1000, port, runner: "run-android.mjs" });
  console.error(`Erro: a página não postou o resultado em ${timeout / 1000} s — Solução: veja a tela do emulador (android ui dump -Text); a falha foi gravada em ${resultFile}`);
}

// With --keep-data, no page is left for the next start to restore (and run again).
if (!device.chromeDataCleared) {
  try {
    for (const t of (await devtoolsTargets()).filter((t) => t.type === "page")) await fetch(`http://127.0.0.1:9229/json/close/${t.id}`);
    adb("forward", "--remove", "tcp:9229");
  } catch { /* no devtools socket */ }
}

const data = JSON.parse(readFileSync(resultFile, "utf8"));
data.device = device;
data.androidMemory = { method: `dumpsys meminfo --package ${CHROME} (Total PSS by process), bytes`, samples };
writeFileSync(resultFile, JSON.stringify(data, null, 2));
console.log(`result: ${resultFile} (${samples.length} memory samples)`);
if (!ok) process.exit(1);
