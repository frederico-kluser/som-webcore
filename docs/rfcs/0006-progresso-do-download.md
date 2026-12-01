# RFC-0006 — O progresso do download: dois métodos além da Decisions API

- **Estado:** aceita em 2026-12-01 pelo dono, único mantenedor, que encerrou antes do prazo o período de comentários aberto no PR que trouxe esta RFC (iria até 2026-12-08) para integrar o trabalho pendente; nenhuma objeção foi registrada. Com um único mantenedor, ele decide e registra o motivo ([governança](../../GOVERNANCE.md)); a decisão pode ser reaberta com evidência nova.
- **Implementação:** a fazer, na atividade `R-04` do [roadmap](../../ROADMAP.md).
- **Emenda:** nenhuma. A Decisions API do Chrome continua **intacta** (`DecisionModel` global, com `availability()`, `create()`, `decide()`, `destroy()` e `preference`); esta RFC define extensões da biblioteca, fora daquela superfície e fora do `DecisionModel` global.
- **Origem:** o pedido do dono em 2026-12-01 — "dois métodos além da API do Google: um que devolve quanto do download já terminou e outro que avisa, a cada intervalo, a porcentagem" —, com a [superfície normativa](../spec/decisions-api-surface.md) e a [RFC-0001](0001-decision-contract.md) como base.

## 1. Motivação

A Decisions API do Chrome expõe o download de um modelo por um único caminho: o `monitor` que o `create()` recebe, com o evento `downloadprogress` e um `ProgressEvent` em que `loaded` e `total` são ambos uma fração de 0 a 1 (`total` é sempre 1) **[MEDIDO: `T-03`, `bench/results/2026-11-21-surface-chrome-canary-160*.json`]**. Isso basta para desenhar uma barra de progresso, mas não para:

- **consultar** o estado a qualquer momento, sem estar dentro de um `create()` — uma página que quer mostrar "o modelo está pronto" ou "faltam 120 MB" precisa de um retrato do estado;
- **acompanhar a cada intervalo** — o `monitor` emite quando quer, e a página não tem como amostrar o progresso em intervalos regulares para animar uma barra com suavidade ([R-06](../../ROADMAP.md#p-r-06));
- saber **bytes, velocidade e tempo restante** — o evento do Chrome só carrega frações, e o modelo tem 644 MB, o que faz uma barra sem bytes parecer travada.

A biblioteca tem esses números: ela baixa arquivo a arquivo, confere o SHA-256 de cada bloco e grava no armazenamento local ([`store.js`](../../packages/core/src/store.js), [A-02](../../docs/reports/armazenamento-local.md)); o total vem do catálogo. O que falta é uma superfície pública, sem rede a mais e sem colidir com nomes que o Chrome possa adotar.

## 2. Proposta

Três exportações novas no módulo `@som-web/core` — e **nenhuma** no `DecisionModel` global nem na classe:

```ts
import { downloadProgress, watchDownloadProgress, observeDownload } from '@som-web/core';

// 1. O retrato do download: quantos bytes já foram baixados e conferidos.
const status = await downloadProgress({ expectedInputs: [{ type: 'text', languages: ['pt'] }] });
// { state: 'downloading', fraction: 0.42, bytes: { loaded: 270_000_000, total: 643_835_514 },
//   bytesPerSecond: 31_500_000, remainingMs: 11_868, model: 'laya-multilingual' }

// 2. A observação a cada intervalo; a função devolvida para a observação.
const stop = watchDownloadProgress(
  (progress) => render(progress.fraction, progress.bytes, progress.remainingMs),
  { intervalMs: 250, expectedInputs: [{ type: 'text', languages: ['pt'] }] },
);
// … quando não precisar mais:
stop();

// 3. A API nativa: a página informa o `monitor` do Chrome à biblioteca.
const model = await nativeDecisionModel.create({
  questions,
  monitor: observeDownload, // o progresso do Chrome passa a alimentar as duas extensões
});
```

### 2.1 `downloadProgress(options?)` → `Promise<DownloadProgress>`

Devolve o retrato atual do download do modelo que o `availability()` escolheria para as mesmas opções.

| Aspecto | Regra |
|---|---|
| Argumento | as mesmas opções de `DecisionModel.availability()` (`expectedInputs`, `questions`, `preference`) mais `signal?: AbortSignal` |
| Validação | as mesmas do `availability()`: esquema inválido rejeita com o mesmo `TypeError`/`RangeError`, com o mesmo prefixo de mensagem |
| Efeitos | **nenhum**: não inicia download, não pede ativação do usuário, não gasta a cota de consultas à Cross-Origin Storage, não baixa o catálogo (usa o catálogo já carregado pela biblioteca) |
| O que faz | lê o registo de progresso da página e, quando não há download em curso, responde se o modelo já está no armazenamento local, sem rede |
| Resolve | `DownloadProgress` (abaixo) |

### 2.2 `watchDownloadProgress(callback, options?)` → `() => void`

Observa o mesmo download, amostrado em intervalos regulares.

| Aspecto | Regra |
|---|---|
| Argumento | as opções do `downloadProgress()` mais `intervalMs?: number` |
| `intervalMs` | padrão **250 ms**; valores de 0 a 99 são elevados a **100 ms** (o mínimo); valores negativos, `NaN` ou não finitos → `RangeError` |
| Primeira chamada | imediata, de forma assíncrona (numa microtarefa), com o retrato do momento — inclusive quando o estado **não** é `"downloading"` |
| Chamadas seguintes | só enquanto `state === "downloading"`, no máximo uma a cada `intervalMs`; o valor nunca anda para trás |
| Fim | quando o estado passa a `"complete"` ou `"error"` (uma última chamada com esse estado), quando o `signal` aborta, quando a página é fechada (`pagehide`) ou quando a função devolvida é chamada |
| Depois de parar | nenhuma chamada nova e **nenhum timer vivo**; chamar a função devolvida duas vezes é inofensivo |
| Erros do callback | não interrompem a observação de outras observações; a exceção segue para o `window.onerror` como qualquer callback de evento |
| Devolve | `stop()` — cancelar a observação, sem efeito sobre o download em curso |

O download continua sendo um só, da página inteira: observar não cria download, não cria sessão e não altera o `monitor` do `create()`.

### 2.3 `observeDownload(monitor)` — a ponte para a API nativa

Quando a página usa o `DecisionModel` nativo do navegador, a biblioteca não vê o download. `observeDownload` é o `CreateMonitorCallback` que a página passa ao `monitor` do `create()` nativo; a partir daí, cada evento `downloadprogress` alimenta o mesmo registo:

```js
import { downloadProgress, observeDownload } from '@som-web/core';

button.onclick = async () => {
  const model = await DecisionModel.create({ questions, monitor: observeDownload });
  // enquanto o create() corre, downloadProgress() e watchDownloadProgress() respondem com o
  // que o monitor do navegador informa (fração de 0 a 1, sem bytes — ver 3.5)
};
```

`observeDownload` aceita um `CreateMonitor` (um `EventTarget` com `downloadprogress`) e pode ser chamada com qualquer objeto com `addEventListener`, o que a torna testável sem o navegador. Sem ela, numa página que usa só a API nativa, o retrato é `{ state: "none" }` — a biblioteca não inventa o que não vê.

### 2.4 O tipo `DownloadProgress`

```ts
export type DownloadState = "none" | "downloading" | "complete" | "error";

export interface DownloadBytes {
  /** Bytes do download já gravados no armazenamento desta origem: um arquivo que já estava guardado conta inteiro, inclusive um que veio do armazenamento compartilhado. A conferência por SHA-256 continua no carregamento, bloco a bloco, e não muda o estado do download. */
  loaded: number;
  /** Soma dos tamanhos dos arquivos do modelo, do catálogo. */
  total: number;
}

export interface DownloadProgress {
  state: DownloadState;
  /** 0 a 1; `bytes.loaded / bytes.total` quando os bytes são conhecidos. */
  fraction: number;
  /** Bytes do modelo; `null` quando a fonte é o monitor da API nativa. */
  bytes: DownloadBytes | null;
  /** Id do modelo do catálogo; `null` quando não há download em curso nem modelo guardado. */
  model: string | null;
  /** Só em `"downloading"` com bytes conhecidos: média dos últimos intervalos, em bytes por segundo. */
  bytesPerSecond?: number;
  /** Só em `"downloading"` com bytes conhecidos: quanto falta, pela média acima. */
  remainingMs?: number;
  /** Só em `"error"`: o nome do erro (`"QuotaExceededError"`, `"IntegrityError"`, `"NetworkError"`, `"TimeoutError"`), sem mensagem, URL ou origem. */
  error?: string;
}
```

O retrato é um objeto novo a cada chamada (nada de referência mutável compartilhada); `fraction` é sempre `loaded / total` arredondado para baixo, e `0` quando o total é desconhecido.

Exemplo mínimo, sem framework:

```js
const progress = await downloadProgress();
if (progress.state === 'complete') show('Model ready');
else if (progress.state === 'none') show('The model downloads on the first click');
else show(`${Math.round(progress.fraction * 100)}%`);
```

## 3. Comportamento nos casos de borda

### 3.1 Sem download em curso

`state: "none"`, `fraction: 0`, `bytes: null`, `model: null`. `watchDownloadProgress` chama o callback uma vez com esse retrato e **não** agenda timer nenhum: não há nada para observar.

### 3.2 Modelo já guardado

`state: "complete"`, `fraction: 1`, `bytes: { loaded: total, total }`, `model` preenchido, **sem rede** e sem ativação do usuário. A resposta olha só a presença dos arquivos (o marcador do modelo no armazenamento local, [`store.js`](../../packages/core/src/store.js)) — não relê nem reconfere os bytes para responder.

### 3.3 Download completo

Depois que o último bloco é conferido, `state` passa a `"complete"` e o retrato segue assim até a página navegar. A observação recebe essa última chamada e para.

### 3.4 Erro

`state: "error"`, com `error` igual ao **nome** do erro, e `fraction` no ponto em que a falha aconteceu (o que já foi conferido continua guardado; um download retomado recomeça dali). A observação recebe essa última chamada e para. O detalhe do erro não entra no retrato: mensagens podem carregar URL, origem ou *headers*, e o retrato é para exibir.

Numa página com a API nativa, o monitor do navegador não informa a falha do `create()`: o retrato fica no último evento recebido (ou em `"downloading"` até a página fechar), e a promessa do `create()` é quem carrega o erro.

### 3.5 Cancelamento, aba fechada e download interrompido

- **`signal` abortado** em `downloadProgress()`: rejeita com o motivo do `signal`, como o `create()`; em `watchDownloadProgress`, para a observação (o download da página continua, se houver outro interessado).
- **`stop()` chamado**: para a observação; o retrato continua disponível em `downloadProgress()`.
- **`pagehide`**: todo timer da observação é limpo e o registo de progresso morre com a página. Não há `unload` nem escrita em disco para limpar.
- **Download interrompido sem erro** (a página fez o `create()` abortar, ou outra sessão assumiu): o estado volta a `"none"` quando não há mais download em curso e o modelo não está guardado; se outro `create()` da página já o está baixando, `"downloading"`.

### 3.6 Download pela Cross-Origin Storage

O que vier do armazenamento compartilhado é conferido bloco a bloco como o da rede ([ADR 0012](../adr/0012-modelo-compartilhado-entre-sites.md)) e conta como **já baixado**: `bytes.loaded` sobe na hora, sem dizer de onde veio. Nenhuma consulta de progresso olha a Cross-Origin Storage nem gasta a cota de consultas entre origens.

### 3.7 Coexistência de downloads

Com um modelo só ([ADR 0015](../adr/0015-sem-modelos-pequenos.md)), o registo tem uma entrada; ainda assim a estrutura é por id de modelo, para o dia em que houver mais de um. Observações de sessões diferentes da mesma página veem o mesmo progresso, porque o download é um só.

## 4. Privacidade

- O retrato fala só do **modelo desta página**: bytes, estado e nome do modelo. Não revela se a origem guardou outros modelos, nem o que outras origens guardaram na Cross-Origin Storage — um bloco vindo de lá conta como baixado, sem origem.
- Consultar **nunca** baixa, nunca pede ativação e nunca gasta a cota de consultas entre origens: é leitura de memória da página mais, no máximo, a confirmação local de que o arquivo está no armazenamento desta origem.
- Não há telemetria, nem evento global, nem identificador: o retrato não sai da página.
- O retrato de erro não carrega mensagem, URL ou origem, para não vazar detalhe de infraestrutura por uma barra de progresso.

## 5. Relação com o evento `downloadprogress` do Chrome

O evento continua **exatamente** como o do Chrome: `monitor` no `create()`, `ondownloadprogress`, `loaded` de 0 a 1 e `total` = 1, monotônico. As extensões não mudam a superfície, não substituem o evento e não o duplicam: os dois são derivados da mesma contagem de bytes, e o evento do `create()` continua sendo a forma canônica de acompanhar um download dentro de um `create()`.

Numa página com a API nativa, o evento é a **fonte** (`observeDownload`), não o contrário.

## 6. Onde os nomes vivem

| Nome | Onde | Por quê |
|---|---|---|
| `downloadProgress` | exportação de `@som-web/core` | não é membro do `DecisionModel` do Chrome; não colide com um nome futuro da API |
| `watchDownloadProgress` | exportação de `@som-web/core` | idem |
| `observeDownload` | exportação de `@som-web/core` | é um `CreateMonitorCallback`, um tipo que o Chrome já define |

Nada é acrescentado a `window.DecisionModel`, à classe exportada, ao `DecisionModelCreateOptions` ou a qualquer protótipo. Uma aplicação que use só a Decisions API não vê nenhuma diferença; uma aplicação que queira o progresso importa as três funções, e o mesmo código de aplicação roda com e sem a API nativa (com a diferença de `bytes` que a seção 3.5 descreve).

## 7. Alternativas rejeitadas

| Alternativa | Por quê não |
|---|---|
| Métodos estáticos no `DecisionModel` | Quando a página tem a API nativa, a biblioteca exporta a classe do navegador: não há onde acrescentar estáticos sem embrulhar a classe, e embrulhar viola a regra de que a biblioteca não se instala por cima do nativo. Além disso, `downloadProgress` colidiria com um nome futuro plausível do Chrome. |
| Estender `DecisionModelCreateOptions` com `progressInterval` | Mudaria a superfície normativa e o comportamento do `create()` em relação ao Chrome; a extensão não precisa disso. |
| Só o evento `downloadprogress`, sem métodos | É o que existe hoje: não dá retrato nem amostragem regular, e não resolve o pedido do dono. |
| `availability()` em laço para inferir o progresso | Cada consulta pode refazer a escolha do modelo e ler o catálogo; não há porcentagem, e o laço gera rede e trabalho sem necessidade. |
| `ReadableStream` de retratos | Mais poder do que a página precisa, com custo de cancelamento e de *backpressure*; uma função de parada resolve. |
| `navigator.storage.estimate()` | Fala do armazenamento inteiro da origem, não do modelo, e o navegador pode arredondar; não dá progresso de download. |
| Devolver o `monitor` do Chrome pronto | Só cobre o caminho do `create()`, não o retrato, e não funciona com a API nativa. |

## 8. Consequências

- **Versão.** Só acrescenta exportações; é uma mudança *minor* pela regra do SemVer antes da 1.0, na `v0.3.0` (`R-12`), com nota no CHANGELOG.
- **`R-04`** implementa as três funções, os tipos e os testes (unidade e navegador).
- **`R-06`** consome `watchDownloadProgress` para as animações: porcentagem, bytes, `bytesPerSecond` e `remainingMs`; `prefers-reduced-motion` e `aria-live` ficam na camada de UI.
- **`R-07`** pode mostrar o estado do modelo no *playground* sem inventar API.
- **`B-08`** (API v1 candidata) parte destas três extensões como as únicas fora da Decisions API, além das que vierem a ser aceitas.
- **Conformidade.** As extensões não entram na suíte de conformidade do Chrome; entram os testes da biblioteca, porque são nossas.

## 9. Perguntas em aberto

- Se o Chrome expuser bytes no `downloadprogress` (o explainer não fixa `total` = 1), `bytes` deixa de ser `null` no caminho nativo, e esta RFC não muda: o campo já existe para receber os números.
- Se surgir um modelo por faixa de aparelho (hoje não há, [ADR 0015](../adr/0015-sem-modelos-pequenos.md)), o retrato passa a ser por id de modelo; a estrutura já é.
