#!/usr/bin/env python3
"""A ferramenta de avaliação dos conjuntos de decisão (C-09 e R-08): a lógica comum aos idiomas.

Cada idioma tem o seu diretório — `tools/eval-ptbr/` e `tools/eval-en/` — com as perguntas
(`questions.json`), os textos e os gabaritos (`decisions/*.json`) e as respostas gravadas
(`results/`). Este módulo é a implementação única: os `evaluate.py` de cada idioma só declaram o
`Language` e delegam, para o pt-BR continuar a funcionar como na C-09 e o inglês entrar na R-08 sem
duplicar código.

Cada item é enquadrado como o backend `laya` do Chrome enquadra uma pergunta da Decisions API, pela
implementação de referência (`tools/reference/laya.py`: o mesmo prefixo, as mesmas opções, o mesmo
corte). O modelo é o da revisão fixada, conferido por SHA-256. Medidas:

- acurácia (o rótulo mais provável contra o gabarito), no total, por tipo e por tema, com intervalo
  de confiança de 95% por *bootstrap*;
- calibração com as temperaturas publicadas (rl_agent_config.json): ECE em 10 faixas de confiança,
  log-verossimilhança negativa (NLL) e Brier;
- temperaturas ajustadas por (tipo, número de opções), medidas em validação cruzada de 5 partes, para
  não medir no que se ajustou; e as temperaturas ajustadas no conjunto inteiro, para publicar;
- nas perguntas `score`, também o acerto com tolerância de um nível e o erro médio do nível esperado.

O gabarito só vale depois da revisão do dono (campo `revisado` dos itens; `ambiguo` tira um item da
medida). Até lá, os números são provisórios. As respostas gravadas valem pelo texto: cada uma leva a
chave do par (pergunta, texto), e um texto mudado pede rodar o modelo de novo.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import random
import sys
import time
from dataclasses import dataclass
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "tools" / "reference"))

BINS = 10
FOLDS = 5
BOOTSTRAP = 1000


class EvalError(Exception):
    pass


@dataclass(frozen=True)
class Language:
    """Um conjunto de avaliação: o diretório de dados, os modelos que se medem e o rótulo do relatório."""

    code: str  # o id curto: "pt-br" ou "en"
    name: str  # como o idioma aparece no texto: "pt-BR" ou "inglês"
    activity: str  # a atividade do ROADMAP que fez o conjunto: "C-09" ou "R-08"
    kind: str  # o kind dos resultados gravados: "eval-ptbr" ou "eval-en"
    directory: Path
    models: tuple[str, ...]
    frozen: tuple[str, ...] = ()
    # O sufixo do arquivo datado em bench/results/ (`--bench`): None desliga a gravação bruta.
    bench: str | None = None

    @property
    def questions_path(self) -> Path:
        return self.directory / "questions.json"

    @property
    def decisions_dir(self) -> Path:
        return self.directory / "decisions"

    @property
    def results_dir(self) -> Path:
        return self.directory / "results"

    def out_of(self, model: str) -> Path:
        return self.results_dir / f"{model}.json"

    def rel(self, path: Path) -> str:
        return path.relative_to(ROOT).as_posix()


def key_of(q: str, text: str) -> str:
    """A chave de uma resposta gravada: o par (pergunta, texto), não a posição do item."""
    return hashlib.sha256(f"{q}\n{text}".encode("utf-8")).hexdigest()[:16]


def labels_of(question: dict) -> list[str]:
    return ["true", "false"] if question["type"] == "boolean" else [o["label"] for o in question["options"]]


def items(lang: Language) -> list[dict]:
    questions = json.loads(lang.questions_path.read_text(encoding="utf-8"))["questions"]
    out = []
    for path in sorted(lang.decisions_dir.glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        for i, it in enumerate(data["items"]):
            out.append({"id": f"{data['tema']}-{i + 1:03d}", "tema": data["tema"], "q": it["q"], "question": questions[it["q"]],
                        "input": it["input"], "gold": it["gold"], "key": key_of(it["q"], it["input"]),
                        "revisado": bool(it.get("revisado", False)), "ambiguo": bool(it.get("ambiguo", False))})
    return out


def out_of(lang: Language, model: str) -> Path:
    return lang.out_of(model)


def dataset_sha256(lang: Language) -> str:
    """O SHA-256 do conjunto inteiro: as perguntas e os textos, com o caminho de cada arquivo no hash."""
    digest = hashlib.sha256()
    for path in [lang.questions_path, *sorted(lang.decisions_dir.glob("*.json"))]:
        digest.update(lang.rel(path).encode("utf-8") + b"\0")
        digest.update(path.read_bytes())
    return digest.hexdigest()


def bench_report(lang: Language, result: dict, run: dict) -> dict:
    """Os resultados brutos datados para bench/results/: o ambiente declarado e a medição inteira."""
    import platform

    source = lang.out_of(run["model"])
    return {
        "kind": lang.kind,
        "activity": lang.activity,
        "date": time.strftime("%Y-%m-%d"),
        "command": f"python3 {lang.rel(lang.directory / 'evaluate.py')} --bench",
        "dataset": lang.rel(lang.directory),
        "datasetSha256": dataset_sha256(lang),
        "model": run["model"],
        "revision": run["revision"],
        "weightsSha256": run["weightsSha256"],
        "items": result["published"]["n"],
        "environment": {
            "os": platform.platform(),
            "machine": platform.machine(),
            "processor": platform.processor(),
            "python": platform.python_version(),
            "torch": run["versions"]["torch"],
            "transformers": run["versions"]["transformers"],
            "device": "CPU, FP32, batch of one, 8 threads (torch.set_num_threads(8))",
            "framing": "Chrome laya backend, tools/reference/laya.py",
            "maxSeqLen": run["maxSeqLen"],
            "temperature": run["temperature"],
        },
        "seconds": run["seconds"],
        "resultsSha256": hashlib.sha256(source.read_bytes()).hexdigest(),
        "metrics": result,
        "run": run,
    }


def run_model(lang: Language, dataset: list[dict], model: str) -> dict:
    import torch
    import transformers
    from transformers import AutoTokenizer

    import laya as ref  # tools/reference/laya.py

    torch.set_num_threads(8)
    torch.set_grad_enabled(False)
    # O checkpoint da revisão fixada, com todos os arquivos conferidos por SHA-256 (tools/reference/laya.py).
    ckpt = ref.checkpoint_of(model)
    agent = json.loads(ckpt.agent.read_text(encoding="utf-8"))
    max_seq_len = ckpt.max_seq_len
    tk = ref.Tokenizer(AutoTokenizer.from_pretrained(ckpt.tokenizer))
    encoder, head, type_emb, scorer = ref.load_model(ckpt)
    rows = []
    started = time.time()
    for n, it in enumerate(dataset):
        question = it["question"]
        prefix, positions = ref.build_prefix(tk, question, max_seq_len)
        ids, truncated = ref.build_sequence(tk, prefix, it["input"], max_seq_len)
        qtype = ref.LAYA_QTYPE[question["type"]]
        input_ids = torch.tensor([ids])
        h = encoder(input_ids=input_ids, attention_mask=torch.ones_like(input_ids)).last_hidden_state
        h = h + type_emb(torch.tensor([qtype]))[:, None, :]
        for layer in head.layers:
            h = layer(h)
        logits = [float(x) for x in scorer(h[0, positions, :]).squeeze(-1).tolist()]
        rows.append({"key": it["key"], "id": it["id"], "tokens": len(ids), "truncated": truncated, "qtype": qtype, "logits": logits})
        if (n + 1) % 50 == 0:
            print(f"  {n + 1}/{len(dataset)} ({time.time() - started:.0f} s)", file=sys.stderr, flush=True)
    return {"model": model, "revision": ckpt.provenance["revision"], "weightsSha256": ckpt.provenance["weightsSha256"],
            "temperature": [float(t) for t in agent["temperature"]], "maxSeqLen": max_seq_len,
            "versions": {"torch": torch.__version__, "transformers": transformers.__version__}, "rows": rows,
            "seconds": round(time.time() - started, 1)}


def softmax(logits: list[float], t: float) -> list[float]:
    z = [v / t for v in logits]
    top = max(z)
    e = [math.exp(v - top) for v in z]
    s = sum(e)
    return [v / s for v in e]


def nll(rows: list[dict], t: float) -> float:
    return -sum(math.log(max(softmax(r["logits"], t)[r["gold"]], 1e-12)) for r in rows) / max(1, len(rows))


def fit_temperature(rows: list[dict]) -> float:
    """A temperatura que minimiza a NLL, por busca da seção áurea em log T ∈ [log 0,05; log 20]."""
    lo, hi = math.log(0.05), math.log(20.0)
    g = (math.sqrt(5) - 1) / 2
    a, b = hi - g * (hi - lo), lo + g * (hi - lo)
    fa, fb = nll(rows, math.exp(a)), nll(rows, math.exp(b))
    for _ in range(60):
        if fa < fb:
            hi, b, fb = b, a, fa
            a = hi - g * (hi - lo)
            fa = nll(rows, math.exp(a))
        else:
            lo, a, fa = a, b, fb
            b = lo + g * (hi - lo)
            fb = nll(rows, math.exp(b))
    return math.exp((lo + hi) / 2)


def argmax(p: list[float]) -> int:
    return max(range(len(p)), key=lambda i: (p[i], -i))


def metrics(rows: list[dict], temps) -> dict:
    """Acurácia, ECE, NLL e Brier, com as temperaturas `temps(row)`."""
    if not rows:
        return {}
    probs = [softmax(r["logits"], temps(r)) for r in rows]
    correct = [argmax(p) == r["gold"] for p, r in zip(probs, rows)]
    conf = [max(p) for p in probs]
    bins = [[] for _ in range(BINS)]
    for c, ok in zip(conf, correct):
        bins[min(BINS - 1, int(c * BINS))].append((c, ok))
    ece = sum(len(b) / len(rows) * abs(sum(c for c, _ in b) / len(b) - sum(ok for _, ok in b) / len(b)) for b in bins if b)
    nll_ = -sum(math.log(max(p[r["gold"]], 1e-12)) for p, r in zip(probs, rows)) / len(rows)
    brier = sum(sum((p[i] - (1.0 if i == r["gold"] else 0.0)) ** 2 for i in range(len(p))) for p, r in zip(probs, rows)) / len(rows)
    return {"n": len(rows), "accuracy": sum(correct) / len(rows), "ece": ece, "nll": nll_, "brier": brier, "meanConfidence": sum(conf) / len(rows)}


def bootstrap(rows: list[dict], temps, key: str, seed: int = 7) -> list[float]:
    rnd = random.Random(seed)
    values = sorted(metrics([rows[rnd.randrange(len(rows))] for _ in rows], temps)[key] for _ in range(BOOTSTRAP))
    return [values[int(0.025 * BOOTSTRAP)], values[int(0.975 * BOOTSTRAP) - 1]]


def group_key(r: dict) -> str:
    return f"{r['type']}/{r['options']}"


def rows_of(lang: Language, dataset: list[dict], run: dict) -> list[dict]:
    """As respostas gravadas de cada item medido, na ordem do conjunto, com o gabarito na ordem das opções."""
    by_key = {row["key"]: row for row in run["rows"]}
    measured = [it for it in dataset if not it["ambiguo"]]
    missing = [it["id"] for it in measured if it["key"] not in by_key]
    if missing:
        raise EvalError(f"{len(missing)} item(ns) sem resposta gravada, por texto novo ou mudado ({', '.join(missing[:5])}"
                        f"{', …' if len(missing) > 5 else ''}) — Solução: rode evaluate.py --model {run['model']} sem --reuse, para o modelo responder de novo")
    rows = []
    for it in measured:
        labels = labels_of(it["question"])
        rows.append({**by_key[it["key"]], "id": it["id"], "tema": it["tema"], "type": it["question"]["type"], "options": len(labels),
                     "gold": labels.index(it["gold"]), "goldLevel": int(it["gold"]) if it["question"]["type"] == "score" else None})
    return rows


def evaluate(lang: Language, dataset: list[dict], run: dict) -> dict:
    rows = rows_of(lang, dataset, run)
    published = lambda r: max(run["temperature"][r["qtype"]], 1e-3)  # noqa: E731
    result = {"published": metrics(rows, published)}
    result["published"]["accuracyCI95"] = bootstrap(rows, published, "accuracy")
    result["published"]["eceCI95"] = bootstrap(rows, published, "ece")
    result["byType"] = {t: metrics([r for r in rows if r["type"] == t], published) for t in ("boolean", "choice", "score")}
    result["byTema"] = {t: metrics([r for r in rows if r["tema"] == t], published) for t in sorted({r["tema"] for r in rows})}
    # Temperaturas por (tipo, número de opções), em validação cruzada: ajustadas em 4 partes, medidas na quinta.
    rnd = random.Random(11)
    order = list(range(len(rows)))
    rnd.shuffle(order)
    fold_of = {rows[i]["key"]: k % FOLDS for k, i in enumerate(order)}
    held = {}
    for f in range(FOLDS):
        train = [r for r in rows if fold_of[r["key"]] != f]
        fitted = {g: fit_temperature([r for r in train if group_key(r) == g]) for g in {group_key(r) for r in train}}
        for r in rows:
            if fold_of[r["key"]] == f:
                held[r["key"]] = fitted.get(group_key(r), published(r))
    cv = lambda r: held[r["key"]]  # noqa: E731
    result["crossValidated"] = metrics(rows, cv)
    result["crossValidated"]["eceCI95"] = bootstrap(rows, cv, "ece")
    result["temperatures"] = {g: round(fit_temperature([r for r in rows if group_key(r) == g]), 4) for g in sorted({group_key(r) for r in rows})}
    # As perguntas score: tolerância de um nível e o nível esperado (Σ i·p, com os níveis 1 a 5).
    score = [r for r in rows if r["type"] == "score"]
    if score:
        probs = [softmax(r["logits"], published(r)) for r in score]
        top = [argmax(p) + 1 for p in probs]
        expected = [sum((i + 1) * pi for i, pi in enumerate(p)) for p in probs]
        result["score"] = {"n": len(score), "exact": sum(t == r["goldLevel"] for t, r in zip(top, score)) / len(score),
                           "withinOne": sum(abs(t - r["goldLevel"]) <= 1 for t, r in zip(top, score)) / len(score),
                           "expectedLevelMae": sum(abs(e - r["goldLevel"]) for e, r in zip(expected, score)) / len(score)}
    result["truncated"] = sum(1 for r in rows if r["truncated"])
    result["reviewed"] = sum(1 for it in dataset if it["revisado"])
    result["ambiguous"] = sum(1 for it in dataset if it["ambiguo"])
    return result


def compare(lang: Language, dataset: list[dict], a: dict, b: dict, seed: int = 5) -> dict:
    """A diferença de acurácia entre dois modelos nos mesmos itens: bootstrap pareado e o teste exato de McNemar."""
    ok_a = [argmax(r["logits"]) == r["gold"] for r in rows_of(lang, dataset, a)]
    ok_b = [argmax(r["logits"]) == r["gold"] for r in rows_of(lang, dataset, b)]
    n = len(ok_a)
    rnd = random.Random(seed)
    diffs = sorted(sum(ok_a[i] - ok_b[i] for i in (rnd.randrange(n) for _ in range(n))) / n for _ in range(BOOTSTRAP))
    only_a = sum(x and not y for x, y in zip(ok_a, ok_b))
    only_b = sum(y and not x for x, y in zip(ok_a, ok_b))
    m = only_a + only_b
    p = min(1.0, 2 * sum(math.comb(m, k) for k in range(min(only_a, only_b) + 1)) / 2 ** m) if m else 1.0
    return {"n": n, "difference": (sum(ok_a) - sum(ok_b)) / n, "differenceCI95": [diffs[int(0.025 * BOOTSTRAP)], diffs[int(0.975 * BOOTSTRAP) - 1]],
            "onlyA": only_a, "onlyB": only_b, "mcnemarP": p}


def review(lang: Language, dataset: list[dict]) -> str:
    """O conjunto em Markdown, pergunta a pergunta, com o gabarito e sem as respostas do modelo."""
    directory = lang.rel(lang.directory)
    out = [f"# Revisão do gabarito em {lang.name} ({lang.activity})", "",
           f"Sem as respostas do modelo, de propósito. Corrija o `gold` em `{directory}/decisions/*.json`, marque "
           '`"revisado": true` e, num item ambíguo, `"ambiguo": true`.', ""]
    for q in dict.fromkeys(it["q"] for it in dataset):
        group = [it for it in dataset if it["q"] == q]
        question = group[0]["question"]
        options = " · ".join(labels_of(question)) if question["type"] != "score" else " · ".join(
            f"{o['label']}{' (' + o['description'] + ')' if o.get('description') else ''}" for o in question["options"])
        out += [f"## `{q}` ({question['type']}): {question['prompt']}", "", f"Opções: {options}", "",
                "| Item | Texto | Gabarito | Revisado |", "|---|---|---|---|"]
        out += [f"| {it['id']} | {it['input'].replace('|', '/')} | {it['gold']} | {'sim' if it['revisado'] else ''}"
                f"{' (ambíguo)' if it['ambiguo'] else ''} |" for it in group]
        out.append("")
    return "\n".join(out)


def main(lang: Language, argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        description=f"A avaliação em {lang.name} ({lang.activity}): o Laya sobre as decisões de {lang.rel(lang.decisions_dir)}/.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=("As respostas gravadas valem pelo par (pergunta, texto): mudar um gabarito não pede o modelo; mudar um texto "
                "pede rodar sem --reuse. O gabarito só vale depois da revisão do dono: até lá, os números são provisórios."),
    )
    parser.add_argument("--model", choices=lang.models, default=lang.models[0], help="o Laya a medir (padrão: %(default)s)")
    parser.add_argument("--bench", action="store_true",
                        help="também grava os resultados brutos datados em bench/results/ (com o ambiente declarado)")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--reuse", action="store_true", help="mede sobre as respostas já gravadas, sem rodar o modelo")
    mode.add_argument("--review", action="store_true", help="imprime o conjunto em Markdown para revisar, sem as respostas do modelo")
    mode.add_argument("--compare", action="store_true", help="compara a acurácia de dois modelos nos mesmos itens, sobre as respostas gravadas")
    args = parser.parse_args(argv)
    dataset = items(lang)
    if args.review:
        sys.stdout.reconfigure(encoding="utf-8")
        print(review(lang, dataset))
        return 0
    if args.compare:
        try:
            runs = [json.loads(out_of(lang, m).read_text(encoding="utf-8"))["run"] for m in lang.models]
            c = compare(lang, dataset, *runs)
        except FileNotFoundError:
            print(f"Erro: faltam as respostas gravadas de um dos modelos do conjunto em {lang.name} — "
                  f"Solução: rode evaluate.py --model <modelo> para cada um", file=sys.stderr)
            return 1
        except EvalError as error:
            print(f"Erro: {error}", file=sys.stderr)
            return 1
        print(f"{lang.models[0]} − {lang.models[1]}, nos mesmos {c['n']} itens: {100 * c['difference']:+.1f} pontos de acurácia "
              f"(IC 95%, bootstrap pareado: {100 * c['differenceCI95'][0]:+.1f} a {100 * c['differenceCI95'][1]:+.1f}); "
              f"só o primeiro acerta {c['onlyA']}, só o segundo {c['onlyB']}; McNemar exato p = {c['mcnemarP']:.2g}")
        return 0
    out = out_of(lang, args.model)
    try:
        if args.model in lang.frozen and not args.reuse:
            raise EvalError(f"o {args.model} saiu do catálogo (ADR 0014) e não roda mais — Solução: use --reuse, que mede de novo as respostas gravadas")
        if args.reuse and not out.exists():
            raise EvalError(f"não há respostas gravadas ({lang.rel(out)}) — Solução: rode sem --reuse")
        run = json.loads(out.read_text(encoding="utf-8"))["run"] if args.reuse else run_model(lang, dataset, args.model)
        result = evaluate(lang, dataset, run)
    except EvalError as error:
        print(f"Erro: {error}", file=sys.stderr)
        return 1
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"kind": lang.kind, "items": len(dataset), "run": run, "metrics": result}, ensure_ascii=False, indent=1) + "\n",
                   encoding="utf-8", newline="\n")
    if args.bench:
        if not lang.bench:
            print(f"Erro: o conjunto em {lang.name} não declara um arquivo de bench — Solução: acrescente `bench` ao Language", file=sys.stderr)
            return 1
        report = bench_report(lang, result, run)
        bench_path = ROOT / "bench" / "results" / f"{report['date']}-{lang.bench}.json"
        bench_path.parent.mkdir(parents=True, exist_ok=True)
        bench_path.write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
        print(f"resultados brutos: {lang.rel(bench_path)}", file=sys.stderr)
    p = result["published"]
    print(f"{args.model} ({lang.name}): {p['n']} decisões medidas de {len(dataset)} ({result['reviewed']} com gabarito revisto, "
          f"{result['ambiguous']} ambíguas); acurácia {p['accuracy']:.3f} [{p['accuracyCI95'][0]:.3f}, {p['accuracyCI95'][1]:.3f}]; "
          f"ECE {p['ece']:.3f} com as temperaturas publicadas, {result['crossValidated']['ece']:.3f} com as ajustadas (validação cruzada)")
    return 0
