# Demo local — `examples/playground/` (`R-05`)

A demo do projeto que sobe com **um comando** e abre no computador e no celular:
`npm run playground`, na raiz do repositório. Ela mostra o endereço e um **QR code** no
terminal e na página, serve o **modelo do cache local** (nunca do Hugging Face) e decide
uma mensagem no aparelho, pela GPU, com o `DecisionModel` da biblioteca — só o Laya
multilíngue ([ADR 0014](../../docs/adr/0014-so-o-laya-multilingue.md)).

```text
npm ci                      # na raiz (instala também o playground, que é um workspace)
python3 tools/fetch_model.py  # uma vez, se o cache local de modelos ainda estiver vazio
npm run playground          # a demo em http://localhost:5173/ e no IP da rede, com QR code
```

O `python3` é `python` no Windows (o projeto usa o venv, quando houver). Com o cache cheio,
nada é baixado da rede: o servidor monta o catálogo de execução a partir do cache e confere
cada arquivo por SHA-256; o navegador confere de novo, arquivo a arquivo e bloco a bloco.

## O que aparece

```text
  computador      http://localhost:5173/          (contexto seguro)
  celular (rede)  https://192.168.100.75:5173/          ← QR code
  CA local        http://192.168.100.75:5174/ca.crt
  modelo          Laya multilíngue (laya-multilingual), 678.2 MB — cache local, SHA-256 conferido
  certificados    ~/.som-webcore/ca (fora do repositório)

  <QR code no terminal>
```

A página mostra os dois endereços, o mesmo QR code, o estado do modelo (`availability()`:
`unavailable`, `downloadable`, `downloading` ou `available`), o botão que pede o gesto do
download e uma decisão de exemplo, com as probabilidades e o tempo. O código da página usa
só a Decisions API: onde o navegador tem o `DecisionModel` nativo, é ele que roda.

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
  --session-file <f>  grava o estado do servidor em JSON quando estiver ouvindo (testes)
```

## Testes e evidências

- `npm test` na raiz roda também os testes de `examples/playground/` (o QR code: matriz,
  terminal e SVG).
- `npm run test:e2e --workspace som-webcore-playground` (ou
  `node examples/playground/test/local.mjs`) sobe o servidor com a CA e o modelo sintético,
  abre a página no Chrome pelo protocolo de depuração, baixa o modelo, decide e confere
  31 coisas: QR no terminal e na página, HTTPS na rede, modelo do cache servido sem rede,
  motor no worker da biblioteca, CSP sem violação e a decisão com rótulos e confiança.
  `--model real` usa o modelo de produto (≈ 644 MB de pesos) e `--result <nome>` grava o
  JSON em `bench/results/`.
- As evidências desta atividade estão em
  [`bench/results/2026-12-01-playground-chrome-canary-laya-multilingue.json`](../../bench/results/2026-12-01-playground-chrome-canary-laya-multilingue.json)
  (Chrome 160 no computador, GPU Intel, modelo de produto: download do cache local em
  ~6 s, decisão em ~1,3 s) e
  [`bench/results/2026-12-01-playground-android-chromium160-laya-multilingue.json`](../../bench/results/2026-12-01-playground-android-chromium160-laya-multilingue.json)
  (emulador Android 16, Chromium 160 com a GPU do computador, por `adb reverse`).

## Estrutura (pronta para a `R-06` e a `R-07`)

```text
examples/playground/
├── index.html            a página (Vite + React)
├── vite.config.mjs       o build e o transformador; o servidor de dev é o serve.mjs
├── src/
│   ├── App.jsx           o layout: endereços, QR, modelo e a decisão de exemplo
│   ├── decision.js       o estado de availability()/create()/decide() — a R-06 divide isto
│   │                     em um componente e uma animação por estado, com o progresso da R-04
│   ├── Result.jsx        as respostas — a R-07 troca pelo playground (editor de perguntas)
│   ├── api.js            /api/session, /api/reload e o diagnóstico do gpu
│   └── style.css         o visual sóbrio do site de demonstração do projeto
├── scripts/
│   ├── serve.mjs         o servidor: HTTP em localhost, HTTPS na rede, CA no HTTP, /models,
│   │                     /api/session, /api/qr.svg, /api/reload (SSE) e /api/results
│   ├── certificates.mjs  a CA e o certificado do servidor (node-forge), fora do repositório
│   ├── model.mjs         o catálogo de execução do cache e a conferência por SHA-256
│   └── qr.mjs            o QR code no terminal e em SVG
├── public/favicon.svg
└── test/
    ├── qr.test.js        o QR code (npm test)
    └── local.mjs         o teste E2E no Chrome (npm run test:e2e)
```

## Segurança e limites

- O servidor escuta só nesta máquina e na rede local; o modo é **ferramenta de
  desenvolvimento**, não produção. `npm run playground` não usa `npm publish` nem nada da
  conta do dono.
- A página roda sob a CSP estrita de [`docs/guides/security.md`](../../docs/guides/security.md),
  com `style-src 'unsafe-inline'` apenas porque o Vite injeta o CSS no modo de
  desenvolvimento (um build de produção usa arquivos); as violações de CSP são zero no teste.
- O cliente HMR do Vite não é servo: o `@vite/client` servido pelo demo é um módulo sem
  WebSocket (a página recarrega por SSE, `/api/reload`), e o worker da biblioteca o importa
  sem abrir conexão nenhuma.
- Nenhum certificado ou chave entra no git: a CA e o certificado do servidor vivem em
  `~/.som-webcore/ca`; o teste E2E usa um diretório temporário.
- O emulador mede o Chrome para Android de verdade, mas **não** a latência de um celular: o
  processador é x86 e a GPU é a do computador (`bench/spike-mobile/EMULADOR.md`).
