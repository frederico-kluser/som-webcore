# Recuperação de falhas (`A-04`)

Atividade `A-04` do [roadmap](../../ROADMAP.md): a biblioteca se recupera das falhas do navegador sem a aplicação perceber, como o Chrome. **Feita a primeira parte: a perda da GPU.** Quando o driver reinicia ou o processo de GPU do Chrome cai, a decisão seguinte recarrega o modelo do armazenamento local num dispositivo novo e responde. Medido em 2026-12-01 nesta máquina ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Rótulos como na [metodologia](../METHODOLOGY.md#rotulos).

## 1. A perda da GPU

- **O sinal.** O motor marca o modelo como perdido quando o `GPUDevice` some (`device.lost`) e a decisão seguinte falha com “the GPU device was lost”. O navegador também pode falhar a chamada com “Device is lost” ou, no Chrome, com “A valid external Instance reference no longer exists”, quando o contexto sobreviveu ao seu processo de GPU. As três mensagens são reconhecidas por [`gpu-errors.js`](../../packages/core/src/gpu-errors.js). Um erro de outro tipo segue para a aplicação, sem nova tentativa.
- **A recuperação** é feita em três pontos:
  - o modelo compartilhado das sessões ([`decision-model.js`](../../packages/core/src/decision-model.js)) solta o modelo perdido, carrega-o de novo e repete a decisão uma vez;
  - o host ([`engine-host.js`](../../packages/core/src/engine-host.js)) trata um modelo perdido como ausente e pede um dispositivo novo;
  - se o WebGPU do worker morreu junto (o erro de instância), o backend ([`engine-backend.js`](../../packages/core/src/engine-backend.js)) troca o worker por um novo, com uma instância nova, e carrega ali.

  O modelo volta do armazenamento local (OPFS, [`A-02`](armazenamento-local.md)), sem rede. As perguntas compiladas são dados e valem no modelo recarregado.
- **Diagnóstico:** `counters` (`loads`, `deviceLosses`, `workerResets`) aparece nos diagnósticos do motor.

**Testes.** Dois testes do ciclo de vida, com um backend falso que perde a GPU numa decisão ([`lifecycle.test.js`](../../packages/core/test/lifecycle.test.js)), verificam duas coisas: a decisão responde, com uma recarga e o modelo perdido liberado; e um erro que não é de GPU não é repetido.

**No navegador** **[MEDIDO]**: Chrome Canary 160 na Intel UHD, o Laya multilíngue com a tabela de embeddings fora da GPU, 150 decisões quentes. O processo de GPU do Chrome desse perfil foi morto (`Stop-Process`) no meio delas.

| | Resultado |
|---|---|
| perdas de dispositivo | 1 (`deviceLosses`); um dispositivo novo bastou, sem trocar o worker |
| decisões | 150 de 150 responderam, nenhuma falha; a que encontrou a perda levou **5,9 s** (o modelo de 644 MB recarregado do OPFS); a mediana ficou em 270 ms |
| rede | nenhum arquivo de modelo; só a página e o catálogo da partida |
| paridade | 76 perguntas, Δp ≤ 1,1e-5, top-1 76/76 |
| resultado | [`…-a04-perda-de-dispositivo-canary`](../../bench/results/2026-12-01-a04-perda-de-dispositivo-canary.json) |

**Uma corrida evitada:** o modelo perdido é liberado na hora, e não numa tarefa seguinte. Assim o pedido de liberação chega ao worker antes do pedido de carga que o substitui (as mensagens do worker vão em ordem), e nunca depois dele, quando liberaria o modelo novo.

**Antes da correção**, a mesma morte do processo de GPU derrubava a execução com `OperationError: A valid external Instance reference no longer exists.`: a mensagem não era reconhecida, e o host devolvia o modelo perdido. Abrir `chrome://gpucrash` pelo protocolo de depuração não derruba o processo de GPU (nenhuma perda registrada). Por isso a medida mata o processo diretamente.

**O alvo de ≤ 1 s** para a decisão seguinte **[ALVO]** vale para um modelo pequeno. Com o Laya, a recarga de 644 MB leva ~6 s numa GPU integrada. Pela regra máxima, isso é medida, não portão ([ADR 0011](../adr/0011-regra-maxima-laya-e-lfm3.md)).

## 2. O que falta

- **Falta de memória na carga:** a sessão deve descer um degrau (o modelo menor que cobre os idiomas) em vez de falhar.
- **A aba morta durante a carga** (iPhone): um marcador gravado antes da carga, para que a página seguinte desça um degrau sozinha.
- **A aba em segundo plano:** decisões pedidas com a aba oculta esperam ou rodam sem travar.
- **Testes de injeção de falha** com o Dawn na CI, além dos testes com o backend falso.
