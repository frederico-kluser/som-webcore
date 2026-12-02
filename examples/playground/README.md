# Demo local — o playground da Decisions API (`R-05`, `R-06`, `R-07`)

A demo do projeto que sobe com **um comando** e abre no computador e no celular:
`npm run playground`, na raiz do repositório. Ela mostra o endereço e um **QR code** no
terminal e na página, serve o **modelo do cache local** (nunca do Hugging Face) e decide
uma mensagem no aparelho, pela GPU, com o `DecisionModel` da biblioteca — só o Laya
multilíngue ([ADR 0014](../../docs/adr/0014-so-o-laya-multilingue.md)).

> **A interface da página é em inglês.** O `html lang="en"`, os rótulos, as mensagens de estado, o
> diagnóstico e a formatação dos números (`Intl.NumberFormat('en')`) estão em inglês. A documentação
> continua em pt-BR, e os **exemplos de perguntas** (presets pt-BR e inglês) são dados: os enunciados
> e as opções em pt-BR não foram traduzidos. A auditoria de UX com o framework `uxui-evaluator`
> (antes/depois, com os *findings* por princípio) está em
> [`docs/reports/ux-playground.md`](../../docs/reports/ux-playground.md).

A `R-06` põe o download do modelo na tela: **um componente para cada estado de
`availability()`** (`unavailable`, `downloadable`, `downloading` e `available`), cada um com
a sua animação, com a porcentagem, os bytes, a velocidade e o tempo restante vindos de
`downloadProgress()`/`watchDownloadProgress()` da `R-04` — nada estimado pela página. O
leitor de tela é avisado por `aria-live` sem inundação, `prefers-reduced-motion` desliga o
movimento, e recarregar a página no meio do download retoma do que já está guardado.

A `R-07` transforma a página no **playground da Decisions API**: um editor de perguntas
(`boolean`, `choice` e `score`) com as validações da API na tela e exemplos prontos em pt-BR e em
inglês, a decisão de um texto com as barras de probabilidade, o `label`, a `confidence`, o
`score`, o tempo e o diagnóstico do motor, o histórico da sessão, e o exportar/importar e o link
do esquema — tudo no aparelho, sem servidor de decisão (o servidor da demo só serve o modelo, a
página e as APIs de sessão).

A página segue a ordem da tarefa: **1 Decide a message** (o estado do modelo, o botão principal e a
mensagem no mesmo cartão, logo abaixo do título), **2 Questions** (o editor) e **3 Answers** (as
probabilidades e o histórico). Os endereços e o QR code, que são secundários, ficam no fim; o JSON
avançado, os limites da API e o diagnóstico técnico ficam em divulgações (`<details>`).

```text
npm ci                      # na raiz (instala também o playground, que é um workspace)
python3 tools/fetch_model.py  # uma vez, se o cache local de modelos ainda estiver vazio
npm run playground          # a demo em http://localhost:5173/ e no IP da rede, com QR code
npm run playground -- --model-seconds 30   # o mesmo, com o download espalhado por ~30 s (ver as animações)
```

O `python3` é `python` no Windows (o projeto usa o venv, quando houver). Com o cache cheio,
nada é baixado da rede: o servidor monta o catálogo de execução a partir do cache e confere
cada arquivo por SHA-256; o navegador confere de novo, arquivo a arquivo e bloco a bloco.

## O que aparece

```text
  computador      http://localhost:5173/          (contexto seguro)
  celular (rede)  https://192.168.100.75:5173/          ← QR code
  CA local        http://192.168.100.75:5174/ca.crt
  modelo          Laya multilingual (laya-multilingual), 678.2 MB — cache local, SHA-256 conferido
  certificados    ~/.som-webcore/ca (fora do repositório)

  <QR code no terminal>
```

A página mostra o estado do modelo (`availability()`: `unavailable`, `downloadable`, `downloading`
ou `available`), o botão que pede o gesto do download, a **mensagem**, o **editor de perguntas** e a
**decisão** do texto com as probabilidades, a confiança, o `score`, o tempo e o diagnóstico; os dois
endereços e o mesmo QR code ficam no fim, para abrir a demo em outro aparelho. O código de decisão
da página usa só a Decisions API: onde o navegador tem o `DecisionModel` nativo, é ele que roda.

## Os estados do download (R-06)

Cada estado de `availability()` tem o seu componente em `src/download/`, com um texto e uma
animação próprios. As animações são **CSS** (`transform` e `opacity`, trabalho do compositor,
não da thread principal — a página não precisa de biblioteca de animação):

| Componente | O que mostra | Animação |
|---|---|---|
| `UnavailableState` | o motivo (sem WebGPU, sem adaptador, contexto não seguro) e o que fazer | entrada suave do cartão |
| `DownloadableState` | o botão que **pede o gesto** do usuário, como o Chrome exige, e o tamanho do modelo do catálogo | seta que pulsa devagar |
| `DownloadingState` | porcentagem, bytes, velocidade e tempo restante do retrato da RFC-0006, com a barra de progresso | barra que preenche, brilho a passar, ponto pulsante |
| `AvailableState` | o modelo pronto, conferido por SHA-256, e o botão de decidir de novo | entrada do cartão e "✓" a aparecer |

- **Onde estão os números.** A página consulta `downloadProgress()` ao abrir e chama
  `watchDownloadProgress()` a cada 150 ms enquanto baixa (`src/decision.js`); a porcentagem, os
  bytes, a velocidade e o tempo restante são os campos desse retrato (`src/format.js` só os
  formata em inglês, com `Intl.NumberFormat('en')`). Numa página com o `DecisionModel` nativo, o
  `monitor` do `create()` é o
  `observeDownload` da biblioteca, e as frações do navegador alimentam os mesmos métodos.
- **Acessibilidade.** O progresso é uma `role="progressbar"` com `aria-valuenow` e
  `aria-valuetext` (porcentagem, bytes, velocidade e tempo restante), e um `aria-live="polite"`
  dedicado anuncia as mudanças de estado e cada 10% — nunca a cada amostra. O botão é um
  `<button>` de verdade: chega-se por Tab, aciona-se com Enter/Espaço, e o foco tem contorno de 3 px.
- **`prefers-reduced-motion: reduce`.** A folha de estilo desliga todas as animações e
  transições; a barra fica na posição certa e os números continuam legíveis e anunciados.
- **Retomada.** Recarregar no meio do download devolve a página ao estado `downloadable`, com o
  aviso de que o que já está guardado continua guardado; no clique seguinte, o progresso começa
  nos bytes que o armazenamento do navegador já tem (o store da biblioteca retoma; a página só
  mostra). O teste E2E confere que os arquivos já guardados não são baixados de novo.
- **Para ver as animações com calma:** `npm run playground -- --model-seconds 30` serve o
  modelo espalhado por ~30 s (padrão: sem limite, na velocidade do disco/servidor). No modelo de
  produto (678 MB), 30 s dá ~22 MB/s; no sintético, ~65 kB/s.

## O playground (R-07)

O cartão **1 Decide a message** traz o estado do modelo, o botão principal e a mensagem; o cartão
**2 Questions** é o editor do esquema da Decisions API; o cartão **3 Answers** mostra a decisão
com esse esquema. Tudo o que a página mostra vem da API ou do motor; a página só formata.

### O editor de perguntas

- **Os três tipos da API.** `boolean` (sem opções: as respostas são `"true"` e `"false"`, como no
  Chrome), `choice` (2 a 26 opções) e `score` (2 a 11 níveis **explícitos**; a escala padrão
  `"1"`–`"5"` saiu com a `A-12`). Cada opção tem `label` e `description` (opcional).
- **Adicionar, remover e reordenar** perguntas e opções, com botões de verdade (⇅, ×), todos
  operáveis pelo teclado.
- **As validações da API na tela, com as mensagens reais.** A linha de validação chama
  `DecisionModel.availability()` com o esquema sendo editado a cada 250 ms (debounce) — a mesma
  `ValidateQuestions` do Chrome — e mostra a mensagem tal como a biblioteca a devolve, com o
  prefixo `Failed to execute 'availability' on 'DecisionModel': …`: até 16 perguntas, `id` e
  `prompt` não vazios, `id` único, `label` não vazio e único na pergunta, `choice` 2–26, `score`
  2–11. Nada é reimplementado: a última palavra é da API, e o `create()` valida de novo.
- **Um limite do modelo, dito na tela.** A API aceita `choice` com até 26 opções, mas o **Laya
  pontua até 16 opções por pergunta**; acima disso o `create()` recusa com `NotSupportedError`
  (o erro é da biblioteca, não inventado pela página).
- **Exemplos prontos em pt-BR e em inglês**, os quatro temas da `C-09` (atendimento, saúde,
  comércio e mensagens informais) nas duas línguas; cada exemplo preenche o esquema, o texto e
  os idiomas de `expectedInputs`. O padrão, "Atendimento", traz a pergunta `refund` da `R-05`.

### O resultado e o diagnóstico

- **Por pergunta:** as barras de probabilidade de cada opção, a opção escolhida (`label`) e a
  `confidence` (a probabilidade dela), com os números que a API devolveu.
- **O `score`** das perguntas de pontuação: Σ i·pᵢ sobre as posições **em base 0** (RFC-0003), com
  os rótulos só de exibição — é o que o Chrome 160 devolve.
- **O tempo da decisão**, medido com `performance.now()` em volta do `decide()`.
- **O diagnóstico**, fora da Decisions API: `availability()`, o modelo e a variante do catálogo
  (`laya-multilingual/original`, `laya-synthetic/f16`), o SHA-256 dos pesos, **onde o motor rodou**
  (`defaultBackend.diagnostics().where`: `worker` do motor ou a `página`), a faixa do aparelho e a
  regra que a decidiu, os degraus fora do núcleo e o adaptador de GPU quando a página o vê. Num
  navegador com o `DecisionModel` nativo, a página diz que é a API nativa em vez de inventar.

### Histórico, exportar, importar e o link

- **Histórico da sessão:** cada decisão do playground, com o texto, o tempo e as respostas; só na
  aba, sem armazenamento nem rede.
- **Exportar** preenche um JSON com o documento: `schemaVersion`, `name`, `expectedInputs`,
  `questions`, `input` e as `results` da sessão. Sem chaves internas do editor; descrições vazias
  ficam de fora.
- **Importar** lê o JSON do campo, confere a forma e **valida o esquema pela API** antes de aplicar;
  um esquema inválido é recusado com a mensagem da API (+ a solução, no caso de JSON quebrado).
  Exportar → importar → exportar dá exatamente o mesmo texto.
- **Copiar link do esquema** põe o documento (esquema e texto, sem os resultados) no `#` da própria
  página (`#s=…`) e copia a URL: abrir o link restaura o esquema e o texto e já se pode decidir. O
  link é local (não há servidor de esquema) e pode ficar longo com muitas perguntas.

O playground também é acessível: os campos têm rótulo, as validações são uma região `role="status"`
`aria-live="polite"`, os botões são `<button>` de verdade e o foco é visível. A hierarquia e as
escolhas de UX foram auditadas e registradas em
[`docs/reports/ux-playground.md`](../../docs/reports/ux-playground.md).

### Interface, hierarquia e transparência (UX)

A interface é em inglês e a página foi reorganizada para a ordem da tarefa:

- **Um CTA primário por cartão.** O botão do download/decisão é o único preenchido no primeiro
  cartão, logo abaixo do título e antes do campo de texto; os demais controles são secundários
  (contorno), e o cartão principal tem borda de destaque.
- **Divulgação progressiva.** O JSON avançado, os limites da API e o diagnóstico técnico ficam em
  `<details>`; a tela inicial mostra o estado do modelo, a mensagem e os passos 1–2–3.
- **Transparência de IA.** Um painel de confiança, ao lado do botão, diz que a mensagem e as
  perguntas não saem do aparelho, que o download é único e que os pesos são conferidos por SHA-256;
  a explicação "How does Laya decide?" diz que o modelo devolve probabilidades, não texto.
- **Linguagem simples.** Os rótulos técnicos (`availability()`, `worker`, faixa, fora do núcleo)
  ficam no diagnóstico; a superfície principal fala em "message", "questions", "answers" e
  "confidence".
- **Estados de feedback.** O estado do download tem um componente por fase, o vazio das respostas e
  do histórico tem texto próprio, e o erro do servidor e o da importação são regiões visíveis
  (`role="alert"`/`role="status"`).

## O computador

Abra <http://localhost:5173/>. `http://localhost` já é **contexto seguro**, então a WebGPU e
a Decisions API funcionam sem certificado. O servidor escuta em `127.0.0.1` (HTTP) e no
endereço da rede local (HTTPS), no mesmo porto.

## O celular

São dois caminhos; **não use o Mac mini**.

### Android por USB — sem certificado (`adb reverse`)

1. No celular, ative as opções de desenvolvedor e a depuração USB
   (`Configurações → Sobre o telefone → toque 7× em "Número da versão"`; depois
   `Configurações → Sistema → Opções do desenvolvedor → Depuração USB`).
2. Conecte o cabo e confirme o computador. No computador:
   `adb reverse tcp:5173 tcp:5173` (use o porto que o servidor mostrou, se mudou com `--port`).
3. No celular, abra `http://localhost:5173` no Chrome (ou Edge). `localhost` também é
   contexto seguro: a página abre sem aviso de certificado e a WebGPU funciona, quando o
   aparelho tem WebGPU (Chrome recente com Vulkan).

### Android ou iPhone pela rede — HTTPS com a CA local

O QR code leva ao endereço **HTTPS** da rede (`https://<ip>:5173/`). Para o navegador
confiar nele, o aparelho precisa confiar na **CA local** que o servidor gerou — ela fica em
`~/.som-webcore/ca` (fora do repositório, nunca no git; `SOM_PLAYGROUND_CA` muda o diretório).

1. No computador, rode `npm run playground` e pegue o endereço **CA local**
   (`http://<ip>:5174/ca.crt`).
2. **Android:** no celular, abra esse endereço no Chrome e baixe o `ca.crt`.
   Depois, `Configurações → Segurança → Criptografia e credenciais → Instalar um certificado
   → Certificado de CA` (Android 14+: `Segurança → Mais configurações → Criptografia e
   credenciais → Instalar certificado → Certificado de CA`), escolha o arquivo baixado e
   confirme os avisos ("Ainda instalar", quando aparecer). O Chrome do Android confia em
   certificados de CA instalados pelo usuário.
3. **iPhone (Safari):** abra o mesmo endereço da CA e permita o download do perfil; depois
   `Ajustes → Geral → VPN e Gerenciamento de Dispositivos → SOM WebCore local development CA
   → Instalar` (com a senha do aparelho) e, para confiar de verdade,
   `Ajustes → Geral → Sobre → Ajustes de Confiança de Certificados → ative` a CA.
   O iPhone precisa do Safari 26 (WebGPU); sem WebGPU a página diz que o modelo não roda ali.
4. Leia o QR code (ou abra o endereço HTTPS) — a página abre sem aviso de certificado, em
   contexto seguro.

**Remover a confiança depois:**

- **Android:** `Configurações → Segurança → Criptografia e credenciais → Certificados de
  usuário → SOM WebCore local development CA → Remover` (Android 14+: pelo mesmo caminho de
  "Mais configurações de segurança"). Apague também o `ca.crt` baixado.
- **iPhone:** `Ajustes → Geral → VPN e Gerenciamento de Dispositivos → SOM WebCore local
  development CA → Remover Perfil`; em `Ajustes → Geral → Sobre → Ajustes de Confiança de
  Certificados`, a CA some junto com o perfil. Apague o arquivo baixado.
- **No computador:** apague `~/.som-webcore/ca`. O servidor recria a CA e o certificado na
  próxima execução (`localhost` continua funcionando sem eles).

O certificado do servidor é renovado sozinho quando o IP da rede local muda ou quando está
perto de expirar; a CA só é recriada se você apagar o diretório.

## O modelo e o cache local

- O cache é o mesmo da bancada: `tools/fetch_model.py --where` imprime o diretório
  (`~/.cache/som-webcore/models`; no Windows `%LOCALAPPDATA%\som-webcore\models`).
  `SOM_MODEL_CACHE` aponta para outro lugar. Para baixar (uma vez) o modelo fixado:
  `python3 tools/fetch_model.py`.
- Na subida, o servidor gera o **catálogo de execução** com
  `node scripts/runtime-catalog.mjs --out <tmp> --layout cache`, confere **tamanho e SHA-256
  de cada arquivo** contra `models/catalog.json` e serve tudo em `/models/` (com `Range`,
  para o download retomar). O navegador recebe o mesmo catálogo e confere de novo, bloco a
  bloco, antes da GPU.
- Com o cache completo, **nenhuma requisição sai da máquina** — nem antes, nem durante
  `decide()`. É o que o teste E2E confere: todas as requisições da página e do worker são
  do próprio servidor, e o contador de bytes do servidor bate com o tamanho do modelo.
- Um arquivo ausente ou corrompido é um **erro com a solução** ("rode `python3
  tools/fetch_model.py`"), nunca um download silencioso.
- `--synthetic` serve o **Laya sintético de teste** da CI (`R-01`, 1,9 MB,
  `python3 tools/synthetic/generate.py`), no lugar do modelo de produto: é o que o teste
  automatizado usa sem os 644 MB.

## Opções

```text
npm run playground -- [opções]

  --port <n>          porta do computador (HTTP) e da rede (HTTPS); 0 = livre (padrão 5173)
  --ca-port <n>       porta HTTP que serve a CA local (padrão: a porta da demo + 1)
  --lan-ip <ip>       endereço da rede local (padrão: o primeiro IPv4 privado desta máquina)
  --no-https          só localhost: sem certificado, sem rede local e sem QR code (CI)
  --synthetic         serve o Laya sintético de teste (R-01) em vez do modelo de produto
  --model-seconds <s> serve o modelo espalhado por ~s segundos, para ver as animações (0 = sem limite)
  --session-file <f>  grava o estado do servidor em JSON quando estiver ouvindo (testes)
```

## Testes e evidências

### iPhone: viewport, toque e capturas

O teste E2E tem um modo **iPhone** (`--iphone`) que abre a mesma página no endereço HTTPS da rede
como o Safari do celular a vê: viewport de **390×844** CSS px, **DPR 3**, toque emulado e o *user
agent* do iPhone. Ele confere o layout (sem rolagem horizontal, QR legível, texto base ≥ 14 px),
os **alvos de toque de pelo menos 44×44 px** (a página ganhou uma regra `@media (pointer: coarse)`
para os botões pequenos do editor), o download iniciado por um **toque** de verdade (eventos
`Input.dispatchTouchEvent`), a decisão na tela, o editor no iPhone e a rotação para **844×390**.

```bash
# 142 verificações com o modelo de produto (141 com o sintético) e 13 capturas de tela
npm run capturas:playground

# ou à mão, com qualquer combinação:
node examples/playground/test/local.mjs --model real --iphone --seconds 6 \
     --capture bench/resultados-visuais --result 2026-12-02-playground-iphone
```

As capturas vão para `bench/resultados-visuais/` (PNGs e o QR em SVG; fora do git) e o JSON fica em
[`bench/results/`](../../bench/results/). O resultado no iPhone emulado: 142 verificações, 0 falha,
decisão em ~2,5 s e o diagnóstico com a faixa do aparelho que o navegador informa nesta máquina
(`desktop-device-memory`, 17,2 GB).

**No iPhone de verdade** (o teste que só o dono pode fazer): mesmo Wi-Fi do computador, instalar e
confiar na CA local (passos abaixo), abrir `https://<ip>:5173/` ou ler o QR da página, e conferir no
diagnóstico a faixa do aparelho, a GPU e o tempo. A WebGPU no Safari exige **iOS/Safari 26 ou mais
novo**; sem ela, a página mostra o estado `unavailable` com o motivo, sem travar.

- `npm test` na raiz roda também os testes de `examples/playground/`: o QR code (matriz,
  terminal e SVG), os números do download e do resultado (`format.test.js`: bytes, velocidade,
  tempo restante, porcentagem, anúncios do `aria-live`, probabilidade, `score`, tempo e os rótulos
  `yes`/`no`, todos formatados em inglês) e o
  esquema do playground (`schema.test.js`: os 8 exemplos pt-BR/inglês passam na validação da
  biblioteca, a ida e volta do JSON é fiel, o link volta igual e as mensagens mostradas são
  exatamente as da API, com o prefixo do Chrome).
- `npm run test:e2e --workspace som-webcore-playground` (ou
  `node examples/playground/test/local.mjs`) sobe o servidor com a CA e o modelo sintético,
  abre a página no Chrome pelo protocolo de depuração e confere as dezenas de coisas da `R-05`
  (QR no terminal e na página, HTTPS na rede, modelo do cache servido sem rede, motor no worker
  da biblioteca, CSP sem violação, decisão com rótulos e confiança), as da `R-06`:
  - o download é servido ao longo de ~4 s (`--seconds`) e passa por `downloadable`,
    `downloading` e `available`, cada estado com o seu componente e a sua animação;
  - a porcentagem, os bytes, a velocidade e o tempo restante na tela são os de
    `downloadProgress()`/`watchDownloadProgress()`; a página nunca mostra mais bytes do que o
    servidor enviou, e chega a 100% quando o servidor serviu exatamente o modelo uma vez;
  - com `prefers-reduced-motion: reduce` (emulado pelo protocolo) nada se move e o progresso
    continua legível; o `aria-live` anuncia as mudanças de estado e cada 10% (no máximo 11
    mensagens), nunca a cada amostra; o botão do download é acionado pelo teclado (Enter);
  - recarregar no meio do download devolve `downloadable` com o aviso de retomada; o clique
    seguinte retoma dos bytes guardados, e os arquivos já guardados não são pedidos de novo;
  - o estado `unavailable` é aberto com a WebGPU escondida da página e dos workers, e mostra o
    motivo e o que fazer;
  e as da `R-07`, na mesma página e sem baixar o modelo de novo:
  - o editor abre com o exemplo de atendimento (pt-BR, 3 perguntas, os três tipos); os exemplos
    em inglês e em pt-BR preenchem o editor;
  - a interface está em inglês (`lang="en"`, sem texto de interface em pt-BR na página), o botão
    principal vem antes do campo de texto e na primeira tela, os passos são 1–2–3 e o JSON, os
    limites da API e o diagnóstico estão em divulgações (`<details>`);
  - as validações visíveis são as da API, com o prefixo e o texto do Chrome: `id` repetido,
    `prompt` vazio, `choice` com 1 opção, `score` com 1 nível e o limite de 16 perguntas na
    importação;
  - um esquema montado pelo editor (pergunta nova, opção nova com descrição e uma reordenação)
    decide: uma decisão por pergunta, probabilidades somando 1, `label`/`confidence` coerentes e
    `score` = Σ i·pᵢ em base 0; as barras, o `score`, o tempo e o diagnóstico (motor, modelo,
    variante, faixa, GPU) aparecem na tela com os números do resultado;
  - exportar → importar → exportar dá o mesmo JSON, a importação valida pela API (e recusa JSON
    inválido com a solução), e abrir o link `#s=…` numa página nova restaura o esquema e decide.
  `--model real` usa o modelo de produto (678 MB; a retomada pula as partes de 128 MB já
  gravadas) e `--result <nome>` grava o JSON em `bench/results/`.
- As evidências da `R-05` estão em
  [`bench/results/2026-12-01-playground-chrome-canary-laya-multilingue.json`](../../bench/results/2026-12-01-playground-chrome-canary-laya-multilingue.json)
  (Chrome 160 no computador, GPU Intel, modelo de produto: download do cache local em
  ~6 s, decisão em ~1,3 s) e
  [`bench/results/2026-12-01-playground-android-chromium160-laya-multilingue.json`](../../bench/results/2026-12-01-playground-android-chromium160-laya-multilingue.json)
  (emulador Android 16, Chromium 160 com a GPU do computador, por `adb reverse`).
- As evidências da `R-06` estão em
  [`bench/results/2026-12-01-playground-r06-chrome-canary-laya-sintetico.json`](../../bench/results/2026-12-01-playground-r06-chrome-canary-laya-sintetico.json)
  (o mesmo caminho da CI: os quatro estados do Laya sintético, 2 anúncios do leitor de tela,
  retomada a partir dos 36 078 B dos arquivos pequenos) e
  [`bench/results/2026-12-01-playground-r06-chrome-canary-laya-multilingue.json`](../../bench/results/2026-12-01-playground-r06-chrome-canary-laya-multilingue.json)
  (modelo de produto: 11 anúncios nas dezenas do download, `prefers-reduced-motion` a 10% com
  a velocidade e o tempo restante legíveis; o download é interrompido a 26% e o clique seguinte
  retoma dos 181 MB já guardados, sem baixar de novo os arquivos pequenos nem a parte de 128 MB
  já gravada).
- As evidências da `R-07` estão em
  [`bench/results/2026-12-01-playground-r07-chrome-canary-laya-sintetico.json`](../../bench/results/2026-12-01-playground-r07-chrome-canary-laya-sintetico.json)
  (o mesmo caminho da CI: as 34 verificações do playground, o esquema montado pelo editor, o
  `score` calculado a partir das probabilidades, as mensagens reais da API e a ida e volta do
  JSON) e
  [`bench/results/2026-12-01-playground-r07-chrome-canary-laya-multilingue.json`](../../bench/results/2026-12-01-playground-r07-chrome-canary-laya-multilingue.json)
  (modelo de produto: o mesmo roteiro, com o diagnóstico completo, incluindo a GPU do aparelho).
- A evidência do **iPhone emulado** está em
  [`bench/results/2026-12-02-playground-iphone.json`](../../bench/results/2026-12-02-playground-iphone.json)
  (modelo de produto, HTTPS da rede, viewport 390×844/DPR 3 com toque: 131 verificações, 0 falha,
  a decisão em ~2,5 s e as 13 capturas em `bench/resultados-visuais/`).
- A evidência da **interface em inglês e da auditoria de UX** está em
  [`bench/results/2026-12-02-playground-en.json`](../../bench/results/2026-12-02-playground-en.json)
  (modelo de produto, HTTPS da rede, iPhone emulado, 142 verificações, 0 falha, as capturas em
  `bench/resultados-visuais-en/`, fora do git). Os scores da auditoria `uxui-evaluator`
  (antes 67, depois 91, com os achados por princípio) estão em
  [`docs/reports/ux-playground.md`](../../docs/reports/ux-playground.md).

## Estrutura

```text
examples/playground/
├── index.html            a página (Vite + React)
├── vite.config.mjs       o build e o transformador; o servidor de dev é o serve.mjs
├── src/
│   ├── App.jsx           o layout em três passos (decidir, perguntas, respostas), os
│   │                     endereços/QR no fim e o painel de confiança
│   ├── decision.js       availability()/create()/decide(), o progresso da R-04
│   │                     (downloadProgress() ao abrir e watchDownloadProgress() durante)
│   │                     e o diagnóstico da decisão (R-07)
│   ├── schema.js         os exemplos pt-BR/inglês, o documento JSON, o link e a validação
│   │                     feita pela própria API (R-07)
│   ├── QuestionEditor.jsx o editor de perguntas boolean, choice e score (R-07)
│   ├── JsonTools.jsx     exportar, importar e o link do esquema (R-07)
│   ├── download/         um componente por estado de availability() (R-06)
│   │   ├── DownloadStatus.jsx    escolhe o componente do estado atual
│   │   ├── UnavailableState.jsx  o motivo e o que fazer
│   │   ├── DownloadableState.jsx o botão do gesto do usuário
│   │   ├── DownloadingState.jsx  porcentagem, bytes, velocidade e tempo restante
│   │   ├── AvailableState.jsx    o modelo pronto
│   │   ├── CheckingState.jsx     a página ainda perguntando
│   │   └── ErrorState.jsx        a falha da própria página
│   ├── format.js         os números do download e do resultado em inglês (Intl.NumberFormat('en'))
│   │                     e os anúncios do aria-live
│   ├── Result.jsx        as respostas, o score e o diagnóstico (R-07)
│   ├── History.jsx       as decisões da sessão (R-07)
│   ├── api.js            /api/session, /api/reload e o diagnóstico do gpu
│   └── style.css         o visual sóbrio do site de demonstração do projeto, com um CTA
│                         primário por cartão, passos numerados e as divulgações
├── scripts/
│   ├── serve.mjs         o servidor: HTTP em localhost, HTTPS na rede, CA no HTTP, /models,
│   │                     /api/session, /api/qr.svg, /api/reload (SSE) e /api/results
│   ├── certificates.mjs  a CA e o certificado do servidor (node-forge), fora do repositório
│   ├── model.mjs         o catálogo de execução do cache e a conferência por SHA-256
│   └── qr.mjs            o QR code no terminal e em SVG
├── public/favicon.svg
└── test/
    ├── format.test.js    os números e os anúncios (npm test)
    ├── schema.test.js    o esquema: exemplos, ida e volta do JSON e as mensagens da API (npm test)
    ├── qr.test.js        o QR code (npm test)
    └── local.mjs         o teste E2E no Chrome (npm run test:e2e)
```

## Segurança e limites

- O servidor escuta só nesta máquina e na rede local; o modo é **ferramenta de
  desenvolvimento**, não produção. `npm run playground` não usa `npm publish` nem nada da
  conta do dono.
- `--model-seconds` só **espaça** a resposta do servidor local (um temporizador entre os pedaços
  do arquivo): o navegador baixa o mesmo modelo, do mesmo jeito, e o contador de bytes enviados
  fica em `/api/session` (`stats.modelBytesSent`). É uma ajuda de demonstração e de teste, não
  um modo de produção.
- A página roda sob a CSP estrita de [`docs/guides/security.md`](../../docs/guides/security.md),
  com `style-src 'unsafe-inline'` apenas porque o Vite injeta o CSS no modo de
  desenvolvimento (um build de produção usa arquivos); as violações de CSP são zero no teste.
- O cliente HMR do Vite não é servo: o `@vite/client` servido pelo demo é um módulo sem
  WebSocket (a página recarrega por SSE, `/api/reload`), e o worker da biblioteca o importa
  sem abrir conexão nenhuma.
- Nenhum certificado ou chave entra no git: a CA e o certificado do servidor vivem em
  `~/.som-webcore/ca`; o teste E2E usa um diretório temporário.
- O playground não tem servidor próprio: o esquema, o JSON exportado, o histórico da sessão e o
  link `#s=…` ficam na aba (o link guarda o documento no `#` da URL e pode ficar longo com muitas
  perguntas). O servidor da demo só publica a página, o catálogo e o modelo do cache; nenhuma
  requisição leva o texto ou as perguntas para fora da máquina.
- O emulador mede o Chrome para Android de verdade, mas **não** a latência de um celular: o
  processador é x86 e a GPU é a do computador (`bench/spike-mobile/EMULADOR.md`).
