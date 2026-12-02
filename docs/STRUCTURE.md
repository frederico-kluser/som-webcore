# Estrutura do repositório — SOM WebCore

> O mapa de onde cada coisa vive e por quê, no **ramo do fork** escolhido na `DP-01` ([ADR 0004](adr/0004-dp-01-fork-do-motor-leve.md)): o motor é um fork do motor leve em JavaScript + WGSL, e a API é a Decisions API do Chrome. Esta é a estrutura-**alvo**: os diretórios nascem junto com a atividade do [roadmap](../ROADMAP.md) que os preenche — nenhum é criado vazio.
> A coluna “Nasce em” diz qual atividade cria cada caminho. Hoje existe o que está marcado com ✅. Revista na `P-03` (2026-11-23): saíram os caminhos do motor do zero em Rust, descartado na `DP-01`.

**Atalhos:** [Árvore](#arvore) · [Pacotes npm](#pacotes) · [Regras de dependência](#dependencias) · [Toolchains e CI](#toolchains) · [Onde colocar cada coisa](#onde) · [Convenções de nomes](#nomes) · [O que não entra no git](#fora-do-git)

---

<a id="arvore"></a>
## 1. Árvore

```text
som-webcore/
│
├── README.md                    ✅ whitepaper: visão, arquitetura-alvo da v1.0.0, catálogo, riscos
├── ROADMAP.md                   ✅ planejamento em DAG, critérios de aceite, portões
├── CONTRIBUTING.md              ✅ como contribuir
├── GOVERNANCE.md                ✅ papéis e processo de decisão
├── CODE_OF_CONDUCT.md           ✅
├── SECURITY.md                  ✅ política de divulgação
├── CHANGELOG.md                 ✅ gerado a partir dos commits
├── LICENSE · NOTICE             ✅ Apache-2.0 e atribuições
├── CODEOWNERS                   ✅ donos por caminho
├── AGENTS.md · CLAUDE.md        ✅ contrato operacional para agentes de código
│
├── package.json · package-lock.json  ✅ workspace npm (packages/*) e lockfile versionado        P-03
├── .nvmrc                       ✅ versão do Node fixada (22)                                     P-03
├── eslint.config.js · tsconfig.json  ✅ lint e verificação de tipos do JavaScript             P-03
│
├── packages/                    ✅ código JavaScript — ver seção 2
│   ├── core/                    ✅ a API pública: DecisionModel idêntico ao do Chrome            P-03 → P-02 → K-05
│   │   ├── src/                 ✅ conversão e validação do Chrome, decodificador, ciclo de vida, configuração  P-02
│   │   │                           e o backend sobre o motor: catálogo, armazenamento local, worker        K-05
│   │   ├── types/               ✅ tipos TypeScript da superfície, da configuração e do backend    P-02
│   │   ├── types-check/         ✅ exemplos do explainer e do roadmap, compilados contra os tipos  P-02
│   │   └── schema/              ✅ JSON Schema do esquema de perguntas                             P-02
│   └── engine/                  ✅ o motor: o fork do motor leve, JavaScript + WGSL             P-03 → K-02
│
├── models/
│   ├── catalog.json             ✅ catálogo de modelos (uma entrada: o Laya multilíngue)                       P-01 → B-06
│   └── catalog.schema.json      ✅ esquema versionado do catálogo                                 P-01
│
├── tools/                       ✅ ferramentas offline (Python)
│   ├── fetch_model.py           ✅ baixa um modelo fixado e confere os hashes                     P-01
│   ├── reference/               ✅ roda a referência upstream (PyTorch) e gera fixtures             P-04
│   ├── convert/                 ✅ converte o checkpoint fixado nos artefatos de pesos do motor     K-02
│   ├── quant/                   ✅ quantiza e mede as variantes da análise, contra o oráculo          R-02
│   ├── eval/                    ✅ núcleo da avaliação (acurácia, ECE, temperaturas) compartilhado    R-08
│   ├── eval-ptbr/               ✅ conjunto em pt-BR e medidas do Laya (C-09)                         C-09
│   ├── eval-en/                 ✅ conjunto em inglês e medidas do Laya (R-08)                        R-08
│   └── synthetic/               ✅ gera o Laya sintético de teste da CI (1,9 MB, semente fixa)          R-01
│
├── tests/
│   ├── tools/                   ✅ testes das ferramentas Python                                  P-01
│   └── fixtures/                ✅ corpus dourado e fixtures por modelo                           P-04
│
├── conformance/                 vetores e executor públicos, neutros de motor                    B-09
│
├── bench/
│   ├── spike-mobile/            ✅ página de teste do marco T, tipos da API e laboratório         T-05
│   ├── harness/                 ✅ página de medição e perfis de aparelho emulado (iphone.json)  P-11
│   ├── baseline-ort/            ✅ o ONNX Runtime Web 1.31.1 fixado (lock.json) no mesmo protocolo P-12
│   ├── schema/                  ✅ report.schema.json e o conversor dos relatórios do marco T    P-11
│   └── results/                 ✅ relatórios JSON por dispositivo e data                         T-07
│
├── examples/
│   ├── decision-demo/           ✅ demo estática no GitHub Pages, só com a Decisions API          P-13
│   ├── playground/              ✅ demo local e playground da Decisions API: QR code, HTTPS, cache local, editor de perguntas, resultado e JSON    R-05 a R-07
│   └── vanilla/ · react/        integrações mínimas                                              A-08
│
├── docs/
│   ├── METHODOLOGY.md           ✅ como decidimos, medimos e afirmamos
│   ├── STRUCTURE.md             ✅ este arquivo
│   ├── adr/                     ✅ registros de decisão de arquitetura                             DT-02
│   ├── rfcs/                    ✅ propostas de superfície pública e de formato                     P-02
│   ├── spec/                    ✅ especificações normativas, em inglês                            T-05
│   ├── standards/               explainer, prior art e evidências, em inglês                     S-01
│   ├── reports/                 ✅ relatórios de marco e de portão                                 T-06
│   ├── guides/                  guias de uso e de segurança                                      A-09
│   ├── assets/                  ✅ banner e imagens da documentação
│   └── figures/                 ✅ figuras dos relatórios de pesquisa
│
├── research/                    ✅ fontes brutas da pesquisa — não normativas
│   └── ERRATA.md                ✅ auditoria: o que está errado e a correção
│
├── scripts/                     ✅ automação do repositório
│   ├── check-docs.py            ✅ contrato de documentação (CI)
│   ├── roadmap.py               ✅ valida e desenha o DAG do roadmap (CI)
│   └── validate-wgsl.mjs        ✅ compila todo WGSL com o Tint, via Dawn (CI)                    P-03
│
├── .github/                     ✅ workflows, modelos de issue e PR, rulesets
└── .agents/ · .claude/          ✅ memória CoALA local e skills de agentes
```

Os textos de pesquisa numerados em `research/` descrevem o desenho do motor do zero; ficam como fonte bruta, não como plano.

Três pastas mudaram de conteúdo com a [ADR 0015](adr/0015-sem-modelos-pequenos.md) e a atividade `R-01`:

- **`models/`** tem **um modelo**, o `laya-multilingual`: sem modelos pequenos, o catálogo não tem degraus ([ADR 0014](adr/0014-so-o-laya-multilingue.md), [ADR 0015](adr/0015-sem-modelos-pequenos.md)).
- **`tools/synthetic/`** é novo: o gerador do **Laya sintético de teste** da CI (`generate.py`, semente fixa, 1,9 MB). Ele nunca entra no catálogo nem é oferecido a ninguém — existe para a CI rodar a arquitetura do Laya por software, sem baixar os 644 MB do modelo de produto.
- **`tests/fixtures/`** guarda o corpus dourado num caminho neutro, `corpus/corpus.json`, e uma pasta por modelo: `laya-multilingual/` (as fixtures do modelo de produto) e `laya-synthetic/` (as do modelo de teste). A pasta `ts-ettin-17m/` não existe mais.

---

<a id="pacotes"></a>
## 2. Pacotes npm

O workspace é npm (`workspaces` no `package.json` da raiz), com um lockfile só. Os dois pacotes são privados: nada é publicado no npm até a `A-08`, e publicar é decisão do dono. A demo local (`examples/playground/`) também é um workspace privado: o comando `npm run playground` precisa das ferramentas do servidor (Vite, node-forge, qrcode-generator), que entram só como devDependencies e ficam fixadas no lockfile.

| Pacote | Conteúdo | Observações |
|---|---|---|
| `packages/core` (`@som-web/core`) | a API pública — `DecisionModel` com a superfície e o comportamento do Chrome ([`decisions-api-surface.md`](spec/decisions-api-surface.md)): validação, `availability()`, `create()` com `monitor`, `preference`, `decide()`, `destroy()`; o Worker, o carregador e o ponto de configuração separado (catálogo, orçamento, política de licenças) | contrato na RFC-0001 (`P-02`), implementação sobre o motor na `K-05`; nunca substitui o `DecisionModel` nativo quando ele existe. O nome publicado é decidido na `A-08`; `@som-web/core` é provisório |
| `packages/engine` (`@som-web/engine`) | o motor de decisão, nascido do fork do motor leve ([ADR 0008](adr/0008-k-02-motor-de-decisao.md)): o leitor de safetensors em streaming (`src/safetensors.js`), o encoder **ModernBERT/mmBERT** em WGSL sobre um plano estático (`src/webgpu/`), a referência em CPU em f64 (`src/cpu.js`) e a tradução das perguntas com a cabeça de decisão do Laya (`src/models/laya.js`) | `K-02`; roda o **Laya multilíngue**, o único modelo do produto — sem checkpoints TS-Ettin ([ADR 0014](adr/0014-so-o-laya-multilingue.md), [ADR 0015](adr/0015-sem-modelos-pequenos.md)); a origem do trecho copiado do upstream e a licença dele em `ORIGIN.md` e `LICENSE-MIT-johnhenry` |
| `packages/react` | hook opcional | `A-08`; nunca dependência de `core` |

Regras: ESM apenas; JavaScript com tipos em JSDoc e declarações `.d.ts`, verificados por `tsc`; nenhum pacote baixa pesos na instalação; o Worker é empacotado de forma que funcione em Vite, webpack e Next sem configuração extra.

Cada pacote tem `src/` (código) e `test/` (testes): `*.test.js` roda em Node sem GPU (`npm test`); `*.webgpu.js` precisa de WebGPU e roda no Dawn (`npm run test:webgpu`). WGSL fica em arquivos `.wgsl` sempre que puder; o que o motor monta em tempo de execução é compilado pelo mesmo Tint nos testes WebGPU.

---

<a id="dependencias"></a>
## 3. Regras de dependência

```mermaid
flowchart BT
    engine["packages/engine<br/>(encoder WGSL, referência CPU, cabeça do Laya)"]
    core["packages/core<br/>(DecisionModel)"] --> engine
    react["packages/react"] --> core
    tools[("tools/ (Python)")] -.fixtures e pesos convertidos.-> engine
```

1. **As setas só apontam para baixo.** `engine` não conhece `core` nem a Decisions API: recebe tensores e IDs de tokens e devolve vetores. A tradução de cada tipo de pergunta para o formato do modelo vive em `core`.
2. **A referência em CPU do motor nunca importa WebGPU.** Ela é o oráculo interno, em f64, contra o qual os kernels são comparados (cadeia de oráculos, [metodologia, seção 6](METHODOLOGY.md#6-paridade-numérica)).
3. **Só `core` conhece o navegador** (Worker, OPFS, ativação do usuário); o `engine` roda igual em Node (Dawn) e no navegador.
4. **Nenhum framework de ML no runtime.** ONNX Runtime, Transformers.js e PyTorch aparecem apenas em `bench/` e `tools/`, nunca em `packages/`. O `webgpu` (Dawn em Node) é dependência de desenvolvimento, só para os testes.
5. **Dependência nova no runtime exige justificativa no PR**: tamanho no bundle, licença e alternativa considerada.
6. **Ferramentas offline são Python** enquanto a referência dos modelos for PyTorch; não são importadas pelo runtime.

---

<a id="toolchains"></a>
## 4. Toolchains e CI

| O quê | Versão | Onde está fixada |
|---|---|---|
| Node | 22 (22.23.1 na CI) | `.nvmrc` e `engines` dos `package.json` |
| npm e dependências | as do lockfile | `package-lock.json`, instalado com `npm ci` |
| Dawn em Node | `webgpu` 0.6.2 | `devDependencies` da raiz |
| ESLint · TypeScript | 10.15.0 · 7.0.2 | `devDependencies` da raiz |
| Python | 3 do runner | ferramentas em `tools/` e `scripts/`, sem dependências de terceiros na CI |

O workflow `.github/workflows/ci.yml` tem três jobs:

| Job | Onde | O que faz |
|---|---|---|
| `code` | Linux, macOS e Windows | `npm ci`, `npm run lint` (ESLint e `tsc`) e `npm test` (testes em Node, sem GPU) |
| `webgpu` | Linux, com o lavapipe (Vulkan na CPU) como adaptador de software | `npm run validate:wgsl` (todo `.wgsl` compilado pelo Tint) e `npm run test:webgpu` (paridade WebGPU × CPU); sem adaptador, falha em vez de pular (`SOM_REQUIRE_WEBGPU=1`) |
| `build` | Linux | o check obrigatório do ruleset: contrato de documentação, catálogo de modelos, mensagens de commit, e só passa se `code` e `webgpu` passarem |

Os testes de motor e de biblioteca rodam o **Laya sintético de teste** (`tools/synthetic/`), de 1,9 MB e semente fixa, e nunca um modelo de produto: os 644 MB do Laya multilíngue ficam para a rotina agendada da `R-10` ([ADR 0015](adr/0015-sem-modelos-pequenos.md)).

Os pesos de produto e o *fuzzing* do leitor de pesos não entram na CI de cada PR: rodam no workflow agendado `.github/workflows/agendado.yml` (semanal e manual), com o cache dos pesos conferido por SHA-256 e uma issue aberta quando a rotina falha (`R-10`).

---

<a id="onde"></a>
## 5. Onde colocar cada coisa

| Você tem… | Vai para… |
|---|---|
| Um kernel novo ou uma variante otimizada | `packages/engine/src/webgpu/kernels.js`, com teste de paridade WebGPU × referência em CPU em `packages/engine/test/*.webgpu.js` |
| Um teste de um módulo | `test/` do pacote: `*.test.js` sem GPU, `*.webgpu.js` com GPU |
| Um vetor dourado | uma entrada em `tests/fixtures/corpus/corpus.json` e as respostas em `tests/fixtures/<modelo>/` (`laya-multilingual/`, `laya-synthetic/`); se for grande, um comando em `tools/reference/` que o gera |
| Um resultado de benchmark | `bench/results/<data>-<maquina>-<navegador>.json`, validado pelo esquema |
| Um relatório de marco ou portão | `docs/reports/` |
| Uma decisão de arquitetura | `docs/adr/NNNN-titulo.md` |
| Uma proposta de API ou de formato | `docs/rfcs/NNNN-titulo.md` |
| Uma especificação aceita | `docs/spec/` |
| Material para grupos de padronização | `docs/standards/` |
| Um erro encontrado na pesquisa | `research/ERRATA.md` e marcação no relatório |
| Um modelo novo para o catálogo | entrada em `models/catalog.json` com licença, revisão, hashes e fonte da métrica (hoje o catálogo tem uma entrada só, o `laya-multilingual`) |
| Um exemplo de integração | `examples/<nome>/`, com README próprio e teste de fumaça |
| Um script de manutenção do repositório | `scripts/` |
| Uma ferramenta de conversão ou de geração de dados | `tools/` |

---

<a id="nomes"></a>
## 6. Convenções de nomes

| Item | Convenção | Exemplo |
|---|---|---|
| Pacotes | `packages/<papel>`, nome npm `@som-web/<papel>` (provisório até a `A-08`) | `packages/engine` |
| Módulos JavaScript | kebab-case, `.js` (ESM) | `weight-loader.js` |
| Testes | `<assunto>.test.js` (Node) · `<assunto>.webgpu.js` (WebGPU) | `gemv-f16.webgpu.js` |
| Shaders | `<operacao>[_<variante>].wgsl`, snake_case | `gemm.wgsl`, `gemv_f16.wgsl` |
| ADR e RFC | `NNNN-titulo-em-kebab-case.md`, numeração contínua | `0003-cabeca-no-host.md` |
| IDs de modelo no catálogo | `<familia>-<variante>[-<quantizacao>]`, minúsculas | `laya-multilingual`, `laya-multilingual-q8` |
| Fixtures | `<modelo>/<arquivo>.{json,bin}` | `laya-synthetic/reference.json` |
| Relatórios de benchmark | `AAAA-MM-DD-<maquina>-<navegador>.json` | `2027-01-15-m1-air-chrome.json` |
| Branches | `<tipo>/<slug>` | `feat/gemm-kernel` |
| Commits e títulos de PR | Commits Convencionais | `feat(engine): add gemm kernel` |
| IDs de atividade | prefixo do marco + dois dígitos, nunca reutilizados | `P-08` |

---

<a id="fora-do-git"></a>
## 7. O que não entra no git

- **Pesos de modelos** (`*.safetensors`, `*.onnx`, `*.sombin`, `*.gguf`, `*.pt`): o repositório não distribui pesos. Vêm do repositório de origem, por revisão fixada e hash (`tools/fetch_model.py`), ou do registro de modelos do projeto.
- **PDFs originais da pesquisa.**
- **A base da memória CoALA** (`.agents/**/memory/`).
- **Dependências e artefatos de build** (`node_modules/`, `dist/`, `.venv/`).
- **Fixtures grandes**: geram-se por comando; no git ficam o comando, a revisão do modelo e o hash esperado.
