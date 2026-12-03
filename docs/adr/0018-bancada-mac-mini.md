# ADR 0018 — The Mac mini as a Safari bench

- **Date:** 2026-12-02
- **Status:** accepted — 2026-12-02
- **Decided by the owner** in the 2026-12-02 Plannotator (answer to the question "Safari on macOS": use the `macmini` skill and run there).

## Context

[ADR 0007](0007-ambiente-de-teste-no-acer.md) fixed the Acer as the test environment and said that the Mac mini was not used. That left `A-05` without macOS Safari and WebKit without measurement. On 2026-12-02 the owner authorized using the Mac mini as a Safari bench.

## Decision

The **Mac mini M1** (`minim1`, macOS 27.2, Safari 27.2, `/Volumes/Ext2TB`) becomes the bench for **Safari and WebKit on macOS**, with the rules of the `macmini` skill:

- the code continues to be developed on the Acer and tested on the Mac mini, with `git pull` in the external HD clone;
- everything belonging to the project stays on the external HD; the internal disk keeps ≥ 50 GiB free;
- Safari is measured on **real macOS**, not in the iOS simulator (which has no WebGPU);
- the matrix run uses the bench mode `lab=no-gesture` while Safari's "Allow Remote Automation" permission is not authorized; the production path does not change.

## Consequences

- `A-05` closes macOS Safari with parity and times ([compatibility matrix](../reports/compat-matrix.md)); iOS Safari remains only with the functional evidence from the owner's iPhone.
- `R-09` comes to have six browsers.
- No paid device farm is needed for macOS Safari in this cycle.
- ADR 0007's rule "the Mac mini is not used" is superseded by this one, for Safari; the rest of ADR 0007 remains in force.
