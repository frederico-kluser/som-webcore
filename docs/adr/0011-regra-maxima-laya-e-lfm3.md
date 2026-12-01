# ADR 0011 — Regra máxima: rodar no navegador modelos de decisão System One, como o Laya; a latência não é portão

- **Data:** 2026-11-30
- **Estado:** aceita — decisão do dono, 2026-11-30; atualizada em 2026-12-01 e **corrigida pelo dono no mesmo dia: só modelos System One, por enquanto só o Laya, nada de LLM** ([correção](#correcao-do-dono-2026-12-01))
- **Decidido pelo dono.** Nas palavras dele: “a latência não é problema, não é problema pra mim demorar até um segundo; o que eu quero é rodar modelos como laya e lfm3 — essa é a regra máxima, e não a latência”.

## Contexto

Até aqui, o roadmap media o sucesso pela latência: o portão `GT` e o `G1` pedem p95 quente ≤ 150 ms no iPhone, e a `A-03` pedia p50 ≤ 150 ms. O `G1` decidiu seguir com o motor próprio em WebGPU ([ADR 0009](0009-g1-seguir.md)), que roda o TS-Ettin-17M em 7 a 16 ms no computador. A bifurcação `DC-01` — que família de modelos mais fortes portar para o motor — estava aberta.

O dono fixou a prioridade do projeto: **capacidade de modelo, não latência**. Os dois modelos que ele nomeou:

- **Laya** — o modelo de decisão de pesos abertos da ConvAI Innovations (Apache-2.0; “From Laya to Vega”, Preprints 2026): um encoder ModernBERT com uma cabeça de decisão tipada (duas camadas de transformer e um pontuador sobre o marcador de cada opção), numa variante em inglês (ModernBERT-large, 421M de parâmetros, treinada com 512 tokens) e numa multilíngue (mmBERT-base, ~322M, 1.024 tokens, 100+ idiomas); arquivos de 0,6 a 0,8 GB em F16. O Chromium o adotou como backend `laya` da Decisions API: o modelo do Hugging Face reempacotado em TFLite com pesos int8, na CPU (LiteRT/XNNPACK), só no computador (CL 8600368, de 2026-11-09, e CL 8797626, de 2026-11-24). Cartão, configuração e código do Chromium lidos na fonte em 2026-12-01. É a família que o motor já executa.
- **LFM3** — *(leitura errada, corrigida pelo dono em 2026-12-01: ver [a correção](#correcao-do-dono-2026-12-01); o texto fica como registro)* segundo fontes de terceiros **[REPORTADO]**, a família de modelos de pesos abertos da Liquid AI (lançada em 2026-10-27), na faixa de 2B parâmetros: o LFM3-1.7B tem 1,73B de parâmetros e 24 camadas híbridas (13 de convolução curta com porta, 5 de atenção com janela, 6 de atenção global), vocabulário de 128 mil tokens, ~1 GB em 4 bits; licença LFM Open License v1.0. É um decodificador: decide pela probabilidade das opções na saída, como o backend `language_model` do Chrome.

## Decisão

1. **Regra máxima.** O objetivo do projeto é **rodar no navegador modelos como o Laya e o LFM3**. Ela fica acima de toda meta de latência e está escrita no `README.md`, no `CLAUDE.md` e no `AGENTS.md`.
2. **Latência: até 1 s por decisão é aceitável — e, desde a atualização de 2026-12-01 (abaixo), passar de 1 s também.** As metas de 150 ms (`GT`, `G1`, `A-03`) deixam de decidir: um modelo mais forte que roda certo vence um menor e mais rápido. A latência continua sendo medida e publicada, com 1 s como linha de referência.
3. **A `DC-01` fica respondida pelo dono:** portar o **Laya** e o **LFM3**. Primeiro o Laya — o motor já roda ModernBERT; falta escalar para o ModernBERT-large e o mmBERT-base e ligar a cabeça do Laya —; depois o LFM3, que pede kernels novos (convolução curta com porta, decodificador, pesos de 4 bits) e a pontuação das opções pela saída do modelo.
4. **Nenhum critério de correção se afrouxa:** paridade com a implementação de referência de cada modelo (no Laya, a rede publicada com o enquadramento do backend `laya` do Chromium: sequência, opções booleanas e uma temperatura por tipo de pergunta), nas tolerâncias de G1, conferida por SHA-256 e sem rede durante `decide()`.

## Consequências

- O roadmap é replanejado num PR seguinte, depois que os PRs abertos do M1 entrarem: a `DC-01` passa a `feito` (decidida pelo dono), entram as atividades de porte do Laya e do LFM3 com prompts, e as metas de latência passam a ser medidas de referência (1 s), não portões.
- **Downloads de 0,4 a 1,2 GB** tornam o armazenamento de produção (`A-02`: OPFS, download retomável, quota) pré-requisito dos modelos novos.
- **Memória:** o teto medido da aba do iPhone (~1,6 GB de GPU, [orçamento de memória](../reports/orcamento-memoria.md)) limita que variantes cabem no celular; o computador cabe o LFM3 em 4 bits. O motor escolhe a faixa pelo aparelho (`preference`, catálogo).
- **Licenças:** o Laya é Apache-2.0 (cartão do modelo); a do LFM3 (LFM Open License v1.0) tem condições próprias — o catálogo a classifica, e a política padrão de licenças da biblioteca (`['permissive']`) pode exigir que a aplicação a aceite explicitamente.

## Atualização do dono (2026-12-01)

No dia seguinte, com o Laya já rodando no motor, o dono foi além do limite de 1 s. Nas palavras dele: “não importa passar de 1 s; o importante é rodar o Laya pra validarmos a ideia, mesmo que demore mais que um segundo — anote isso também”.

- **Nenhum teto de latência bloqueia** o porte, os testes ou a publicação do Laya (e do LFM3): uma decisão de mais de 1 s num aparelho é um dado a medir e publicar, não uma falha.
- **A prioridade é validar a ideia:** o Laya rodando certo no navegador — paridade com a referência, pesos conferidos, nenhuma rede em `decide()` — antes de qualquer otimização de velocidade.
- A otimização continua bem-vinda, depois: ela amplia os aparelhos e os tamanhos de entrada em que a experiência é boa, mas não decide se um modelo entra.

<a id="correcao-do-dono-2026-12-01"></a>

## Correção do dono (2026-12-01): só modelos System One; por enquanto, só o Laya

Com o LFM3-1.7B já rodando no motor numa ramificação, o dono corrigiu o rumo. Nas palavras dele: “do LFM3 é o d1-omni-2b; não quero rodar LLM agora, vamos deixar isso claro: são só modelos de System One Model; pode ser apenas o Laya por enquanto; cancele os demais”.

- **Só modelos System One.** O projeto roda modelos de decisão que respondem às perguntas numa só passada, com probabilidades, sem gerar texto — o Laya, e os d1 da Liquid AI, que segundo ela “não produzem tokens: produzem uma resposta numa só passada” **[REPORTADO: [Open d1](https://www.liquid.ai/blog/d1-open), Liquid AI, 2026-10-07]**. **LLMs não rodam agora**, nem pela pontuação das letras das opções que o backend `language-model` do Chrome usa.
- **O LFM3 do dono é o d1-Omni-2B**, o modelo de decisão da Liquid AI sobre o LFM3-Omni-2B — o “LFM3 para decisão” do [dossiê de 2026-11-25](../reports/pesquisa-lfm3-decisao.md) —, e não o LFM3-1.7B, o modelo de linguagem que a seção de contexto acima descreve. Fica para depois.
- **Por enquanto, só o Laya.** As outras atividades de modelo do roadmap ficam canceladas: `C-05` (EmbeddingGemma) e `C-06` (LFM3 e decodificadores). A `DC-01` fica respondida assim: (a) o Laya.
- **O porte do LFM3-1.7B foi cancelado antes de entrar no `main`.** Ele chegou a rodar no motor (paridade com o oráculo em 338 requisições, na RTX 4070), numa ramificação local que não foi publicada; nada dele entra no projeto.
- O resto desta ADR vale como está: a latência é medida e publicada, nunca portão; a correção não se afrouxa.
