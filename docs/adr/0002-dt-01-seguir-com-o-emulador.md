# ADR 0002 — DT-01: proceed with the emulator only; measurement on real phones is discarded

- **Date:** 2026-11-21
- **Status:** accepted — 2026-11-21, after `T-08` and `T-09` were concluded
- **Fork:** `DT-01` from the [roadmap](../../ROADMAP.md#bifurcacoes) — "are the emulator results enough to decide?"
- **Decided by delegation of the owner.**

## Context

`DT-01` decides whether the `GT` gate can be closed with the Android emulator alone (`T-08`, `T-09`) or whether it is first necessary to measure on real devices (`T-02`: at least one mid-range Android, one entry-level Android and one iPhone).

## Evidence

Summary of `T-08` and `T-09` in the [milestone T report](../reports/teste-mobile.md) (sections 3 and 4), with the raw data in `bench/results/2026-11-21-emulador-macmini-*.json`: the measurement was made in the **arm64 Android emulator of the Mac mini**, with the same Chrome 133 as the Acer emulator, and complemented by the Safari of the iOS simulator (section 5). What the emulator and the simulator do **not** allow concluding:

- **Phone latency.** The emulator and the simulator run on a computer's processor (the Mac mini's Apple M1) and the GPU is emulated; all latency measured in them is indicative.
- **WebGPU on the phone.** The emulator's Chrome does not offer usable WebGPU in any configuration — without flags there is no adapter; with the unsafe flags there is an adapter, but no device ([MACMINI.md, section 7](../../bench/spike-mobile/MACMINI.md#7-android-emulator-on-the-mac-t-08)) — and the simulator's Safari does not deliver an adapter either. The engines' WebGPU path was only measured on the desktop.
- **Current Chrome.** The emulator's Chrome is the image's 133: updating it through the Play Store requires a Google account.

Resources available in this run: no phone connected to the computer or to the Mac mini (`adb devices` only lists the emulators) and no iPhone; on the Mac, only the iOS simulator.

## Branches

| Branch | What would be done | Effort | What is lost |
|---|---|---|---|
| (a) proceed with the emulator only | close `T-10`, `T-04` and `GT` with the emulator and desktop data | none additional | the GT latency criterion becomes "not measured"; WebGPU on Android is left without data |
| (b) also measure on real devices (`T-02`) | run the same page on three devices, twice per configuration | `S`, but it requires the devices and a person for the iPhone | — |

## Criterion applied

The owner's rule for this fork: without a real device, proceed with the emulator only, mark `T-02` as "discarded" and treat all latency as indicative.

## Decision

Branch **(a)**. `DT-01` becomes done and `T-02` becomes **discarded**. The emulator latency enters `T-04` as indicative, and the "is the decision fast?" criterion of the `GT` gate remains **not measured**.

## Consequences

- The `GT` gate is decided without the latency criterion and without WebGPU data on Android; the report lists these gaps.
- The recommendation to the owner is to measure on a real device as soon as there is one (the page and the runners already work: `bench/spike-mobile/run-android.mjs` works with any Android device connected via `adb`).

## How to revert

With devices available, reopen `T-02` (status `to do`), measure, and record in a new ADR that supersedes this one if the data change the `GT` verdict.
