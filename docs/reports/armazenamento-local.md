# Local model storage (`A-02`)

Activity `A-02` of the [roadmap](../../ROADMAP.md): the production storage of models in the browser. **OPFS becomes the primary storage.** Files are named by SHA-256, the weights are checked block by block already during the download, an interrupted download resumes, and the quota is checked beforehand. Tested on Chrome Canary, on the Android emulator's Chromium and on Firefox. Measured on 2026-12-01 on this machine ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Labels as in the [methodology](../METHODOLOGY.md#rotulos).

## 1. How it works

[`packages/core/src/opfs-store.js`](../../packages/core/src/opfs-store.js), with the same contract as the previous storage in Cache Storage ([`store.js`](../../packages/core/src/store.js)): `has`, `download`, `bytes`, `stream`, `share` and `forget`.

- **Names by SHA-256** from the catalog, in the `som-models-v1` folder of OPFS: a new revision of a model is a new name. A large file is stored in 128 MiB parts (`<sha256>.<i>`).
- **Each part is written whole or not kept.** The `FileSystemWritableFileStream` only writes on `close()` and is aborted on any error. An interrupted download keeps the parts it finished and resumes at the first missing one, with a byte range (`Range`).
- **The weights are checked already during the download**, block by block against the manifest: the same 4 MiB blocks that the engine checks again before the GPU (K-03). A wrong block stops the download with `IntegrityError`, and nothing of that part is kept. Small files are checked by the full SHA-256.
- **The quota is checked beforehand** (`navigator.storage.estimate()`). A model that does not fit fails right away, with a `QuotaExceededError`, and not halfway through the download. The first download asks for persistent storage (`navigator.storage.persist()`).
- **A model is only here if all its parts are**, each with its size. If the browser deletes the storage (Safari does so after 7 days without interaction **[REPORTED]**), the model goes back to appearing as "downloading", and the next `create()` downloads it again, without an error.
- **Without OPFS, or with OPFS refused** (Firefox in private browsing, for example), everything goes to the previous Cache Storage, without breaking. The models that a previous version saved in Cache Storage are still read from there, without a new download.
- **The file never stays whole in JS memory:** it passes one 4 MiB block at a time.
- **Shared storage between sites** (`A-11`) works as before. The weights that come from there also go through block-by-block verification.

The counters (`opfs`, `ranges`, `blocksVerified`, `shared`) appear in the engine diagnostics, in `store`.

## 2. Tests

Eight unit tests, with an in-memory OPFS ([`opfs-store.test.js`](../../packages/core/test/opfs-store.test.js)), cover each acceptance item:
- the download in parts, with each block checked, and the second visit without a request;
- the resume at the right part, after a broken range;
- a corrupted block caught during the download, and a stored file that got damaged caught on read;
- the `QuotaExceededError` before any request;
- the storage deleted and downloaded again;
- OPFS missing or refused;
- the previous Cache Storage read without a download;
- the shared weights checked and a damaged shared one refused.

**In the browser**, with the English Laya (842 MB, 7 parts, 201 blocks) **[MEASURED]**:

| Where | What | Result | File |
|---|---|---|---|
| Chrome Canary 160, Intel UHD | first visit | OPFS, 7 ranges, 201 blocks checked during the download, 842 MB over the network | [`…-a02-opfs-canary-intel-visita1`](../../bench/results/2026-12-01-a02-opfs-canary-intel-visita1.json) |
| Chrome Canary 160, Intel UHD | second visit | `availability()` already `"available"`, **0 bytes of weights over the network**, first decision in 4.8 s | [`…-visita2`](../../bench/results/2026-12-01-a02-opfs-canary-intel-visita2.json) |
| Chrome Canary 160, Intel UHD | the browser killed 4 s after the start of the download, and a new visit | 5 parts saved; the new visit downloaded only the 2 that were missing (2 ranges, 41 blocks, **171.5 MB instead of 842.6**); parity 156/156, Δp ≤ 1.47e-5 | [`…-interrompido-2`](../../bench/results/2026-12-01-a02-opfs-canary-interrompido-2.json) |
| Chromium 160, Android emulator | first visit | OPFS, 7 ranges, 201 blocks, parity 156/156 | [`…-a02-opfs-emulador-chromium160-visita1`](../../bench/results/2026-12-01-a02-opfs-emulador-chromium160-visita1.json) |
| Chromium 160, Android emulator | second visit | `"available"`, 0 bytes of weights over the network, first decision in 13.7 s, parity 156/156 | [`…-visita2`](../../bench/results/2026-12-01-a02-opfs-emulador-chromium160-visita2.json) |
| Firefox 160 | first and second visit (TS-Ettin, 22 MB) | OPFS, 6 blocks checked; on the second, `"available"` and 0 bytes of weights | [`…-a02-opfs-firefox160-ts-visita1`](../../bench/results/2026-12-01-a02-opfs-firefox160-ts-visita1.json), [`…-visita2`](../../bench/results/2026-12-01-a02-opfs-firefox160-ts-visita2.json) |

The insufficient quota and the deletion by Safari remain covered by the unit tests: filling a real browser's disk, or waiting 7 days in Safari, does not fit in one run.

## 3. What does not change

- The integrity chain: the engine checks the blocks again, against the same manifest, before the GPU.
- The library contract: the first visit still needs a user gesture, as in Chrome, and no decision makes a network request.
- The previous Cache Storage is still read, and it is still the path where there is no OPFS.
