// Memory of a desktop Chromium run, sampled from outside the browser (the page itself cannot see its
// GPU memory): the browser process started by the runner and every process under it, classified by
// Chrome's --type= switch (gpu, renderer, utility/network, …). Used by run-desktop.mjs and
// lab/run-lab.mjs, like run-ios.mjs samples the simulator's WebKit processes.
//   - RSS (ps) of every process, every 500 ms by default;
//   - on macOS, phys_footprint and phys_footprint_peak (footprint(1)) of the browser, GPU and renderer
//     processes, every 2 s: GPU memory owned by a process (IOAccelerator, graphics) counts in its
//     footprint, not in its RSS;
//   - on Windows, the working set as RSS, the private bytes and the dedicated and shared GPU memory of
//     each process (the "GPU Process Memory" counters, through their WMI class, whose name does not
//     change with the system's language), every second at most: one PowerShell call per sample.
// A sample can carry a label (the lab step running at that moment), so peaks can be read per step.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";

const run = (cmd, args) => new Promise((resolve) => {
  execFile(cmd, args, { encoding: "utf8", maxBuffer: 32 << 20, timeout: 10000 }, (error, stdout) => resolve(error && !stdout ? "" : stdout || ""));
});

function kindOf(command, isRoot) {
  if (isRoot) return "browser";
  const type = command.match(/--type=([a-z-]+)/);
  if (!type) {
    // macOS helpers carry their role in the app name too: "Google Chrome Helper (GPU)", "(Renderer)".
    const helper = command.match(/Helper \((GPU|Renderer|Plugin|Alerts)\)/);
    if (helper) return helper[1] === "GPU" ? "gpu" : helper[1].toLowerCase();
    if (/crashpad/i.test(command)) return "crashpad";
    const name = (command.split(" --")[0].split("/").pop() || "other").replace(/\s+/g, "-").slice(0, 40);
    return `other:${name}`;
  }
  if (type[1] === "gpu-process") return "gpu";
  if (type[1] === "utility") {
    const sub = command.match(/--utility-sub-type=([\w.]+)/);
    return sub ? `utility:${sub[1].split(".").pop()}` : "utility";
  }
  return type[1];
}

const WINDOWS = process.platform === "win32";
const WINDOWS_QUERY = "$ErrorActionPreference='SilentlyContinue';"
  + "$p=@(Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{i=$_.ProcessId;pp=$_.ParentProcessId;ws=$_.WorkingSetSize;pr=$_.PrivatePageCount;c=$_.CommandLine} });"
  + "$g=@(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory | ForEach-Object { [pscustomobject]@{n=$_.Name;d=$_.DedicatedUsage;s=$_.SharedUsage} });"
  + "[pscustomobject]@{p=$p;g=$g} | ConvertTo-Json -Compress -Depth 3";

async function windowsRows() {
  const out = await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_QUERY]);
  let data = {};
  try { data = JSON.parse(out || "{}"); } catch { return []; }
  // Instances are pid_<pid>_luid_<adapter>_phys_<n>: one per process and GPU, summed per process.
  const gpu = {};
  for (const e of [].concat(data.g || [])) {
    const m = String(e.n).match(/^pid_(\d+)_/);
    if (!m) continue;
    const entry = (gpu[m[1]] ??= { dedicated: 0, shared: 0 });
    entry.dedicated += Number(e.d) || 0;
    entry.shared += Number(e.s) || 0;
  }
  return [].concat(data.p || []).map((r) => ({ pid: Number(r.i), ppid: Number(r.pp), rss: Number(r.ws) || 0, privateBytes: Number(r.pr) || 0, gpu: gpu[String(r.i)] ?? null, command: r.c || "" }));
}

// Every process under rootPid (rootPid included), with its kind and RSS in bytes (on Windows, also
// its private bytes and GPU memory).
async function tree(rootPid) {
  let rows = [];
  if (WINDOWS) {
    rows = await windowsRows();
  } else {
    // -ww: never truncate the command line (the --type= switch comes after a long path).
    const out = await run("ps", ["-axww", "-o", "pid=,ppid=,rss=,command="]);
    for (const line of out.split("\n")) {
      const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
      if (m) rows.push({ pid: Number(m[1]), ppid: Number(m[2]), rss: Number(m[3]) * 1024, command: m[4] });
    }
  }
  const keep = new Set([rootPid]);
  for (let changed = true; changed;) {
    changed = false;
    for (const row of rows) if (!keep.has(row.pid) && keep.has(row.ppid)) { keep.add(row.pid); changed = true; }
  }
  return rows.filter((row) => keep.has(row.pid)).map((row) => ({
    pid: row.pid, kind: kindOf(row.command, row.pid === rootPid), rss: row.rss,
    ...(WINDOWS ? { privateBytes: row.privateBytes, gpuDedicated: row.gpu?.dedicated ?? 0, gpuShared: row.gpu?.shared ?? 0 } : {}),
  }));
}

const FOOTPRINT = process.platform === "darwin" && existsSync("/usr/bin/footprint");
async function footprints(pids) {
  if (!FOOTPRINT || !pids.length) return {};
  const out = await run("/usr/bin/footprint", ["--noCategories", "-f", "bytes", ...pids.flatMap((pid) => ["-p", String(pid)])]);
  const result = {};
  let pid = null;
  for (const line of out.split("\n")) {
    const head = line.match(/\[(\d+)\]:.*Footprint:\s*(\d+)\s*B/);
    if (head) { pid = Number(head[1]); result[pid] = { footprint: Number(head[2]) }; continue; }
    const aux = line.match(/^\s*(phys_footprint(?:_peak)?):\s*(\d+)\s*B/);
    if (aux && pid !== null) result[pid][aux[1]] = Number(aux[2]);
  }
  return result;
}

export function startDesktopMemorySampler({ rootPid, everyMs: asked = 500, footprintEveryMs = 2000, label = () => null }) {
  const everyMs = WINDOWS ? Math.max(asked, 1000) : asked;
  const samples = [];
  const footprintSamples = [];
  const started = Date.now();
  let stopped = false;
  let lastFootprint = 0;
  const loop = (async () => {
    while (!stopped) {
      const t0 = Date.now();
      try {
        const processes = await tree(rootPid);
        if (processes.length) {
          const rss = {};
          const byKind = {};
          for (const p of processes) {
            rss[`${p.kind}#${p.pid}`] = p.rss;
            byKind[p.kind] = (byKind[p.kind] || 0) + p.rss;
          }
          const sample = { t: t0 - started, at: new Date(t0).toISOString(), label: label(), rss, byKind, total: processes.reduce((a, p) => a + p.rss, 0) };
          if (WINDOWS) {
            const sum = (key) => {
              const out = {};
              for (const p of processes) out[p.kind] = (out[p.kind] || 0) + (p[key] || 0);
              return out;
            };
            sample.privateByKind = sum("privateBytes");
            sample.gpuDedicatedByKind = sum("gpuDedicated");
            sample.gpuSharedByKind = sum("gpuShared");
          }
          samples.push(sample);
          if (FOOTPRINT && t0 - lastFootprint >= footprintEveryMs) {
            lastFootprint = t0;
            const wanted = processes.filter((p) => ["browser", "gpu", "renderer"].includes(p.kind));
            const values = await footprints(wanted.map((p) => p.pid));
            const entry = { t: t0 - started, at: new Date(t0).toISOString(), label: label(), processes: {} };
            for (const p of wanted) if (values[p.pid]) entry.processes[`${p.kind}#${p.pid}`] = values[p.pid];
            footprintSamples.push(entry);
          }
        }
      } catch { /* a process went away mid-sample */ }
      const wait = everyMs - (Date.now() - t0);
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    }
  })();
  return {
    samples, footprintSamples,
    async stop() { stopped = true; await loop; return this.result(); },
    result() {
      return {
        method: `RSS (ps) of the browser process started by the runner and of every process under it, every ${everyMs} ms, bytes, keyed <kind>#<pid> (kind from Chrome's --type= switch)`
          + (FOOTPRINT ? `; phys_footprint and phys_footprint_peak (footprint(1)) of the browser, GPU and renderer processes, every ${footprintEveryMs} ms — GPU memory a process owns counts in its footprint, not in its RSS` : "")
          + (WINDOWS ? "; on Windows: RSS = working set (Win32_Process.WorkingSetSize), privateByKind = private bytes (PrivatePageCount), gpuDedicatedByKind and gpuSharedByKind = the GPU Process Memory counters (Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory), summed over the GPUs" : ""),
        rootPid, samples, footprint: FOOTPRINT ? footprintSamples : null,
      };
    },
  };
}

// The largest value seen, per kind of process, over the samples (optionally one label only): RSS and
// phys_footprint as sampled; over the whole run also phys_footprint_peak, the kernel's own peak for
// the life of each process (it can catch a spike between two samples).
export function peaks(result, wanted = null) {
  const pick = (list) => (wanted === null ? list : list.filter((s) => s.label === wanted));
  const rss = {};
  for (const s of pick(result.samples || [])) for (const [kind, bytes] of Object.entries(s.byKind || {})) rss[kind] = Math.max(rss[kind] || 0, bytes);
  // Windows: private bytes and GPU memory, the same way.
  const most = (key) => {
    const out = {};
    for (const s of pick(result.samples || [])) for (const [kind, bytes] of Object.entries(s[key] || {})) out[kind] = Math.max(out[kind] || 0, bytes);
    return Object.keys(out).length ? out : undefined;
  };
  const windows = { privateBytes: most("privateByKind"), gpuDedicated: most("gpuDedicatedByKind"), gpuShared: most("gpuSharedByKind") };
  const footprint = {};
  const lifetimePeak = {};
  for (const s of pick(result.footprint || [])) {
    for (const [key, value] of Object.entries(s.processes || {})) {
      const kind = key.split("#")[0];
      footprint[kind] = Math.max(footprint[kind] || 0, value.phys_footprint || value.footprint || 0);
      if (wanted === null) lifetimePeak[kind] = Math.max(lifetimePeak[kind] || 0, value.phys_footprint_peak || 0);
    }
  }
  return wanted === null ? { rss, footprint, footprintLifetimePeak: lifetimePeak, ...windows } : { rss, footprint, ...windows };
}
