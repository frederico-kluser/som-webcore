# ADR 0017 — G2: proceed with caveats

- **Date:** 2026-12-02
- **Status:** accepted — 2026-12-02
- **Fork:** gate `G2` of the [roadmap](../../ROADMAP.md#g2) — proceed, iterate or pivot
- **Decided by delegation from the owner** ([roadmap, forks](../../ROADMAP.md#bifurcacoes)); the owner's decision is recorded in `reports/plano-fechamento-2026-12-02.md` (outside the repository, as it is a local report).

## Context

`G2` closes M2 (alpha): is there enough evidence to grow? The criteria were written in the [roadmap](../../ROADMAP.md#g2) and include parity in the three engines, second visit without network, `device.lost`, memory, published npm and ≥ 6 combinations with ≥ 2 real phones. On 2026-12-02 the owner decided: macOS Safari is measured on the Mac mini; Android stays **only in the emulator**; npm stays **postponed**; the functional evidence from the real iPhone is accepted. This ADR applies the criteria with those decisions — without silently reinterpreting them.

## Evidence

The [alpha report](../reports/alpha.md) brings the six-combination matrix and the raw data; the [compatibility matrix](../reports/compat-matrix.md) has the parity and the times. In summary **[MEASURED]**:

- **Six combinations:** stable Chrome, Edge, Chrome Canary and Firefox on the Acer; Chromium 160 in the Android emulator; Safari 27.2 on the Mac mini. Parity from 7.22e-6 to 1.73e-5 and top-1 156/156 in all.
- **macOS Safari:** parity of 7.22e-6, p50/p95 of 198/757 ms and 269.5 MB of live GPU; the probe confirms WebGPU over Metal ([raw result](../../bench/results/2026-12-02-a05-sonda-safari-macmini.json)).
- **Real iPhone:** the local demo ran end to end (678.21 MB, decision on the device), without parity/times on iOS.
- **Second visit, `device.lost` and OPFS:** covered by `A-02` and `A-04` in Canary, in the emulator and in Firefox; not repeated in Safari/iOS in this round.
- **npm:** postponed by the owner's decision; the library is not installable through `npm install`.
- **Threat model:** published ([`docs/guides/security.md`](../guides/security.md)); no open issue on 2026-12-02.

## Decision

**Proceed, with caveats.** `G2` becomes `done`; M3 opens. The caveats, accepted by the owner:

1. **No physical Android** in this cycle (`C-10` is still in progress and the gap is written down).
2. **No published npm** (`R-13` is postponed; it does not block M3).
3. **iOS without parity/times** — only the functional evidence from the owner's iPhone.
4. **20 sessions on the real iPhone** not measured; the emulated profile covers the test.

## Criterion applied

| G2 criterion | Status |
|---|---|
| Parity in Chromium (Windows, emulated and physical Android), WebKit (macOS and iOS) and Gecko | **partial** — physical Android and iOS measured only functionally |
| Second visit without network | **met** in Canary/emulator/Firefox; not repeated in Safari/iOS |
| `device.lost` forced | **met** in Canary and in the emulator (A-04) |
| Weights never materialized whole | **met** (OPFS, 4 MiB blocks; A-02 tests) |
| No memory lock-ups on the iPhone (20 sessions) | **partial** — 2 sessions per run; 20 in the emulated profile |
| Published npm package | **not met** — postponed by the owner's decision |
| Download progress and local demo on a real phone | **met** on the owner's iPhone |
| ≥ 6 combinations, ≥ 2 real phones, threat model, no P0 | **6 combinations and threat model met; 1 real phone (iPhone); no P0** |

## Consequences

- M3 opens; M3's activities become available in the roadmap.
- `R-13` stays open as a postponed dependency; `publish.yml` and the `package.json` files stay ready for when the owner resumes.
- `C-10` is still in progress; `G3` will need a decision on whether to keep the physical Android requirement.
- The parity/times on iOS Safari can be measured when there is automation on the iPhone or a second device; they do not reopen this gate on their own.
- No activity is discarded by this ADR.
