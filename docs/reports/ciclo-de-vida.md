# O ciclo de vida no worker (`A-01`)

Atividade `A-01` do [roadmap](../../ROADMAP.md#m2): fila, cancelamento por `signal`, `destroy()` e liberação por ociosidade, como no Chrome, com o motor no worker. Medido em 2026-12-01 nesta máquina ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Rótulos como na [metodologia](../METHODOLOGY.md#rotulos).

## 1. O que já existia e o que mudou

A K-05 entregou o ciclo de vida da RFC-0001 (§3) em `packages/core/src/decision-model.js`: um modelo por página e faixa, compartilhado pelas sessões; uma fila por modelo; `destroy()` que libera a sessão e, com a última, o modelo; a descarga por ociosidade (`idleUnloadMs`) e no `pagehide`; o modelo volta do armazenamento local na decisão seguinte. A `A-01` não mudou esse código: provou os critérios que faltavam e acrescentou ao harness instantâneos de memória a cada N decisões (`snapshotEvery`).

O `AbortSignal` não atravessa para o worker; o cancelamento é decidido na página: uma decisão cancelada enquanto espera na fila nunca chega ao modelo, e uma cancelada enquanto roda é rejeitada com `AbortError` assim que volta — o trabalho de GPU em curso (milissegundos) termina e o resultado é descartado.

## 2. Os critérios

| Critério | Resultado | Evidência |
|---|---|---|
| 10.000 decisões sem crescimento de memória (heap JS e bytes de GPU) | **cumpre** | Chrome Canary 160, Intel UHD: bytes de GPU do motor **33.644.688** constantes da decisão 1.000 à 10.000, 26 buffers e 128 bind groups o tempo todo; heap JS oscilando entre 1,9 e 3,2 MiB sem tendência ([`…-chrome-canary-10000-decisoes`](../../bench/results/2026-12-01-a01-chrome-canary-10000-decisoes.json)). No Chromium do emulador Android: os mesmos bytes, buffers e bind groups; heap entre 2,2 e 3,8 MiB, terminando em 2,3 ([`…-emulador-chromium160-10000-decisoes`](../../bench/results/2026-12-01-a01-emulador-chromium160-10000-decisoes.json)). No Node, com coleta forçada, o heap da biblioteca cresceu menos de 1 MiB em 10.000 decisões (`lifecycle.test.js`) **[MEDIDO]** |
| cancelar libera os recursos | **cumpre** | testes em `packages/core/test/lifecycle.test.js`: cancelada na fila, nunca roda; cancelada rodando, rejeita e o modelo segue usável; no fim, descargas = cargas e nada em voo **[MEDIDO]** |
| nenhuma tarefa longa (> 50 ms) na thread principal atribuível à biblioteca | **cumpre** | 0 tarefas longas nas 10.000 decisões, nos dois ambientes (`PerformanceObserver("longtask")`) **[MEDIDO]** |
| nenhum nome fora da Decisions API na superfície | **cumpre** | `conformance.test.js`: o objeto da interface e o protótipo iguais aos do Chrome; o diagnóstico fica no backend, fora do `DecisionModel` **[MEDIDO]** |

A latência não derivou: no Canary, p50 de 15,0 a 15,1 ms e p95 de 58,1 a 58,6 ms em cada bloco de 2.000 decisões **[MEDIDO]**.

## 3. O que se viu e não é da biblioteca

- **Um frame de 664 ms** entre 41.494 no Canary (p99 de 4,4 ms), sem tarefa longa na página: um soluço do compositor ou do sistema, não do JavaScript da página **[HIPÓTESE]**.
- **O PSS do Chromium no emulador** subiu de 385 para 434 MiB nos primeiros minutos e ficou em 432 a 434 MiB nos últimos 40 s das decisões; o heap, os buffers e os bytes de GPU da biblioteca ficaram constantes. É memória dos processos do navegador (caches de GPU e de código, por exemplo) **[HIPÓTESE]**; a `A-04` e a `A-05` acompanham em aparelhos de verdade.

## 4. O que fica para depois

- `device.lost` e falta de memória durante a sessão: `A-04`.
- O armazenamento de produção (OPFS, retomada, quota): `A-02`.
