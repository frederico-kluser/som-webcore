# Recuperação de falhas (`A-04`)

Atividade `A-04` do [roadmap](../../ROADMAP.md): a biblioteca se recupera das falhas do navegador sem a aplicação perceber, como o Chrome. **Feita.** Quatro falhas são cobertas, cada uma com testes de injeção na CI e uma medida em navegador de verdade:

- a GPU perdida;
- a carga sem memória;
- a aba morta durante a carga;
- a aba em segundo plano.

Medido em 2026-12-01 nesta máquina, no Chrome Canary 160 e no Chromium 160 do emulador Android ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Rótulos como na [metodologia](../METHODOLOGY.md#rotulos).

## 1. A perda da GPU

- **O sinal.** O motor marca o modelo como perdido quando o `GPUDevice` some (`device.lost`); a decisão seguinte falha com “the GPU device was lost”. O navegador também pode falhar a chamada com “Device is lost” ou, no Chrome, com “A valid external Instance reference no longer exists”, quando o contexto sobreviveu ao seu processo de GPU. As três mensagens são reconhecidas por [`gpu-errors.js`](../../packages/core/src/gpu-errors.js). Um erro de outro tipo segue para a aplicação, sem nova tentativa.
- **A recuperação** é feita em três pontos:
  - o modelo compartilhado das sessões ([`decision-model.js`](../../packages/core/src/decision-model.js)) solta o modelo perdido, carrega-o de novo e repete a decisão uma vez;
  - o host ([`engine-host.js`](../../packages/core/src/engine-host.js)) guarda o dispositivo de cada modelo e trata um modelo de dispositivo perdido como ausente. Um dispositivo perdido no meio da carga também conta: a carga falha como perdida, em vez de entregar um modelo sem buffers;
  - se o WebGPU do worker morreu junto (o erro de instância), o backend ([`engine-backend.js`](../../packages/core/src/engine-backend.js)) troca o worker por um novo, com uma instância nova, e carrega ali.

  O modelo volta do armazenamento local (OPFS, [`A-02`](armazenamento-local.md)), sem rede. As perguntas compiladas são dados e valem no modelo recarregado.
- **Uma corrida evitada:** o modelo perdido é liberado na hora, e não numa tarefa seguinte. Assim o pedido de liberação chega ao worker antes do pedido de carga que o substitui (as mensagens do worker vão em ordem), e nunca depois dele, quando liberaria o modelo novo.
- **Diagnóstico:** `counters` (`loads`, `deviceLosses`, `workerResets`) aparece nos diagnósticos do motor.

**No Canary** **[MEDIDO]**: Intel UHD, o Laya multilíngue com a tabela de embeddings fora da GPU, 150 decisões quentes. O processo de GPU do Chrome desse perfil foi morto (`Stop-Process`) no meio delas.

| | Resultado |
|---|---|
| perdas de dispositivo | 1 (`deviceLosses`); um dispositivo novo bastou, sem trocar o worker |
| decisões | 150 de 150 responderam, nenhuma falha; a que encontrou a perda levou **5,9 s** (o modelo de 644 MB recarregado do OPFS); a mediana ficou em 270 ms |
| rede | nenhum arquivo de modelo; só a página e o catálogo da partida |
| paridade | 76 perguntas, Δp ≤ 1,1e-5, top-1 76/76 |
| resultado | [`…-a04-perda-de-dispositivo-canary`](../../bench/results/2026-12-01-a04-perda-de-dispositivo-canary.json) |

**Antes da correção**, a mesma morte do processo de GPU derrubava a execução com `OperationError: A valid external Instance reference no longer exists.`: a mensagem não era reconhecida, e o host devolvia o modelo perdido. Abrir `chrome://gpucrash` pelo protocolo de depuração não derruba o processo de GPU (nenhuma perda registrada). Por isso a medida mata o processo diretamente.

**O alvo de ≤ 1 s** para a decisão seguinte **[ALVO]** vale para um modelo pequeno. Com o Laya, a recarga de 644 MB leva ~6 s numa GPU integrada. Pela regra máxima, isso é medida, não portão ([ADR 0011](../adr/0011-regra-maxima-laya-e-lfm3.md)).

## 2. Um degrau abaixo: a carga sem memória e a aba morta

Quando um modelo não cabe, a sessão desce um degrau: o próximo modelo que cobre os idiomas, na ordem do catálogo (do maior para o menor, com `"capability"`). O modelo que não coube fica fora da escolha por uma semana, nesta página e nas seguintes ([`fallback.js`](../../packages/core/src/fallback.js)). Com o Laya, o degrau abaixo do inglês (ModernBERT-large) é o multilíngue (mmBERT-base). Sem degrau abaixo, o `create()` falha com `NotSupportedError`, como um modelo indisponível.

- **A carga sem memória.** O motor captura o escopo `out-of-memory` da carga dos pesos e devolve um erro com o nome `GPUOutOfMemoryError`. Uma carga que perde a GPU duas vezes também desce: no Android, o sistema mata o processo de GPU por memória. Uma perda só é tentada de novo, num dispositivo novo.
- **A aba morta durante a carga.** No iPhone, a aba que pede memória demais morre sem evento nenhum, e o Safari a recarrega. Sem uma marca, a recarga carregaria o mesmo modelo e morreria de novo. Por isso, antes de cada carga, um marcador vai para o `localStorage`, e a página seguinte desce um degrau sozinha. Quatro cuidados evitam falsos alarmes:
  - **o marcador é apagado** no fim da carga, bem ou mal, e num `pagehide` normal: fechar a aba ou navegar não é morrer. O `localStorage` é o lugar do marcador porque só as suas gravações síncronas chegam com certeza a partir do `pagehide` e do `visibilitychange`;
  - **cada carga segura uma Web Lock** com o nome do marcador, e o navegador a solta quando a página morre. Um marcador sem a sua trava é de uma página morta; um marcador com a trava presa é de outra aba, ainda carregando. O marcador só é gravado depois que a trava está presa;
  - **o marcador diz se a página estava oculta.** Uma página morta em segundo plano não rebaixa nada: o sistema também mata abas esquecidas para recuperar memória, e isso não diz nada sobre o modelo;
  - **o fim de cada carga vai também para um diário no IndexedDB**, que está no disco quando a transação termina. O Chrome grava o `localStorage` no disco mais tarde, em lotes e com limite de frequência. Se o navegador inteiro morre logo depois de uma carga que terminou bem, o marcador pode voltar do disco sem a sua remoção. Isso aconteceu num teste: o navegador morto ~25 s depois da carga deixou o marcador para trás. O diário diz que aquela carga terminou, e o marcador é só apagado, sem rebaixar nada.

  Sem `localStorage` ou sem Web Locks (um worker, um iframe isolado), não há marcador, e valem só as faltas de memória desta página. Sem IndexedDB, o diário fica vazio. Os navegadores-alvo têm os três.
- **O que fica de fora:** o marcador cobre o download e a carga. Uma página que morre visível durante o download também desce um degrau. É raro: fechar a aba e navegar apagam o marcador, e uma aba em segundo plano não conta.

**Testes** **[MEDIDO]**:
- doze testes com um backend falso ([`fallback.test.js`](../../packages/core/test/fallback.test.js)). Cobrem:
  - a falta de memória, com e sem degrau abaixo;
  - a perda na carga, uma e duas vezes;
  - o marcador gravado sob a trava antes da carga;
  - a página morta, a outra aba ainda carregando e a página morta oculta;
  - o marcador de uma carga que terminou (no diário);
  - o navegador sem Web Locks;
  - o prazo de uma semana;
  - um backend que ignora as exclusões, que devolve o erro em vez de repetir para sempre;
- um teste com o motor de verdade, no Dawn ([`library.webgpu.js`](../../packages/core/test/library.webgpu.js)). O escopo `out-of-memory` da primeira carga devolve um erro, e o modelo menor responde, dentro do orçamento da variante (Δp 4,3e-3).

**No navegador** **[MEDIDO]**, com os dois Laya guardados no OPFS. A aba carregava o Laya em inglês e teve o processo derrubado assim que o marcador apareceu (`Page.crash` pelo protocolo de depuração, sem `pagehide`, como o iPhone faz):

| | Chrome Canary 160 | Chromium 160, emulador Android |
|---|---|---|
| depois da queda | o marcador ficou (`laya-en/original`, visível), sem a trava e sem fim no diário | o mesmo |
| a página seguinte | rebaixou o `laya-en` sozinha e respondeu com o Laya multilíngue; paridade 80/80, Δp ≤ 7,1e-6 | o mesmo; paridade 80/80, Δp ≤ 1,2e-5 |
| resultado | [`…-a04-aba-morta-visita2-canary`](../../bench/results/2026-12-01-a04-aba-morta-visita2-canary.json) | [`…-a04-aba-morta-visita2-emulador-chromium160`](../../bench/results/2026-12-01-a04-aba-morta-visita2-emulador-chromium160.json) |

**O marcador de uma carga que terminou** **[MEDIDO]**, no Canary. Um marcador do `laya-en` foi deixado sem trava, com o fim da carga no diário do IndexedDB: o que o navegador morto logo depois de uma carga deixa. A página seguinte respondeu com o `laya-en`, sem rebaixar nada, e apagou o marcador e a entrada do diário. Paridade 80/80, Δp ≤ 2,7e-6. Resultado: [`…-a04-marcador-de-carga-terminada-canary`](../../bench/results/2026-12-01-a04-marcador-de-carga-terminada-canary.json).

## 3. A aba em segundo plano

Uma aba oculta continua a decidir. O motor roda num worker, e nenhuma decisão depende de `requestAnimationFrame` nem dos timers que o navegador estrangula numa aba oculta. O harness agora registra a visibilidade da página: quando ela mudou, e as decisões quentes feitas com a página oculta do começo ao fim (`visibility` no relatório).

**No Canary** **[MEDIDO]**: o Laya multilíngue, com o estrangulamento normal do Chrome (sem `--disable-renderer-backgrounding`). Outra aba foi para a frente 1,4 s depois de a página abrir, antes da carga. A carga, as 32 respostas, as 200 decisões quentes e 3 sessões rodaram com a aba oculta.

| | Aba oculta | Aba visível, mesmos parâmetros |
|---|---|---|
| decisões quentes | 200 de 200, todas com a aba oculta; p50 **287 ms**, p95 1.242 ms | 200; p50 287 ms, p95 1.239 ms |
| memória da GPU | 269,5 MB em cada uma das 6 fotos, da criação ao fim das 200; **0** depois do último `destroy()` | 269,5 MB; 0 no fim |
| falhas | nenhuma; sessões 3 de 3; paridade 76/76, Δp ≤ 1,1e-5 | nenhuma; paridade 76/76 |
| resultado | [`…-a04-aba-em-segundo-plano-canary`](../../bench/results/2026-12-01-a04-aba-em-segundo-plano-canary.json) | [`…-a04-visivel-canary`](../../bench/results/2026-12-01-a04-visivel-canary.json) |

**No emulador Android** **[MEDIDO]**: o Chromium 160 com o Laya multilíngue guardado no OPFS (GPU do computador, `-gpu host`, Vulkan). Durante as respostas da primeira passada, a tecla HOME mandou o navegador para o segundo plano, por 60 s. Como no celular, o app inteiro saiu da tela, não só a aba.

| | App em segundo plano | Visível, mesmos parâmetros |
|---|---|---|
| decisões quentes | **600 de 600 com a página oculta**; p50 46 ms, p95 92 ms, máximo 207 ms | 600; p50 46 ms, p95 88 ms, máximo 189 ms |
| sessões | 2 de 2, também ocultas: cada uma recarregou o modelo do OPFS e decidiu | 2 de 2 |
| memória da GPU | 269,5 MB nas 8 fotos, da criação ao fim das 600; 0 no fim | o mesmo |
| falhas | nenhuma; paridade 76/76, Δp ≤ 1,2e-5 | nenhuma; paridade 76/76 |
| resultado | [`…-a04-segundo-plano-emulador-chromium160`](../../bench/results/2026-12-01-a04-segundo-plano-emulador-chromium160.json) | [`…-a04-visivel-emulador-chromium160`](../../bench/results/2026-12-01-a04-visivel-emulador-chromium160.json) |

Nos ~45 s que o app passou no segundo plano, o Android não congelou o processo da página. Num aparelho de verdade, o sistema pode congelar ou matar o app mais cedo. Se congelar, a decisão em curso espera a volta; se matar, vale a seção 2 (a página morta oculta não rebaixa nada).

**Uma armadilha da medida:** o Chromium do Android restaura as abas da sessão anterior quando reinicia. Numa primeira referência visível, a aba derrubada no teste da seção 2 voltou e rodou o harness ao mesmo tempo, e o máximo subiu para 1.050 ms. A referência da tabela foi refeita com todas as abas fechadas antes, pelo protocolo de depuração.

## 4. Testes de injeção de falha na CI

O job `webgpu` da CI (Dawn sobre o lavapipe, com o modelo de 17M) roda dois testes de injeção com o motor de verdade:
- um `GPUDevice.destroy()` no meio das decisões: a decisão seguinte recarrega o modelo num dispositivo novo e responde o mesmo;
- o escopo `out-of-memory` simulado na carga: a sessão desce para o modelo menor.

O job `code` roda os testes com o backend falso: a perda da GPU numa decisão, os degraus e o marcador.

## 5. Como repetir

Os scripts estão em [`bench/spike-mobile/falhas/`](../../bench/spike-mobile/falhas/). Todos falam com o navegador pelo protocolo de depuração e recebem o resultado do harness pelo servidor da bancada:

```bash
node bench/spike-mobile/serve.mjs --port 8392 --no-compress     # deixe rodando
Q="engine=core-som&preference=capability&languages=en&schemas=en-&warmup=3&warm=30&sessions=1&sessionDecisions=3&frames=0"
CANARY="$LOCALAPPDATA/Google/Chrome SxS/Application/chrome.exe"
# a aba morta (seção 2), num perfil com os dois Laya no OPFS
node bench/spike-mobile/falhas/canary.mjs "$CANARY" <perfil> dead-tab \
  "http://localhost:8392/harness/?$Q&name=<visita1>" "http://localhost:8392/harness/?$Q&name=<visita2>" bench/results/<visita2>.json
# o marcador de uma carga que terminou (seção 2)
node bench/spike-mobile/falhas/canary.mjs "$CANARY" <perfil> ended "http://localhost:8392/harness/?$Q&name=<nome>" bench/results/<nome>.json
# a aba oculta (seção 3): outra aba vai para a frente 1,5 s depois de a página abrir
node bench/spike-mobile/falhas/aba-oculta.mjs "$CANARY" <perfil> "<url do harness com frames=0>" bench/results/<nome>.json 1500
# no emulador: segundo plano durante a primeira passada, por 60 s; e a aba morta
MSYS_NO_PATHCONV=1 node bench/spike-mobile/falhas/android.mjs background "<url>" bench/results/<nome>.json 60 first-pass
MSYS_NO_PATHCONV=1 node bench/spike-mobile/falhas/android.mjs dead-tab "<url1>" "<url2>" bench/results/<visita2>.json
# depois: os rebaixamentos de teste saem dos perfis, para o Laya em inglês voltar nas medidas seguintes
node bench/spike-mobile/falhas/limpar.mjs canary "$CANARY" <perfil>
MSYS_NO_PATHCONV=1 node bench/spike-mobile/falhas/limpar.mjs android
```

**A GPU perdida** (seção 1): o harness roda pelo `run-desktop.mjs`, e o processo de GPU daquele perfil é morto no meio das decisões:

```powershell
Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" |
  Where-Object { $_.CommandLine -match 'type=gpu-process' -and $_.CommandLine -match '<pasta do perfil>' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
```

## 6. O que fica para depois

- **O iPhone de verdade.** A aba morta foi simulada no Canary e no emulador (`Page.crash`). O teste no iPhone espera o aparelho; o Mac mini não é usado agora.
- **Um teto de memória medido por aparelho** (`C-08`, `B-07`) escolheria o degrau antes da carga, em vez de depois da falha.
