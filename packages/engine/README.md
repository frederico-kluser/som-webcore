# `@som-web/engine`

O motor de decisão do [`@som-web/core`](../core/): um encoder ModernBERT em WGSL sobre um plano estático (nenhuma alocação por decisão), a cabeça de decisão do Laya e a do TS-Ettin, e a referência em CPU. A aplicação não importa este pacote: ela usa a Decisions API do `@som-web/core`, que o carrega num *module worker*.

- **Os modelos:** o Laya multilíngue ([ADR 0014](../../docs/adr/0014-so-o-laya-multilingue.md)) e o TS-Ettin-17M, com os pesos conferidos bloco a bloco por SHA-256 antes de chegar à GPU.
- **Só os recursos padrão da WebGPU:** nenhum recurso opcional nem limite acima do padrão.
- **A origem:** o motor é deste projeto, sob Apache-2.0, e nasceu do fork do motor leve `@johnhenry`; os trechos copiados e as suas licenças estão em [`ORIGIN.md`](ORIGIN.md) e [`LICENSE-MIT-johnhenry`](LICENSE-MIT-johnhenry).

Relatórios de paridade, memória e desempenho: [`docs/reports/`](../../docs/reports/). Licença: Apache-2.0.
