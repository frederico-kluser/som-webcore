# Oráculo do TS-Ettin (`P-04`)

O primeiro elo da [cadeia de oráculos](../../docs/METHODOLOGY.md#6-paridade-numérica): a implementação do próprio modelo (`dinah.py` da revisão fixada, PyTorch, FP32, CPU, uma thread, algoritmos determinísticos) roda o corpus dourado e grava as fixtures contra as quais todo motor do projeto é comparado.

## Um comando

```bash
.venv/Scripts/python.exe -I tools/reference/run.py            # Windows (no Linux e no macOS: .venv/bin/python)
```

Constrói o corpus (`build_corpus.py`), confere cada arquivo do modelo por SHA-256 contra o [`models/catalog.json`](../../models/catalog.json) (baixe antes com `python3 tools/fetch_model.py ts-ettin-17m`) e escreve em `tests/fixtures/ts-ettin-17m/`:

| Arquivo | Conteúdo |
|---|---|
| `corpus.json` | as requisições: uma pergunta da Decisions API com uma entrada, o idioma, as marcas e o comprimento da sequência em tokens; `apiValid: false` marca as que só o formato do modelo aceita (instruções ou entrada vazias) |
| `reference.json` | por requisição: IDs dos tokens, posições dos `[OPT]`, tipo da pergunta, logits brutos (float32, na ordem do modelo), logit da cabeça de confiança, probabilidades na ordem dos rótulos do Chrome (float64), a decisão do decodificador do Chrome, a margem entre as duas mais prováveis e as marcas de empate (`tie`) e de quase-empate (`nearTie`, margem < 0,01) |
| `layers.json` | para 10 requisições sondadas, por estágio (embeddings, cada camada, norma final): média, desvio e norma L2 das linhas válidas e os 16 primeiros valores da linha do `[CLS]` e de cada `[OPT]` — o bastante para achar a primeira camada em que um motor diverge |
| `MANIFEST.json` | revisão e hashes do modelo, versões das bibliotecas, o comando e o SHA-256 de cada fixture |

As ativações completas de cada camada não entram no git: `--activations <pasta>` as escreve em float32 little-endian (`<requisição>.<estágio>.f32`, `[tokens, 256]`), com os hashes no manifesto.

## Conferir

```bash
.venv/Scripts/python.exe -I tools/reference/run.py --check    # regenera em memória e compara byte a byte
python3 -m unittest discover -s tests/tools -v                # o corpus e os hashes, sem PyTorch (roda na CI)
```

## O corpus

| Grupo | O que cobre |
|---|---|
| `bench/` | as 156 perguntas do marco T (`bench/spike-mobile/corpus.json`), sem mudança |
| `choice/` | 2 a 16 opções, em português e em inglês, com e sem descrição |
| `score/` | 3 a 10 níveis: rótulos numéricos, descritivos e valores que não são 1…n (base 0, com sinal, decimais); o padrão de 5 níveis |
| `boolean/` | 15 perguntas em cada idioma |
| `length/` | sequências de 16 a 1.024 tokens, com o comprimento exato atingido pelo construtor |
| `unicode/` | emoji, sequências ZWJ, bandeiras, letras matemáticas, CJK extensão B, gótico, símbolos musicais e acentos combinados |
| `structured/` | estado estruturado: objetos em JSON compacto com chaves ordenadas, como o `dinah.py` os renderiza |
| `model/` | instruções vazias e entrada vazia (o mínimo, 8 tokens), que a API recusa e o modelo aceita |

A tradução de cada pergunta para o formato do modelo é a da [RFC-0001, seção 3.1](../../docs/rfcs/0001-decision-contract.md#31-ts-ettin-o-dinahpy-do-checkpoint); o decodificador, o do Chrome (seção 2.2).
