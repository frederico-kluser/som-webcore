# Relatório de capacidade (`C-10`) — parcial, 2026-12-02

Atividade `C-10` do [roadmap](../../ROADMAP.md): como o Laya multilíngue roda em cada classe de aparelho. Este relatório é **parcial por decisão do dono**: o Android físico fica no emulador neste ciclo (2026-12-02), e a revisão dos gabaritos (`C-09`/`R-08`) ainda não fechou, então os números de acurácia/ECE continuam provisórios. Rótulos como na [metodologia](../METHODOLOGY.md#rotulos).

## 1. Por aparelho

| Aparelho | Como o Laya roda | Faixa / memória | p50 / p95 quentes | 20 sessões | Acurácia / ECE |
|---|---|---|---|---|---|
| **iPhone real do dono** (Safari 26, WebGPU) | inteiro, no motor WebGPU do projeto; 678,21 MB servidos do cache local em ~4,5 min, 10 requisições | não medidos no iOS | não medidos | não medidas | provisórios (`C-09`/`R-08`) |
| **Android emulado** (Chromium 160, Android 16, GPU do computador por Vulkan) | inteiro, no motor WebGPU; 644 MB baixados em partes | GPU viva 269,5 MB; faixa do aparelho calculada pela biblioteca | **27,6 / 62,2 ms** (r1) e **27,5 / 63,4 ms** (r2) | 2 por execução, sem falha; 20 não medidas | provisórios |
| **Mac mini M1 / Safari 27.2** (referência de GPU Apple, não é celular) | inteiro, WebGPU sobre Metal | GPU viva 269,5 MB | **198 / 757 ms** (r1) e **200 / 769 ms** (r2) | 2 por execução, sem falha; 20 não medidas | provisórios |
| **Acer** (Chrome, Edge, Canary, Firefox) | inteiro, WebGPU (Tint/Naga) | GPU viva 269,5 MB nas execuções do harness | 38/67 ms (Chrome) a 402/1,41 s (Firefox) | 2 por execução, sem falha; 20 não medidas | provisórios |

Os dados brutos são os mesmos da [matriz de compatibilidade](compat-matrix.md) e do [relatório alpha](alpha.md). O Laya não precisou de execução fora do núcleo em nenhum dos aparelhos medidos; a tabela de embeddings já fica fora da GPU (C-03).

## 2. O que não foi medido, e por quê

- **Android de entrada e intermediário reais:** não haverá aparelho físico neste ciclo, por decisão do dono em 2026-12-02. O emulador mede o motor e a memória do motor, mas usa a GPU do computador — não mede a GPU móvel, a térmica nem a faixa real do aparelho.
- **20 sessões seguidas em 3 páginas, num celular real:** o perfil emulado já cobre 5 páginas × 20 sessões (`G1`), mas o iPhone real não repetiu esse teste.
- **Pico de memória do processo no iPhone:** depende do painel de diagnóstico do iPhone; a execução funcional registou apenas o que o servidor viu (678,21 MB em 10 requisições, sem erro).
- **Térmica e duração:** não medidas em celular real.
- **Acurácia e ECE por aparelho:** dependem da revisão dos gabaritos (`C-09`/`R-08`), ainda aberta.

## 3. Conclusão

O Laya roda inteiro no motor WebGPU em todas as combinações medidas, incluindo Safari no macOS e o iPhone real. A `C-10`, como escrita, **não fecha** com as decisões de 2026-12-02 (sem Android físico e sem 20 sessões no iPhone); o que existe fica registado aqui e a lacuna é assumida no [ADR 0017](../adr/0017-g2-seguir-com-ressalvas.md). A atividade continua **em curso** no roadmap.
