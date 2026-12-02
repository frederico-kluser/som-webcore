# Changelog

All notable changes to **som-webcore** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

- Versions are tagged as `v<MAJOR>.<MINOR>.<PATCH>` from `main`.
- Entries are generated from [Conventional Commits](https://www.conventionalcommits.org/)
  at release time (see `cliff.toml` and the release automation in `.github/workflows/`).
- Compare views: <https://github.com/frederico-kluser/som-webcore/compare/>

## [Unreleased]

<!--
  [Unreleased]: https://github.com/frederico-kluser/som-webcore/compare/v0.2.0...HEAD
-->

## [0.3.0] - 2026-12-01

### ⚠ Breaking Changes
- **core:** perguntas `score` como no Chrome 160.0.8195 (A-12) (#88) ([a562d43](https://github.com/frederico-kluser/som-webcore/commit/a562d43)): uma pergunta `score` passa a exigir de 2 a 11 `options` explícitas e o resultado traz `score` = Σ i·pᵢ, de 0 a N − 1, no lugar de `expectedScore` ([RFC-0003](docs/rfcs/0003-score-como-no-chrome-160-8195.md)). Migração: renomeie `expectedScore` para `score`, subtraia 1 dos valores que vinham da escala padrão `"1"`–`"5"` e escreva as `options` de toda pergunta `score`.

### Features
- **playground:** o playground da Decisions API (R-07) (#94) ([d05bef1](https://github.com/frederico-kluser/som-webcore/commit/d05bef1))
- **playground:** as animações do download em React (R-06) (#93) ([1b0ee8d](https://github.com/frederico-kluser/som-webcore/commit/1b0ee8d))
- **quant:** a análise de quantização do Laya (R-02) (#90) ([0d2187e](https://github.com/frederico-kluser/som-webcore/commit/0d2187e))
- **eval:** avaliação do Laya multilíngue em inglês (R-08) (#87) ([744e9d8](https://github.com/frederico-kluser/som-webcore/commit/744e9d8))
- **playground:** demo local com servidor, QR code e cache local (#86) ([ff7e33d](https://github.com/frederico-kluser/som-webcore/commit/ff7e33d))
- **core:** o progresso do download na biblioteca (R-04) (#84) ([30162e2](https://github.com/frederico-kluser/som-webcore/commit/30162e2))
- **models:** um modelo só e o Laya sintético na CI (R-01) (#82) ([b22c539](https://github.com/frederico-kluser/som-webcore/commit/b22c539))

### Documentation
- **roadmap:** a reta final quase toda na main (#92) ([d755bf5](https://github.com/frederico-kluser/som-webcore/commit/d755bf5))
- **bench:** matriz de navegadores com o Laya multilíngue (R-09) (#91) ([657d742](https://github.com/frederico-kluser/som-webcore/commit/657d742))
- **rfcs:** RFC-0006, o progresso do download (R-03) (#83) ([a745271](https://github.com/frederico-kluser/som-webcore/commit/a745271))
- **roadmap:** ficha completa para toda atividade aberta (#81) ([4cf88cc](https://github.com/frederico-kluser/som-webcore/commit/4cf88cc))
- **roadmap:** a reta final em DAG, com prompts e critérios (#80) ([df11d5e](https://github.com/frederico-kluser/som-webcore/commit/df11d5e))

### Build & CI
- pesos do Laya e fuzzing agendados (R-10) (#85) ([a89d567](https://github.com/frederico-kluser/som-webcore/commit/a89d567))

## [0.2.0] - 2026-12-01

### Features
- **models:** só o Laya multilíngue no catálogo (ADR 0014) (#78) ([dbebebf](https://github.com/frederico-kluser/som-webcore/commit/dbebebf))
- **engine:** o formato de pesos v1, conformidade e fuzzing (A-06) (#75) ([b46ced9](https://github.com/frederico-kluser/som-webcore/commit/b46ced9))
- **engine:** o modelo acima da faixa, fora do núcleo (C-07) (#76) ([809ac3c](https://github.com/frederico-kluser/som-webcore/commit/809ac3c))
- **core:** o modelo pela faixa de memória do aparelho (C-08) (#71) ([3893a4b](https://github.com/frederico-kluser/som-webcore/commit/3893a4b))
- **eval:** conjunto de avaliação em pt-BR e medidas do Laya (C-09) (#77) ([7eeab85](https://github.com/frederico-kluser/som-webcore/commit/7eeab85))
- o modelo de ameaças, a CSP estrita e a auditoria na CI (A-09) (#74) ([8343ded](https://github.com/frederico-kluser/som-webcore/commit/8343ded))
- **core:** o pacote npm alpha, com os bundlers e os exemplos (A-08) (#72) ([4e2127f](https://github.com/frederico-kluser/som-webcore/commit/4e2127f))
- **core:** um degrau abaixo na falta de memória e na aba morta (A-04) (#70) ([f1465c9](https://github.com/frederico-kluser/som-webcore/commit/f1465c9))
- **core:** a decisão sobrevive à perda da GPU (A-04) (#69) ([e7a5a92](https://github.com/frederico-kluser/som-webcore/commit/e7a5a92))
- a tabela de embeddings do Laya fora da GPU (C-03) (#68) ([29513b6](https://github.com/frederico-kluser/som-webcore/commit/29513b6))
- **core:** OPFS como armazenamento de modelos (A-02) (#67) ([193d17e](https://github.com/frederico-kluser/som-webcore/commit/193d17e))
- **bench:** matriz de navegadores, com o Firefox 160 (A-05) (#66) ([0a6a2a5](https://github.com/frederico-kluser/som-webcore/commit/0a6a2a5))

### Bug Fixes
- **deps:** cross-spawn 7.1.2 (GHSA-ghv9-86vm-4v8m) (#73) ([b2456a7](https://github.com/frederico-kluser/som-webcore/commit/b2456a7))

### Documentation
- **rfcs:** RFC-0003, perguntas score como no Chrome 160.0.8195 (#55) ([335aaed](https://github.com/frederico-kluser/som-webcore/commit/335aaed))

## [0.1.0] - 2026-12-01

### Features
- **core:** um download serve todos os sites (A-11) (#64) ([ac5d1a1](https://github.com/frederico-kluser/som-webcore/commit/ac5d1a1))
- **engine:** pesos de 8 bits nas matrizes; Laya q8 medido (C-04) (#61) ([fa2cfa8](https://github.com/frederico-kluser/som-webcore/commit/fa2cfa8))
- o Laya multilíngue no navegador, escolhido pelo idioma (C-04) (#59) ([c52ce85](https://github.com/frederico-kluser/som-webcore/commit/c52ce85))
- o Laya roda no navegador, com paridade (C-04) (#58) ([65751c5](https://github.com/frederico-kluser/som-webcore/commit/65751c5))
- **demo:** demo pública no GitHub Pages (P-13) (#48) ([3a91a03](https://github.com/frederico-kluser/som-webcore/commit/3a91a03))
- **bench:** baseline ONNX Runtime Web fixado (P-12) (#47) ([310195c](https://github.com/frederico-kluser/som-webcore/commit/310195c))
- **bench:** harness de benchmark e esquema de relatório (P-11) (#46) ([7a71464](https://github.com/frederico-kluser/som-webcore/commit/7a71464))
- **core:** DecisionModel sobre o motor, num worker (K-05) (#45) ([3b52817](https://github.com/frederico-kluser/som-webcore/commit/3b52817))
- **engine:** motor de decisão WebGPU, carga e memória (K-02..K-04) (#44) ([a6aca14](https://github.com/frederico-kluser/som-webcore/commit/a6aca14))
- **tools:** oráculo PyTorch e corpus dourado (P-04) (#50) ([84f65d9](https://github.com/frederico-kluser/som-webcore/commit/84f65d9))
- **core:** contrato de decisão v0 (RFC-0001) sobre um backend (#41) ([9ac0c40](https://github.com/frederico-kluser/som-webcore/commit/9ac0c40))
- **models:** fixar o TS-Ettin-17M no catálogo com download verificado (#37) ([7dd67b4](https://github.com/frederico-kluser/som-webcore/commit/7dd67b4))
- **lab:** laboratório de aparelho real com QR code (#21) ([286675a](https://github.com/frederico-kluser/som-webcore/commit/286675a))
- **spike:** Safari do iOS no simulador e execução pelo Mac mini (#14) ([b2d99f3](https://github.com/frederico-kluser/som-webcore/commit/b2d99f3))
- **spike:** página de teste do marco T e referência (#11) ([390d765](https://github.com/frederico-kluser/som-webcore/commit/390d765))
- **spike:** fixa a superfície da Decisions API e prepara o emulador (#9) ([f6b293a](https://github.com/frederico-kluser/som-webcore/commit/f6b293a))
- fundação open-source, memória CoALA e README whitepaper (#1) ([68603e4](https://github.com/frederico-kluser/som-webcore/commit/68603e4))

### Bug Fixes
- **lab:** reabrir o Safari quando o Wasm fica sem memória (#24) ([8fea8db](https://github.com/frederico-kluser/som-webcore/commit/8fea8db))
- **lab:** aba nova a cada 3 sessões do ONNX Runtime (#23) ([238dcf9](https://github.com/frederico-kluser/som-webcore/commit/238dcf9))
- **lab:** cada etapa numa navegação da aba, não num iframe (#22) ([3aa70f4](https://github.com/frederico-kluser/som-webcore/commit/3aa70f4))
- **docs:** alinhar parâmetros da matriz de modelos (#4) ([3e327d0](https://github.com/frederico-kluser/som-webcore/commit/3e327d0))
- **docs:** reconciliar arquitetura, unidades e fatos do d1-omni (#2) ([08ac856](https://github.com/frederico-kluser/som-webcore/commit/08ac856))

### Documentation
- **roadmap:** C-02 cancelada; C-03 só com o Laya (#63) ([2949b14](https://github.com/frederico-kluser/som-webcore/commit/2949b14))
- **reports:** o Laya sob o perfil do iPhone e no emulador (C-04) (#62) ([f7a83ef](https://github.com/frederico-kluser/som-webcore/commit/f7a83ef))
- só modelos System One; por enquanto, só o Laya (#60) ([8ccce00](https://github.com/frederico-kluser/som-webcore/commit/8ccce00))
- um download serve todos os sites (ADR 0012, A-11) (#57) ([16d4b01](https://github.com/frederico-kluser/som-webcore/commit/16d4b01))
- a latência não é teto, nem acima de 1 s (#56) ([590622a](https://github.com/frederico-kluser/som-webcore/commit/590622a))
- **standards:** alinhamento com a Decisions API (S-02) (#54) ([0109fc1](https://github.com/frederico-kluser/som-webcore/commit/0109fc1))
- **adr:** DA-01, sem WebGPU a biblioteca responde unavailable (#53) ([a11b46c](https://github.com/frederico-kluser/som-webcore/commit/a11b46c))
- regra máxima, rodar o Laya e o LFM3 no navegador (#51) ([4b482eb](https://github.com/frederico-kluser/som-webcore/commit/4b482eb))
- **reports:** relatório da PoC e portão G1 (P-14, G1) (#49) ([ca8e19a](https://github.com/frederico-kluser/som-webcore/commit/ca8e19a))
- **research:** escada de modelos conferida na fonte em 2026-11-25 (#40) ([a0cfc2f](https://github.com/frederico-kluser/som-webcore/commit/a0cfc2f))
- **fork:** base do fork do motor leve e auditoria de memória (K-01) (#36) ([ff05ce6](https://github.com/frederico-kluser/som-webcore/commit/ff05ce6))
- **roadmap:** C-01 feita sem a confirmação do JetsamEvent (#35) ([f0b1eed](https://github.com/frederico-kluser/som-webcore/commit/f0b1eed))
- **research:** limite da aba e análise forense do iPhone (#33) ([d6f60f2](https://github.com/frederico-kluser/som-webcore/commit/d6f60f2))
- **roadmap:** modelos maiores sem travas de memória (#31) ([18a6ddd](https://github.com/frederico-kluser/som-webcore/commit/18a6ddd))
- **readme:** marco T concluído e o próximo passo (#30) ([7a6bc3d](https://github.com/frederico-kluser/som-webcore/commit/7a6bc3d))
- **lab:** o iPhone ainda precisa de um QR para o token fixo (#28) ([8a5b877](https://github.com/frederico-kluser/som-webcore/commit/8a5b877))
- **relatorios:** relatório da execução pelo Mac mini (#20) ([9f88680](https://github.com/frederico-kluser/som-webcore/commit/9f88680))
- **adr:** DP-01 — fork do motor leve existente (#19) ([cf08239](https://github.com/frederico-kluser/som-webcore/commit/cf08239))
- **roadmap:** fechar o marco T — janela e portão GT (#18) ([0567f40](https://github.com/frederico-kluser/som-webcore/commit/0567f40))
- **spike:** plano do Mac mini para o Safari do iPhone (#13) ([7bff87a](https://github.com/frederico-kluser/som-webcore/commit/7bff87a))
- **reports:** relatório final da execução autônoma (#12) ([b6d6f3f](https://github.com/frederico-kluser/som-webcore/commit/b6d6f3f))
- **roadmap:** ambiente verificado e ajustes pelos achados (#8) ([43b9777](https://github.com/frederico-kluser/som-webcore/commit/43b9777))
- **roadmap:** API igual à do Chrome, bifurcações e prompts (#7) ([72239e3](https://github.com/frederico-kluser/som-webcore/commit/72239e3))
- **roadmap:** teste em celular antes de escolher o motor (#6) ([42a708a](https://github.com/frederico-kluser/som-webcore/commit/42a708a))
- **roadmap:** roadmap em DAG, auditoria da pesquisa e metodologia (#5) ([c19e00f](https://github.com/frederico-kluser/som-webcore/commit/c19e00f))

### Tests
- **core:** ciclo de vida no worker e 10.000 decisões (A-01) (#52) ([38ccfce](https://github.com/frederico-kluser/som-webcore/commit/38ccfce))
- **emulador:** WebGPU no emulador Android e ambiente de teste no Acer (#42) ([0cf3e44](https://github.com/frederico-kluser/som-webcore/commit/0cf3e44))
- **lab:** orçamento de memória por aparelho (C-01) (#34) ([7bd6fd6](https://github.com/frederico-kluser/som-webcore/commit/7bd6fd6))
- **lab:** três rodadas no iPhone real (#27) ([9b62bcf](https://github.com/frederico-kluser/som-webcore/commit/9b62bcf))
- **spike:** T-03 na API nativa e as bifurcações DT-01 e DT-02 (#17) ([0ecb4ec](https://github.com/frederico-kluser/som-webcore/commit/0ecb4ec))
- **spike:** T-01 no Chrome de desktop do Mac e WebGPU na T-09 (#16) ([255e4bf](https://github.com/frederico-kluser/som-webcore/commit/255e4bf))
- **spike:** T-08 no emulador Android do Mac mini (#15) ([71e67b7](https://github.com/frederico-kluser/som-webcore/commit/71e67b7))

### Build & CI
- **workspace:** add npm workspace, code CI and WebGPU parity (#38) ([fd15709](https://github.com/frederico-kluser/som-webcore/commit/fd15709))
- **governanca:** ruleset de nomes sem parâmetro padrão (#32) ([d81c0d5](https://github.com/frederico-kluser/som-webcore/commit/d81c0d5))

### Chores
- **coala:** memória indexa ADRs, relatórios e a bancada (#29) ([e7747b8](https://github.com/frederico-kluser/som-webcore/commit/e7747b8))
- **repo:** finais de linha LF em todo o repositório (#26) ([bdf6bf2](https://github.com/frederico-kluser/som-webcore/commit/bdf6bf2))
- **repo:** higiene de linguagens e release desativado (#3) ([78e313e](https://github.com/frederico-kluser/som-webcore/commit/78e313e))
