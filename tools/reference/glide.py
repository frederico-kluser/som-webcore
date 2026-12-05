#!/usr/bin/env python3
"""The GLiDE oracle (`glide-0.4b`, `glide-0.8b`, `glide-2b`): PyTorch FP32 answers of the pinned GLiDE checkpoints on
the golden corpus of the P-04, prompted exactly as GLiDE's own code prompts a typed decision — the reference for the
engine's port of GLiDE.

    .venv/Scripts/python.exe -I tools/reference/glide.py --model glide-0.4b             # writes tests/fixtures/glide-0.4b/
    .venv/Scripts/python.exe -I tools/reference/glide.py --model glide-2b --check       # regenerates in memory, compares byte for byte
    .venv/Scripts/python.exe -I tools/reference/glide.py --model glide-0.8b --limit 20  # the first 20 requests (a quick look)
    .venv/Scripts/python.exe -I tools/reference/glide.py --prompt                       # writes tests/fixtures/glide-prompt.json
    .venv/Scripts/python.exe -I tools/reference/glide.py --model glide-0.4b --catalog draft.json   # pins from a draft catalog

GLiDE (Fastino, Fastino Community License) answers a typed decision in one forward pass: the question becomes one chat
prompt that ends in "Answer: (", and a 255-way readout reads the hidden state of that final "(" — nothing is generated.
The networks are rebuilt here from what each revision publishes (glide/prompt.py, glide/model.py, glide/encoder.py,
decision_config.json, config.json), never imported — code downloaded with a model does not run in this project:

- glide-0.4b (decision_config "backbone": "encoder"): the ModernBERT encoder of config.json (Ettin-encoder-400m; the
  legacy keys global_rope_theta and local_rope_theta give both attention types theta 160,000), the tensors model.* of
  model-00001-of-00001.safetensors, every layer bidirectional, SDPA attention as encoder.py sets it. The prompt text is
  rendered with render_tokenizer/ (a Qwen tokenizer and its chat template) and encoded with the root tokenizer.json
  (Ettin) as [CLS] + ids + [SEP]; a prompt longer than max_len (7,999) keeps the first trunc_head (1,024) and the last
  max_len − 2 − trunc_head tokens (marked `truncated`). The readout reads position −2, the final "(" before [SEP].
- glide-0.8b and glide-2b: transformers' Qwen3.5 text model of config.json text_config (gated-DeltaNet linear-attention
  layers and gated full-attention layers, three to one), the tensors model.language_model.* (the weights files carry no
  vision tower and no MTP head; vision is never used), with the FULL-ATTENTION LAYERS NON-CAUSAL: the attention mask is
  {"full_attention": all True [1, 1, 1, T], "linear_attention": None}, exactly what glide/model.py passes, so those
  layers attend over the whole prompt while the linear-attention layers keep their recurrence; position ids 0 … T − 1
  (equal on the three mrope axes); SDPA attention. The readout reads the last token after the final norm. glide/model.py
  refuses a prompt of more than 40,000 − 8 tokens (marked `truncated`, without an answer; none in the corpus).

The prompt (prompt_format quick-empty-think-medium-v1, glide/prompt.py, the same for the three sizes):

    <pre>Context:
    <state>

    Question: <instructions>

    Options:
    (A) <key>: <description>
    (B) …

    Think it through briefly, then answer with the option letter only.<post>

An option line is "(<code>) <key>" when the description equals the key; the codes are decision_config.json's (A … Z,
AA, AB …). pre and post come from rendering the chat template once around a marker body (add_generation_prompt,
enable_thinking, reasoning_effort "medium"), post + the thought opener (none: the template already ends in "<think>")
+ "\n</think>\n\n" + "Answer: (" — tests/fixtures/glide-prompt.json keeps both strings. Every prompt is checked against
a full template render (glide/prompt.py checks its first three).

A Decisions API question becomes GLiDE's typed question: the state is the request's input, the instructions are the
prompt; boolean → noul, options ("true", "Yes"), ("false", "No"); choice → criteria {label: description}, the
description or the key when it is empty; score → the levels in option order (the description, or the label when it is
blank) under the keys "0" … "n − 1". The probabilities are softmax(logits[:n] / temperature) in float64
(glide/model.py `_softmax`; temperature 1.0 from decision_config.json), in GLiDE's option order, which is the corpus
label order (noul: true, false). The decision follows the project's contract (RFC-0003): `label` is the most likely
option (the first one on ties), `confidence` its probability, `score` the expected level over the 0-based positions of
a score question. Every request of the corpus runs, the six that only the model format accepts (`apiValid` false)
included.

The weights are bf16; the oracle computes in float32 (bf16 → float32 is exact) on the CPU, one thread, a batch of one
(GLiDE's own batches pad on the left; the masked pads change only the last bits). The decoders are built on the meta
device and filled tensor by tensor, as glide/model.py does, with the rotary frequencies recomputed in float32; their
matrices (the embedding table and every Linear) stay in bf16, as published, and are upcast to float32 at each use —
the same float32 values and products as float32 weights, in half the memory: glide-2b answers with about 4 GB resident
(about 7.5 GB at the peak of loading, while the weights file is mapped). Every file is checked by SHA-256 against the
catalog (models/catalog.json, or --catalog).
"""
from __future__ import annotations

import argparse
import json
import math
import os
import platform
import sys
import time
from dataclasses import dataclass
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from common import (CATALOG, FIXTURES, OracleError, blank, catalog_model, compile_question, decide, dumps,  # noqa: E402
                    margin, pinned_dir, sha256_bytes)

CORPUS = FIXTURES / "corpus" / "corpus.json"
PROMPT_FIXTURE = FIXTURES / "glide-prompt.json"
MODELS = ("glide-0.4b", "glide-0.8b", "glide-2b")
ENCODER_FILES = ["config.json", "decision_config.json", "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json",
                 "model-00001-of-00001.safetensors", "readout.safetensors"]
RENDER_FILES = ["render_tokenizer/tokenizer.json", "render_tokenizer/tokenizer_config.json", "render_tokenizer/chat_template.jinja"]
DECODER_FILES = ["config.json", "decision_config.json", "tokenizer.json", "tokenizer_config.json", "model-00001-of-00001.safetensors",
                 "model.safetensors.index.json", "readout.safetensors", "chat_template.jinja"]
WEIGHTS = "model-00001-of-00001.safetensors"
NEAR_TIE = 0.01

# glide/prompt.py
PROMPT_FORMAT = "quick-empty-think-medium-v1"
REASONING_EFFORT = "medium"
ANSWER_CUE = "Answer: ("
BODY_TAIL = "\n\nThink it through briefly, then answer with the option letter only."
MARK = "\x00BODY\x00"
MAX_OPTIONS = 255
# glide/model.py and glide/encoder.py
LM_PREFIX = "model.language_model."
ENC_PREFIX = "model."
DEFAULT_MAX_LEN = 40000  # tokens per question prompt; glide/model.py refuses len + 8 > DEFAULT_MAX_LEN

PROBE_ROWS = 8  # values of each probed row
PROBE_REQUESTS = 8
PROMPT_TEXTS = 3  # requests whose rendered prompt text is kept in reference.json


@dataclass
class Checkpoint:
    """The pinned revision of one GLiDE model in the cache."""

    model_id: str
    directory: Path
    encoder: bool  # decision_config "backbone": "encoder" (glide-0.4b)
    decision: dict  # decision_config.json
    provenance: dict  # repo, revision, weightsSha256, readoutSha256, tokenizerSha256


def checkpoint_of(model_id: str, catalog: Path, weights: bool = True) -> Checkpoint:
    """The files of the model, checked by size and SHA-256 against the catalog (without the weights files: only the
    tokenizers, the chat template and the configuration)."""
    entry = catalog_model(model_id, catalog)
    encoder = model_id == "glide-0.4b"
    files = ENCODER_FILES + RENDER_FILES if encoder else DECODER_FILES
    directory = pinned_dir(entry, [f for f in files if weights or not f.endswith(".safetensors")])
    decision = json.loads((directory / "decision_config.json").read_text(encoding="utf-8"))
    if (decision.get("backbone") == "encoder") != encoder or decision.get("prompt_format") != PROMPT_FORMAT:
        raise OracleError(f"{model_id}: decision_config.json has backbone {decision.get('backbone')!r} and prompt_format "
                          f"{decision.get('prompt_format')!r}", "check the pinned revision against glide/model.py")
    if decision.get("loop") or decision.get("midloop") or decision.get("pooling", "last") != "last":
        raise OracleError(f"{model_id}: decision_config.json asks for looping or pooling {decision.get('pooling')!r}",
                          "the oracle reproduces only the plain, last-token GLiDE")
    pin = lambda name: entry["files"][name]["sha256"]  # noqa: E731
    return Checkpoint(model_id=model_id, directory=directory, encoder=encoder, decision=decision,
                      provenance={"repo": entry["repo"], "revision": entry["revision"], "weightsSha256": pin(WEIGHTS),
                                  "readoutSha256": pin("readout.safetensors"), "tokenizerSha256": pin("tokenizer.json")})


# ----------------------------------------------------------------------------- GLiDE's prompt
def render_chat(tokenizer, body: str) -> str:
    """glide/prompt.py Prompter._chat(): the chat template around one user turn."""
    return tokenizer.apply_chat_template([{"role": "user", "content": body}], add_generation_prompt=True, tokenize=False,
                                         enable_thinking=True, reasoning_effort=REASONING_EFFORT)


def opener(tokenizer, chat: str) -> str:
    """glide/prompt.py Prompter._opener(): the empty thought's opening tag, when the template did not write it."""
    if chat.rstrip().endswith("<think>"):
        return ""
    return "<think>\n" if "<think>" in tokenizer.get_vocab() else ""


def wrapper(tokenizer) -> tuple[str, str]:
    """glide/prompt.py Prompter.__init__(): pre and post, rendered once around a marker body."""
    chat = render_chat(tokenizer, MARK)
    pre, post = chat.split(MARK)
    return pre, post + opener(tokenizer, chat) + "\n</think>\n\n" + ANSWER_CUE


def as_text(x) -> str:
    """glide/prompt.py as_text(): instructions that are not strings become readable text."""
    if isinstance(x, str):
        return x
    if isinstance(x, dict):
        return "\n".join(f"{k}: {v if isinstance(v, str) else json.dumps(v, ensure_ascii=False)}" for k, v in x.items())
    return json.dumps(x, ensure_ascii=False)


def native(question: dict) -> tuple[str, object]:
    """A Decisions API question as GLiDE's typed question: (type, criteria)."""
    options = question.get("options") or []
    if question["type"] == "boolean":
        return "noul", None
    if question["type"] == "choice":
        return "choice", {o["label"]: o.get("description") or "" for o in options}
    return "score", [o["label"] if blank(o.get("description")) else o["description"] for o in options]


def options_for(qtype: str, criteria) -> list[tuple[str, str]]:
    """glide/prompt.py options_for(): [(option key, description)] in prompt order."""
    if qtype == "noul":
        c = criteria if isinstance(criteria, dict) else {}
        return [("true", c.get("true") or "Yes"), ("false", c.get("false") or "No")]
    if qtype == "score":
        return [(str(i), str(d)) for i, d in enumerate(criteria)]
    return [(k, v if isinstance(v, str) and v else (json.dumps(v, ensure_ascii=False, separators=(", ", ": ")) if v not in (None, "") else k))
            for k, v in criteria.items()]


def body(codes: list[str], state_text: str, instructions: str, options: list[tuple[str, str]]) -> str:
    """glide/prompt.py Prompter.body(): context, question and lettered options, then the instruction to answer."""
    lines = [f"({c}) {k}" if d == k else f"({c}) {k}: {d}" for c, (k, d) in zip(codes, options)]
    text = f"Context:\n{state_text}\n\nQuestion: {instructions}\n\nOptions:\n" + "\n".join(lines)
    return text.rstrip() + BODY_TAIL


def prompt_text(render, pre: str, post: str, codes: list[str], state, instructions, options) -> str:
    """glide/prompt.py Prompter.text() for a text-only state, checked against a full template render."""
    st = state if isinstance(state, str) else json.dumps(state, ensure_ascii=False)
    b = body(codes, st, as_text(instructions), options)
    out = pre + b + post
    chat = render_chat(render, b)
    if out != chat + opener(render, chat) + "\n</think>\n\n" + ANSWER_CUE:
        raise OracleError("the cached chat-template wrapper differs from a full template render", "check the chat template")
    return out


def check_codes(tokenizer, decision: dict) -> list[str]:
    """glide/model.py _check_codes(): 255 codes, each a single token of the prompt tokenizer."""
    codes, ids = decision.get("codes") or [], decision.get("token_ids") or []
    if len(codes) != MAX_OPTIONS or len(ids) != MAX_OPTIONS:
        raise OracleError(f"decision_config.json lists {len(codes)} codes and {len(ids)} token ids", f"it must list {MAX_OPTIONS} of each")
    for c, i in zip(codes, ids):
        if tokenizer.encode(c, add_special_tokens=False) != [i]:
            raise OracleError(f"label code {c!r} does not match the tokenizer", "check the pinned revision")
    return list(codes)


# ----------------------------------------------------------------------------- the networks
def load_encoder(ckpt: Checkpoint):
    """glide/encoder.py load(): ModernBertModel of config.json (SDPA) filled from model.*, and the readout."""
    import torch
    import torch.nn as nn
    from safetensors import safe_open
    from safetensors.torch import load_file
    from transformers import ModernBertConfig, ModernBertModel

    config = ModernBertConfig.from_pretrained(str(ckpt.directory))
    config._attn_implementation = "sdpa"
    net = ModernBertModel(config)
    used = set()
    with safe_open(str(ckpt.directory / WEIGHTS), framework="pt", device="cpu") as handle:
        names = set(handle.keys())
        for n, p in net.named_parameters():
            k = ENC_PREFIX + n
            if k not in names:
                raise OracleError(f"{ckpt.model_id}: missing tensor {k}", "check the pinned revision against glide/encoder.py")
            p.data.copy_(handle.get_tensor(k))
            used.add(k)
    if names - used:
        raise OracleError(f"{ckpt.model_id}: unused tensors {sorted(names - used)[:5]}", "check the pinned revision against glide/encoder.py")
    readout = nn.Linear(config.hidden_size, MAX_OPTIONS, bias=False)
    readout.weight.data.copy_(load_file(str(ckpt.directory / "readout.safetensors"))["weight"])
    net.eval()
    readout.eval()
    return net, readout


def bf16_storage(net) -> None:
    """Keeps the matrices of a network in bf16, as published, and upcasts them to float32 at each use: the embedding
    table (its rows after the lookup) and every Linear (its weight before the product). The float32 values and products
    are the ones float32 weights give — F.linear sees the same float32 matrix — in half the memory. Applied on the meta
    device, before the weights are read."""
    import torch
    import torch.nn as nn
    import torch.nn.functional as F

    class Bf16Embedding(nn.Module):
        def __init__(self, num: int, dim: int):
            super().__init__()
            self.weight = nn.Parameter(torch.empty(num, dim, dtype=torch.bfloat16), requires_grad=False)

        def forward(self, ids):
            return F.embedding(ids, self.weight).float()

    class Bf16Linear(nn.Module):
        def __init__(self, linear: nn.Linear):
            super().__init__()
            self.in_features, self.out_features = linear.in_features, linear.out_features
            self.weight = nn.Parameter(torch.empty(linear.out_features, linear.in_features, dtype=torch.bfloat16), requires_grad=False)
            self.bias = linear.bias

        def forward(self, x):
            return F.linear(x, self.weight.float(), self.bias)

    for module in list(net.modules()):
        for name, child in list(module.named_children()):
            if isinstance(child, nn.Embedding):
                setattr(module, name, Bf16Embedding(child.num_embeddings, child.embedding_dim))
            elif isinstance(child, nn.Linear):
                setattr(module, name, Bf16Linear(child))


def load_decoder(ckpt: Checkpoint):
    """glide/model.py Glide.from_pretrained() for a bf16 text-only checkpoint: Qwen3_5TextModel of text_config (SDPA,
    no cache) built on the meta device, its matrices kept in bf16 (`bf16_storage`), filled tensor by tensor from
    model.language_model.*, the rotary frequencies recomputed (`_restore_rotary`), and the readout."""
    import torch
    import torch.nn as nn
    from safetensors import safe_open
    from safetensors.torch import load_file
    from transformers import Qwen3_5Config
    from transformers.models.qwen3_5.modeling_qwen3_5 import Qwen3_5TextModel

    full = Qwen3_5Config.from_pretrained(str(ckpt.directory))
    text_config = getattr(full, "text_config", full)
    text_config._attn_implementation = "sdpa"
    text_config.use_cache = False
    with torch.device("meta"):
        net = Qwen3_5TextModel(text_config)
        bf16_storage(net)
    net = net.to_empty(device="cpu")
    used = set()
    with safe_open(str(ckpt.directory / WEIGHTS), framework="pt", device="cpu") as handle:
        names = set(handle.keys())
        with torch.no_grad():
            for n, p in net.named_parameters():
                k = LM_PREFIX + n
                if k not in names:
                    raise OracleError(f"{ckpt.model_id}: missing tensor {k}", "check the pinned revision against glide/model.py")
                p.copy_(handle.get_tensor(k))
                used.add(k)
    extra = sorted(k for k in names - used if k.startswith(LM_PREFIX))
    if extra:
        raise OracleError(f"{ckpt.model_id}: unused language-model tensors {extra[:5]}", "check the pinned revision against glide/model.py")
    for m in net.modules():  # glide/model.py _restore_rotary(): the buffers are not in the checkpoint
        if hasattr(m, "inv_freq") and hasattr(m, "rope_type"):
            if m.rope_type != "default":
                raise OracleError(f"{ckpt.model_id}: rope_type {m.rope_type!r}", "the oracle recomputes only the default RoPE")
            inv, scale = m.compute_default_rope_parameters(m.config)
            m.inv_freq = inv.to("cpu", torch.float32)
            m.original_inv_freq = inv.clone().to("cpu", torch.float32)
            m.attention_scaling = scale
    readout = nn.Linear(text_config.hidden_size, MAX_OPTIONS, bias=False)
    readout.weight.data.copy_(load_file(str(ckpt.directory / "readout.safetensors"))["weight"])
    net.eval()
    readout.eval()
    return net, readout


def summary(name: str, tensor, rows: list[int]) -> dict:
    """Mean, standard deviation and L2 norm (float64) of one stage, and the first values of row 0 and of the row the
    readout reads."""
    flat = tensor.double().reshape(-1)
    head = lambda r: [float(x) for x in tensor[r, :PROBE_ROWS].float().tolist()]  # noqa: E731
    return {"stage": name, "mean": float(flat.mean()), "std": float(flat.std(unbiased=False)), "l2": float(flat.norm()),
            "cls": head(0), "markers": [head(r) for r in rows]}


def softmax(logits: list[float], n: int, temperature: float) -> list[float]:
    """glide/model.py _softmax(): float64, over the question's options."""
    v = [x / temperature for x in logits[:n]]
    m = max(v)
    e = [math.exp(x - m) for x in v]
    z = sum(e)
    return [x / z for x in e]


def tokenizers_of(ckpt: Checkpoint):
    """(the tokenizer that renders the prompt, the tokenizer that encodes it) — glide/encoder.py EncoderTokenizer splits
    them for glide-0.4b; the decoders use one Qwen tokenizer for both."""
    from transformers import AutoTokenizer

    if ckpt.encoder:
        render = AutoTokenizer.from_pretrained(str(ckpt.directory / (ckpt.decision.get("render_tokenizer") or "render_tokenizer")))
        return render, AutoTokenizer.from_pretrained(str(ckpt.directory))
    tok = AutoTokenizer.from_pretrained(str(ckpt.directory))
    return tok, tok


def run(model_id: str, limit: int | None, catalog: Path, threads: int = 1) -> dict[str, bytes]:
    os.environ.setdefault("HF_HUB_OFFLINE", "1")  # everything is local: no network while answering
    import numpy as np
    import torch
    import transformers

    started = time.time()
    torch.set_num_threads(threads)
    torch.set_grad_enabled(False)
    ckpt = checkpoint_of(model_id, catalog)
    render, enc = tokenizers_of(ckpt)
    codes = check_codes(render, ckpt.decision)
    pre, post = wrapper(render)
    temperature = float(ckpt.decision.get("temperature", 1.0))
    if ckpt.encoder:
        net, readout = load_encoder(ckpt)
        max_len, trunc_head = int(ckpt.decision.get("max_len", 7999)), int(ckpt.decision.get("trunc_head", 1024))
        embed, read_offset, stage_names, max_tokens = net.embeddings, 2, ("embeddings", "final_norm"), max_len
    else:
        net, readout = load_decoder(ckpt)
        embed, read_offset, stage_names, max_tokens = net.embed_tokens, 1, ("embed_tokens", "norm"), DEFAULT_MAX_LEN - 8
    print(f"{model_id}: loaded in {time.time() - started:.0f} s", file=sys.stderr, flush=True)
    corpus = json.loads(CORPUS.read_text(encoding="utf-8"))
    requests = corpus["requests"][:limit] if limit else corpus["requests"]

    out, layers, peak = [], [], 0.0
    for n, r in enumerate(requests):
        question = r["question"]
        compiled = compile_question(question)
        qtype, criteria = native(question)
        options = options_for(qtype, criteria)
        if len(options) != len(compiled["labels"]) or not 1 <= len(options) <= MAX_OPTIONS:
            raise OracleError(f"{r['id']}: {len(options)} options for {len(compiled['labels'])} labels", "labels must be unique, 1 to 255")
        text = prompt_text(render, pre, post, codes, r["input"], question.get("prompt", ""), options)
        ids = enc([text], add_special_tokens=False)["input_ids"][0]
        record = {"id": r["id"], "apiValid": r["apiValid"]}
        if ckpt.encoder:  # glide/encoder.py EncoderTokenizer._wrap()
            truncated = len(ids) > max_len - 2
            if truncated:
                ids = ids[:trunc_head] + ids[len(ids) - (max_len - 2 - trunc_head):]
            ids = [enc.cls_token_id, *ids, enc.sep_token_id]
        else:
            truncated = len(ids) + 8 > DEFAULT_MAX_LEN
        position = len(ids) - read_offset
        record.update({"ids": ids, "positions": [position], "qtype": qtype, "keys": [k for k, _ in options]})
        if n < PROMPT_TEXTS:
            record["text"] = text
        if truncated and not ckpt.encoder:  # glide/model.py: "prompt exceeds the maximum context length"
            record.update({"logits": None, "probabilities": None, "decision": None, "margin": None, "tie": False, "nearTie": False,
                           "truncated": True})
            out.append(record)
            continue
        probe = n < PROBE_REQUESTS
        captured, hooks = [], []
        if probe:
            hooks.append(embed.register_forward_hook(lambda _m, _i, o: captured.append((stage_names[0], o))))
            for i, layer in enumerate(net.layers):
                hooks.append(layer.register_forward_hook(
                    lambda _m, _i, o, i=i: captured.append((f"layers.{i}", o[0] if isinstance(o, tuple) else o))))
        input_ids = torch.tensor([ids])
        if ckpt.encoder:  # glide/encoder.py EncoderNetwork.forward() with no padding
            h = net(input_ids=input_ids, attention_mask=torch.ones_like(input_ids), position_ids=torch.arange(len(ids))[None]).last_hidden_state
        else:  # glide/model.py _Network.forward(): attention_masks() and position_ids() of an unpadded row
            mask = {"full_attention": torch.ones(1, 1, 1, len(ids), dtype=torch.bool), "linear_attention": None}
            h = net(input_ids=input_ids, attention_mask=mask, position_ids=torch.arange(len(ids))[None], use_cache=False).last_hidden_state
        for hook in hooks:
            hook.remove()
        row = readout(h[:, position])[0]  # glide/model.py: self.readout(h[:, -1]) over the batch
        logits = [float(x) for x in row[: len(options)].float().tolist()]
        p = softmax(logits, len(options), temperature)
        m = margin(p)
        peak = max(peak, max(abs(x) for x in logits))
        record.update({"logits": logits, "probabilities": p, "decision": decide(p, compiled), "margin": m, "tie": m == 0.0,
                       "nearTie": m < NEAR_TIE, "truncated": truncated})
        out.append(record)
        if probe:
            stages = [summary(name, t[0], [position]) for name, t in captured]
            stages.append(summary(stage_names[1], h[0], [position]))
            layers.append({"id": r["id"], "tokens": len(ids), "positions": [position], "stages": stages})
        if (n + 1) % 25 == 0:
            print(f"  {n + 1}/{len(requests)}  {time.time() - started:.0f} s", file=sys.stderr, flush=True)

    backbone = "encoder" if ckpt.encoder else "decoder"
    implementation = ("GLiDE encoder (ModernBERT) rebuilt in PyTorch (FP32 from the bf16 weights, CPU, batch of one), prompted as glide/prompt.py "
                      "and read at position -2" if ckpt.encoder else
                      "GLiDE decoder (Qwen3.5 text model, non-causal full attention) rebuilt in PyTorch (FP32 from the bf16 weights, CPU, batch of one), "
                      "prompted as glide/prompt.py and read at the last token")
    reference = {"kind": "glide-reference", "model": model_id, "backbone": backbone, "implementation": implementation,
                 "promptFormat": PROMPT_FORMAT, "maxTokens": max_tokens, "readRow": -read_offset, "temperature": temperature,
                 "nearTieMargin": NEAR_TIE, "requests": out}
    files = {"reference.json": dumps(reference).encode("utf-8"),
             "layers.json": dumps({"kind": "glide-layers", "model": model_id, "probeRows": PROBE_ROWS, "requests": layers}).encode("utf-8")}
    count = lambda key: sum(1 for o in out if o[key])  # noqa: E731
    lengths = [len(o["ids"]) for o in out]
    manifest = {"kind": "glide-fixtures-manifest", "model": model_id, **ckpt.provenance,
                "corpus": "tests/fixtures/corpus/corpus.json",
                "command": f".venv/Scripts/python.exe -I tools/reference/glide.py --model {model_id}"
                           + (f" --limit {limit}" if limit else "") + (f" --threads {threads}" if threads != 1 else ""),
                "dtype": "float32", "weightsDtype": "bfloat16", "threads": threads,
                "versions": {"python": platform.python_version(), "torch": torch.__version__, "transformers": transformers.__version__,
                             "numpy": np.__version__},
                "stats": {"requests": len(out), "apiInvalid": sum(1 for o in out if not o["apiValid"]),
                          "tokens": [min(lengths), max(lengths)], "truncated": count("truncated"), "ties": count("tie"),
                          "nearTies": count("nearTie"), "maxAbsLogit": peak,
                          "byType": {k: sum(1 for o in out if o["qtype"] == t) for k, t in
                                     (("boolean", "noul"), ("choice", "choice"), ("score", "score"))}},
                "files": {name: sha256_bytes(data) for name, data in files.items()}}
    files["MANIFEST.json"] = dumps(manifest).encode("utf-8")
    print(f"{model_id}: {len(out)} requests in {time.time() - started:.0f} s", file=sys.stderr)
    return files


def prompt_fixture(catalog: Path) -> bytes:
    """tests/fixtures/glide-prompt.json: pre and post of prompt_format quick-empty-think-medium-v1 as each checkpoint's
    prompt tokenizer renders them (glide-0.4b: render_tokenizer/; glide-0.8b and glide-2b: the root tokenizer)."""
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    sources = {}
    for model_id in MODELS:
        ckpt = checkpoint_of(model_id, catalog, weights=False)
        render, _ = tokenizers_of(ckpt)
        pre, post = wrapper(render)
        folder = "render_tokenizer/" if ckpt.encoder else ""
        entry = catalog_model(model_id, catalog)
        pinned = lambda name: (entry["files"].get(name) or entry.get("referenceFiles", {}).get(name))["sha256"]  # noqa: E731,B023
        sources[model_id] = {"tokenizer": folder + "tokenizer.json", "tokenizerSha256": pinned(folder + "tokenizer.json"),
                             "chatTemplate": folder + "chat_template.jinja", "chatTemplateSha256": pinned(folder + "chat_template.jinja"),
                             "pre": pre, "post": post}
    pairs = {(s["pre"], s["post"]) for s in sources.values()}
    first = sources[MODELS[0]]
    fixture = {"kind": "glide-prompt", "promptFormat": PROMPT_FORMAT,
               "template": {"add_generation_prompt": True, "enable_thinking": True, "reasoning_effort": REASONING_EFFORT},
               "identical": len(pairs) == 1, "pre": first["pre"], "post": first["post"], "bodyTail": BODY_TAIL, "answerCue": ANSWER_CUE,
               "body": "Context:\n{state}\n\nQuestion: {instructions}\n\nOptions:\n{lines}, right-stripped, then bodyTail; a line is "
                       "\"({code}) {key}\" when the description equals the key, else \"({code}) {key}: {description}\"",
               "sources": sources}
    return dumps(fixture).encode("utf-8")


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--model", choices=MODELS, default=MODELS[0], help="the checkpoint (default: %(default)s)")
    parser.add_argument("--prompt", action="store_true", help="the chat-template wrapper (tests/fixtures/glide-prompt.json) instead of a model")
    parser.add_argument("--check", action="store_true", help="regenerates in memory and compares with the files")
    parser.add_argument("--limit", type=int, help="only the first N requests")
    parser.add_argument("--catalog", type=Path, default=CATALOG, help="the catalog that pins the files (default: models/catalog.json)")
    parser.add_argument("--threads", type=int, default=1, help="CPU threads (default 1, as the fixtures were made; others may differ in the last bits)")
    args = parser.parse_args(argv)
    try:
        if args.prompt:
            files, out = {PROMPT_FIXTURE.name: prompt_fixture(args.catalog)}, PROMPT_FIXTURE.parent
        else:
            files, out = run(args.model, args.limit, args.catalog, args.threads), FIXTURES / args.model
    except OracleError as error:
        print(error, file=sys.stderr)
        return 1
    if args.check:
        bad = [name for name, data in files.items() if not (out / name).exists() or (out / name).read_bytes() != data]
        if bad:
            print(f"Error: differ from {out}: {', '.join(bad)} — Fix: run without --check and review the difference", file=sys.stderr)
            return 1
        print(f"OK: {len(files)} identical files")
        return 0
    out.mkdir(parents=True, exist_ok=True)
    for name, data in files.items():
        (out / name).write_bytes(data)
    print(f"{out.relative_to(FIXTURES.parents[1]).as_posix()}: {', '.join(files)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
