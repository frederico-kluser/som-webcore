# Relatório alpha (`A-10`) — `v0.3.0`

Atividade `A-10` do [roadmap](../../ROADMAP.md): o que a `v0.3.0` faz em cada combinação de aparelho e navegador, com os dados brutos, e o que ainda quebra. Medido em 2026-12-01 e 2026-12-02, nesta máquina e no Mac mini. Rótulos como na [metodologia](../METHODOLOGY.md#rotulos).

## 1. A matriz

Seis combinações, todas com o **Laya multilíngue** (`laya-multilingual`, revisão `44240c3`, F16, 643.835.514 B) e a biblioteca (`tier laya-multilingual/original`, `preference: "capability"`):

| # | Aparelho / navegador | Compilador / GPU | Paridade (Δp, top-1) | `decide()` quente p50 / p95 | GPU viva | Resultado bruto |
|---|---|---|---|---|---|---|
| 1 | Acer, Chrome estável 158 (Windows) | Tint / D3D12, RTX 4070 | 1,73e-5, 156/156 | 38 / 67 ms | 269,5 MB | [`…-chrome-stable-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-chrome-stable-r1.json) |
| 2 | Acer, Edge estável 158 (Windows) | Tint / D3D12, Intel UHD | 1,10e-5, 156/156 | 275 / 1,13 s | 269,5 MB | [`…-edge-stable-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-edge-stable-r1.json) |
| 3 | Acer, Chrome Canary 160 (Windows) | Tint / D3D12, Intel UHD | 1,10e-5, 156/156 | 293 / 1,21 s | 269,5 MB | [`…-chrome-canary-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-chrome-canary-r1.json) |
| 4 | Acer, Firefox 160 (Windows) | Naga / GPU escolhida pelo Firefox | 1,24e-5, 156/156 | 402 / 1,41 s | 269,5 MB | [`…-firefox-160-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-firefox-160-r1.json) |
| 5 | Acer, Chromium 160 no **emulador Android** | Tint / Vulkan, RTX 4070 do computador | 1,24e-5, 156/156 | 27,6 / 62,2 ms | 269,5 MB | [`…-emulador-chromium160-r1`](../../bench/results/2026-12-01-r09-laya-multilingue-emulador-chromium160-r1.json) |
| 6 | **Mac mini M1, Safari 27.2** (macOS 27.2) | WebKit / Metal, Apple M1 | **7,22e-6, 156/156** | **198 / 757 ms** | 269,5 MB | [`…-safari-27.2-r1`](../../bench/results/2026-12-02-r09-laya-multilingue-safari-27.2-r1.json) |

Todos os Δp ficam dentro da tolerância de 1e-3 da metodologia, e o top-1 é 156/156 em todas as combinações; 153/153 quando se contam só as perguntas com margem ≥ 0,01 da referência. Os detalhes, as repetições e as GPUs estão na [matriz de compatibilidade](compat-matrix.md).

## 2. Celulares reais

- **iPhone do dono [MEDIDO]:** o Laya correu no Safari 26 do iPhone, em 2026-12-02: 678,21 MB servidos do cache local em ~4,5 min (10 requisições, sem retentativa) e a decisão no aparelho ([registo](iphone-real-2026-12-02.md)). A execução é a evidência funcional; **paridade, p50/p95, memória de pico e 20 sessões no iPhone não foram medidas**.
- **Android físico:** **não haverá neste ciclo**, por decisão do dono em 2026-12-02 (só emulador). A lacuna fica registada; o `C-10` a assume no relatório de capacidade.

## 3. Critérios do `G2`, um a um

| Critério do G2 | Evidência | Estado |
|---|---|---|
| Paridade no Chromium (Windows, Android emulado e Android físico), WebKit (macOS e iOS reais) e Gecko | Chromium Windows/emulador, Gecko, WebKit macOS (Mac mini) medidos; iOS só funcional | **parcial** — iOS sem paridade/tempos; Android físico ausente por decisão |
| Segunda visita em modo avião | `A-02` mediu o Canary, o emulador Android e o Firefox: `"available"` e 0 bytes de pesos na segunda visita | **parcial** — não medida no Safari/iOS nesta rodada |
| `device.lost` forçado, sem novo download e com tempo medido | `A-04`: perda de GPU no Canary recuperada em 5,9 s (644 MB do OPFS, 150/150 decisões) e no emulador | **cumprido no Canário/emulador**; não repetido em cada combinação |
| Pesos nunca materializados inteiros na memória do host | `A-02`: o OPFS passa um bloco de 4 MiB por vez; os testes unitários cobrem o contrato | **cumprido** |
| Sem travas de memória: iPhone 20 sessões, `destroy()` devolve a GPU | 2 sessões por execução, sem falha; 20 sessões só no perfil emulado; `destroy()` coberto pelos testes | **parcial** — 20 sessões no iPhone real não medidas |
| Pacote npm publicado | `R-13` adiado por decisão do dono em 2026-12-02 | **não cumprido, adiado** |
| Progresso do download e demo local num celular real | O iPhone real correu a demo local com o progresso e o QR (`R-05`–`R-07`) | **cumprido** |
| ≥ 6 combinações, modelo de ameaças, nenhum P0 | 6 combinações; [modelo de ameaças](../guides/security.md) publicado; nenhuma issue aberta (2026-12-02) | **cumprido** |

## 4. O que quebra

- **Android físico fora da matriz:** por decisão do dono, o Android fica no emulador; o `C-10` regista a lacuna e não há previsão de aparelho físico.
- **iOS sem paridade/tempos:** a execução funcional no iPhone não substitui uma medição; falta automação no iPhone para repetir a matriz.
- **Safari automatizado:** as execuções do Safari usaram o modo de bancada `lab=no-gesture` (sem WebDriver autorizado no Mac mini); a URL fica gravada em cada resultado e o caminho de produção continua a exigir o gesto.
- **npm adiado:** a biblioteca não está instalável por `npm install`; o `publish.yml` e os `package.json` ficam prontos.
- **Nenhum bug P0/P1 aberto** no repositório em 2026-12-02 (`gh issue list --state open` vazio).

## 5. Conclusão

O alpha tem evidência de paridade e de latência em seis combinações, com o Safari do macOS medido em hardware real (Mac mini M1) e o iPhone real validado de ponta a ponta. As lacunas — Android físico, paridade/tempos no iOS, 20 sessões no iPhone e npm — são conhecidas, por decisão do dono e por falta de automação, e estão registadas no [ADR 0017](../adr/0017-g2-seguir-com-ressalvas.md).
