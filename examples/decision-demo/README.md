# Demo pública (`P-13`)

Uma página estática que decide sobre um texto **no próprio aparelho**: o usuário escreve o texto e as perguntas (sim ou não, escolha entre opções, nota de 1 a 5) e a resposta vem da GPU, pela [Decisions API](https://github.com/webmachinelearning/decisions-api). Publicada no GitHub Pages: **<https://frederico-kluser.github.io/som-webcore/>**.

| Arquivo | O que faz |
|---|---|
| [`index.html`](index.html) | a página, com os avisos de privacidade e da licença do modelo e o *import map* da biblioteca |
| [`app.js`](app.js) | o código da página: **só** a Decisions API (`DecisionModel.availability()`, `create()` com o monitor do download, `decide()`, `destroy()`); nenhum nome da biblioteca — o mesmo código roda no `DecisionModel` do próprio Chrome |
| [`decisions.js`](decisions.js) | o *polyfill*: quando o navegador não tem `DecisionModel`, a biblioteca (`@som-web/core`) dá um, com os modelos deste site |
| [`build.mjs`](build.mjs) | monta o site: a página, a biblioteca e o motor como módulos ES (sem empacotador), o tokenizer e o modelo do catálogo de execução (`models/catalog.json`), cada arquivo do modelo conferido por SHA-256 |
| [`test/no-network.mjs`](test/no-network.mjs) | o teste: nenhuma requisição de rede durante `decide()` |

## Como o modelo chega

O modelo (TS-Ettin-17M, Apache-2.0, convertido para o artefato `q8f16` de 22 MB por [`tools/convert`](../../tools/convert/)) é baixado **uma vez**, do próprio site, quando o usuário toca em “Baixar o modelo” — o Chrome pede um gesto para começar um download, e a biblioteca segue a mesma regra. A barra mostra o progresso do monitor do `create()`. O modelo fica no armazenamento do navegador (Cache Storage); os pesos são conferidos por SHA-256, bloco a bloco, antes de chegar à GPU. Os pesos nunca entram no git: a CI os baixa da revisão fixada, converte e publica ([`.github/workflows/pages.yml`](../../.github/workflows/pages.yml)); a CI de cada PR também monta o site.

## Como rodar e testar

```bash
node examples/decision-demo/build.mjs --out _site          # precisa do modelo no cache (tools/fetch_model.py + tools/convert/convert.py)
node examples/decision-demo/test/no-network.mjs             # monta, serve em /som-webcore/ e testa no Chrome Canary
node examples/decision-demo/test/no-network.mjs --serve 8395  # só serve (por exemplo, para o emulador Android, com adb reverse)
```

O teste abre a página num Chrome com perfil próprio, grava pelo protocolo de depuração todas as requisições **da página e do worker do motor**, faz a primeira visita (o download, com um clique com ativação do usuário) e depois 20 decisões com textos diferentes — e, no meio, perguntas diferentes (um `create()` novo, com o modelo já carregado). Passa só com **zero** requisições nessa parte, e só se o download tiver de fato trazido os pesos. Resultado registrado: [`bench/results/2026-11-30-demo-sem-rede-chrome-canary-rtx4070.json`](../../bench/results/2026-11-30-demo-sem-rede-chrome-canary-rtx4070.json).
