#!/usr/bin/env python3
"""The simulated quantizations of analysis `R-02` (which version of the Laya the device downloads and runs).

numpy only: the quantization math, separated from the model. What applies it to the Laya and measures is
`tools/quant/simulate.py`; the 8-bit grid is the same as `tools/convert/convert.py` (the artifact the
engine already reads: embedding table and encoder matrices in symmetric int8, one F16 scale per block of 32
values of each row) and `tests/tools/test_quant.py` checks that the two implementations agree bit for bit.

Candidates of this analysis:

  q8      symmetric per block of 32 (the converter's grid).
  q4      symmetric per block of 32 in 4 bits (only the embedding table; the engine's format does not read I4).
  gptq    GPTQ per group (Frantar et al., 2022): the same symmetric grid per block of 32, but with the
          rounding error of each column compensated in the following columns by the inverse of the
          Gram matrix of the calibration activations. The scales are static, taken from the original weight and
          rounded to F16 as the format writes them, so that the simulation measures the variant the engine
          could read without changing the format.

`dequantized(weight, hessian)` returns the weight already rounded and de-rounded to F32: the simulation runs
the F16 path of the model with those values, as the engine runs with the artifact. Nothing here writes a file.
"""

from __future__ import annotations

import numpy as np

BLOCKS = (32, 128)
DEFAULT_BLOCK = 32
Q8_MAX = 127
Q4_MAX = 7


def _blocks(table: np.ndarray, block: int) -> np.ndarray:
    """The [rows, columns] table in [rows, columns / block, block] blocks."""
    rows, cols = table.shape
    if cols % block:
        raise ValueError(f"the width {cols} is not a multiple of the block {block}")
    return table.astype(np.float32).reshape(rows, cols // block, block)


def _f16_scale(absmax: np.ndarray, qmax: int) -> np.ndarray:
    """The format's F16 scale: max|x| / qmax, rounded to F16 before quantizing."""
    return (absmax / np.float32(qmax)).astype(np.float16)


def _quantize(codes: np.ndarray, scale: np.ndarray, qmax: int) -> np.ndarray:
    """round(x / s) saturated at ±qmax, with zero-scale rows (null rows) at zero."""
    rows, blocks, block = codes.shape
    s = scale.astype(np.float32)[:, :, None]
    with np.errstate(divide="ignore", invalid="ignore"):
        q = np.where(s > 0, np.rint(codes / np.where(s > 0, s, np.float32(1))), np.float32(0))
    return np.clip(q, -qmax, qmax).astype(np.int8).reshape(rows, blocks * block)


def quantize_q8(table: np.ndarray, block: int = DEFAULT_BLOCK) -> tuple[np.ndarray, np.ndarray]:
    """Symmetric 8-bit per block, like `tools/convert/convert.py` (int8 codes, F16 scales)."""
    blocks = _blocks(table, block)
    scale = _f16_scale(np.abs(blocks).max(axis=2), Q8_MAX)
    return _quantize(blocks, scale, Q8_MAX), scale


def quantize_q4(table: np.ndarray, block: int = DEFAULT_BLOCK) -> tuple[np.ndarray, np.ndarray]:
    """Symmetric 4-bit per block: codes in [-7, 7], F16 scales. Only the embedding table."""
    blocks = _blocks(table, block)
    scale = _f16_scale(np.abs(blocks).max(axis=2), Q4_MAX)
    return _quantize(blocks, scale, Q4_MAX), scale


def dequantize(codes: np.ndarray, scale: np.ndarray, block: int = DEFAULT_BLOCK) -> np.ndarray:
    """The weight the engine would see: code × scale, in F32 (the project's arithmetic is F32)."""
    rows = codes.shape[0]
    cols = codes.shape[1]
    return (codes.astype(np.float32).reshape(rows, cols // block, block)
            * scale.astype(np.float32)[:, :, None]).reshape(rows, cols)


def plain_int8(weight: np.ndarray, block: int = DEFAULT_BLOCK) -> np.ndarray:
    """The converter's grid applied to the weight, returned in F32: the reference for GPTQ."""
    codes, scale = quantize_q8(weight, block)
    return dequantize(codes, scale, block)


def gptq_int8(weight: np.ndarray, hessian: np.ndarray, block: int = DEFAULT_BLOCK, damp: float = 0.01,
              error_feedback: bool = True) -> np.ndarray:
    """GPTQ per group (block) in symmetric 8 bits, returned in F32.

    `weight` is [output, input] and `hessian` is [input, input], the Gram of the calibration activations the
    layer received (Σ x·xᵀ). The scales come from the original weight, rounded to F16 as the format writes them.
    `damp` damps the diagonal so that the inverse exists with a small calibration. `error_feedback=False`
    turns off the error compensation (only to measure its gain; with the identity Hessian the two paths
    give the same grid).

    The implementation is the paper's, with the block equal to the format's group of 32: column j is rounded,
    and the error (w - q) / H⁻¹[j, j] goes to the following columns of the block by H⁻¹[j, j+1:]; at the end of the block,
    a matrix product carries the accumulated error to the columns of the following blocks.
    """
    W = np.array(weight, dtype=np.float64, copy=True)
    H = np.array(hessian, dtype=np.float64, copy=True)
    if H.shape != (W.shape[1], W.shape[1]):
        raise ValueError(f"Hessian with shape {H.shape} for a weight {W.shape}")
    rows, cols = W.shape
    codes, scale = quantize_q8(weight, block)
    del codes
    grid = np.asarray(scale, dtype=np.float64)  # [rows, columns / block]

    d = np.diag(H).copy()
    alive = d > 0
    d[~alive] = np.median(d[alive]) if alive.any() else 1.0
    H[np.diag_indices(cols)] += damp * d
    Hinv = np.linalg.inv(H)

    Q = np.empty_like(W)
    buffer = np.empty((rows, block), dtype=np.float64)
    error = np.empty((rows, block), dtype=np.float64)
    for base in range(0, cols, block):
        end = min(base + block, cols)
        width = end - base
        for j in range(base, end):
            w = W[:, j]
            s = grid[:, j // block]
            safe = np.where(s > 0.0, s, 1.0)
            q = np.clip(np.rint(w / safe), -Q8_MAX, Q8_MAX) * safe
            q[s <= 0.0] = 0.0
            Q[:, j] = q
            if not error_feedback:
                continue
            e = (w - q) / Hinv[j, j]
            error[:, j - base] = e
            rest = end - j - 1
            if rest:
                np.multiply(e[:, None], Hinv[j, j + 1:end][None, :], out=buffer[:, :rest])
                W[:, j + 1:end] -= buffer[:, :rest]
        if error_feedback and end < cols:
            W[:, end:] -= error[:, :width] @ Hinv[base:end, end:]
    return Q.astype(np.float32)


# The three quantizations the simulation applies, by name: the table and the encoder matrices.
QUANTIZERS = {"q8": quantize_q8, "q4": quantize_q4}


def dequantized(weight: np.ndarray, method: str = "q8", hessian: np.ndarray | None = None,
                block: int = DEFAULT_BLOCK) -> np.ndarray:
    """A weight quantized and de-rounded to F32, by the requested method."""
    if method in QUANTIZERS:
        codes, scale = QUANTIZERS[method](weight, block)
        return dequantize(codes, scale, block)
    if method == "gptq":
        if hessian is None:
            raise ValueError("GPTQ needs the Hessian of the calibration activations")
        return gptq_int8(weight, hessian, block)
    raise ValueError(f"unknown quantization method: {method}")
