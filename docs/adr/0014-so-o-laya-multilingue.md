# ADR 0014 — Só o Laya multilíngue

- **Data:** 2026-12-01
- **Estado:** aceita: decisão do dono. O item 4, que mantinha o TS-Ettin-17M, foi substituído pela [ADR 0015](0015-sem-modelos-pequenos.md): sem modelos pequenos.
- **Atividades:** `C-04` (o Laya no fork) e `C-09` (a avaliação em português) do [roadmap](../../ROADMAP.md).

## Contexto

O catálogo tinha dois Laya, da mesma revisão de `convaiinnovations/laya`:

| | Laya em inglês (`laya-en`) | Laya multilíngue (`laya-multilingual`) |
|---|---|---|
| Encoder | ModernBERT-large, 28 camadas | mmBERT-base, 22 camadas, 100+ idiomas |
| Arquivo publicado (F16) | 842 MB | 644 MB |
| Residente na GPU, com a tabela de embeddings fora dela | 769 MB | 269,5 MB |

A biblioteca escolhia o Laya pelo idioma pedido: o inglês para o inglês e o multilíngue para os outros idiomas ([C-04](../reports/laya-no-navegador.md)). A [C-09](../reports/avaliacao-ptbr.md) mediu os dois nas mesmas 311 decisões em português **[MEDIDO, provisório: gabarito não revisado]**:
- o multilíngue acerta **65,3%**;
- o inglês acerta **55,6%**;
- a diferença é de 9,6 pontos nos mesmos itens (IC 95%: +3,5 a +16,1), com McNemar p = 0,006.

## Decisão

O dono decidiu, em 2026-12-01: **“usaremos só o Laya multilíngue; não teremos o de inglês.”**

1. **O catálogo fica com um só Laya, o multilíngue.** Ele responde em todos os idiomas, inglês incluído. A biblioteca deixa de escolher o Laya pelo idioma.
2. **O Laya em inglês sai do catálogo e das ferramentas:** o manifesto de blocos (`models/manifests/laya-en/`), as fixtures do oráculo (`tests/fixtures/laya-en/`) e os testes do motor com os pesos dele.
3. **O que se mediu com ele fica como registro:** os relatórios, os resultados em `bench/results/` e as respostas gravadas da `C-09` (`tools/eval-ptbr/results/laya-en.json`), que se medem de novo com `--reuse`, sem o modelo.
4. **O TS-Ettin-17M não muda.** Ele não é um Laya e não entra nesta decisão: continua como o modelo da CI, que roda no adaptador de software, e como o degrau pequeno em inglês.

## Consequências

- **Um download serve todo idioma:** 644 MB. Com a [ADR 0012](0012-modelo-compartilhado-entre-sites.md), o mesmo download serve todos os sites.
- **A memória cabe inteira nas faixas medidas.** Os 269,5 MB residentes do multilíngue cabem na faixa do iPhone (400 MiB) e na do Android (512 MiB ou ¼ da memória declarada) ([C-08](../reports/faixa-do-aparelho.md)). A execução fora do núcleo ([C-07](../reports/fora-do-nucleo.md)) fica para faixas menores: 59 MB na GPU, com uma janela de uma camada.
- **Os tempos medidos do multilíngue** **[MEDIDO]**:
  - na RTX 4070, pelo Dawn: p50 13,5 ms e p95 24,7 ms;
  - no Chrome com Intel UHD: `decide()` quente p50 266 ms e p95 791 ms;
  - no Chromium do emulador Android: p50 31 ms e p95 51 ms.
  Pela [regra máxima](0011-regra-maxima-laya-e-lfm3.md), a latência é medida e publicada, nunca portão.
- **A qualidade em inglês não foi medida contra um gabarito.** O corpus dourado mede a paridade com a referência, não o acerto. Uma avaliação em inglês, como a `C-09` em português, fica como dívida no roadmap.
- **O que vem depois mira só o multilíngue:** o 8 bits calibrado (`A-07`) e o relatório de capacidade (`C-10`).
- **Os nomes de backend do Chrome não mudam.** A superfície da Decisions API continua aceitando `laya-en-wint8` e `laya-ml-wint8` em `devTrialBackend`, como o Chrome: são nomes do Chrome, não do nosso catálogo.
