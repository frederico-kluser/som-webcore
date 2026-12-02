# Exemplos

Todos usam só a Decisions API: o mesmo código roda sobre o `DecisionModel` nativo do Chrome. Onde o navegador não tem um, o [`@som-web/core`](../packages/core/) dá um, com os modelos do seu catálogo.

| Exemplo | O que mostra | Como construir |
|---|---|---|
| [`vanilla/`](vanilla/) | o início rápido em JavaScript puro, construído pelo **Vite** e pelo **webpack** | `npm ci && npm run build:vite` (ou `build:webpack`) |
| [`react/`](react/) | o mesmo em React, num componente de cliente do **Next** (exportação estática) | `npm ci && npm run build` (com `NEXT_TELEMETRY_DISABLED=1` para não mandar telemetria ao Next) |
| [`decision-demo/`](decision-demo/) | o site de demonstração (GitHub Pages), com o polyfill e o catálogo do próprio site | `node decision-demo/build.mjs --out _site` |
| [`playground/`](playground/) | a demo local e o **playground da Decisions API** (`R-05` a `R-07`): `npm run playground` sobe o servidor em localhost e na rede, com **QR code**, HTTPS com CA local e o modelo do cache local; na página, as animações do download, o editor de perguntas com as validações da API, o resultado com o diagnóstico e o export/import/link do esquema; é um workspace | `npm run playground` na raiz |

**Antes do `npm ci` de um exemplo**, rode o `npm ci` na raiz do repositório: os exemplos usam o `@som-web/core` da pasta `packages/` (`file:`).

**Os bundlers e o worker.** A biblioteca cria o seu worker com o padrão literal `new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })`. O Vite, o webpack e o Next o reconhecem e constroem o worker como um pedaço próprio, com o motor e o tokenizador dentro. Sem bundler (um *import map* na página), a página manda ao worker as URLs dos módulos, porque o worker não vê o *import map* da página. Nenhuma configuração é preciso na aplicação.

**O teste** [`test-bundlers.mjs`](test-bundlers.mjs) constrói os três, abre cada um num Chromium com perfil próprio e confere três coisas:
- uma decisão, depois do download pedido por um clique;
- o motor no worker da biblioteca;
- o JavaScript dentro do orçamento de [`bundle-budget.json`](bundle-budget.json).

Os pedidos do catálogo são respondidos com os modelos do cache local, e nada sai da máquina. A CI o roda no Chrome do runner, sobre o SwiftShader:

```bash
node examples/test-bundlers.mjs --browser canary            # local
node examples/test-bundlers.mjs --browser stable --flags "--headless=new --no-sandbox --enable-unsafe-webgpu --use-webgpu-adapter=swiftshader --enable-features=Vulkan --use-angle=swiftshader"   # CI
```
