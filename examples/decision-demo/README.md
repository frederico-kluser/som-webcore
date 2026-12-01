# Demo pública (`P-13`)

Uma página estática que decide sobre um texto **no próprio aparelho**: o usuário escreve o texto e as perguntas (sim ou não, escolha entre opções, nota de 1 a 5) e a resposta vem da GPU, pela [Decisions API](https://github.com/webmachinelearning/decisions-api). Publicada no GitHub Pages: **<https://frederico-kluser.github.io/som-webcore/>**.

O modelo é um só, como manda a [ADR 0015](../../docs/adr/0015-sem-modelos-pequenos.md): o **Laya multilíngue** ([ADR 0014](../../docs/adr/0014-so-o-laya-multilingue.md)), o mesmo do backend `laya` do Chrome. Não há seletor de modelo e nenhum modelo pequeno.

| Arquivo | O que faz |
|---|---|
| [`index.html`](index.html) | a página, com os avisos de privacidade e da licença do modelo e o *import map* da biblioteca |
| [`app.js`](app.js) | o código da página: **só** a Decisions API (`DecisionModel.availability()`, `create()` com o monitor do download, `decide()`, `destroy()`); nenhum nome da biblioteca — o mesmo código roda no `DecisionModel` do próprio Chrome |
| [`decisions.js`](decisions.js) | o *polyfill*: quando o navegador não tem `DecisionModel`, a biblioteca (`@som-web/core`) dá um, com os modelos deste site |
| [`build.mjs`](build.mjs) | monta o site: a página, a biblioteca e o motor como módulos ES (sem empacotador), o tokenizer e o modelo do catálogo de execução (`models/catalog.json`), cada arquivo conferido por SHA-256 |
| [`test/no-network.mjs`](test/no-network.mjs) | o teste: nenhuma requisição de rede durante `decide()` |

## Como o modelo chega

O **Laya multilíngue** (Apache-2.0, 644 MB em F16) é baixado **uma vez**, quando o usuário toca em “Baixar o modelo” — o Chrome pede um gesto para começar um download, e a biblioteca segue a mesma regra. A barra mostra o progresso do monitor do `create()`.

Os pesos **não ficam no GitHub Pages**: eles são servidos pelo Hugging Face, na revisão fixada, que responde com CORS e `Range`; o site publica só o manifesto de blocos deste projeto (`models/manifests/laya-multilingual/<revisão>/original.manifest.json`), e cada bloco é conferido por SHA-256 antes de chegar à GPU. Os pesos nunca entram no git ([`.github/workflows/pages.yml`](../../.github/workflows/pages.yml)).

**Para a CI e para os testes locais** o site pode ser montado com o Laya sintético ([R-01](../../ROADMAP.md#p-r-01)):

```bash
python3 tools/synthetic/generate.py --out "$LOCALAPPDATA/som-webcore/models/synthetic/laya-synthetic/2026-12-01"   # 1,9 MB, determinístico
node examples/decision-demo/build.mjs --out _site --synthetic "$LOCALAPPDATA/som-webcore/models/synthetic/laya-synthetic/2026-12-01"
```

É assim que `examples/test-bundlers.mjs` roda: nenhum byte vem da rede, e um PR da CI nunca baixa os 644 MB.

## Do clone à demo local

Precisa de Node 22 (`.nvmrc`), Python 3.12, `git` e um Chrome com WebGPU. Os comandos, na raiz do clone:

```bash
git clone https://github.com/frederico-kluser/som-webcore && cd som-webcore
npm ci
# monta o site e serve em http://localhost:8395/som-webcore/ (abra no Chrome)
node examples/decision-demo/test/no-network.mjs --serve 8395
```

Os pesos do Laya vêm do Hugging Face na primeira visita da página (644 MB, uma vez por origem); o manifesto de blocos já está no repositório. O cache de modelos de quem roda os testes fica em `%LOCALAPPDATA%/som-webcore/models` (Windows) ou `~/.cache/som-webcore/models`; `SOM_MODEL_CACHE` muda o lugar.

## Como testar

```bash
node examples/decision-demo/test/no-network.mjs             # monta, serve em /som-webcore/ e testa no Chrome Canary
node examples/decision-demo/test/no-network.mjs --browser stable
node examples/decision-demo/build.mjs --out _site           # só monta o site
```

O teste abre a página num Chrome com perfil próprio, grava pelo protocolo de depuração todas as requisições **da página e do worker do motor**, faz a primeira visita (o download, com um clique com ativação do usuário) e depois 20 decisões com textos diferentes — e, no meio, perguntas diferentes (um `create()` novo, com o modelo já carregado). Passa só com **zero** requisições nessa parte, e só se o download tiver de fato trazido os pesos. Resultado registrado: [`bench/results/2026-11-30-demo-sem-rede-chrome-canary-rtx4070.json`](../../bench/results/2026-11-30-demo-sem-rede-chrome-canary-rtx4070.json).
