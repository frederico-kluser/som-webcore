# ADR 0017 — G2: seguir com ressalvas

- **Data:** 2026-12-02
- **Estado:** aceita — 2026-12-02
- **Bifurcação:** portão `G2` do [roadmap](../../ROADMAP.md#g2) — seguir, iterar ou pivotar
- **Decidido por delegação do dono** ([roadmap, bifurcações](../../ROADMAP.md#bifurcacoes)); a decisão do dono está registada no `reports/plano-fechamento-2026-12-02.md` (fora do repositório, por ser um relatório local).

## Contexto

O `G2` fecha o M2 (alpha): há evidência suficiente para crescer? Os critérios foram escritos no [roadmap](../../ROADMAP.md#g2) e incluem paridade nas três engines, segunda visita sem rede, `device.lost`, memória, npm publicado e ≥ 6 combinações com ≥ 2 celulares reais. Em 2026-12-02 o dono decidiu: o Safari do macOS é medido no Mac mini; o Android fica **só no emulador**; o npm fica **adiado**; a evidência funcional do iPhone real é aceite. Este ADR aplica os critérios com essas decisões — sem os reinterpretar em silêncio.

## Evidência

O [relatório alpha](../reports/alpha.md) traz a matriz de seis combinações e os dados brutos; a [matriz de compatibilidade](../reports/compat-matrix.md) tem a paridade e os tempos. Em resumo **[MEDIDO]**:

- **Seis combinações:** Chrome estável, Edge, Chrome Canary e Firefox no Acer; Chromium 160 no emulador Android; Safari 27.2 no Mac mini. Paridade de 7,22e-6 a 1,73e-5 e top-1 156/156 em todas.
- **Safari do macOS:** paridade de 7,22e-6, p50/p95 de 198/757 ms e 269,5 MB de GPU viva; a sonda confirma WebGPU sobre Metal ([resultado bruto](../../bench/results/2026-12-02-a05-sonda-safari-macmini.json)).
- **iPhone real:** a demo local correu de ponta a ponta (678,21 MB, decisão no aparelho), sem paridade/tempos no iOS.
- **Segunda visita, `device.lost` e OPFS:** cobertos pela `A-02` e pela `A-04` no Canary, no emulador e no Firefox; não repetidos no Safari/iOS nesta rodada.
- **npm:** adiado por decisão do dono; a biblioteca não está instalável por `npm install`.
- **Modelo de ameaças:** publicado ([`docs/guides/security.md`](../guides/security.md)); nenhuma issue aberta em 2026-12-02.

## Decisão

**Seguir, com ressalvas.** O `G2` passa a `feito`; o M3 abre. As ressalvas, aceites pelo dono:

1. **Sem Android físico** neste ciclo (`C-10` continua em curso e a lacuna fica escrita).
2. **Sem npm publicado** (`R-13` fica adiada; não bloqueia o M3).
3. **iOS sem paridade/tempos** — só a evidência funcional do iPhone do dono.
4. **20 sessões no iPhone real** não medidas; o perfil emulado cobre o teste.

## Critério aplicado

| Critério do G2 | Estado |
|---|---|
| Paridade no Chromium (Windows, Android emulado e físico), WebKit (macOS e iOS) e Gecko | **parcial** — Android físico e iOS medido só funcionalmente |
| Segunda visita sem rede | **cumprido** no Canary/emulador/Firefox; não repetido no Safari/iOS |
| `device.lost` forçado | **cumprido** no Canary e no emulador (A-04) |
| Pesos nunca materializados inteiros | **cumprido** (OPFS, blocos de 4 MiB; testes da A-02) |
| Sem travas de memória no iPhone (20 sessões) | **parcial** — 2 sessões por execução; 20 no perfil emulado |
| Pacote npm publicado | **não cumprido** — adiado por decisão do dono |
| Progresso do download e demo local num celular real | **cumprido** no iPhone do dono |
| ≥ 6 combinações, ≥ 2 celulares reais, modelo de ameaças, sem P0 | **6 combinações e modelo de ameaças cumpridos; 1 celular real (iPhone); sem P0** |

## Consequências

- O M3 abre; as atividades do M3 ficam disponíveis no roadmap.
- `R-13` continua aberta como dependência adiada; o `publish.yml` e os `package.json` ficam prontos para quando o dono retomar.
- `C-10` continua em curso; a `G3` vai precisar de uma decisão sobre manter ou não a exigência de Android físico.
- A paridade/tempos no Safari do iOS podem ser medidas quando houver automação no iPhone ou um segundo aparelho; não reabrem este portão por si só.
- Nenhuma atividade é descartada por este ADR.
