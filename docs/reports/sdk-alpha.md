# O pacote npm alpha (`A-08`)

Atividade `A-08` do [roadmap](../../ROADMAP.md): o `@som-web/core` publicável como alpha, funcionando nos bundlers, com exemplos cujo início rápido é só a Decisions API. **Feita, sem publicar:** publicar é falar fora do repositório, e fica com o dono. Medido em 2026-12-01 nesta máquina ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)) e na CI. Rótulos como na [metodologia](../METHODOLOGY.md#rotulos).

## 1. O pacote

- **`@som-web/core` e `@som-web/engine`** deixam de ser privados. Ganham repositório, página, *issues*, palavras-chave e `publishConfig.access: public`, e o motor declara `sideEffects: false`. O `engines` (Node 22) fica só na raiz: descreve o ambiente de desenvolvimento, e publicado avisaria cada usuário de outra versão do Node.
- **ESM tipado:** os tipos em `types/`, como antes. O pacote do core tem 20 arquivos, 43,9 kB (`npm pack --dry-run`).
- **A publicação:** o workflow [`publish.yml`](../../.github/workflows/publish.yml) publica o motor e depois o core, com proveniência (`npm publish --provenance`, assinada pelo OIDC do GitHub) e a *dist-tag* pedida (`alpha` por padrão). Ele roda só por disparo manual, com o token no Environment `production`:

  ```bash
  echo "$NPM_TOKEN" | gh secret set NPM_TOKEN --env production
  gh workflow run publish.yml -f tag=alpha
  ```

  Antes, a versão calculada (`oss-version.py next`), o CHANGELOG gerado e a tag da release, como em qualquer release.

## 2. O worker nos bundlers

O motor roda num *module worker*. Ele precisa achar os seus módulos (o motor, o tokenizador, o host) de dois jeitos ([`worker.js`](../../packages/core/src/worker.js)):

| Onde | Como o worker acha os módulos |
|---|---|
| Sem bundler (um *import map* na página) | a página manda as URLs, resolvidas por `import.meta.resolve`: o worker não vê o *import map* da página |
| Vite, webpack, Next | a página não consegue resolver um nome sem *import map* e não manda nada; o worker importa os módulos pelo nome, e o bundler os segue para o pedaço do worker |

- **O padrão literal** `new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })` é o que os três bundlers reconhecem para construir o worker como um pedaço próprio. Nenhuma configuração é preciso na aplicação.
- **Só `import.meta.resolve`, lido como propriedade.** Com `import.meta.url`, ou com o objeto `import.meta` inteiro, o webpack escrevia no bundle o caminho `file://` do computador de quem construiu. Com um `new URL(…)` calculado, ele copiava a pasta `src/` inteira como contexto. Os dois foram vistos e corrigidos antes do PR; o build final não tem caminho local nenhum.

## 3. Os exemplos

| Exemplo | Bundler | O que é |
|---|---|---|
| [`examples/vanilla`](../../examples/vanilla/) | Vite 8 e webpack 5 | o início rápido em JavaScript puro |
| [`examples/react`](../../examples/react/) | Next 16 (exportação estática, componente de cliente) | o mesmo em React |

Os dois usam só a Decisions API e não chamam `configure()`: a biblioteca baixa o modelo do seu catálogo padrão. O mesmo código roda sobre o `DecisionModel` nativo do Chrome.

## 4. O teste dos bundlers

[`examples/test-bundlers.mjs`](../../examples/test-bundlers.mjs) constrói os três builds e abre cada um num Chromium com perfil próprio. Os pedidos do catálogo padrão, da página e do worker, são respondidos pelo protocolo de depuração com os modelos do cache local, e nada sai da máquina. Para cada build, o teste confere:
- a decisão: o clique, com ativação do usuário, baixa o modelo e decide;
- o motor no worker da biblioteca (`som-decisions`);
- o JavaScript dentro do orçamento ([`bundle-budget.json`](../../examples/bundle-budget.json)).

**No Canary 160** **[MEDIDO]** ([resultado](../../bench/results/2026-12-01-a08-bundlers-canary.json)):

| Bundler | Decisão (download + carga + decisão) | Worker | JavaScript, gzip (todos os `.js`) | Orçamento |
|---|---|---|---|---|
| Vite 8.4 | 1,5 s | `worker-…js` | 82.218 B | 100.000 B |
| webpack 5.113 | 1,8 s | `som-decisions.…js` | 47.553 B | 60.000 B |
| Next 16.4 | 1,6 s | `som-decisions.…js` | 331.697 B, com o React e o Next | 400.000 B |

**Na CI** **[MEDIDO]**: o job `webgpu` roda o mesmo teste no Chrome estável do runner do Ubuntu, sem GPU. O WebGPU vem do adaptador de software SwiftShader (`--headless=new --enable-unsafe-webgpu --use-webgpu-adapter=swiftshader`). Os três builds decidiram no worker da biblioteca, dentro do orçamento: Vite em 7,4 s, webpack em 8,1 s e Next em 7,9 s, com download, carga e decisão na CPU. As respostas são as mesmas do Canary (`refund: false (0,52)`, `topic: delivery (0,45)`). O Next da CI gerou 22 arquivos, 330.848 B; o local, 24 arquivos, 331.697 B. A primeira execução foi a do PR (run 46641313029).

**Sem bundler** **[MEDIDO]**: o harness carrega a biblioteca por *import map*, e o motor continua no worker (`where: "worker"`; [resultado](../../bench/results/2026-12-01-a08-sem-bundler-canary.json)).

## 5. O que fica com o dono

- **Publicar no npm:** o token, a conta e o disparo do workflow.
- **A versão do alpha:** `0.1.0` hoje. A próxima release calcula a sua (`oss-version.py next`).
