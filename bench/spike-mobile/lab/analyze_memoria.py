"""The `memoria` section of the device lab report (analyze.py): the C-01 memory budget.

Reads, for one session in bench/results/: <session>-lab.json (steps, process epochs, restarts), each
<session>-<step>.json written by lab/memoria.js (or by lab.js when the tab died: outcome "morreu", with
the last marker and what the page had checkpointed), the test pages with the ledgers of lab/hook.js,
and <session>-desktop.json (memory of the browser's processes, from lab/run-lab.mjs) when there is one.
Every number is labelled [MEASURED] with the file it came from; the margin of the tier table is a rule
of this script, labelled [HYPOTHESIS]. Standard library only.
"""

from __future__ import annotations

import json
from pathlib import Path

MiB = 1 << 20


def _load(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _mib(value, digits=0):
    if value is None:
        return "—"
    return f"{value / MiB:,.{digits}f} MiB"


def _num(value, digits=1, unit=""):
    if value is None:
        return "—"
    return f"{value:,.{digits}f}{unit}"


def _cell(text) -> str:
    return str(text if text not in (None, "") else "—").replace("|", "/").replace("\n", " ")


def _largest_ok(run: dict) -> int | None:
    """The largest total that worked: what the page confirmed, or what the last marker says it had."""
    values = []
    if run.get("maiorAlocacaoOkBytes"):
        values.append(run["maiorAlocacaoOkBytes"])
    data = (run.get("lastMarker") or {}).get("data") or {}
    if isinstance(data.get("confirmadoMiB"), (int, float)):
        values.append(int(data["confirmadoMiB"] * MiB))
    return max(values) if values else None


def _where(run: dict) -> str:
    marker = run.get("lastMarker") or {}
    if run.get("outcome") == "morreu":
        return f"last marker: {marker.get('text') or '—'}" if marker else "no marker"
    if run.get("outcome") == "erro":
        steps = run.get("steps") or []
        failed = [s for s in steps if s.get("erro")]
        if failed:
            return f"step {failed[-1].get('i')} (with {_num(failed[-1].get('totalMiB'), 0)} MiB confirmed)"
    return "—"


def _ledger_peaks(run: dict) -> tuple[str, str]:
    """GPU and Wasm peaks of the page's ledger (hook.js), or of the last marker when the page died."""
    ledger = run.get("ledger") or {}
    for key in ("end", "afterDispose", "beforeDispose", "peak"):
        snap = ledger.get(key)
        if snap and snap.get("gpu"):
            return _mib(snap["gpu"].get("peakBytes"), 1), _mib((snap.get("wasm") or {}).get("peakBytes"), 1)
    summary = (run.get("lastMarker") or {}).get("ledger")
    if summary:
        return f"{summary['gpu'].get('peakMiB')} MiB (marker)", f"{summary['wasm'].get('peakMiB')} MiB (marker)"
    return "—", "—"


def section(session: str, state: dict, results: Path, say, margin: float = 0.5) -> None:
    steps = state.get("steps") or []
    memory_steps = [s for s in steps if str(s.get("url", "")).startswith("/lab/memoria.html")]
    if not memory_steps and not state.get("epochs"):
        return
    files = {s["id"]: f"{session}-{s['id']}.json" for s in steps}
    runs = {s["id"]: (_load(results / files[s["id"]]) or {}) for s in steps}
    desktop = _load(results / f"{session}-desktop.json")

    say("## Memory (profile `memoria`, C-01)\n")
    say("Every number comes from the cited file **[MEASURED]**, on the device and in the session's browser. "
        "“Morreu” (died) is the tab killed by the system (the lab saw the reload, or the step came back without a result); "
        "the crash point is the last marker written **before** the step that killed it.\n")

    # Process epochs.
    epochs = state.get("epochs") or []
    if epochs:
        say("### Browser processes (epochs)\n")
        say("An epoch is a browser process the lab knows to be new: the start, each crash (Safari reloads the tab in a new process) and each requested restart. "
            f"Restarts requested in this session: **{len(state.get('restarts') or [])}**.\n")
        say("| Process | Start | Reason | Steps, in order |\n|---:|---|---|---|")
        for e in epochs:
            say(f"| {e.get('n')} | {e.get('startedAt') or '—'} | {_cell(e.get('reason'))} | {', '.join(f'`{x}`' for x in e.get('steps') or []) or '—'} |")
        say("")

    # Every memory experiment.
    if memory_steps:
        say("### Experiments\n")
        say("| Step | Process | Outcome | Largest allocation that worked | Where it stopped | Error (literal) | Cap | GPU · Wasm peak (ledger) | File |\n|---|---:|---|---:|---|---|---|---|---|")
        for s in memory_steps:
            run = runs[s["id"]]
            if not run:
                say(f"| `{s['id']}` | {s.get('epoch', '—')} | {s.get('status')} (no result) | — | — | — | — | — | — |")
                continue
            largest = _largest_ok(run) if run.get("experiment") in ("gpu-rampa", "host-rampa") else None
            floor = "≥ " if largest and run.get("outcome") == "completou" else ""
            gpu_peak, wasm_peak = _ledger_peaks(run)
            cap = (run.get("teto") or {})
            cap_text = _mib(cap.get("bytes")) if cap.get("bytes") else ("no cap" if cap else "—")
            say(f"| `{s['id']}` | {s.get('epoch', '—')} | **{run.get('outcome') or '—'}** | {floor + _mib(largest) if largest else '—'} | {_cell(_where(run))[:160]} | "
                f"{_cell(run.get('erro'))[:160]} | {cap_text} | {gpu_peak} · {wasm_peak} | `{files[s['id']]}` |")
        say("")
        say("**Summary of each step** (the `resumo` the page wrote):\n")
        for s in memory_steps:
            run = runs[s["id"]]
            if run.get("resumo"):
                say(f"- `{s['id']}` — {_cell(run['resumo'])[:400]}")
        say("")

    # Wasm slots.
    slots = [s for s in memory_steps if (runs[s["id"]].get("experiment") in ("vagas", "vagas-navegacao"))]
    if slots:
        say("### Wasm memory slots (X1, X2)\n")
        say("| Step | Descriptor | Process (previously in it) | Memories created | Error of the next one (literal) | `ort` with these stuck | File |\n|---|---|---|---:|---|---|---|")
        for s in slots:
            run = runs[s["id"]]
            count = run.get("contagem") or {}
            ort = run.get("ortComEstasPresas") or {}
            before = ", ".join((run.get("epoch") or {}).get("before") or s.get("before") or []) or "none"
            ort_text = f"{ort.get('ok')}{' (' + ort['error'] + ')' if ort.get('error') else ''}" if ort else "—"
            say(f"| `{s['id']}` | `{json.dumps(run.get('descriptor') or count.get('descriptor'))}` | {s.get('epoch', '—')} ({_cell(before)[:120]}) | "
                f"{count.get('ok', '—') if run.get('outcome') != 'morreu' else 'morreu'} | {_cell(count.get('error'))[:140]} | {_cell(ort_text)[:120]} | `{files[s['id']]}` |")
        say("")
        for s in slots:
            run = runs[s["id"]]
            release = run.get("liberacao")
            if release:
                say(f"**Release after exhausting the `ort` slots** (`{files[s['id']]}`):\n")
                say("| When | `ort` memories created | Error | Collected by GC (ledger) |\n|---|---:|---|---:|")
                for r in release.get("semReferencias") or []:
                    say(f"| {r.get('seconds')} s after dropping the references and pressing the collector | {r.get('ok')} | {_cell(r.get('error'))[:140]} | {(r.get('ledger') or {}).get('collected', '—')} |")
                worker = release.get("worker") or {}
                inside = worker.get("noWorker") or {}
                say(f"| in a dedicated Worker | {inside.get('ok', '—')} | {_cell(inside.get('error'))[:140]} | — |")
                for r in worker.get("paginaAposTerminate") or []:
                    say(f"| on the page, {r.get('seconds')} s after `terminate()` | {r.get('ok')} | {_cell(r.get('error'))[:140]} | {(r.get('ledger') or {}).get('collected', '—')} |")
                say("")
            if run.get("experiment") == "vagas-navegacao":
                c, c10 = run.get("contagem") or {}, run.get("contagem10s") or {}
                say(f"**After navigation** (`{files[s['id']]}`): {c.get('ok', '—')} `ort` memory(ies) right on arrival"
                    f"{' (' + c['error'] + ')' if c.get('error') else ''}; {c10.get('ok', '—')} after 10 s and pressure on the collector.\n")

    # GPU process tolerance.
    writes = [s for s in memory_steps if runs[s["id"]].get("experiment") == "gpu-escrita"]
    for s in writes:
        run = runs[s["id"]]
        phases = run.get("phases") or {}
        a, b = phases.get("comEspera") or {}, phases.get("semEspera") or {}
        say(f"### GPU process and in-flight `writeBuffer` (`{files[s['id']]}`)\n")
        say("| Phase | Volume | Throughput | Detail | Device loss |\n|---|---:|---:|---|---|")
        say(f"| with a wait every 64 MiB | {_mib(a.get('bytes'))} | {_num(a.get('mbps'), 0, ' MB/s')} | 64 MiB group p50 {((a.get('groupMs') or {}).get('p50'))} ms | {_cell((a.get('lost') or {}).get('reason'))} |")
        say(f"| without waiting | {_mib(b.get('bytes'))} | enqueue {_num(b.get('mbpsEnfileirar'), 0, ' MB/s')} · effective {_num(b.get('mbpsEfetivo'), 0, ' MB/s')} | drain {_num(b.get('drainMs'), 0, ' ms')} | {_cell((b.get('lost') or {}).get('reason'))} |")
        if run.get("outcome") == "morreu":
            say(f"\nThe tab died: {_cell(_where(run))}.")
        say("")

    # OPFS → GPU.
    for kind in ("opfs-streaming", "opfs-monolitico"):
        for s in [x for x in memory_steps if runs[x["id"]].get("experiment") == kind]:
            run = runs[s["id"]]
            phases = run.get("phases") or {}
            sizes = [k for k in phases if k.endswith("MiB")]
            title = "OPFS streaming to the GPU (X5)" if kind == "opfs-streaming" else "Today's monolithic path (whole file into one Uint8Array)"
            say(f"### {title} (`{files[s['id']]}`)\n")
            if kind == "opfs-streaming":
                caps = phases.get("capacidades") or {}
                say(f"`createSyncAccessHandle` in the Worker: **{caps.get('syncAccessHandle', '—')}**; `createWritable`: {caps.get('createWritable', '—')}; kernel checks: {phases.get('kernelConfere', '—')}.\n")
                say("| File | Phase | Path | OPFS read | GPU upload | End to end | 64 MiB group p50 · max |\n|---|---|---|---:|---:|---:|---|")
                for size in sizes:
                    entry = phases[size]
                    w = entry.get("escrita") or {}
                    say(f"| {size} | write | {_cell(w.get('path'))} | — | — | {_num(w.get('mbps'), 0, ' MB/s')} | — |")
                    for p in (entry.get("anel") or {}).get("passes") or []:
                        m = p.get("mbps") or {}
                        g = p.get("groupMs") or {}
                        ok = (p.get("kernel") or {}).get("confere")
                        say(f"| {size} | ring 3 × 64 MiB, pass {p.get('pass')}{' (kernel ' + ('ok' if ok else 'DIVERGES') + ')' if p.get('kernel') else ''} | {_cell(p.get('path'))} | {_num(m.get('leituraOPFS'), 0, ' MB/s')} | {_num(m.get('envioGPU'), 0, ' MB/s')} | {_num(m.get('pontaAPonta'), 0, ' MB/s')} | {g.get('p50')} · {g.get('max')} ms |")
                    pl = entry.get("placas")
                    if pl:
                        m = pl.get("mbps") or {}
                        g = pl.get("groupMs") or {}
                        say(f"| {size} | {pl.get('slabs')} slab(s) of {pl.get('slabMiB')} MiB, resident | {_cell(pl.get('path'))} | {_num(m.get('leituraOPFS'), 0, ' MB/s')} | {_num(m.get('envioGPU'), 0, ' MB/s')} | {_num(m.get('pontaAPonta'), 0, ' MB/s')} | {g.get('p50')} · {g.get('max')} ms |")
            else:
                say("| File | Whole read (engines/fetch.js) | GPU upload (256 MiB slabs) | End to end |\n|---|---:|---:|---:|")
                for size in sizes:
                    entry = phases[size]
                    say(f"| {size} | {_num((entry.get('leitura') or {}).get('mbps'), 0, ' MB/s')} | {_num((entry.get('envio') or {}).get('mbps'), 0, ' MB/s')} | {_num((entry.get('pontaAPonta') or {}).get('mbps'), 0, ' MB/s')} |")
            if run.get("outcome") == "morreu":
                say(f"\n**The tab died** — {_cell(_where(run))}.")
            elif run.get("outcome") == "erro":
                say(f"\nError: {_cell(run.get('erro'))}")
            say("")

    # Ledgers of the test pages (X4).
    engine_steps = [s for s in steps if str(s.get("url", "")).startswith("/index.html")]
    with_ledger = [(s, runs[s["id"]]) for s in engine_steps if runs[s["id"]].get("ledgerTrace") is not None or (runs[s["id"]].get("partial") or {}).get("ledgerTrace")]
    if with_ledger:
        say("### Ledger of the test pages (X4)\n")
        say("GPU = bytes of buffers and textures created and neither destroyed nor collected, by `lab/hook.js`; Wasm = bytes of live Wasm memories.\n")
        say("| Step | Process | Outcome | Decisions | GPU live: 1st → last decision | GPU peak | Devices | Wasm live (peak) | `dispose()` | GPU after dispose | File |\n|---|---:|---|---:|---|---:|---:|---|---|---:|---|")
        for s, run in with_ledger:
            trace = run.get("ledgerTrace") or (run.get("partial") or {}).get("ledgerTrace") or []
            first, last = (trace[0], trace[-1]) if trace else ({}, {})
            ledger = run.get("ledger") or {}
            before, after = ledger.get("beforeDispose") or {}, ledger.get("afterDispose") or {}
            dispose = run.get("dispose") or {}
            outcome = run.get("outcome") or ("morreu" if s.get("status") == "crashed" else run.get("status"))
            say(f"| `{s['id']}` | {s.get('epoch', '—')} | {outcome} | {run.get('decisions') or (trace[-1].get('i') if trace else '—')} | "
                f"{first.get('gpuLiveMiB', '—')} → {last.get('gpuLiveMiB', '—')} MiB | {_mib((before.get('gpu') or {}).get('peakBytes'), 1) if before else (str(max((t.get('gpuPeakMiB') or 0) for t in trace)) + ' MiB' if trace else '—')} | "
                f"{(before.get('gpu') or {}).get('devicesCreated', '—')} | {_mib((before.get('wasm') or {}).get('liveBytes'), 1)} ({_mib((before.get('wasm') or {}).get('peakBytes'), 1)}) | "
                f"{'ok' if dispose.get('ok') else _cell((dispose.get('error') or {}).get('message') if dispose else '—')} {_num(dispose.get('ms'), 0, ' ms') if dispose else ''} | {_mib((after.get('gpu') or {}).get('liveBytes'), 1) if after else '—'} | `{files[s['id']]}` |")
        say("")

    # Memory of the browser's processes (desktop runner).
    if desktop and (desktop.get("desktopMemory") or {}).get("peaksByStep"):
        dm = desktop["desktopMemory"]
        say(f"### Memory of the browser processes (`{session}-desktop.json`)\n")
        browser = desktop.get("browser") or {}
        versions = browser.get("versions") or [browser.get("version")]
        method = ((dm.get("segments") or [{}])[0] or {}).get("method") or "—"
        say(f"{', '.join(_cell(v) for v in versions)}; {len(desktop.get('restarts') or [])} browser restart(s) requested by the lab. Method: {_cell(method)}.\n")
        say("| Step | GPU RSS | renderer RSS | GPU footprint | renderer footprint |\n|---|---:|---:|---:|---:|")
        for step, p in dm["peaksByStep"].items():
            say(f"| `{step}` | {_mib(p['rss'].get('gpu'))} | {_mib(p['rss'].get('renderer'))} | {_mib(p['footprint'].get('gpu'))} | {_mib(p['footprint'].get('renderer'))} |")
        total = dm.get("peaks") or {}
        say(f"\nPeak of the whole session: GPU RSS {_mib((total.get('rss') or {}).get('gpu'))}, renderer {_mib((total.get('rss') or {}).get('renderer'))}; "
            f"`phys_footprint_peak` GPU {_mib((total.get('footprintLifetimePeak') or {}).get('gpu'))}, renderer {_mib((total.get('footprintLifetimePeak') or {}).get('renderer'))}.\n")

    # Tiers for C-08.
    by_exp = {}
    for s in memory_steps:
        run = runs[s["id"]]
        by_exp.setdefault((run.get("experiment"), run.get("variant")), (s, run))
    def best(exp, variant=None):
        hit = by_exp.get((exp, variant))
        if not hit:
            return None, None, None
        s, run = hit
        return _largest_ok(run), run, files[s["id"]]
    gpu, gpu_run, gpu_file = best("gpu-rampa", "simples")
    host, host_run, host_file = best("host-rampa")
    ab, ab_run, ab_file = best("gpu-rampa", "ab256")
    wm, wm_run, wm_file = best("gpu-rampa", "wasm256")
    stream_step, stream = next(((s, r) for (e, _), (s, r) in by_exp.items() if e == "opfs-streaming"), (None, None))
    stream_file = files[stream_step["id"]] if stream_step else "—"
    stream_1g = None
    if stream:
        sizes = sorted((k for k in (stream.get("phases") or {}) if k.endswith("MiB")), key=lambda k: int(k[:-3]))
        if sizes:
            passes = ((stream["phases"][sizes[-1]].get("anel") or {}).get("passes") or [])
            if passes:
                stream_1g = f"{sizes[-1]}: {passes[-1].get('mbpsPassada')} MB/s per pass"
    if gpu or host:
        env = (gpu_run or host_run or {}).get("environment") or {}
        capped = lambda run: bool(run) and run.get("outcome") == "completou"
        def value(v, run):
            if v:
                return ("≥ " if capped(run) else "") + _mib(v)
            return "died without a confirmed step" if run and run.get("outcome") == "morreu" else "—"
        info = ((env.get("webgpu") or {}).get("adapter") or {}).get("info") or {}
        adapter = " ".join(str(info.get(k)) for k in ("vendor", "architecture", "device", "description") if info.get(k)) or None
        say("### Tiers for `C-08`\n")
        say(f"Device: `{_cell(env.get('userAgent'))}`; WebGPU adapter: {_cell(adapter)}.\n")
        say("| Measurement | Value | File |\n|---|---:|---|")
        say(f"| Largest GPU total that worked (simple ramp) | {value(gpu, gpu_run)} **[MEASURED]** | `{gpu_file}` |")
        say(f"| … after 256 MiB in an ArrayBuffer | {value(ab, ab_run)} **[MEASURED]** | `{ab_file}` |")
        say(f"| … after 256 MiB in a Wasm memory | {value(wm, wm_run)} **[MEASURED]** | `{wm_file}` |")
        say(f"| Largest ArrayBuffer total that worked | {value(host, host_run)} **[MEASURED]** | `{host_file}` |")
        say(f"| OPFS → GPU streaming, 3 × 64 MiB ring, last pass | {_cell(stream_1g)} **[MEASURED]** | `{stream_file}` |")
        base = min(v for v in (gpu, host) if v)
        say(f"| Candidate tier of weights + resident activations | {_mib(base * margin)} **[HYPOTHESIS: {margin:.0%} of the smallest measured maximum; the rule is this table's, the decision is C-08's]** | — |")
        if capped(gpu_run) or capped(host_run):
            say("\nA ramp that hit the test ceiling (desktop) measures only a floor: the real limit is larger.")
        say("")
