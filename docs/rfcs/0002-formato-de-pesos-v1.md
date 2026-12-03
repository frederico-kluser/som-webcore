# RFC-0002 — The weights format v1

- **Status:** accepted on 2026-12-01 by the owner, sole maintainer, who closed the comment period opened in PR #75 (it would run until 2026-12-08) ahead of time to integrate the pending work. No objection had been recorded. With a single maintainer, he decides and records the reason ([governance](../../GOVERNANCE.md)); the decision can be reopened with new evidence.
- **Activity:** `A-06` of the [roadmap](../../ROADMAP.md).
- **The specification:** [`docs/spec/weights-format.md`](../spec/weights-format.md).
- **Decisions API surface:** no new name. What changes is a published file format: governance calls for an RFC.

## 1. Motivation

The engine reads the weights in a precise way: a safetensors profile, verified block by block by a manifest, in streaming, without the whole file in memory (`K-03`). This was only written in the code. Without a specification:
- another reader (Python, Rust, another browser) would have to guess the rules;
- a new converter would not know what the engine accepts;
- the edge cases were decided by the accident of the implementation.

When writing the specification, three of those cases showed up in the engine's reader, fixed in this PR:
- `__metadata__` was not checked: `null` or a number passed;
- a type with the name of an inherited property (`"constructor"`) was refused only by chance;
- a manifest could ask for blocks of any size, and the reader would allocate the whole block before checking.

## 2. Proposal

The specification describes what already exists, without a new format:
- **the weights file:** a safetensors profile. The JSON header comes first, the tensors flush against it, in the six types the engine reads, with the alignment and integer rules that JavaScript readers require;
- **the manifest:** the SHA-256 of each block, up to 64 MiB per block;
- **the sections:** the explicit *offsets* let you read a tensor on its own;
- **streaming reading** and the two error classes: format and integrity.

The files the engine reads today already follow the specification: the converter artifacts and the published Laya file, read without conversion. The manifest remains `formatVersion: 0`: the specification describes that revision, and no published file changes.

**Conformance:**
- 35 vectors (valid and invalid), in [`tests/fixtures/weights-format/`](../../tests/fixtures/weights-format/);
- an independent reader in Python ([`tools/weights-format/reader.py`](../../tools/weights-format/reader.py)), written only from the specification, passes all 35;
- the engine's reader passes the same 35, in chunks from 1 to 1 MiB bytes;
- one hour of *fuzzing* of the engine's reader, with no exception other than the specification's: 60,169,970 mutated inputs, no findings ([result](../../bench/results/2026-12-01-a06-fuzzing.json)).

## 3. Examples

```text
bytes 0–7   N = 0x0000000000000058                 (88, little-endian)
bytes 8–95  {"w":{"dtype":"F32","shape":[2,2],"data_offsets":[0,16]}}␠␠␠…
bytes 96–   16 bytes: the four F32 of w
```

```json
{ "format": "som-weights", "formatVersion": 0, "file": "model.safetensors", "size": 842609210,
  "sha256": "8911…", "blockSize": 4194304, "blocks": ["8ef9…", "4db4…", "…"] }
```

## 4. Alternatives

- **A format of our own (`.sombin`)**, which the initial architecture foresaw. Refused for now: safetensors already has explicit *offsets* and a readable header, and Laya's published weights already come in it. A format of our own would require converting and re-hosting 1.5 GB.
- **Hash of the whole file only at the end.** Refused: the reader would hand unverified bytes to the GPU. The per-block hash verifies first.
- **GGUF.** It is made for decoders; the engine is an encoder in WGSL, and safetensors is what the decision models publish.

## 5. Compatibility

- **No published file changes.** The manifests remain valid.
- **The engine's reader becomes stricter** in three cases that no real file has: metadata that is not text, inherited types and blocks above 64 MiB.

## 6. Open questions

- **A `formatVersion: 1`**, if the manifest ever gains fields (for example, named sections for separate download).
