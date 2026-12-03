# Changelog

All notable changes to **som-webcore** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

- Versions are tagged as `v<MAJOR>.<MINOR>.<PATCH>` from `main`.
- Entries are generated from [Conventional Commits](https://www.conventionalcommits.org/)
  at release time (see `cliff.toml` and the release automation in `.github/workflows/`).
- Compare views: <https://github.com/frederico-kluser/som-webcore/compare/>

## [Unreleased]

<!--
  [Unreleased]: https://github.com/frederico-kluser/som-webcore/compare/v0.2.0...HEAD
-->

## [0.3.0] - 2026-12-01

### ⚠ Breaking Changes
- **core:** `score` questions as in Chrome 160.0.8195 (A-12) (#88) ([a562d43](https://github.com/frederico-kluser/som-webcore/commit/a562d43)): a `score` question now requires 2 to 11 explicit `options` and the result gives `score` = Σ i·pᵢ, from 0 to N − 1, in place of `expectedScore` ([RFC-0003](docs/rfcs/0003-score-como-no-chrome-160-8195.md)). Migration: rename `expectedScore` to `score`, subtract 1 from the values that came from the default scale `"1"`–`"5"`, and write the `options` of every `score` question.

### Features
- **playground:** the Decisions API playground (R-07) (#94) ([d05bef1](https://github.com/frederico-kluser/som-webcore/commit/d05bef1))
- **playground:** the download animations in React (R-06) (#93) ([1b0ee8d](https://github.com/frederico-kluser/som-webcore/commit/1b0ee8d))
- **quant:** the Laya quantization analysis (R-02) (#90) ([0d2187e](https://github.com/frederico-kluser/som-webcore/commit/0d2187e))
- **eval:** the multilingual Laya evaluation in English (R-08) (#87) ([744e9d8](https://github.com/frederico-kluser/som-webcore/commit/744e9d8))
- **playground:** local demo with server, QR code and local cache (#86) ([ff7e33d](https://github.com/frederico-kluser/som-webcore/commit/ff7e33d))
- **core:** download progress in the library (R-04) (#84) ([30162e2](https://github.com/frederico-kluser/som-webcore/commit/30162e2))
- **models:** one model and the synthetic Laya in CI (R-01) (#82) ([b22c539](https://github.com/frederico-kluser/som-webcore/commit/b22c539))

### Documentation
- **roadmap:** the final stretch almost all in main (#92) ([d755bf5](https://github.com/frederico-kluser/som-webcore/commit/d755bf5))
- **bench:** browser matrix with the multilingual Laya (R-09) (#91) ([657d742](https://github.com/frederico-kluser/som-webcore/commit/657d742))
- **rfcs:** RFC-0006, download progress (R-03) (#83) ([a745271](https://github.com/frederico-kluser/som-webcore/commit/a745271))
- **roadmap:** a complete card for every open activity (#81) ([4cf88cc](https://github.com/frederico-kluser/som-webcore/commit/4cf88cc))
- **roadmap:** the final stretch as a DAG, with prompts and criteria (#80) ([df11d5e](https://github.com/frederico-kluser/som-webcore/commit/df11d5e))

### Build & CI
- scheduled Laya weights and fuzzing (R-10) (#85) ([a89d567](https://github.com/frederico-kluser/som-webcore/commit/a89d567))

## [0.2.0] - 2026-12-01

### Features
- **models:** only the multilingual Laya in the catalog (ADR 0014) (#78) ([dbebebf](https://github.com/frederico-kluser/som-webcore/commit/dbebebf))
- **engine:** the v1 weights format, conformance and fuzzing (A-06) (#75) ([b46ced9](https://github.com/frederico-kluser/som-webcore/commit/b46ced9))
- **engine:** the model above the device band, out of core (C-07) (#76) ([809ac3c](https://github.com/frederico-kluser/som-webcore/commit/809ac3c))
- **core:** the model by the device memory band (C-08) (#71) ([3893a4b](https://github.com/frederico-kluser/som-webcore/commit/3893a4b))
- **eval:** pt-BR evaluation set and Laya measurements (C-09) (#77) ([7eeab85](https://github.com/frederico-kluser/som-webcore/commit/7eeab85))
- the threat model, strict CSP and CI audit (A-09) (#74) ([8343ded](https://github.com/frederico-kluser/som-webcore/commit/8343ded))
- **core:** the alpha npm package, with the bundlers and the examples (A-08) (#72) ([4e2127f](https://github.com/frederico-kluser/som-webcore/commit/4e2127f))
- **core:** a step down on out-of-memory and on the dead tab (A-04) (#70) ([f1465c9](https://github.com/frederico-kluser/som-webcore/commit/f1465c9))
- **core:** the decision survives GPU loss (A-04) (#69) ([e7a5a92](https://github.com/frederico-kluser/som-webcore/commit/e7a5a92))
- the Laya embedding table off the GPU (C-03) (#68) ([29513b6](https://github.com/frederico-kluser/som-webcore/commit/29513b6))
- **core:** OPFS as model storage (A-02) (#67) ([193d17e](https://github.com/frederico-kluser/som-webcore/commit/193d17e))
- **bench:** browser matrix, with Firefox 160 (A-05) (#66) ([0a6a2a5](https://github.com/frederico-kluser/som-webcore/commit/0a6a2a5))

### Bug Fixes
- **deps:** cross-spawn 7.1.2 (GHSA-ghv9-86vm-4v8m) (#73) ([b2456a7](https://github.com/frederico-kluser/som-webcore/commit/b2456a7))

### Documentation
- **rfcs:** RFC-0003, score questions as in Chrome 160.0.8195 (#55) ([335aaed](https://github.com/frederico-kluser/som-webcore/commit/335aaed))

## [0.1.0] - 2026-12-01

### Features
- **core:** one download serves every site (A-11) (#64) ([ac5d1a1](https://github.com/frederico-kluser/som-webcore/commit/ac5d1a1))
- **engine:** 8-bit weights in the matrices; measured Laya q8 (C-04) (#61) ([fa2cfa8](https://github.com/frederico-kluser/som-webcore/commit/fa2cfa8))
- the multilingual Laya in the browser, chosen by language (C-04) (#59) ([c52ce85](https://github.com/frederico-kluser/som-webcore/commit/c52ce85))
- the Laya runs in the browser, with parity (C-04) (#58) ([65751c5](https://github.com/frederico-kluser/som-webcore/commit/65751c5))
- **demo:** public demo on GitHub Pages (P-13) (#48) ([3a91a03](https://github.com/frederico-kluser/som-webcore/commit/3a91a03))
- **bench:** pinned ONNX Runtime Web baseline (P-12) (#47) ([310195c](https://github.com/frederico-kluser/som-webcore/commit/310195c))
- **bench:** benchmark harness and report schema (P-11) (#46) ([7a71464](https://github.com/frederico-kluser/som-webcore/commit/7a71464))
- **core:** DecisionModel on the engine, in a worker (K-05) (#45) ([3b52817](https://github.com/frederico-kluser/som-webcore/commit/3b52817))
- **engine:** WebGPU decision engine, loading and memory (K-02..K-04) (#44) ([a6aca14](https://github.com/frederico-kluser/som-webcore/commit/a6aca14))
- **tools:** PyTorch oracle and golden corpus (P-04) (#50) ([84f65d9](https://github.com/frederico-kluser/som-webcore/commit/84f65d9))
- **core:** decision contract v0 (RFC-0001) over a backend (#41) ([9ac0c40](https://github.com/frederico-kluser/som-webcore/commit/9ac0c40))
- **models:** pin TS-Ettin-17M in the catalog with verified download (#37) ([7dd67b4](https://github.com/frederico-kluser/som-webcore/commit/7dd67b4))
- **lab:** real-device lab with QR code (#21) ([286675a](https://github.com/frederico-kluser/som-webcore/commit/286675a))
- **spike:** iOS Safari in the simulator and running via the Mac mini (#14) ([b2d99f3](https://github.com/frederico-kluser/som-webcore/commit/b2d99f3))
- **spike:** milestone T test page and reference (#11) ([390d765](https://github.com/frederico-kluser/som-webcore/commit/390d765))
- **spike:** pins the Decisions API surface and prepares the emulator (#9) ([f6b293a](https://github.com/frederico-kluser/som-webcore/commit/f6b293a))
- open-source foundation, CoALA memory and README whitepaper (#1) ([68603e4](https://github.com/frederico-kluser/som-webcore/commit/68603e4))

### Bug Fixes
- **lab:** reopen Safari when Wasm runs out of memory (#24) ([8fea8db](https://github.com/frederico-kluser/som-webcore/commit/8fea8db))
- **lab:** new tab every 3 ONNX Runtime sessions (#23) ([238dcf9](https://github.com/frederico-kluser/som-webcore/commit/238dcf9))
- **lab:** each step in a tab navigation, not in an iframe (#22) ([3aa70f4](https://github.com/frederico-kluser/som-webcore/commit/3aa70f4))
- **docs:** align model matrix parameters (#4) ([3e327d0](https://github.com/frederico-kluser/som-webcore/commit/3e327d0))
- **docs:** reconcile architecture, units and d1-omni facts (#2) ([08ac856](https://github.com/frederico-kluser/som-webcore/commit/08ac856))

### Documentation
- **roadmap:** C-02 canceled; C-03 only with the Laya (#63) ([2949b14](https://github.com/frederico-kluser/som-webcore/commit/2949b14))
- **reports:** the Laya under the iPhone profile and in the emulator (C-04) (#62) ([f7a83ef](https://github.com/frederico-kluser/som-webcore/commit/f7a83ef))
- only System One models; for now, only the Laya (#60) ([8ccce00](https://github.com/frederico-kluser/som-webcore/commit/8ccce00))
- one download serves every site (ADR 0012, A-11) (#57) ([16d4b01](https://github.com/frederico-kluser/som-webcore/commit/16d4b01))
- latency is not a ceiling, not even above 1 s (#56) ([590622a](https://github.com/frederico-kluser/som-webcore/commit/590622a))
- **standards:** alignment with the Decisions API (S-02) (#54) ([0109fc1](https://github.com/frederico-kluser/som-webcore/commit/0109fc1))
- **adr:** DA-01, without WebGPU the library responds unavailable (#53) ([a11b46c](https://github.com/frederico-kluser/som-webcore/commit/a11b46c))
- top rule, run the Laya and the LFM3 in the browser (#51) ([4b482eb](https://github.com/frederico-kluser/som-webcore/commit/4b482eb))
- **reports:** PoC report and G1 gate (P-14, G1) (#49) ([ca8e19a](https://github.com/frederico-kluser/som-webcore/commit/ca8e19a))
- **research:** model ladder checked at the source on 2026-11-25 (#40) ([a0cfc2f](https://github.com/frederico-kluser/som-webcore/commit/a0cfc2f))
- **fork:** base of the lightweight engine fork and memory audit (K-01) (#36) ([ff05ce6](https://github.com/frederico-kluser/som-webcore/commit/ff05ce6))
- **roadmap:** C-01 done without the JetsamEvent confirmation (#35) ([f0b1eed](https://github.com/frederico-kluser/som-webcore/commit/f0b1eed))
- **research:** tab limit and iPhone forensic analysis (#33) ([d6f60f2](https://github.com/frederico-kluser/som-webcore/commit/d6f60f2))
- **roadmap:** larger models without memory caps (#31) ([18a6ddd](https://github.com/frederico-kluser/som-webcore/commit/18a6ddd))
- **readme:** milestone T completed and the next step (#30) ([7a6bc3d](https://github.com/frederico-kluser/som-webcore/commit/7a6bc3d))
- **lab:** the iPhone still needs a QR code for the fixed token (#28) ([8a5b877](https://github.com/frederico-kluser/som-webcore/commit/8a5b877))
- **relatorios:** report on the run via the Mac mini (#20) ([9f88680](https://github.com/frederico-kluser/som-webcore/commit/9f88680))
- **adr:** DP-01 — fork of the existing lightweight engine (#19) ([cf08239](https://github.com/frederico-kluser/som-webcore/commit/cf08239))
- **roadmap:** close milestone T — window and GT gate (#18) ([0567f40](https://github.com/frederico-kluser/som-webcore/commit/0567f40))
- **spike:** Mac mini plan for iOS Safari (#13) ([7bff87a](https://github.com/frederico-kluser/som-webcore/commit/7bff87a))
- **reports:** final report of the autonomous run (#12) ([b6d6f3f](https://github.com/frederico-kluser/som-webcore/commit/b6d6f3f))
- **roadmap:** verified environment and adjustments from the findings (#8) ([43b9777](https://github.com/frederico-kluser/som-webcore/commit/43b9777))
- **roadmap:** Chrome-identical API, forks and prompts (#7) ([72239e3](https://github.com/frederico-kluser/som-webcore/commit/72239e3))
- **roadmap:** phone test before choosing the engine (#6) ([42a708a](https://github.com/frederico-kluser/som-webcore/commit/42a708a))
- **roadmap:** roadmap as a DAG, research audit and methodology (#5) ([c19e00f](https://github.com/frederico-kluser/som-webcore/commit/c19e00f))

### Tests
- **core:** worker lifecycle and 10,000 decisions (A-01) (#52) ([38ccfce](https://github.com/frederico-kluser/som-webcore/commit/38ccfce))
- **emulador:** WebGPU in the Android emulator and test environment on the Acer (#42) ([0cf3e44](https://github.com/frederico-kluser/som-webcore/commit/0cf3e44))
- **lab:** memory budget per device (C-01) (#34) ([7bd6fd6](https://github.com/frederico-kluser/som-webcore/commit/7bd6fd6))
- **lab:** three rounds on the real iPhone (#27) ([9b62bcf](https://github.com/frederico-kluser/som-webcore/commit/9b62bcf))
- **spike:** T-03 on the native API and the DT-01 and DT-02 forks (#17) ([0ecb4ec](https://github.com/frederico-kluser/som-webcore/commit/0ecb4ec))
- **spike:** T-01 in desktop Chrome on the Mac and WebGPU in T-09 (#16) ([255e4bf](https://github.com/frederico-kluser/som-webcore/commit/255e4bf))
- **spike:** T-08 in the Mac mini's Android emulator (#15) ([71e67b7](https://github.com/frederico-kluser/som-webcore/commit/71e67b7))

### Build & CI
- **workspace:** add npm workspace, code CI and WebGPU parity (#38) ([fd15709](https://github.com/frederico-kluser/som-webcore/commit/fd15709))
- **governanca:** branch-name ruleset without the default parameter (#32) ([d81c0d5](https://github.com/frederico-kluser/som-webcore/commit/d81c0d5))

### Chores
- **coala:** memory indexes ADRs, reports and the bench (#29) ([e7747b8](https://github.com/frederico-kluser/som-webcore/commit/e7747b8))
- **repo:** LF line endings across the whole repository (#26) ([bdf6bf2](https://github.com/frederico-kluser/som-webcore/commit/bdf6bf2))
- **repo:** language hygiene and release disabled (#3) ([78e313e](https://github.com/frederico-kluser/som-webcore/commit/78e313e))