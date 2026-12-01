# ADR 0015 — Sem modelos pequenos: só o Laya multilíngue

- **Data:** 2026-12-01
- **Estado:** aceita: decisão do dono. A implementação é a atividade `R-01` do [roadmap](../../ROADMAP.md#o-que-falta).
- **Substitui:** o item 4 da [ADR 0014](0014-so-o-laya-multilingue.md), que mantinha o TS-Ettin-17M.

## Contexto

Na `v0.2.0`, o catálogo tem dois modelos:
- **o Laya multilíngue:** 644 MB, mmBERT-base, 100+ idiomas;
- **o TS-Ettin-17M:** 22 MB, só inglês.

A [ADR 0014](0014-so-o-laya-multilingue.md) tirou o Laya em inglês e manteve o TS-Ettin por dois motivos:
- é o modelo da CI: ele roda no adaptador WebGPU por software em segundos;
- é o degrau pequeno em inglês para aparelhos fracos.

## Decisão

O dono decidiu, em 2026-12-01: **“só teremos a Laya multi language, não quero os modelos pequenos mais.”**

1. **O produto tem um modelo só, o Laya multilíngue.** O TS-Ettin-17M sai do catálogo, da biblioteca, da demo e da documentação de uso. Nenhum outro modelo pequeno entra no lugar dele.
2. **Para ficar menor, o caminho é quantizar o próprio Laya.** A análise da versão quantizada a usar no aparelho é a atividade `R-02`, e a implementação, a `A-07`.
3. **A CI precisa de um modelo de teste que rode por software.** Ele será um **Laya sintético minúsculo**:
   - a mesma arquitetura (mmBERT com a cabeça de decisão tipada), com poucas camadas e vocabulário reduzido;
   - pesos aleatórios gerados de forma determinística, conferidos contra o oráculo PyTorch;
   - nunca entra no catálogo nem é oferecido a ninguém. Ele serve só para testar o motor.
4. **Onde o Laya não couber**, a biblioteca roda fora do núcleo ([C-07](../reports/fora-do-nucleo.md)). Se nem assim couber, responde `"unavailable"`, como a Decisions API manda. Não há mais um modelo menor para descer.

## Consequências

- **A atividade `R-01` faz a troca.** Ela cobre:
  - o catálogo e as escolhas por `preference`;
  - a demo e o oráculo;
  - o corpus dourado, que passa a uma pasta neutra;
  - as fixtures e a CI com o modelo sintético.

  Até ela entrar, a `v0.2.0` continua com o TS-Ettin.
- **`preference` com um modelo só:** `"speed"`, `"auto"` e `"capability"` escolhem o mesmo Laya. A diferença passa a ser como ele roda: inteiro ou fora do núcleo, e, depois da `A-07`, F16 ou quantizado. A `R-01` documenta isso.
- **O que perde o sentido sai do roadmap como descartado:**
  - a escada de modelos;
  - o microbenchmark para escolher degrau;
  - o seletor e o *upgrade* de degrau.
- **Aparelhos fracos:** a primeira decisão fica mais pesada. Sem o modelo de 22 MB, todo aparelho baixa o Laya (644 MB, ou menos quantizado), e a primeira decisão depende desse download. O progresso do download (`R-03`, `R-04`) e o armazenamento compartilhado entre sites ([ADR 0012](0012-modelo-compartilhado-entre-sites.md)) ganham peso.
- **As medidas do TS-Ettin ficam como registro:** os relatórios, os resultados em `bench/results/` e a matriz de navegadores.
