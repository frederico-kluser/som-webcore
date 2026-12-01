# Segurança: o modelo de ameaças e o que a aplicação configura (`A-09`)

O `@som-web/core` roda um modelo de decisão no navegador de quem usa a aplicação. O texto e as perguntas não saem do aparelho, e a única requisição é o download do modelo, uma vez. Este guia tem três partes:
- o que pode dar errado, a defesa de cada caso e o teste ou o relatório que a prova;
- o que a aplicação configura: CSP, COOP e COEP;
- como relatar uma falha.

Rótulos como na [metodologia](../METHODOLOGY.md#rotulos). Medido em 2026-12-01.

## 1. Ameaças e defesas

| Ameaça | Defesa | A prova |
|---|---|---|
| **Pesos adulterados** no caminho, no CDN ou no armazenamento local | Cada arquivo do modelo é conferido pela SHA-256 do catálogo. Os pesos são conferidos bloco a bloco (4 MiB) contra o manifesto, já no download e de novo antes da GPU. Um bloco errado para a carga com `IntegrityError`, e o arquivo é baixado de novo | [`opfs-store.test.js`](../../packages/core/test/opfs-store.test.js) e [`integrity.test.js`](../../packages/engine/test/integrity.test.js); [armazenamento local](../reports/armazenamento-local.md) |
| **Catálogo trocado** | O catálogo padrão vem por HTTPS do site do projeto, e cada arquivo dele traz tamanho e SHA-256. Um catálogo da própria aplicação (`configure({ catalog })`) é responsabilidade dela | [`catalog.js`](../../packages/core/src/catalog.js) (`loadCatalog` recusa arquivo sem SHA-256) |
| **Pesos vindos de outro site** pelo armazenamento compartilhado (`A-11`) | A biblioteca só consulta e oferece o hash público dos pesos de um modelo do catálogo: nenhum identificador novo passa entre sites. Os pesos que vêm de lá passam pela mesma conferência bloco a bloco, e um arquivo estragado é recusado | [`store.test.js`](../../packages/core/test/store.test.js); [armazenamento compartilhado](../reports/armazenamento-compartilhado.md) |
| **Entrada maliciosa** (*prompt injection* no texto decidido) | O modelo só devolve probabilidades para as opções que a aplicação perguntou. Ele não gera texto, e nada do que ele devolve é executado. A aplicação decide o que fazer com a decisão | o contrato ([RFC-0001](../rfcs/0001-decision-contract.md)): `decide()` devolve rótulos e números das opções |
| **O texto vazando pela rede** | Nenhuma requisição durante `decide()`: o modelo já está no aparelho | [`no-network.mjs`](../../examples/decision-demo/test/no-network.mjs) |
| **Os marcadores de queda** (`A-04`) | Guardam só o nome do modelo, a hora e se a página estava oculta, no armazenamento do próprio site. Nenhum texto | [`fallback.test.js`](../../packages/core/test/fallback.test.js) |
| **Código de terceiros** que a biblioteca carrega | A biblioteca não usa `eval`, `new Function` nem WebAssembly, e roda sob a CSP estrita da seção 2 sem violação nenhuma **[MEDIDO]** | [`test-bundlers.mjs`](../../examples/test-bundlers.mjs); [resultado](../../bench/results/2026-12-01-a09-csp-estrita-canary.json) |
| **A cadeia de suprimentos** | As dependências ficam fixadas na versão exata, com lockfile. As ações da CI ficam fixadas por SHA. A CI roda `npm audit` e `npm audit signatures` (as assinaturas do registro e as atestações de proveniência), e o pacote é publicado com proveniência (`npm publish --provenance`) | [`ci.yml`](../../.github/workflows/ci.yml), [`publish.yml`](../../.github/workflows/publish.yml) |

**A auditoria das dependências**, em 2026-12-01:
- **As dependências de execução** (o que a aplicação recebe) não tinham nenhuma vulnerabilidade (`npm audit --omit=dev`).
- **Nas de desenvolvimento**, havia uma crítica: o `cross-spawn` 7.0.6, que o `eslint` trazia ([GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), injeção de comando no Windows). Foi atualizado para o 7.1.2.
- **As assinaturas:** 91 pacotes tinham assinatura do registro verificada, e 21 tinham atestação de proveniência.

## 2. O que a aplicação configura

### Content Security Policy

A biblioteca roda sob esta política, sem nada *inline*, sem `eval` e sem WebAssembly **[MEDIDO]**. O exemplo vanilla, construído pelo Vite e pelo webpack, decidiu no worker com ela, sem violação nenhuma ([resultado](../../bench/results/2026-12-01-a09-csp-estrita-canary.json)):

```http
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; worker-src 'self';
  connect-src 'self' https://frederico-kluser.github.io; img-src 'self'; object-src 'none';
  base-uri 'none'; form-action 'none'; frame-ancestors 'none'
```

O que cada diretiva libera:

| Diretiva | Por quê |
|---|---|
| `worker-src 'self'` | o motor roda num *module worker*, servido junto com a página. Sem ela, a biblioteca ainda decide, mas na página, e a CSP registra o worker bloqueado **[MEDIDO]** |
| `connect-src` | a origem do catálogo e dos arquivos que ele aponta. Com o catálogo padrão, o site do projeto (`https://frederico-kluser.github.io`). Os modelos do Laya vêm do Hugging Face: acrescente `https://huggingface.co` e os CDNs para onde ele redireciona. Com um catálogo próprio, a origem dele. Sem a origem, `availability()` responde `"unavailable"`, e a CSP registra o pedido bloqueado **[MEDIDO]** |
| `script-src 'self'` | os pedaços da biblioteca são módulos do mesmo site; nada de `'unsafe-eval'` nem `'wasm-unsafe-eval'` |

**Next e outros frameworks com scripts *inline*:** sigam o guia do framework para CSP com *nonce*. A biblioteca não acrescenta nada *inline*. O exemplo React (Next) roda sem CSP no teste.

**Sem bundler** (um *import map*): o *import map* é um script *inline*. Use um *hash* ou um *nonce* para ele em `script-src`.

### COOP e COEP

Não são precisos: o motor não usa `SharedArrayBuffer`. Onde a aplicação já usa isolamento de origem (`Cross-Origin-Embedder-Policy: require-corp`), o catálogo e os arquivos precisam responder com CORS. O site do projeto e o Hugging Face respondem.

### Permissões e armazenamento

- **O primeiro download pede um gesto do usuário**, como no Chrome: `create()` sem ativação transitória rejeita com `NotAllowedError`.
- **O modelo fica no armazenamento do site** (OPFS). Limpar os dados do site apaga o modelo, que é baixado de novo na próxima vez, sem erro.
- **O armazenamento compartilhado entre sites**, onde o navegador o oferece, guarda só arquivos endereçados pela SHA-256 dos pesos ([ADR 0012](../adr/0012-modelo-compartilhado-entre-sites.md)).

## 3. Como relatar uma falha

Pelo [relato privado de vulnerabilidades](https://github.com/frederico-kluser/som-webcore/security/advisories/new) do GitHub, como diz o [`SECURITY.md`](../../SECURITY.md). Nunca por *issue* pública.
