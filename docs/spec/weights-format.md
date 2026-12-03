# Weights format v1

- **Status:** proposal of [RFC-0002](../rfcs/0002-formato-de-pesos-v1.md), in comments.
- **Activity:** `A-06` of the [roadmap](../../ROADMAP.md).
- **What it describes:** what the engine already reads, with nothing new. It is a profile of [safetensors](https://github.com/huggingface/safetensors) plus a manifest with the hash of each block. The files the engine reads today follow this format: the converter artifacts and the published Laya file, which the engine reads without conversion.

The words **must**, **must not** and **may** have the meaning of [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) (*MUST*, *MUST NOT*, *MAY*).

## 1. Overview

The weights of a model are two files:
1. **the weights file** (section 2): the tensors and a header that says where each one is;
2. **the manifest** (section 3): the size of the weights file, its SHA-256 and that of each fixed-size block.

The model catalog fixes the size and the SHA-256 of both. A reader verifies each block before using its bytes (section 5). Thus the weights can go through a network or untrusted storage and reach the GPU without the whole file staying in memory.

## 2. The weights file

### 2.1 Structure

| Bytes | Content |
|---|---|
| 0 to 7 | `N`, the header size in bytes, unsigned 64-bit integer, *little-endian* |
| 8 to 8 + N − 1 | the header: a JSON object in UTF-8 |
| 8 + N to the end | the data: the tensors, one after the other |

- `N` **must** be between 2 and 1,048,576 (1 MiB): the smallest JSON object, `{}`, has 2 bytes.
- The file **must** have at least 8 + N bytes.
- The header **may** end with spaces (0x20) after the object. Writers use them to align the data.
- A writer **must** pad the header so that 8 + N is a multiple of 8. A reader **must not** require this.

### 2.2 The header

- It **must** be valid JSON (RFC 8259) in valid UTF-8, and the top-level value **must** be an object.
- It **must not** have `NaN` or `Infinity`: they are not JSON.
- **Names are unique.** A writer **must not** repeat a name. A reader **must** reject a repeated name when its JSON parser can see it. Section 2.4 guarantees that a repetition with different *offsets* is always rejected.
- The optional key `__metadata__` **must** be an object whose values are strings.
- Every other key is the name of a tensor. The value **must** be an object with three fields:
  - `dtype`: one of the types of section 2.3;
  - `shape`: a list of integers ≥ 0 (the empty list is a scalar, of one element);
  - `data_offsets`: `[begin, end]`, integers with 0 ≤ `begin` ≤ `end`, in bytes, counted from the beginning of the data.
- Every integer **must** fit in 2⁵³ − 1: JavaScript readers do not represent more than that exactly.
- **An integer is a JSON number with an integer value.** A writer **must** write it without a fraction or an exponent (`2`). A reader **must** also accept `2.0` and `2e0`, which JSON does not distinguish from `2`, and **must** reject `1.5`.

### 2.3 The types

| `dtype` | Bytes per element | What it is |
|---|---|---|
| `F32` | 4 | IEEE 754 32-bit floating point |
| `F16` | 2 | IEEE 754 16-bit floating point |
| `BF16` | 2 | *bfloat16* |
| `I8` | 1 | 8-bit signed integer |
| `U8` | 1 | 8-bit unsigned integer |
| `I32` | 4 | 32-bit signed integer |

Every value of more than one byte is *little-endian*. A type outside this table makes the file invalid.

### 2.4 The data

- For each tensor, `end − begin` **must** equal the product of the `shape` times the bytes per element of the type.
- **Adjacent, with no gap or overlap.** Put in `begin` order, the first tensor **must** start at 0, and each one **must** start where the previous one ends. The order of the keys in the header does not matter.
- The file **must** end exactly at the end of the last tensor: size = 8 + N + the `end` of the last tensor.
- A tensor with zero elements occupies zero bytes.

### 2.5 Alignment

- A writer **must** put each large tensor at a file *offset* that is a multiple of 4 (`8 + N + begin`). That is what lets the reader send it to the GPU without a copy.
- A tensor outside that grid is valid, but a reader **may** reject one too large to copy into memory. The engine accepts up to 64 KiB: the published Laya file has a 2-byte bias that shifts the two following tensors.

### 2.6 The metadata the engine uses

| Key | Value |
|---|---|
| `q8Block` | how many elements a scale covers in `I8` matrices (default: `32`). An `I8` matrix named `x` carries the scales in `x_scale`, `F16` with shape `[rows, columns / q8Block]` |

The tensor names of each model family (ModernBERT, the Laya head) are in the engine ([`modernbert.js`](../../packages/engine/src/modernbert.js), [`laya.js`](../../packages/engine/src/models/laya.js)). They are not part of the format.

## 3. The manifest

A JSON object:

| Field | Value |
|---|---|
| `format` | `"som-weights"` |
| `formatVersion` | `0`: the revision of the manifest that this specification describes |
| `file` | the name of the weights file |
| `size` | the size of the weights file, in bytes |
| `sha256` | the SHA-256 of the whole file, in lowercase hexadecimal |
| `blockSize` | the block size, in bytes (the engine uses 4 MiB) |
| `blocks` | the SHA-256 of each block, in order; block `i` is the bytes `[i × blockSize, min((i + 1) × blockSize, size))` |
| `variant`, `model` | informational: the variant and the source model |

- `blockSize` **must** be a multiple of 4, from 4 bytes to 64 MiB: a block fits entirely in memory while its hash is verified, and goes straight up to the GPU.
- `blocks` **must** have ⌈`size` ÷ `blockSize`⌉ entries.
- A file whose bytes do not produce these hashes, or that size, is rejected with an integrity error. The same goes for a manifest that does not describe a file (the cases above).
- **The whole-file hash** (`sha256`) is what the catalog fixes for the weights file. The library verifies the manifest against the catalog before reading, and then the blocks prove the bytes. A streaming reader **may** not recompute the SHA-256 of the whole file: that would mean reading everything again.

## 4. Sections

The explicit *offsets* make each tensor a section. A reader **may** fetch or read a tensor on its own, by byte range (`Range` in HTTP, or a position in storage), without the rest of the file. The library does this:
- with the embedding table outside the GPU (`C-03`);
- with the layers out of core (`C-07`);
- with the file stored in 128 MiB parts (`A-02`).

The bytes read this way were already verified block by block when the file arrived.

## 5. Streaming reads

The reference reader ([`safetensors.js`](../../packages/engine/src/safetensors.js) and [`integrity.js`](../../packages/engine/src/integrity.js)):
- regroups the input into the blocks of the manifest;
- verifies the SHA-256 of each block before delivering its bytes;
- delivers each tensor chunk to its destination as soon as it arrives.

At most two blocks stay in memory, never the whole file (`K-03`).

## 6. Errors

A reader **must** reject the file, and **must not** deliver any tensor as valid, in the cases below:

| Class | Cases |
|---|---|
| **format** | file smaller than 8 bytes; `N` outside 2 to 1 MiB; file shorter than the header; header that is not UTF-8, not JSON or not an object; `__metadata__` with a value that is not a string; unknown type; invalid `shape` or `data_offsets`; size that does not match type × `shape`; gap or overlap; bytes after the last tensor; data that ends early |
| **integrity** | a block with a different SHA-256; the file with a different size; a manifest that does not describe a file (`blockSize` that is not a multiple of 4, wrong number of blocks, invalid fields); the whole file with a different SHA-256, for those who recompute it |

The reference reader gives `TypeError` or `RangeError` to the format ones and `IntegrityError` to the integrity ones. No other exception is accepted (section 7).

## 7. Conformance

- **The vectors** ([`tests/fixtures/weights-format/`](../../tests/fixtures/weights-format/)): small files, valid and invalid, each with the expected result in `vectors.json`. They are generated by [`tools/weights-format/vectors.py`](../../tools/weights-format/vectors.py).
- **An independent reader**, [`tools/weights-format/reader.py`](../../tools/weights-format/reader.py), written only from this specification, approves the vectors.
- **The engine's reader** approves the same vectors ([`weights-format.test.js`](../../packages/engine/test/weights-format.test.js)).
- **Fuzzing:** one hour of mutated inputs from the vectors against the engine's reader. It may only give the errors of section 6, never another exception nor a hang ([`fuzz-weights.mjs`](../../packages/engine/scripts/fuzz-weights.mjs)). In the hour measured on 2026-12-01, 60,169,970 inputs gave 604,544 accepted reads and only the errors of section 6 (`TypeError`, `RangeError` and `IntegrityError`), with no findings **[MEASURED]** ([result](../../bench/results/2026-12-01-a06-fuzzing.json)).
