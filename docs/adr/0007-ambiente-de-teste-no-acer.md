# ADR 0007 — Ambiente de teste: tudo no Acer, com WebGPU no emulador Android e o perfil do iPhone emulado

- **Data:** 2026-11-30
- **Estado:** aceita
- **Gatilho:** instrução do dono em 2026-11-30 — «pra rodar e testar faça nessa máquina com a skill android-agent-skill, onde irá usar ela pra emular o navegador, e faremos todos os testes aqui usando a GPU»; «NÃO USE O MAC MINI — faça tudo aqui, e o que o emulador Android não oferecer, pesquise como emular»; «não me peça nada, tem permissão pra tudo, faça o necessário até terminar o projeto».
- **Substitui:** a regra comum dos prompts «desenvolver no Acer; rodar e testar no Mac mini» ([roadmap, prompts](../../ROADMAP.md#prompts)) e o laboratório de aparelho como único caminho para os critérios do iPhone.
- **Complementa:** [ADR 0002](0002-dt-01-seguir-com-o-emulador.md) (o emulador basta para o marco T) e [ADR 0005](0005-replanejamento-capacidade-e-memoria.md) (sem travas de memória).
- **Substituída parcialmente por:** [ADR 0018](0018-bancada-mac-mini.md) — o Mac mini voltou a ser a bancada do Safari/WebKit em 2026-12-02, por decisão do dono; o resto desta ADR continua em vigor.

## Contexto

Até aqui o projeto se desenvolvia no Acer e rodava no Mac mini: o emulador Android arm64, o simulador de iOS e o laboratório que mediu o iPhone do dono ([orçamento de memória](../reports/orcamento-memoria.md)). Na `T-07`, o Chrome 133 do emulador do Acer não oferecia WebGPU em nenhuma configuração ([EMULADOR.md, seção 5](../../bench/spike-mobile/EMULADOR.md#5-resultados)). Vários critérios do M1 e da trilha C pedem medidas no iPhone pelo laboratório (`K-03`, `K-04`, `P-11`, `P-14`, `C-02`, portão `G1`).

## Evidência nova (2026-11-30)

- **WebGPU no emulador Android desta máquina** **[MEDIDO]**. Com o emulador 37.2.13 iniciado com `-gpu host -feature Vulkan,GLDirectMem`, o Android 16 do `jev_playstore_36` recebe Vulkan 1.3 pela RTX 4070 (gfxstream). O Chromium **160.0.8195.0 x86_64** — build oficial de desenvolvimento `AndroidDesktop_x64`, revisão 1757859, instalado por `adb install` — entrega adaptador `nvidia`/`lovelace` e dispositivo, com `shader-f16` e `subgroups`, quando aberto com `--enable-unsafe-webgpu --ignore-gpu-blocklist`; sem essas flags não há adaptador (lista de bloqueio do Android). O motor `@johnhenry` em WebGPU rodou nele 120 decisões quentes com p50 de 6,85 ms — latência de emulador, indicativa. Dados: [`2026-11-30-emulador-chromium160-gpuhost-*.json`](../../bench/results/); procedimento: [EMULADOR.md, seção 7](../../bench/spike-mobile/EMULADOR.md#7-webgpu-no-emulador-chromium-x86-64-e-gpu-do-host).
- **WebKit com WebGPU só existe nas plataformas da Apple.** Num comentário de quem mantém a WebGPU do WebKit, “navigator.gpu requires macOS Tahoe, iOS 26, visionOS 26 or later”, e o commit 301759@main passou a esconder a opção nos sistemas mais antigos **[REPORTADO: [WebKit bug 299237](https://bugs.webkit.org/show_bug.cgi?id=299237), consultado em 2026-11-30]**. Sem Mac, não há Safari nem WebKit com WebGPU para rodar aqui; se o WebKit do Playwright no Windows expõe `navigator.gpu` fica para a matriz da `A-05`.
- **O que o iPhone tem, já medido pelo laboratório** **[MEDIDO: `bench/results/2026-11-23-iphone-2011-sonda.json` e [orçamento de memória](../reports/orcamento-memoria.md)]**: adaptador `apple` com `shader-f16` e sem `subgroups`; `maxBufferSize` e `maxStorageBufferBindingSize` de 1 GiB; `maxComputeWorkgroupStorageSize` de 32.768 B; a aba morre sem aviso quando GPU, `ArrayBuffer` e Wasm somam ~1,7–2,0 GiB (GPU sozinha: 1.664 MiB confirmados); só três memórias Wasm compartilhadas de máximo grande por processo.

## Decisão

1. **Tudo roda no Acer.** O Mac mini não é usado. O laboratório de aparelho (`som-webcore-device-lab`) fica no repositório, fora do caminho de execução, até o dono dizer o contrário.
2. **Android:** o emulador `jev_playstore_36` com `-gpu host` e o Chromium x86_64 de revisão fixada, pelo `run-android.mjs --package org.chromium.chrome`. Mede se funciona, a memória (PSS por processo), o caminho WebGPU e a comparação entre motores; a latência é indicativa (CPU x86 e GPU de desktop).
3. **Desktop:** Chrome estável e Canary nesta máquina (Windows, D3D12, RTX 4070 e Intel UHD) e o Dawn no Node (`webgpu` 0.6.2) sobre D3D12; na CI, o lavapipe.
4. **iPhone: perfil emulado, não navegador.** O motor roda no Chromium (desktop e emulador) sob o que o iPhone tem, medido: dispositivo pedido só com os limites e os recursos do adaptador do iPhone (1 GiB de buffer e de binding, sem `subgroups`, 32 KiB de memória de *workgroup*), e um livro-caixa de memória (GPU, `ArrayBuffer` e Wasm) com o teto da aba medido na `C-01` (1.664 MiB de GPU) — passar dele reprova a execução, como o iPhone mataria a aba. O mesmo mecanismo emula o piso de 128 MiB de binding de ~26% dos Android **[REPORTADO]**. Os números saem como **[MEDIDO, perfil emulado do iPhone]**, nunca como medida de iPhone.
5. **Nenhum critério se afrouxa.** Cada critério que diz “no iPhone” continua no roadmap como está e é relatado em duas linhas: perfil emulado (cumpre ou não) e iPhone real (**não medido**, pendência externa) — como o critério de latência do `GT` na [ADR 0002](0002-dt-01-seguir-com-o-emulador.md).
6. **Bifurcações e portões por delegação do dono.** O agente segue os passos 1 a 3 do [protocolo](../../ROADMAP.md#bifurcacoes) — parar, reunir a evidência, apresentar os ramos com uma recomendação — e decide, registrando na ADR “decidido por delegação do dono (2026-11-30)”, como na ADR 0002. Continuam com o dono: falar fora do repositório (issues e PRs em projetos de terceiros, grupos de padronização: `S-04`, `S-06`), credenciais e contas pessoais (conta Google, token do npm) e a revisão humana do gabarito em português (`C-09`).

## Alternativas consideradas

| Alternativa | Por que não |
|---|---|
| Continuar a rodar no Mac mini | instrução explícita do dono |
| Atualizar o Chrome do emulador pela Play Store | exige a conta Google do dono; o Chromium oficial de desenvolvimento tem o mesmo motor, sem conta |
| Playwright WebKit no Windows como “iPhone” | serve para o motor de JS e a superfície da API (vai à matriz da `A-05`), mas não tem WebGPU; não substitui o perfil do iPhone |
| Tratar o perfil emulado como medida de iPhone | contraria a metodologia: rótulo e ambiente têm de dizer o que foi medido |

## Consequências

- O `ROADMAP.md` troca a regra comum dos prompts, a linha da GPU do emulador e a do Chrome em “Ambiente verificado” e o risco 16.
- `run-android.mjs` ganha `--package`; o `EMULADOR.md` ganha a seção 7.
- O perfil do iPhone (limites, recursos, teto de memória) vira dado versionado do harness (`P-11`), lido pelos testes de memória da `K-03` e da `K-04`.
- As medidas de aparelho real (iPhone, Android com GPU Adreno ou Mali) ficam como pendências externas em cada relatório.

## Como reverter

Com um aparelho real disponível (ou o Mac mini de volta, por instrução do dono), as medidas do laboratório complementam as do perfil emulado e entram numa nova ADR; os critérios “no iPhone” passam de “não medido” a cumpre ou não cumpre.
