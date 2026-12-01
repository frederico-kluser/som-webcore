# `@som-web/core`

O `DecisionModel` da [Decisions API](https://github.com/webmachinelearning/decisions-api) no navegador, com o comportamento do Chrome ([RFC-0001](../../docs/rfcs/0001-decision-contract.md)), sobre o motor de decisão próprio em WebGPU ([`@som-web/engine`](../engine/)). Onde o navegador já tem o `DecisionModel` nativo, a biblioteca o devolve e não carrega nada.

```js
import { DecisionModel } from '@som-web/core';

const options = {
  expectedInputs: [{ type: 'text', languages: ['en'] }],
  questions: [
    { id: 'refund', type: 'boolean', prompt: 'Does the customer ask for a refund?' },
    { id: 'topic', type: 'choice', prompt: 'What is the message about?', options: [{ label: 'billing' }, { label: 'delivery' }, { label: 'other' }] },
    { id: 'urgency', type: 'score', prompt: 'From 1 (low) to 5 (high), how urgent is it?', options: [{ label: '1' }, { label: '2' }, { label: '3' }, { label: '4' }, { label: '5' }] },
  ],
};

if ((await DecisionModel.availability(options)) !== 'unavailable') {
  // Com o modelo ainda por baixar, create() precisa de um gesto do usuário (como no Chrome).
  const model = await DecisionModel.create({ ...options, monitor: (m) => m.addEventListener('downloadprogress', (e) => console.log(e.loaded)) });
  const result = await model.decide('I was charged twice for my order.');
  console.log(result.refund.label, result.topic.probabilities, result.urgency.score);
  model.destroy();
}
```

O código da aplicação usa só a Decisions API: o mesmo código roda sobre o `DecisionModel` do Chrome. Exemplos: [`examples/vanilla`](../../examples/vanilla/) (Vite e webpack), [`examples/react`](../../examples/react/) (Next) e o site de demonstração, [`examples/decision-demo`](../../examples/decision-demo/).

```bash
npm install @som-web/core@alpha
```

**Com bundler** (Vite, webpack, Next), nada a configurar: o worker do motor vira um pedaço próprio do build ([exemplos](../../examples/README.md)). **Sem bundler**, um *import map* na página resolve `@som-web/core`, `@som-web/engine` e `@huggingface/tokenizers`.

## Requisitos

- **WebGPU.** Sem WebGPU, `availability()` responde `"unavailable"` e `create()` rejeita com `NotSupportedError`, como o Chrome responde onde o seu modelo não roda — não há caminho alternativo ([ADR 0010](../../docs/adr/0010-da-01-sem-webgpu.md)). A aplicação deve tratar `"unavailable"` como “decidir de outro jeito” (no servidor, com uma regra fixa ou perguntando ao usuário).
- Só os recursos padrão da WebGPU: nenhum recurso opcional nem limite acima do padrão.
- O motor roda num *module worker* quando o navegador expõe WebGPU a workers; senão, na página.

## Modelos

O catálogo tem um modelo só: o **Laya multilíngue** ([ADR 0014](../../docs/adr/0014-so-o-laya-multilingue.md)); não há modelos pequenos ([ADR 0015](../../docs/adr/0015-sem-modelos-pequenos.md)). A aplicação não escolhe modelo pelo nome — como no Chrome —: a biblioteca usa esse a cada `create()`, e os idiomas de `expectedInputs` decidem se ele serve.

| Modelo | Download | Idiomas | Quando é escolhido |
|---|---|---|---|
| Laya multilíngue | ≈ 644 MB | 100+ idiomas, inclusive português | sempre: é o único modelo |

- A opção `preference` (`"auto"`, `"speed"` ou `"capability"`) não escolhe entre modelos: com um modelo só, as três usam o mesmo Laya. O que muda é **como** ele roda na faixa de memória do aparelho ([RFC-0004](../../docs/rfcs/0004-faixa-do-aparelho.md)):
  - `"capability"` aceita rodá-lo **fora do núcleo** — uma camada por vez, lida do OPFS — quando ele não cabe inteiro na GPU, e é a única que faz isso;
  - `"speed"` e `"auto"` só rodam o modelo inteiro na GPU;
  - onde nem fora do núcleo ele cabe, `availability()` responde `"unavailable"` — nunca uma aba que morre.
- O modelo cobre todos os idiomas pedidos (o multilíngue cobre qualquer um); se nenhum cobrisse, `availability()` responderia `"unavailable"`.
- O Laya é o modelo de decisão que o Chrome usa no backend `laya` da Decisions API; a biblioteca o enquadra como o Chrome ([relatório](../../docs/reports/laya-no-navegador.md)). Os arquivos vêm do Hugging Face, na revisão fixada no catálogo, e são conferidos por SHA-256 — os pesos, bloco a bloco, antes da GPU. Arquivos grandes ficam guardados em partes.
- Com o modelo guardado no OPFS, a tabela de embeddings do Laya fica fora da GPU: só as linhas de cada pergunta sobem, e o multilíngue usa ~270 MB de memória de GPU em vez de ~660 MB ([relatório](../../docs/reports/laya-no-navegador.md)).
- Uma decisão do Laya leva de dezenas de milissegundos (GPU dedicada) a alguns segundos (GPU integrada, textos longos): a latência é medida e publicada, não limita o modelo ([ADR 0011](../../docs/adr/0011-regra-maxima-laya-e-lfm3.md)).
- **Um download serve todos os sites, quando o navegador permitir** ([ADR 0012](../../docs/adr/0012-modelo-compartilhado-entre-sites.md), [relatório](../../docs/reports/armazenamento-compartilhado.md)). A ordem é esta:
  1. o armazenamento deste site;
  2. se os pesos ainda não estão aqui, o armazenamento compartilhado entre sites (`navigator.crossOriginStorage`, a Cross-Origin Storage), procurado pela SHA-256 do catálogo;
  3. a rede.

  Depois de baixar pela rede e carregar o modelo, a biblioteca oferece os pesos ao armazenamento compartilhado, para o próximo site. Só os pesos são procurados, e só quando faltam: o navegador limita as consultas entre sites. Uma falta, uma recusa ou uma resposta que demora são a rede, como sempre. A API ainda é uma proposta: hoje existe numa extensão (*polyfill*), e sem ela nada muda.

## Configuração

## Progresso do download

Dois métodos além da Decisions API ([RFC-0006](../../docs/rfcs/0006-progresso-do-download.md), seção 9 da [superfície normativa](../../docs/spec/decisions-api-surface.md#9-extensões-da-biblioteca-aceitas-por-rfc)): um devolve o retrato do download a qualquer momento, o outro o amostra a cada intervalo. São exportações do módulo — nada entra no `DecisionModel` global — e funcionam também numa página que usa o `DecisionModel` nativo, pelo `monitor`.

```js
import { downloadProgress, watchDownloadProgress, observeDownload } from '@som-web/core';

// O retrato: estado, fração, bytes, velocidade e tempo restante enquanto baixa.
const status = await downloadProgress({ expectedInputs: [{ type: 'text', languages: ['pt'] }] });
if (status.state === 'complete') console.log('modelo pronto');
else if (status.state === 'none') console.log('o modelo baixa no primeiro clique');
else console.log(`${Math.round(status.fraction * 100)}% — ${status.bytes.loaded} de ${status.bytes.total} bytes`);

// A observação a cada intervalo (padrão 250 ms; mínimo 100 ms); a função devolvida para.
const stop = watchDownloadProgress((p) => console.log(p.fraction), { intervalMs: 250 });
stop();

// Numa página com o DecisionModel nativo, o monitor do navegador alimenta as duas:
const model = await DecisionModel.create({ questions, monitor: observeDownload });
```

| Campo | O que é |
|---|---|
| `state` | `"none"` (sem download), `"downloading"`, `"complete"` ou `"error"` |
| `fraction` | bytes gravados ÷ total do catálogo; 1 quando completo; no caminho nativo, a fração do `monitor` |
| `bytes` | `{ loaded, total }`; `null` com a API nativa, cujo `monitor` não diz bytes |
| `model` | id do modelo do catálogo; `null` sem download e sem modelo guardado |
| `bytesPerSecond`, `remainingMs` | só enquanto baixa com bytes conhecidos |
| `error` | só no estado `"error"`: o nome do erro, nunca a mensagem |

Consultar nunca baixa nada, nunca pede gesto do usuário e nunca gasta a cota de consultas ao armazenamento compartilhado; `watchDownloadProgress` não deixa *timer* vivo depois de parar (fim, erro, `signal`, `pagehide` ou a função devolvida).

## Configuração

`configure()` (fora da Decisions API, uma vez, antes do primeiro `create()`):

| Chave | Padrão | O que faz |
|---|---|---|
| `catalog` | `https://frederico-kluser.github.io/som-webcore/models/catalog.json` | URL (ou objeto) do catálogo de modelos: arquivos, tamanhos, SHA-256, licença e idiomas |
| `licenses` | `['permissive']` | as categorias de licença de modelo aceitas |
| `downloadBudgetBytes` | sem limite | o maior download de modelo aceito |
| `memoryBudgetBytes` | a faixa do aparelho: 400 MiB no iOS; ¼ de `navigator.deviceMemory` no Android; ½ no computador (1,5 GiB sem ele) | os bytes de GPU que um modelo pode ocupar; com um modelo só, a faixa decide se ele roda inteiro, fora do núcleo (`"capability"`) ou não roda, e uma sequência fica limitada ao espaço que sobra ([RFC-0004](../../docs/rfcs/0004-faixa-do-aparelho.md)) |
| `idleUnloadMs` | `60000` | depois de quanto tempo sem decisões o modelo sai da GPU (volta do armazenamento local na decisão seguinte) |

## Privacidade e integridade

O texto e as perguntas não saem do aparelho; a única requisição é o download do modelo, uma vez, guardado no armazenamento de arquivos do site (OPFS; sem ele, o Cache Storage), em partes que retomam se o download parar ([relatório](../../docs/reports/armazenamento-local.md)). Nenhuma requisição de rede durante `decide()` (teste automatizado em [`examples/decision-demo/test/no-network.mjs`](../../examples/decision-demo/test/no-network.mjs)). Os arquivos do modelo são conferidos por SHA-256 — os pesos, bloco a bloco, antes de chegar à GPU. Com o armazenamento compartilhado, a biblioteca só consulta e oferece o hash público dos pesos de um modelo do catálogo: nenhum identificador novo passa entre sites, e o navegador conta e limita as consultas. Os pesos que vêm de lá passam pela mesma conferência bloco a bloco que os da rede.

## Licença

Apache-2.0. O motor inclui código adaptado do `@johnhenry/backend-webgpu` (MIT; ver [`NOTICE`](../../NOTICE)). O modelo tem a licença do catálogo (Laya: Apache-2.0).
