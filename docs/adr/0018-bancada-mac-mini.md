# ADR 0018 — O Mac mini como bancada de Safari

- **Data:** 2026-12-02
- **Estado:** aceita — 2026-12-02
- **Decidido pelo dono** no Plannotator de 2026-12-02 (resposta à pergunta «Safari no macOS»: usar a skill `macmini` e correr lá).

## Contexto

A [ADR 0007](0007-ambiente-de-teste-no-acer.md) fixou o Acer como ambiente de teste e dizia que o Mac mini não era usado. Isso deixava a `A-05` sem o Safari do macOS e o WebKit sem medição. Em 2026-12-02 o dono autorizou usar o Mac mini como bancada de Safari.

## Decisão

O **Mac mini M1** (`minim1`, macOS 27.2, Safari 27.2, `/Volumes/Ext2TB`) passa a ser a bancada do **Safari e WebKit no macOS**, com as regras da skill `macmini`:

- o código continua a ser desenvolvido no Acer e testado no Mac mini, com `git pull` no clone do HD externo;
- tudo o que é do projeto fica no HD externo; o disco interno mantém ≥ 50 GiB livres;
- o Safari é medido no **macOS real**, não no simulador de iOS (que não tem WebGPU);
- a execução da matriz usa o modo de bancada `lab=no-gesture` enquanto a permissão «Allow Remote Automation» do Safari não estiver autorizada; o caminho de produção não muda.

## Consequências

- A `A-05` fecha o Safari do macOS com paridade e tempos ([matriz de compatibilidade](../reports/compat-matrix.md)); o Safari do iOS continua só com a evidência funcional do iPhone do dono.
- A `R-09` passa a ter seis navegadores.
- Não é preciso device farm pago para o Safari do macOS neste ciclo.
- A regra «o Mac mini não se usa» da ADR 0007 fica substituída por esta, para o Safari; o resto da ADR 0007 continua em vigor.
