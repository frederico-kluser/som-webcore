#!/usr/bin/env python3
"""A análise de quantização da atividade `R-02`: qual versão do Laya multilíngue o aparelho baixa e roda.

Compara, com o MESMO enquadramento do oráculo (`tools/reference/laya.py`), as probabilidades de cada
candidata contra as do F16 publicado (`tests/fixtures/laya-multilingual/reference.json`), nas 338
requisições válidas do corpus dourado, e mede acurácia e ECE nos conjuntos de avaliação: a C-09
(`tools/eval-ptbr/`) e, quando ele existe no ramo, o inglês da R-08 (`tools/eval-en/`). O caminho é o do
relatório do Laya, seção 7: carregar o F16, quantizar e desarredondar os tensores para F32 e rodar o
caminho F16 do modelo. A fidelidade da simulação é provada pela candidata (a): a 1 thread, ela reproduz o
oráculo bit a bit; a 8 threads, o piso de medição fica em ~2e-5.

    .venv/Scripts/python.exe -I tools/quant/simulate.py                     # todas as candidatas, corpus inteiro
    .venv/Scripts/python.exe -I tools/quant/simulate.py --limit 12 --candidates a,b   # uma olhada rápida
    .venv/Scripts/python.exe -I tools/quant/simulate.py --no-residency      # sem o plano de GPU do motor

Candidatas (`--candidates`):

  a   F16 publicado: a base, sem quantização; valida o caminho de medição.
  b   8 bits simétrico por bloco de 32: a grade de `tools/convert/convert.py` (tabela e matrizes).
  d   8 bits calibrado: GPTQ por grupo de 32 nas matrizes e a tabela na grade de (b).
  e   precisão mista: tabela de embeddings e atenção em F16, MLP em 8 bits (a grade de b).
  f8  tabela de embeddings em 8 bits no host (fora da GPU, C-03), o resto F16.
  f4  tabela de embeddings em 4 bits no host, o resto F16.
  ep  variante extra: matrizes do encoder em 8 bits GPTQ e tabela em F16 — a tentativa de caber no
      orçamento gastando menos download, e a que o formato do motor aceita sem mudança.

Só o relatório e a ADR decidem; este script mede. Nada aqui escreve pesos em disco.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import platform
import subprocess
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "reference"))
sys.path.insert(0, str(ROOT / "tools" / "quant"))
sys.path.insert(0, str(ROOT / "tools" / "eval-ptbr"))

import numpy as np  # noqa: E402

import evaluate as c09  # noqa: E402
import laya as ref  # noqa: E402
import quantize as qz  # noqa: E402

CORPUS = ROOT / "tests" / "fixtures" / "corpus" / "corpus.json"
FIXTURE = ROOT / "tests" / "fixtures" / "laya-multilingual" / "reference.json"
CALIBRATION = ROOT / "tools" / "quant" / "calibration.json"
Q8_PARITY = ROOT / "bench" / "results" / "2026-12-01-laya-multilingue-q8-paridade-dawn-rtx-4070.json"
C09_RESULTS = ROOT / "tools" / "eval-ptbr" / "results" / "laya-multilingual.json"
EN_RESULTS = ROOT / "tools" / "eval-en" / "results" / "laya-multilingual.json"
RESULTS = ROOT / "bench" / "results"
MODEL = "laya-multilingual"
BLOCK = 32          # o bloco do formato q8 do motor (e de b, d, e, ep)
NEAR_TIE = 0.01     # a margem do orçamento de variante (METHODOLOGY §6)
BUDGET = {"dpMax": 0.03, "top1Clear": 0.99, "margin": NEAR_TIE}

# A política de cada candidata: o que vai em F16, o que vai em 8 bits e por qual quantização.
#   emb: tabela de embeddings; attn: attn.Wqkv e attn.Wo; mlp: mlp.Wi e mlp.Wo, em cada camada.
CANDIDATES = {
    "a": {"label": "F16 publicado (a base)", "emb": "f16", "attn": "f16", "mlp": "f16",
          "about": "o arquivo publicado, sem quantização; valida o caminho de medição"},
    "b": {"label": "8 bits simétrico por bloco de 32 (o conversor)", "emb": "q8", "attn": "q8", "mlp": "q8",
          "about": "a grade de tools/convert/convert.py, já medida na C-04 e nesta análise"},
    "d": {"label": "8 bits calibrado GPTQ, grupo de 32", "emb": "q8", "attn": "gptq", "mlp": "gptq",
          "about": "GPTQ nas matrizes, calibrado fora do corpus e da C-09; a tabela fica na grade de (b)"},
    "e": {"label": "Precisão mista: tabela e atenção em F16, MLP em 8 bits", "emb": "f16", "attn": "f16", "mlp": "q8",
          "about": "os grupos que a C-04 mostrou sensíveis em F16, o resto na grade de (b)"},
    "f8": {"label": "Tabela de embeddings em 8 bits no host, o resto F16", "emb": "q8", "attn": "f16", "mlp": "f16",
           "about": "a tabela já fica fora da GPU (C-03): muda o download, não a memória da GPU"},
    "f4": {"label": "Tabela de embeddings em 4 bits no host, o resto F16", "emb": "q4", "attn": "f16", "mlp": "f16",
           "about": "como (f8), em 4 bits; o formato atual do motor não lê I4 (A-07 teria de estendê-lo)"},
    "ep": {"label": "Matrizes do encoder em 8 bits GPTQ, tabela em F16 (extra)", "emb": "f16", "attn": "gptq", "mlp": "gptq",
           "about": "a tentativa de caber no orçamento com menos download; o formato do motor já aceita"},
}
ORDER = list(CANDIDATES)

EMB = "encoder.embeddings.tok_embeddings.weight"
MATRIX_SUFFIXES = (".attn.Wqkv.weight", ".attn.Wo.weight", ".mlp.Wi.weight", ".mlp.Wo.weight")
LINEARS = {".attn.Wqkv.weight": "attn.Wqkv", ".attn.Wo.weight": "attn.Wo",
           ".mlp.Wi.weight": "mlp.Wi", ".mlp.Wo.weight": "mlp.Wo"}

_CKPT = None
_F16_CATALOG = None


def english_evaluation():
    """O conjunto da R-08 (`tools/eval-en/`), quando ele existe neste ramo; o mesmo `core` do pt-BR."""
    import importlib.util

    path = ROOT / "tools" / "eval-en" / "evaluate.py"
    if not path.exists():
        return None
    spec = importlib.util.spec_from_file_location("evaluate_en", path)
    module = importlib.util.module_from_spec(spec)
    sys.modules["evaluate_en"] = module
    spec.loader.exec_module(module)
    return module


def evaluation_sets() -> list[tuple[str, object]]:
    """Os conjuntos de avaliação medidos: a `C-09` (pt-BR) e, depois da R-08, o inglês."""
    sets = [("pt-BR", c09)]
    english = english_evaluation()
    if english is not None:
        sets.append(("en", english))
    return sets


# ----------------------------------------------------------------------------- dados do projeto
def load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def ckpt():
    global _CKPT
    if _CKPT is None:
        _CKPT = ref.checkpoint_of(MODEL)
    return _CKPT


def corpus_items(tk, max_seq_len: int) -> list[dict]:
    """As requisições válidas do corpus, enquadradas como o oráculo as enquadra."""
    out = []
    for request in load_json(CORPUS)["requests"]:
        if not request.get("apiValid"):
            continue
        question = request["question"]
        prefix, positions = ref.build_prefix(tk, question, max_seq_len)
        ids, truncated = ref.build_sequence(tk, prefix, request["input"], max_seq_len)
        out.append({"id": request["id"], "ids": ids, "positions": positions,
                    "qtype": ref.LAYA_QTYPE[question["type"]], "truncated": truncated})
    return out


def eval_items(module, tk, max_seq_len: int) -> list[dict]:
    """Os itens de um conjunto de avaliação (C-09 ou R-08), enquadrados como as ferramentas os enquadram."""
    out = []
    for item in module.items():
        question = item["question"]
        prefix, positions = ref.build_prefix(tk, question, max_seq_len)
        ids, truncated = ref.build_sequence(tk, prefix, item["input"], max_seq_len)
        out.append({"id": item["id"], "item": item, "ids": ids, "positions": positions,
                    "qtype": ref.LAYA_QTYPE[question["type"]], "truncated": truncated})
    return out


def calibration_items(tk, max_seq_len: int) -> list[dict]:
    """O conjunto de calibração próprio (fora do corpus e da C-09), no mesmo enquadramento."""
    out = []
    for request in load_json(CALIBRATION)["requests"]:
        question = request["question"]
        prefix, positions = ref.build_prefix(tk, question, max_seq_len)
        ids, truncated = ref.build_sequence(tk, prefix, request["input"], max_seq_len)
        out.append({"id": request["id"], "ids": ids, "positions": positions,
                    "qtype": ref.LAYA_QTYPE[question["type"]], "truncated": truncated})
    return out


def tokenizer():
    from transformers import AutoTokenizer

    return ref.Tokenizer(AutoTokenizer.from_pretrained(str(ckpt().tokenizer)))


# ----------------------------------------------------------------------------- o modelo
def build_modules(state):
    """O mesmo grafo de tools/reference/laya.py: o encoder do config, a cabeça e o scorer dos pesos."""
    import torch
    import torch.nn as nn
    from transformers import AutoConfig, AutoModel

    config = AutoConfig.from_pretrained(str(ckpt().config.parent))
    config.reference_compile = False
    encoder = AutoModel.from_config(config, attn_implementation="eager")
    part = lambda prefix: {k[len(prefix):]: v for k, v in state.items() if k.startswith(prefix)}  # noqa: E731
    encoder.load_state_dict(part("encoder."), strict=True)
    d = config.hidden_size
    layer = nn.TransformerEncoderLayer(d, max(1, d // 64), 4 * d, 0.0, batch_first=True, norm_first=True)
    head = nn.TransformerEncoder(layer, 2, enable_nested_tensor=False)
    head.load_state_dict(part("head."), strict=True)
    type_emb = nn.Embedding(3, d)
    type_emb.load_state_dict(part("type_emb."), strict=True)
    scorer = nn.Sequential(nn.LayerNorm(d), nn.Linear(d, d), nn.GELU(), nn.Linear(d, 1))
    scorer.load_state_dict(part("scorer."), strict=True)
    for module in (encoder, head, type_emb, scorer):
        module.eval()
    return encoder, head, type_emb, scorer


def f16_state():
    """Os pesos publicados em F16, como tensores torch (sem cópia em F32: a memória fica para o modelo)."""
    from safetensors.torch import load_file

    return load_file(str(ckpt().weights))


def f16_catalog() -> dict:
    """Nome, forma e dtype de cada tensor do arquivo publicado, sem carregar o corpo."""
    global _F16_CATALOG
    if _F16_CATALOG is None:
        from safetensors import safe_open

        catalog = {}
        with safe_open(str(ckpt().weights), framework="np") as handle:
            for name in handle.keys():
                entry = handle.get_slice(name)
                catalog[name] = {"shape": tuple(entry.get_shape()), "dtype": entry.get_dtype()}
        _F16_CATALOG = catalog
    return _F16_CATALOG


# ----------------------------------------------------------------------------- a medição
def logits_of(modules, item: dict) -> list[float]:
    """Uma requisição: o mesmo caminho do oráculo (encoder, type embedding, cabeça, scorer)."""
    import torch

    encoder, head, type_emb, scorer = modules
    ids = torch.tensor([item["ids"]])
    h = encoder(input_ids=ids, attention_mask=torch.ones_like(ids)).last_hidden_state
    h = h + type_emb(torch.tensor([item["qtype"]]))[:, None, :]
    for layer in head.layers:
        h = layer(h)
    return [float(x) for x in scorer(h[0, item["positions"], :]).squeeze(-1).tolist()]


def predict(modules, items: list[dict], progress: str = "") -> list[dict]:
    """As probabilidades de cada item, com a temperatura publicada (rl_agent_config.json)."""
    temperatures = [max(float(t), 1e-3) for t in load_json(ckpt().agent)["temperature"]]
    out = []
    started = time.time()
    for n, item in enumerate(items):
        logits = logits_of(modules, item)
        z = [v / temperatures[item["qtype"]] for v in logits]
        top = max(z)
        e = [math.exp(v - top) for v in z]
        out.append({"id": item["id"], "probs": [v / sum(e) for v in e], "logits": logits,
                    "tokens": len(item["ids"]), "truncated": item["truncated"]})
        if progress and (n + 1) % 100 == 0:
            print(f"  {progress} {n + 1}/{len(items)} ({time.time() - started:.0f} s)", file=sys.stderr, flush=True)
    return out


def corpus_metrics(predictions: list[dict]) -> tuple[dict, list[dict]]:
    """Δp contra o oráculo F16 por requisição e top-1 com a margem da referência ≥ 0,01."""
    fixture = {r["id"]: r for r in load_json(FIXTURE)["requests"]}
    rows = []
    for prediction in predictions:
        oracle = fixture[prediction["id"]]
        ref_p = oracle["probabilities"]
        cand_p = prediction["probs"]
        labels = list(oracle["decision"]["probabilities"])  # as opções, na ordem da API
        dp = max(abs(a - b) for a, b in zip(cand_p, ref_p))
        ref_top = max(range(len(ref_p)), key=lambda i: (ref_p[i], -i))
        cand_top = max(range(len(cand_p)), key=lambda i: (cand_p[i], -i))
        rows.append({"id": prediction["id"], "dp": dp, "agree": cand_top == ref_top,
                     "refMargin": oracle["margin"], "refLabel": oracle["decision"]["label"],
                     "refTopLabel": labels[ref_top], "candTopLabel": labels[cand_top]})
    dps = np.array([r["dp"] for r in rows], dtype=np.float64)
    clear = [r for r in rows if r["refMargin"] >= NEAR_TIE]
    top1_clear = [r for r in clear if r["agree"]]
    summary = {
        "n": len(rows),
        "dp": {"median": float(np.percentile(dps, 50, method="linear")),
               "p99": float(np.percentile(dps, 99, method="linear")),
               "max": float(dps.max())},
        "worst": rows[int(dps.argmax())]["id"],
        "overBudget": int((dps > BUDGET["dpMax"]).sum()),
        "clear": len(clear),
        "top1Clear": len(top1_clear),
        "top1ClearFraction": len(top1_clear) / len(clear) if clear else None,
        "top1All": sum(1 for r in rows if r["agree"]) / len(rows),
    }
    return summary, rows


def eval_metrics(module, predictions: list[dict], items: list[dict]) -> dict:
    """Acurácia e ECE num conjunto de avaliação, pela própria avaliação (bootstrap, ECE, validação cruzada)."""
    run = {
        "model": MODEL, "revision": ckpt().provenance.get("revision", ""),
        "weightsSha256": ckpt().provenance.get("weightsSha256", ""),
        "temperature": [float(t) for t in load_json(ckpt().agent)["temperature"]],
        "maxSeqLen": ckpt().max_seq_len,
        "rows": [{"key": item["item"]["key"], "id": item["id"], "tokens": pred["tokens"],
                  "truncated": pred["truncated"], "qtype": item["qtype"], "logits": pred["logits"]}
                 for item, pred in zip(items, predictions)],
    }
    dataset = module.items()
    result = module.evaluate(dataset, run)
    return {"items": len(dataset), "reviewed": result["reviewed"], "ambiguous": result["ambiguous"],
            "truncated": result["truncated"], "published": result["published"],
            "crossValidated": result["crossValidated"], "byType": result["byType"],
            "score": result.get("score")}


# ----------------------------------------------------------------------------- a quantização
def hessians_of(modules, items: list[dict]) -> dict:
    """A Gram Σ x·xᵀ que cada matriz do encoder recebeu no conjunto de calibração (modelo F16)."""
    import torch

    encoder = modules[0]
    totals, counts, handles = {}, {}, []

    def hook(name):
        def capture(_module, inputs):
            x = inputs[0].detach().to(torch.float64).reshape(-1, inputs[0].shape[-1]).numpy()
            totals[name] = totals.get(name, 0) + x.T @ x
            counts[name] = counts.get(name, 0) + x.shape[0]
        return capture

    for layer in range(len(encoder.layers)):
        for suffix, attribute in LINEARS.items():
            module = encoder.layers[layer]
            for part in attribute.split("."):
                module = getattr(module, part)
            handles.append(module.register_forward_pre_hook(hook(f"encoder.layers.{layer}{suffix}")))
    with torch.no_grad():
        for item in items:
            ids = torch.tensor([item["ids"]])
            encoder(input_ids=ids, attention_mask=torch.ones_like(ids))
    for handle in handles:
        handle.remove()
    return {name: (totals[name] / counts[name]).astype(np.float32) for name in totals}


def quantize_state(state, policy: dict, hessians: dict | None, cache: dict | None = None) -> tuple[dict, dict]:
    """Aplica a política a uma cópia do estado F16 e devolve o estado em F32 quantizado e desarredondado."""
    import torch

    out = dict(state)  # cópia rasa: os tensores que ficam em F16 não são tocados
    meta = {"method": {group: policy[group] for group in ("emb", "attn", "mlp")},
            "blocks": {}, "seconds": 0.0}
    started = time.time()
    cache = {} if cache is None else cache

    def apply(name: str, method: str):
        if method == "f16":
            return
        weight = out[name].numpy()
        if method == "gptq" and name in cache:
            out[name] = torch.from_numpy(cache[name])
        elif method == "gptq":
            cache[name] = qz.dequantized(weight, method, hessians[name], BLOCK)
            out[name] = torch.from_numpy(cache[name])
        else:
            out[name] = torch.from_numpy(qz.dequantized(weight, method, None, BLOCK))
        meta["blocks"][name] = method

    if policy["emb"] != "f16":
        out[EMB] = torch.from_numpy(qz.dequantized(out[EMB].numpy(), policy["emb"], None, BLOCK))
        meta["blocks"][EMB] = policy["emb"]
    layers = sorted({int(name.split(".")[2]) for name in out if name.startswith("encoder.layers.")})
    for layer in layers:
        for suffix in MATRIX_SUFFIXES:
            group = "attn" if ".attn." in suffix else "mlp"
            apply(f"encoder.layers.{layer}{suffix}", policy[group])
    meta["seconds"] = round(time.time() - started, 1)
    return out, meta


# ----------------------------------------------------------------------------- tamanho do artefato
def params(shape) -> int:
    return int(np.prod(shape)) if shape else 1


def is_matrix(name: str) -> bool:
    return name.startswith("encoder.layers.") and name.endswith(MATRIX_SUFFIXES)


def artifact_sizes(policy: dict) -> dict:
    """Soma dos bytes dos tensores que o artefato da candidata teria, como o conversor os grava."""
    groups = {"table": 0, "tableScales": 0, "matrices": 0, "matrixScales": 0, "head": 0, "vectors": 0}
    for name, info in f16_catalog().items():
        if name.startswith("confidence."):
            continue
        count = params(info["shape"])
        if name == EMB:
            if policy["emb"] == "f16":
                groups["table"] += 2 * count
            else:
                groups["table"] += count if policy["emb"] == "q8" else count // 2
                groups["tableScales"] += (count // BLOCK) * 2
            continue
        if is_matrix(name) and info["dtype"] == "F16":
            method, group = policy["attn" if ".attn." in name else "mlp"], None
            if method == "f16":
                groups["matrices"] += 2 * count
            else:
                groups["matrices"] += count
                groups["matrixScales"] += (count // BLOCK) * 2
            continue
        if len(info["shape"]) >= 2:
            groups["head"] += 2 * count
        else:
            groups["vectors"] += 4 * count
    total = sum(groups.values())
    return {"tensorBytes": total, "breakdown": groups}


def artifact_file_size() -> dict:
    """O tamanho do arquivo publicado e o do artefato q8 do conversor, quando estão no cache."""
    sizes = {}
    catalog = load_json(ROOT / "models" / "catalog.json")
    weights = next(name for name in catalog["models"][0]["files"] if name.endswith("model.safetensors"))
    sizes["a"] = catalog["models"][0]["files"][weights]["size"]
    from common import cache_dir, catalog_entry

    entry = catalog_entry(MODEL)
    manifest = cache_dir() / "derived" / entry["repo"] / entry["revision"] / "som" / MODEL / "q8.manifest.json"
    if manifest.exists():
        sizes["b"] = load_json(manifest)["size"]
        sizes["d"] = sizes["b"]  # mesma forma e mesmos dtypes que (b); só os valores mudam
    return sizes


# ----------------------------------------------------------------------------- o plano de GPU do motor
def candidate_header(policy: dict) -> dict:
    """Um cabeçalho safetensors com a forma que o artefato da candidata teria (para o plano do motor)."""
    metadata = {"format": "som-weights", "formatVersion": "0", "variant": "sim", "model": MODEL,
                "repo": ckpt().provenance.get("repo", ""), "revision": ckpt().provenance.get("revision", ""),
                "sourceSha256": ckpt().provenance.get("weightsSha256", ""), "q8Block": str(BLOCK)}
    entries, offset = {}, 0
    for name in sorted(f16_catalog()):
        info = f16_catalog()[name]
        shape = list(info["shape"])
        method = None
        if name == EMB:
            method = policy["emb"]
        elif is_matrix(name):
            method = policy["attn" if ".attn." in name else "mlp"]
        if method in ("q8", "q4"):
            entries[name] = {"dtype": "I8", "shape": shape, "data_offsets": [offset, offset + params(shape)]}
            offset += params(shape)
            scale_shape = [shape[0], shape[1] // BLOCK]
            entries[name + "_scale"] = {"dtype": "F16", "shape": scale_shape,
                                        "data_offsets": [offset, offset + 2 * params(scale_shape)]}
            offset += 2 * params(scale_shape)
            continue
        if method == "gptq":
            entries[name] = {"dtype": "I8", "shape": shape, "data_offsets": [offset, offset + params(shape)]}
            offset += params(shape)
            scale_shape = [shape[0], shape[1] // BLOCK]
            entries[name + "_scale"] = {"dtype": "F16", "shape": scale_shape,
                                        "data_offsets": [offset, offset + 2 * params(scale_shape)]}
            offset += 2 * params(scale_shape)
            continue
        # O resto como o conversor grava: matrizes em F16 e vetores em F32.
        if len(shape) >= 2:
            entries[name] = {"dtype": "F16", "shape": shape, "data_offsets": [offset, offset + 2 * params(shape)]}
            offset += 2 * params(shape)
        else:
            entries[name] = {"dtype": "F32", "shape": shape, "data_offsets": [offset, offset + 4 * params(shape)]}
            offset += 4 * params(shape)
    entries["__metadata__"] = metadata
    return entries


def gpu_plan(workdir: Path) -> dict:
    """A residência planejada pelo motor (packages/engine/src/residency.js) para cada cabeçalho."""
    from common import cache_dir, catalog_entry

    paths = {"a": ckpt().weights}
    entry = catalog_entry(MODEL)
    q8 = cache_dir() / "derived" / entry["repo"] / entry["revision"] / "som" / MODEL / "q8.safetensors"
    if q8.exists():
        paths["b"] = q8
        paths["d"] = q8  # mesmo cabeçalho de (b): o plano de GPU é o mesmo
    for key in ("f8", "ep"):
        if key in CANDIDATES:
            target = workdir / f"header-{key}.json"
            target.write_text(json.dumps(candidate_header(CANDIDATES[key])), encoding="utf-8")
            paths[key] = target
    args = ["node", str(ROOT / "tools" / "quant" / "residency.mjs"), "--config", str(ckpt().config)]
    args += [f"{key}={path}" for key, path in paths.items()]
    try:
        done = subprocess.run(args, capture_output=True, text=True, timeout=300, check=False)
    except (OSError, subprocess.SubprocessError) as error:
        return {"error": f"node não rodou o plano de GPU: {error}"}
    if done.returncode != 0:
        return {"error": (done.stderr or done.stdout).strip()[:2000]}
    return json.loads(done.stdout)


# ----------------------------------------------------------------------------- validações
def validation(state, args, candidates: dict) -> dict:
    """As provas de que o caminho de medição está certo: (a) contra o oráculo e (b) contra a C-04."""
    import torch

    out = {}
    tk = tokenizer()
    corpus = corpus_items(tk, ckpt().max_seq_len)
    if args.limit:
        out["skipped"] = "modo rápido (--limit): a validação roda com o corpus inteiro"
        return out
    f16_floor = candidates["a"]["corpus"]["dp"]["max"] if "a" in candidates else None
    out["f16Threads"] = {"threads": args.threads, "maxDp": f16_floor,
                         "note": "piso do caminho de medição nesta máquina; 4 ordens de grandeza abaixo do orçamento"}
    if not args.no_threads1:
        started = time.time()
        torch.set_num_threads(1)
        modules = build_modules(state)
        predictions = predict(modules, corpus, "validação a 1 thread")
        summary, _ = corpus_metrics(predictions)
        del modules
        torch.set_num_threads(args.threads)
        out["f16Threads1"] = {"threads": 1, "maxDp": summary["dp"]["max"],
                              "dp": summary["dp"], "top1Clear": summary["top1Clear"], "clear": summary["clear"],
                              "seconds": round(time.time() - started, 1),
                              "note": "a simulação do F16 reproduz o oráculo; é a prova do caminho de medição"}
    if Q8_PARITY.exists():
        record = load_json(Q8_PARITY)
        out["q8EngineC04"] = {"source": Q8_PARITY.relative_to(ROOT).as_posix(),
                              "engineMaxDp": record["summary"]["maxDp"],
                              "engineTop1": record["summary"]["top1"],
                              "note": "medido no motor com o artefato q8 (Dawn, RTX 4070); a simulação de (b) tem de chegar perto"}
        if "b" in candidates:
            out["q8EngineC04"]["simulatedMaxDp"] = candidates["b"]["corpus"]["dp"]["max"]
            out["q8EngineC04"]["difference"] = abs(record["summary"]["maxDp"] - candidates["b"]["corpus"]["dp"]["max"])
    for name, source, recorded in (("pt-BR", C09_RESULTS, "C-09"), ("en", EN_RESULTS, "R-08")):
        if not source.exists() or "a" not in candidates or name not in candidates["a"].get("eval", {}):
            continue
        record = load_json(source)["metrics"]["published"]
        ours = candidates["a"]["eval"][name]["published"]
        out[f"evalBaseline:{name}"] = {"source": source.relative_to(ROOT).as_posix(),
                                       "recordedAccuracy": record["accuracy"], "simulatedAccuracy": ours["accuracy"],
                                       "recordedEce": record["ece"], "simulatedEce": ours["ece"],
                                       "note": f"o F16 simulado tem de repetir a avaliação gravada ({recorded})"}
    return out


# ----------------------------------------------------------------------------- a execução
def run(args) -> dict:
    import torch

    torch.set_grad_enabled(False)
    torch.set_num_threads(args.threads)
    tk = tokenizer()
    max_seq_len = ckpt().max_seq_len
    corpus = corpus_items(tk, max_seq_len)
    evaluations = [{"name": name, "module": module, "items": eval_items(module, tk, max_seq_len)}
                   for name, module in evaluation_sets()]
    calibration = calibration_items(tk, max_seq_len)
    if args.limit:
        corpus = corpus[: args.limit]
    print(f"corpus: {len(corpus)} requisições · "
          + " · ".join(f"{e['name']}: {len(e['items'])} itens" for e in evaluations)
          + f" · calibração: {len(calibration)} "
          f"requisições ({sum(len(i['ids']) for i in calibration)} tokens)", file=sys.stderr)

    state = f16_state()
    hessians = None
    if any(CANDIDATES[key][group] == "gptq" for key in args.candidates for group in ("attn", "mlp")):
        started = time.time()
        modules = build_modules(state)
        hessians = hessians_of(modules, calibration)
        del modules
        print(f"calibração: Hessianas de {len(hessians)} matrizes em {time.time() - started:.0f} s", file=sys.stderr)

    sizes = {key: artifact_sizes(CANDIDATES[key]) for key in args.candidates}
    files = artifact_file_size()
    gptq_cache = {}  # as matrizes do GPTQ são as mesmas em d e ep: quantiza uma vez só
    results = {}
    for key in args.candidates:
        started = time.time()
        print(f"\n[{key}] {CANDIDATES[key]['label']}", file=sys.stderr)
        quantized, meta = quantize_state(state, CANDIDATES[key], hessians, gptq_cache)
        modules = build_modules(quantized)
        del quantized
        loading = time.time() - started
        predictions = predict(modules, corpus, f"{key} corpus")
        summary, rows = corpus_metrics(predictions)
        evaluation_metrics = {}
        seconds_eval = 0.0
        if args.limit:
            evaluation_metrics = {name: {"skipped": "modo rápido (--limit)"} for name, _ in evaluation_sets()}
        else:
            for evaluation in evaluations:
                started_eval = time.time()
                eval_predictions = predict(modules, evaluation["items"], f"{key} {evaluation['name']}")
                evaluation_metrics[evaluation["name"]] = eval_metrics(evaluation["module"], eval_predictions,
                                                                      evaluation["items"])
                seconds_eval += time.time() - started_eval
        del modules
        size = sizes[key]
        budget = {"within": summary["dp"]["max"] <= BUDGET["dpMax"]
                  and (summary["top1ClearFraction"] or 0) >= BUDGET["top1Clear"],
                  "dpMax": summary["dp"]["max"], "dpBudget": BUDGET["dpMax"],
                  "top1ClearFraction": summary["top1ClearFraction"], "top1Budget": BUDGET["top1Clear"]}
        artifact = dict(size)
        artifact["downloadBytes"] = files.get(key, size["tensorBytes"])
        artifact["downloadBasis"] = ("o arquivo publicado" if key == "a" else
                                     "o artefato do conversor no cache" if key in files else
                                     "soma dos tensores do artefato (o arquivo ainda não foi gerado)")
        results[key] = {"label": CANDIDATES[key]["label"], "about": CANDIDATES[key]["about"],
                        "policy": {group: CANDIDATES[key][group] for group in ("emb", "attn", "mlp")},
                        "artifact": artifact, "gpu": {}, "corpus": summary, "corpusPerRequest": rows,
                        "eval": evaluation_metrics, "budget": budget,
                        "seconds": {"load": round(loading, 1), "corpus": round(time.time() - started - loading, 1),
                                    "eval": round(seconds_eval, 1),
                                    "total": round(time.time() - started, 1)},
                        "quantization": meta}
        pt = evaluation_metrics.get("pt-BR", {}).get("published", {})
        en = evaluation_metrics.get("en", {}).get("published", {})
        print(f"  Δp mediana {summary['dp']['median']:.4g} · p99 {summary['dp']['p99']:.4g} · "
              f"máx {summary['dp']['max']:.4g} · top-1 (margem ≥ 0,01) {summary['top1Clear']}/{summary['clear']} "
              f"({100 * (summary['top1ClearFraction'] or 0):.2f}%) · "
              f"pt-BR {pt.get('accuracy', float('nan')):.3f}/{pt.get('ece', float('nan')):.3f} · "
              f"inglês {en.get('accuracy', float('nan')):.3f}/{en.get('ece', float('nan')):.3f} · "
              f"dentro do orçamento: {budget['within']}", file=sys.stderr)

    result = {"kind": "laya-quantizacao", "schemaVersion": 1, "date": args.date,
              "model": MODEL, "revision": ckpt().provenance.get("revision", ""),
              "weightsSha256": ckpt().provenance.get("weightsSha256", ""),
              "corpus": CORPUS.relative_to(ROOT).as_posix(), "reference": FIXTURE.relative_to(ROOT).as_posix(),
              "corpusRequests": len(corpus), "nearTieMargin": NEAR_TIE, "budget": BUDGET,
              "evaluations": [{"name": evaluation["name"], "items": len(evaluation["items"]),
                               "activity": "C-09" if evaluation["name"] == "pt-BR" else "R-08",
                               "directory": (ROOT / "tools" / ("eval-en" if evaluation["name"] == "en" else "eval-ptbr"))
                               .relative_to(ROOT).as_posix()} for evaluation in evaluations],
              "calibration": {"file": CALIBRATION.relative_to(ROOT).as_posix(),
                              "requests": len(calibration),
                              "tokens": sum(len(item["ids"]) for item in calibration),
                              "heldOut": ["tests/fixtures/corpus/corpus.json", "tools/eval-ptbr/decisions/",
                                          "tools/eval-en/decisions/"],
                              "method": "Gram das ativações de cada matriz do encoder no modelo F16; "
                                        "GPTQ sem realimentação entre camadas"},
              "candidates": results, "verdict": {key: results[key]["budget"]["within"] for key in args.candidates}}
    if not args.limit:
        result["validation"] = validation(state, args, results)
    return result


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--candidates", default=",".join(ORDER), help=f"quais medir (padrão: {','.join(ORDER)})")
    parser.add_argument("--threads", type=int, default=8, help="threads do PyTorch (padrão: 8)")
    parser.add_argument("--limit", type=int, help="só as N primeiras requisições do corpus (uma olhada, não a medida)")
    parser.add_argument("--date", default=dt.date.today().isoformat(), help="data do resultado (padrão: hoje)")
    parser.add_argument("--out", type=Path, help="arquivo de saída (padrão: bench/results/<data>-laya-r02-quantizacao.json)")
    parser.add_argument("--no-residency", action="store_true", help="não chama o plano de GPU do motor")
    parser.add_argument("--no-threads1", action="store_true", help="não roda a validação do F16 a 1 thread")
    args = parser.parse_args(argv)
    args.candidates = [c.strip() for c in args.candidates.split(",") if c.strip()]
    for key in args.candidates:
        if key not in CANDIDATES:
            print(f"Erro: candidata desconhecida {key} — Solução: use {', '.join(ORDER)}", file=sys.stderr)
            return 2

    import torch

    torch.set_grad_enabled(False)
    started = time.time()
    result = run(args)
    result["environment"] = {"python": platform.python_version(), "torch": torch.__version__,
                             "numpy": np.__version__, "transformers": __import__("transformers").__version__,
                             "machine": platform.node(), "system": platform.platform(),
                             "processor": platform.processor(), "threads": args.threads,
                             "note": "simulação em CPU (PyTorch F32); não é a latência do navegador"}
    result["command"] = " ".join([".venv/Scripts/python.exe", "-I", "tools/quant/simulate.py"] + argv)
    if not args.no_residency:
        with TemporaryDirectory() as tmp:
            plan = gpu_plan(Path(tmp))
        result["gpuPlan"] = plan
        for key, candidate in result["candidates"].items():
            planned = plan.get(key) if isinstance(plan, dict) else None
            if isinstance(planned, dict) and "weights" in planned:
                candidate["gpu"] = {"planned": planned,
                                    "source": "packages/engine/src/residency.js (head laya), sobre o cabeçalho da candidata"}
            elif isinstance(planned, dict) and "error" in planned:
                candidate["gpu"] = {"error": planned["error"],
                                    "source": "packages/engine/src/residency.js (head laya)"}
            elif key in ("e", "f4"):
                size = result["candidates"][key]["artifact"]["breakdown"]
                candidate["gpu"] = {"estimatedWeightsBytes": size["matrices"] + size["matrixScales"]
                                                          + size["head"] + size["vectors"],
                                    "note": "o planejador do motor rejeita este formato (mistura de dtypes ou I4); "
                                            "estimativa pela soma dos tensores que ficariam na GPU, com a tabela fora (C-03)",
                                    "source": "soma dos tensores; A-07 mede quando o formato existir"}
    result["seconds"] = round(time.time() - started, 1)
    out = args.out or (RESULTS / f"{args.date}-laya-r02-quantizacao.json")
    out.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(result, ensure_ascii=False, indent=1, allow_nan=False) + "\n"
    out.write_text(text, encoding="utf-8", newline="\n")
    shown = out.relative_to(ROOT).as_posix() if out.resolve().is_relative_to(ROOT) else str(out)
    print(f"\n{shown}: {len(text) / 1024:.0f} kB, {result['seconds']:.0f} s", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
