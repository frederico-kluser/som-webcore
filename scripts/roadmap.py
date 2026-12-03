#!/usr/bin/env python3
"""DAG of the SOM WebCore roadmap — graph validation and generation.

The source of truth is the activity TABLES in ROADMAP.md. Each row declares a
graph node:

    | `P-05` | **Short label** — description | `P-03`, `P-04` | deliverable | acceptance | M | to do |

This script, with no external dependencies:

  check   validates the graph (unique IDs, existing dependencies, no cycles,
          valid sizes and states, chained gates) and confirms that the generated
          blocks in ROADMAP.md are up to date;
  render  rewrites the generated blocks (Mermaid, waves, critical path and the
          prompt index, which marks which activities already have a prompt)
          between the markers `<!-- dag:begin:X -->` … `<!-- dag:end:X -->`;
  waves   prints the execution waves (what can run in parallel);
  json    exports the graph as JSON (for issues, boards and automation).

Usage:
  python3 scripts/roadmap.py check
  python3 scripts/roadmap.py render

Exit codes: 0 ok · 1 invalid graph or outdated blocks · 2 invalid usage.
"""

from __future__ import annotations

import json
import re
import sys
from collections import OrderedDict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ROADMAP = ROOT / "ROADMAP.md"

ID_RE = r"(?:[A-Z]{1,2}-\d{2}|G[0-9T])"
ROW_RE = re.compile(r"^\|\s*`(" + ID_RE + r")`\s*\|")
REF_RE = re.compile(r"`(" + ID_RE + r")`")
LABEL_RE = re.compile(r"\*\*(.+?)\*\*")
# Dependency with a condition: `DT-01` (if a real device) — only applies if the fork chooses that branch.
COND_RE = re.compile(r"`(" + ID_RE + r")`(?:\s*\(se ([^)]*)\))?")
PROMPT_RE = re.compile(r"<!-- prompt:(" + ID_RE + r") -->")

# Group (generated block) of each ID prefix.
GROUPS = OrderedDict(
    [
        ("M0", "Milestone M0 — Foundation and audit"),
        ("T", "Milestone T — API identical to Chrome's and test of the existing engine"),
        ("M1", "Milestone M1 — Proof of concept (v0.1.0)"),
        ("C", "Track C — Capacity: larger models without memory limits"),
        ("M2", "Milestone M2 — Alpha"),
        ("R", "Milestone R — Final stretch: the multilingual Laya on the device (v0.3.0)"),
        ("M3", "Milestone M3 — Beta"),
        ("M4", "Milestone M4 — v1.0.0"),
        ("S", "Track S — Standardization"),
        ("M5", "Milestone M5 — Post-1.0"),
    ]
)
PREFIX_GROUP = {"F": "M0", "T": "T", "P": "M1", "L": "M1", "K": "M1", "C": "C", "A": "M2", "R": "R", "B": "M3",
                "V": "M4", "S": "S", "X": "M5", "DT": "T", "DP": "M1", "DC": "C", "DA": "M2"}  # D?: forks of each group
# Group in progress (the current milestone). Since 2026-12-01, every open activity needs a prompt, in any group.
IN_PROGRESS = {"R"}
GATE_GROUP = {"G0": "M0", "GT": "T", "G1": "M1", "G2": "M2", "G3": "M3", "G4": "M4"}
# Order of the gates in time (GT comes between G0 and G1; IDs are never renumbered).
GATE_ORDER = ["G0", "GT", "G1", "G2", "G3", "G4"]

SIZES = {"S": 1, "M": 3, "L": 8, "XL": 13, "—": 0}
STATES = {"done", "in progress", "to do", "discarded"}
EXPECTED_COLUMNS = 7


class Node:
    def __init__(self, nid, label, deps, size, state, line, conds=None):
        self.id = nid
        self.label = label
        self.deps = deps
        self.conds = conds or {}
        self.size = size
        self.state = state
        self.line = line

    @property
    def group(self):
        if self.id in GATE_GROUP:
            return GATE_GROUP[self.id]
        return PREFIX_GROUP.get(self.id.split("-")[0], "?")

    @property
    def is_gate(self):
        return self.id in GATE_GROUP

    @property
    def is_fork(self):
        """Fork: a two-letter prefix starting with D (DT-01, DP-01)."""
        prefix = self.id.split("-")[0]
        return len(prefix) == 2 and prefix.startswith("D")

    @property
    def is_decision(self):
        return self.is_gate or self.is_fork


def split_row(line):
    cells = line.strip().strip("|").split("|")
    return [c.strip() for c in cells]


def parse(text):
    nodes = OrderedDict()
    errors = []
    for number, line in enumerate(text.splitlines(), start=1):
        match = ROW_RE.match(line)
        if not match:
            continue
        nid = match.group(1)
        cells = split_row(line)
        if len(cells) != EXPECTED_COLUMNS:
            errors.append(
                f"line {number}: `{nid}` has {len(cells)} columns; expected {EXPECTED_COLUMNS} "
                "(ID · Activity · Depends on · Deliverable · Acceptance criteria · Size · Status)"
            )
            continue
        label_match = LABEL_RE.search(cells[1])
        label = label_match.group(1) if label_match else cells[1][:40]
        prefix = nid.split("-")[0]
        decision = nid in GATE_GROUP or (len(prefix) == 2 and prefix.startswith("D"))
        if decision and "—" in cells[1]:
            # Gates and forks: the useful label is the question, not the word "Gate".
            label = cells[1].split("—", 1)[1].strip()
        pairs = COND_RE.findall(cells[2])
        deps = [dep for dep, _ in pairs]
        conds = {dep: cond.strip() for dep, cond in pairs if cond.strip()}
        if nid in nodes:
            errors.append(f"line {number}: duplicate ID `{nid}` (already defined on line {nodes[nid].line})")
            continue
        nodes[nid] = Node(nid, label, deps, cells[5], cells[6], number, conds)
    return nodes, errors


def validate(nodes):
    errors = []
    for node in nodes.values():
        if node.group == "?":
            errors.append(f"`{node.id}`: unknown prefix (use {', '.join(PREFIX_GROUP)}, G0–G4 or GT)")
        if node.size not in SIZES:
            errors.append(f"`{node.id}`: invalid size {node.size!r} (use S, M, L, XL or —)")
        if node.state not in STATES:
            errors.append(f"`{node.id}`: invalid state {node.state!r} (use {', '.join(sorted(STATES))})")
        if node.id in node.deps:
            errors.append(f"`{node.id}`: depends on itself")
        if len(set(node.deps)) != len(node.deps):
            errors.append(f"`{node.id}`: repeated dependency")
        for dep in node.deps:
            if dep not in nodes:
                errors.append(f"`{node.id}`: nonexistent dependency `{dep}`")
        if node.state == "done":
            for dep in node.deps:
                if dep in nodes and nodes[dep].state not in ("done", "discarded"):
                    errors.append(f"`{node.id}` is done, but its dependency `{dep}` is not")
        if node.is_decision and node.size != "—":
            errors.append(f"`{node.id}`: gate or fork has no size (use —)")
        for dep, cond in node.conds.items():
            if dep in nodes and not nodes[dep].is_decision:
                errors.append(f"`{node.id}`: the condition “if {cond}” can only come from a gate or a fork")
    roots = [n.id for n in nodes.values() if not n.deps]
    if len(roots) != 1:
        errors.append(f"the graph must have exactly one root; found: {', '.join(roots) or 'none'}")
    # Chained gates: G(n) has to be reachable from G(n-1).
    gates = [g for g in GATE_ORDER if g in nodes]
    for previous, current in zip(gates, gates[1:]):
        if previous not in ancestors(nodes, current):
            errors.append(f"gate `{current}` does not depend (directly or indirectly) on `{previous}`")
    order, cyclic = topo(nodes)
    if cyclic:
        errors.append("dependency cycle involving: " + ", ".join(f"`{n}`" for n in cyclic))
    return errors, order


def ancestors(nodes, nid):
    seen, stack = set(), list(nodes[nid].deps) if nid in nodes else []
    while stack:
        current = stack.pop()
        if current in seen or current not in nodes:
            continue
        seen.add(current)
        stack.extend(nodes[current].deps)
    return seen


def topo(nodes):
    indegree = {nid: 0 for nid in nodes}
    children = {nid: [] for nid in nodes}
    for node in nodes.values():
        for dep in node.deps:
            if dep in nodes:
                indegree[node.id] += 1
                children[dep].append(node.id)
    queue = [nid for nid in nodes if indegree[nid] == 0]
    order = []
    while queue:
        current = queue.pop(0)
        order.append(current)
        for child in children[current]:
            indegree[child] -= 1
            if indegree[child] == 0:
                queue.append(child)
    cyclic = [nid for nid in nodes if nid not in order]
    return order, cyclic


def levels(nodes, order):
    """Global level of each node = longest path (in edges) from the root."""
    level = {}
    for nid in order:
        deps = [d for d in nodes[nid].deps if d in level]
        level[nid] = 1 + max((level[d] for d in deps), default=-1)
    return level


def waves_for(nodes, order, group):
    level = levels(nodes, order)
    members = [nid for nid in order if nodes[nid].group == group]
    buckets = OrderedDict()
    for nid in sorted(members, key=lambda n: (level[n], order.index(n))):
        buckets.setdefault(level[nid], []).append(nid)
    return list(buckets.values())


def critical_path(nodes, order):
    """Path of greatest relative effort (size points) up to the last gate.

    Discarded activities do not happen: they stay out of the path. At open
    forks, the path follows the most expensive branch.
    """
    best = {}
    back = {}
    for nid in order:
        if nodes[nid].state == "discarded":
            continue
        weight = SIZES.get(nodes[nid].size, 0)
        deps = [d for d in nodes[nid].deps if d in best]
        if deps:
            parent = max(deps, key=lambda d: best[d])
            best[nid] = best[parent] + weight
            back[nid] = parent
        else:
            best[nid] = weight
            back[nid] = None
    gates = [g for g in GATE_ORDER if g in nodes]
    if not gates:
        return [], 0
    target = gates[-1]
    path = []
    current = target
    while current is not None:
        path.append(current)
        current = back[current]
    return list(reversed(path)), best[target]


def mermaid_id(nid):
    return nid.replace("-", "")


def render_group(nodes, order, group):
    members = [nid for nid in order if nodes[nid].group == group]
    external = []
    for nid in members:
        for dep in nodes[nid].deps:
            if nodes[dep].group != group and dep not in external:
                external.append(dep)
    lines = ["```mermaid", "flowchart LR"]
    for dep in external:
        lines.append(f'    {mermaid_id(dep)}(["{dep}"]):::ext')
    for nid in members:
        node = nodes[nid]
        label = node.label.replace('"', "'")
        if node.is_gate:
            lines.append(f'    {mermaid_id(nid)}{{{{"{nid} · {label}"}}}}:::gate')
        elif node.is_fork:
            lines.append(f'    {mermaid_id(nid)}{{"{nid} · {label}"}}:::fork')
        else:
            css = {"done": "done", "in progress": "doing", "discarded": "off"}.get(node.state, "todo")
            if css == "todo" and node.conds:
                css = "opt"  # optional branch: only happens if the fork chooses it
            lines.append(f'    {mermaid_id(nid)}["{nid} · {label}"]:::{css}')
    for nid in members:
        for dep in nodes[nid].deps:
            cond = nodes[nid].conds.get(dep)
            if cond:
                lines.append(f'    {mermaid_id(dep)} -.->|"if {cond}"| {mermaid_id(nid)}')
                continue
            arrow = "-.->" if nodes[dep].group != group else "-->"
            lines.append(f"    {mermaid_id(dep)} {arrow} {mermaid_id(nid)}")
    lines += [
        "    classDef done fill:#dcfce7,stroke:#16a34a,color:#14532d;",
        "    classDef doing fill:#fef9c3,stroke:#ca8a04,color:#713f12;",
        "    classDef todo fill:#eff6ff,stroke:#2563eb,color:#1e3a8a;",
        "    classDef gate fill:#fae8ff,stroke:#a21caf,color:#701a75;",
        "    classDef fork fill:#ffedd5,stroke:#ea580c,color:#7c2d12;",
        "    classDef opt fill:#f8fafc,stroke:#64748b,color:#334155,stroke-dasharray: 5 4;",
        "    classDef off fill:#f4f4f5,stroke:#d4d4d8,color:#a1a1aa;",
        "    classDef ext fill:#f4f4f5,stroke:#a1a1aa,color:#3f3f46,stroke-dasharray: 4 3;",
        "```",
        "",
    ]
    waves = waves_for(nodes, order, group)
    if waves:
        lines.append("**Execution waves** (activities in the same wave do not depend on each other):")
        lines.append("")
        for index, wave in enumerate(waves, start=1):
            lines.append(f"{index}. " + " · ".join(f"`{nid}`" for nid in wave))
    return "\n".join(lines)


def render_critical(nodes, order):
    path, points = critical_path(nodes, order)
    chain = " → ".join(f"`{nid}`" for nid in path)
    total = sum(SIZES.get(n.size, 0) for n in nodes.values() if n.state != "discarded")
    done = sum(SIZES.get(n.size, 0) for n in nodes.values() if n.state == "done")
    count_done = sum(1 for n in nodes.values() if n.state == "done")
    count_off = sum(1 for n in nodes.values() if n.state == "discarded")
    return "\n".join(
        [
            f"- **Nodes:** {len(nodes)} ({count_done} done, {count_off} discarded) · **edges:** {sum(len(n.deps) for n in nodes.values())}.",
            f"- **Relative effort:** {done}/{total} points completed, not counting the discarded ones (S=1, M=3, L=8, XL=13; gates=0).",
            f"- **Longest path to the last gate**, without the discarded activities and with the most expensive branch at each open fork ({points} points): {chain}.",
        ]
    )


def render_prompts(nodes, order, text):
    """The index of what is missing: each open activity, whether it can start and whether it has a prompt."""
    prompts = set(PROMPT_RE.findall(text))
    anchors = set(re.findall(r'<a id="([^"]+)"></a>', text))
    lines = [
        "| Activity | Status | Can start? | Prompt |",
        "|---|---|---|---|",
    ]
    for nid in order:
        node = nodes[nid]
        if node.state in ("done", "discarded"):
            continue
        waiting = [d for d in node.deps if d in nodes and nodes[d].state not in ("done", "discarded")]
        ready = "yes" if not waiting else "no: waiting for " + ", ".join(f"`{d}`" for d in waiting)
        anchor = "p-" + nid.lower()
        if nid in prompts:
            mark = f"✅ [prompt](#{anchor})" if anchor in anchors else "✅"
        else:
            mark = "— missing (the check fails)"
        label = node.label.replace("|", "/")
        lines.append(f"| `{nid}` · {label} | {node.state} | {ready} | {mark} |")
    return "\n".join(lines)


BLOCK_RE = re.compile(r"(<!-- dag:begin:([A-Za-z0-9]+) -->\n)(.*?)(<!-- dag:end:\2 -->)", re.S)


def regenerate(text, nodes, order):
    missing = []

    def replace(match):
        key = match.group(2)
        if key == "critical":
            body = render_critical(nodes, order)
        elif key == "prompts":
            body = render_prompts(nodes, order, text)
        elif key in GROUPS:
            body = render_group(nodes, order, key)
        else:
            missing.append(key)
            return match.group(0)
        return match.group(1) + body.rstrip("\n") + "\n" + match.group(4)

    return BLOCK_RE.sub(replace, text), missing


def read_roadmap():
    """Reads ROADMAP.md normalized to LF; also returns the on-disk line-ending style."""
    raw = ROADMAP.read_bytes().decode("utf-8")
    newline = "\r\n" if "\r\n" in raw else "\n"
    return raw.replace("\r\n", "\n"), newline


def write_roadmap(text, newline):
    """Writes preserving the line-ending style the file already had."""
    data = text.replace("\n", newline) if newline != "\n" else text
    ROADMAP.write_bytes(data.encode("utf-8"))


def load():
    if not ROADMAP.exists():
        print("Error: ROADMAP.md not found — Fix: run from a complete clone of the repository.")
        sys.exit(1)
    text, _ = read_roadmap()
    nodes, errors = parse(text)
    if not nodes:
        errors.append("no activity found in the ROADMAP.md tables")
        return text, nodes, errors, []
    more, order = validate(nodes)
    return text, nodes, errors + more, order


def cmd_check():
    text, nodes, errors, order = load()
    if not errors:
        rendered, unknown = regenerate(text, nodes, order)
        for key in unknown:
            errors.append(f"unknown generated block: dag:begin:{key}")
        # It needs a prompt and acceptance criteria: every open activity (neither done nor discarded).
        prompts = set(PROMPT_RE.findall(text))
        for node in nodes.values():
            needs = node.state not in ("done", "discarded")
            if needs and node.id not in prompts:
                errors.append(f"`{node.id}` has no prompt — add `<!-- prompt:{node.id} -->` with the prompt and the validation")
        present = {match[1] for match in BLOCK_RE.findall(text)}
        for key in list(GROUPS) + ["critical", "prompts"]:
            has_nodes = key in ("critical", "prompts") or any(n.group == key for n in nodes.values())
            if has_nodes and key not in present:
                errors.append(f"missing the generated block `<!-- dag:begin:{key} -->` in ROADMAP.md")
        if rendered != text:
            errors.append(
                "generated blocks out of date with respect to the tables — "
                "Fix: python3 scripts/roadmap.py render"
            )
    for error in errors:
        print(f"ERROR roadmap: {error}")
    if errors:
        print(f"\nFAILURE: {len(errors)} error(s) in the roadmap DAG")
        return 1
    print(
        f"OK: valid roadmap DAG ({len(nodes)} nodes, "
        f"{sum(len(n.deps) for n in nodes.values())} edges, no cycles, blocks up to date)"
    )
    return 0


def cmd_render():
    text, nodes, errors, order = load()
    if errors:
        for error in errors:
            print(f"ERROR roadmap: {error}")
        print("\nError: invalid graph — Fix: correct the tables before generating the blocks.")
        return 1
    rendered, unknown = regenerate(text, nodes, order)
    for key in unknown:
        print(f"WARN  unknown block ignored: {key}")
    if rendered != text:
        write_roadmap(rendered, read_roadmap()[1])
        print("ROADMAP.md: generated blocks updated")
    else:
        print("ROADMAP.md: blocks were already up to date")
    return 0


def cmd_waves():
    _, nodes, errors, order = load()
    if errors:
        for error in errors:
            print(f"ERROR roadmap: {error}")
        return 1
    for group, title in GROUPS.items():
        waves = waves_for(nodes, order, group)
        if not waves:
            continue
        print(title)
        for index, wave in enumerate(waves, start=1):
            print(f"  wave {index}: " + ", ".join(wave))
    path, points = critical_path(nodes, order)
    print(f"critical path ({points} points): " + " -> ".join(path))
    return 0


def cmd_json():
    _, nodes, errors, order = load()
    if errors:
        for error in errors:
            print(f"ERROR roadmap: {error}", file=sys.stderr)
        return 1
    payload = [
        {
            "id": n.id,
            "label": n.label,
            "group": n.group,
            "depends_on": n.deps,
            "size": n.size,
            "state": n.state,
            "gate": n.is_gate,
        }
        for n in (nodes[nid] for nid in order)
    ]
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0


COMMANDS = {"check": cmd_check, "render": cmd_render, "waves": cmd_waves, "json": cmd_json}


def main(argv):
    if len(argv) != 2 or argv[1] not in COMMANDS:
        print(__doc__)
        return 2
    return COMMANDS[argv[1]]()


if __name__ == "__main__":
    sys.exit(main(sys.argv))
