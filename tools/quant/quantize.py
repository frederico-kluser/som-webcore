#!/usr/bin/env python3
"""As quantizações simuladas da análise `R-02` (qual versão do Laya o aparelho baixa e roda).

Só o numpy: a matemática da quantização, separada do modelo. Quem aplica ao Laya e mede é
`tools/quant/simulate.py`; a grade de 8 bits é a mesma de `tools/convert/convert.py` (o artefato que o
motor já lê: tabela de embeddings e matrizes do encoder em int8 simétrico, uma escala F16 por bloco de 32
valores de cada linha) e `tests/tools/test_quant.py` confere que as duas implementações concordam bit a bit.

Candidatas desta análise:

  q8      simétrico por bloco de 32 (a grade do conversor).
  q4      simétrico por bloco de 32 em 4 bits (só a tabela de embeddings; o formato do motor não lê I4).
  gptq    GPTQ por grupo (Frantar et al., 2022): a mesma grade simétrica por bloco de 32, mas com o erro
          de arredondamento de cada coluna compensado nas colunas seguintes pelo inverso da matriz de
          Gram das ativações de calibração. As escalas são estáticas, tiradas do peso original e
          arredondadas a F16 como o formato grava, para que a simulação meça a variante que o motor
          poderia ler sem mudar o formato.

`dequantized(weight, hessian)` devolve o peso já arredondado e desarredondado para F32: a simulação roda
o caminho F16 do modelo com esses valores, como o motor roda com o artefato. Nada aqui escreve arquivo.
"""

from __future__ import annotations

import numpy as np

BLOCKS = (32, 128)
DEFAULT_BLOCK = 32
Q8_MAX = 127
Q4_MAX = 7


def _blocks(table: np.ndarray, block: int) -> np.ndarray:
    """A tabela [linhas, colunas] em blocos [linhas, colunas / bloco, bloco]."""
    rows, cols = table.shape
    if cols % block:
        raise ValueError(f"a largura {cols} não é múltipla do bloco {block}")
    return table.astype(np.float32).reshape(rows, cols // block, block)


def _f16_scale(absmax: np.ndarray, qmax: int) -> np.ndarray:
    """A escala F16 do formato: max|x| / qmax, arredondada a F16 antes de quantizar."""
    return (absmax / np.float32(qmax)).astype(np.float16)


def _quantize(codes: np.ndarray, scale: np.ndarray, qmax: int) -> np.ndarray:
    """round(x / s) saturado em ±qmax, com as linhas de escala zero (linhas nulas) em zero."""
    rows, blocks, block = codes.shape
    s = scale.astype(np.float32)[:, :, None]
    with np.errstate(divide="ignore", invalid="ignore"):
        q = np.where(s > 0, np.rint(codes / np.where(s > 0, s, np.float32(1))), np.float32(0))
    return np.clip(q, -qmax, qmax).astype(np.int8).reshape(rows, blocks * block)


def quantize_q8(table: np.ndarray, block: int = DEFAULT_BLOCK) -> tuple[np.ndarray, np.ndarray]:
    """Simétrico em 8 bits por bloco, como `tools/convert/convert.py` (códigos int8, escalas F16)."""
    blocks = _blocks(table, block)
    scale = _f16_scale(np.abs(blocks).max(axis=2), Q8_MAX)
    return _quantize(blocks, scale, Q8_MAX), scale


def quantize_q4(table: np.ndarray, block: int = DEFAULT_BLOCK) -> tuple[np.ndarray, np.ndarray]:
    """Simétrico em 4 bits por bloco: códigos em [-7, 7], escalas F16. Só a tabela de embeddings."""
    blocks = _blocks(table, block)
    scale = _f16_scale(np.abs(blocks).max(axis=2), Q4_MAX)
    return _quantize(blocks, scale, Q4_MAX), scale


def dequantize(codes: np.ndarray, scale: np.ndarray, block: int = DEFAULT_BLOCK) -> np.ndarray:
    """O peso que o motor veria: código × escala, em F32 (a aritmética do projeto é F32)."""
    rows = codes.shape[0]
    cols = codes.shape[1]
    return (codes.astype(np.float32).reshape(rows, cols // block, block)
            * scale.astype(np.float32)[:, :, None]).reshape(rows, cols)


def plain_int8(weight: np.ndarray, block: int = DEFAULT_BLOCK) -> np.ndarray:
    """A grade do conversor aplicada ao peso, devolvida em F32: a referência do GPTQ."""
    codes, scale = quantize_q8(weight, block)
    return dequantize(codes, scale, block)


def gptq_int8(weight: np.ndarray, hessian: np.ndarray, block: int = DEFAULT_BLOCK, damp: float = 0.01,
              error_feedback: bool = True) -> np.ndarray:
    """GPTQ por grupo (bloco) em 8 bits simétrico, devolvido em F32.

    `weight` é [saída, entrada] e `hessian` é [entrada, entrada], a Gram das ativações de calibração que
    a camada recebeu (Σ x·xᵀ). As escalas saem do peso original, arredondadas a F16 como o formato grava.
    `damp` amortece a diagonal para a inversa existir com calibração pequena. `error_feedback=False`
    desliga a compensação do erro (só para medir o ganho dela; com a Hessiana identidade os dois caminhos
    dão a mesma grade).

    A implementação é a do artigo, com o bloco igual ao grupo de 32 do formato: a coluna j é arredondada,
    e o erro (w - q) / H⁻¹[j, j] vai para as colunas seguintes do bloco por H⁻¹[j, j+1:]; no fim do bloco,
    um produto de matrizes leva o erro acumulado às colunas dos blocos seguintes.
    """
    W = np.array(weight, dtype=np.float64, copy=True)
    H = np.array(hessian, dtype=np.float64, copy=True)
    if H.shape != (W.shape[1], W.shape[1]):
        raise ValueError(f"Hessiana com forma {H.shape} para um peso {W.shape}")
    rows, cols = W.shape
    codes, scale = quantize_q8(weight, block)
    del codes
    grid = np.asarray(scale, dtype=np.float64)  # [linhas, colunas / bloco]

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


# As três quantizações que a simulação aplica, por nome: a tabela e as matrizes do encoder.
QUANTIZERS = {"q8": quantize_q8, "q4": quantize_q4}


def dequantized(weight: np.ndarray, method: str = "q8", hessian: np.ndarray | None = None,
                block: int = DEFAULT_BLOCK) -> np.ndarray:
    """Um peso quantizado e desarredondado para F32, pelo método pedido."""
    if method in QUANTIZERS:
        codes, scale = QUANTIZERS[method](weight, block)
        return dequantize(codes, scale, block)
    if method == "gptq":
        if hessian is None:
            raise ValueError("o GPTQ precisa da Hessiana das ativações de calibração")
        return gptq_int8(weight, hessian, block)
    raise ValueError(f"método de quantização desconhecido: {method}")
