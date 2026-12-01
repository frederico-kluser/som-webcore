# Um download serve todos os sites (`A-11`)

Atividade `A-11` do [roadmap](../../ROADMAP.md), pedida pelo dono ([ADR 0012](../adr/0012-modelo-compartilhado-entre-sites.md)): o primeiro site que baixa um modelo serve os outros. **Funciona com a Cross-Origin Storage**: no Chrome Canary com a extensão que a implementa, um segundo site carregou os 842 MB do Laya sem um byte de rede para os pesos, com paridade com o oráculo. Sem a API, nada muda. Medido em 2026-12-01 nesta máquina ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Rótulos como na [metodologia](../METHODOLOGY.md#rotulos).

## 1. A API, em 2026-12-01

A Cross-Origin Storage é uma proposta do WICG **[REPORTADO: [explainer](https://github.com/WICG/cross-origin-storage) e o seu `cross-origin-storage.d.ts`, lidos em 2026-12-01]**:

- `navigator.crossOriginStorage.getFileHandle({ algorithm: 'SHA-256', value }, { create, origins })` devolve um `FileSystemFileHandle`. Existe na página e em workers dedicados, só em contexto seguro, e não em service workers.
- Gravar: `getFileHandle(hash, { create: true, origins: '*' })`, `createWritable()`, os bytes e `close()`. No `close()`, o navegador calcula o hash do que foi escrito e só guarda se bater; senão, `DataError`.
- Privacidade: uma recusa parece uma falta (`NotFoundError`). Uma entrada fora da Lista Pública de Hashes (PHL) só é visível para o site que a gravou e para as origens do mesmo site. Uma gravação `'*'` só fica visível para outros sites depois de uma interação do usuário com o site que gravou. Há um orçamento de consultas entre sites, de 8 a 16 por semana por site de topo.
- Nenhum navegador a implementa nativamente. Há uma extensão (*polyfill*) para Chrome, Firefox e Safari ([web-ai-community/cross-origin-storage-extension](https://github.com/web-ai-community/cross-origin-storage-extension), versão 0.1.45 lida e usada aqui).

## 2. O que a biblioteca faz

Em [`packages/core/src/store.js`](../../packages/core/src/store.js):

1. **Antes de baixar**, e só se os pesos ainda não estão no armazenamento deste site, procura-os por SHA-256. Só os pesos, porque os outros arquivos são pequenos e as consultas têm orçamento. Achou: as partes do armazenamento deste site vêm do arquivo compartilhado, não da rede. Uma falta, uma recusa, nenhuma resposta em 3 s ou um arquivo de outro tamanho levam à rede, como sempre.
2. **Depois de baixar pela rede e carregar o modelo**, oferece os pesos com `{ create: true, origins: '*' }`, em segundo plano: a decisão não espera. O navegador confere o hash ao fechar a escrita. Uma recusa não é erro.
3. **A conferência não muda:** os pesos que vêm do armazenamento compartilhado passam, como os da rede, pela conferência bloco a bloco contra o manifesto antes da GPU (`packages/engine`, K-03).
4. **Privacidade:** a biblioteca só consulta e oferece o hash público dos pesos de um modelo do catálogo. Nenhum identificador novo passa entre sites.

Os contadores (`hits`, `misses`, `written`, `writeErrors`) aparecem nos diagnósticos do motor, `store.shared`. Quatro testes unitários cobrem os casos com um armazenamento compartilhado em memória: acerto sem rede, falta, recusa, demora, tamanho errado, oferta única depois do download, nenhuma consulta quando os pesos já estão aqui e nada sem a API.

## 3. A prova no navegador

**Montagem** **[MEDIDO]**:

- Chrome Canary 160 nesta máquina (Intel UHD), com a extensão. Desde o Chrome 137 o Chrome de marca ignora `--load-extension`, então o executor da bancada a carrega pelo protocolo de depuração: `Extensions.loadUnpacked` pelo *pipe*, com `--enable-unsafe-extension-debugging` (opção `--extension` de [`run-desktop.mjs`](../../bench/spike-mobile/run-desktop.mjs)).
- A extensão só alcança workers com a opção `workerPatchEnabled` ligada, e o motor roda num worker. O executor a liga na página de opções da extensão (`--extension-storage`).
- Dois sites em origens diferentes: o servidor da bancada nas portas 8392 e 8393, o mesmo perfil do navegador, o harness com `preference=capability` (o Laya em inglês).

| | Site A (`localhost:8392`) | Site B (`localhost:8393`) |
|---|---|---|
| armazenamento compartilhado | 1 consulta, falta; depois, os pesos oferecidos e gravados (`written: 1`) | 1 consulta, achou (`hits: 1`) |
| bytes de pesos pela rede | 842.624.509 (o `model.safetensors`) | **15.299**: só o `rl_agent_config.json` e o manifesto; nenhum pedido do `model.safetensors` |
| primeira decisão | 12,9 s | 9,6 s (842 MB copiados do armazenamento compartilhado) |
| paridade com o oráculo | — | 156 perguntas, Δp ≤ 1,47e-5, top-1 156/156 |
| resultado | [`…-cos-site-a-canary-intel-uhd`](../../bench/results/2026-12-01-cos-site-a-canary-intel-uhd.json) | [`…-cos-site-b-canary-intel-uhd`](../../bench/results/2026-12-01-cos-site-b-canary-intel-uhd.json) |

Sem a extensão, o mesmo harness rodou o dia todo com os contadores em zero: sem consulta, sem espera e sem erro.

## 4. O que depende dos navegadores

- **Entre sites de verdade, a PHL decide.** As duas portas são origens diferentes do mesmo site (`localhost`), e a proposta deixa uma entrada fora da Lista Pública de Hashes visível só no mesmo site. Para um site em outro domínio achar os pesos do Laya, o hash deles precisa estar na PHL, uma lista mantida pela comunidade da proposta. Pedir isso é falar fora do repositório, e fica com o dono.
- **A primeira oferta `'*'` espera uma interação do usuário** com o site que gravou. Na biblioteca isso já acontece, porque o download exige um gesto.
- **Disco:** cada site guarda a sua cópia no próprio armazenamento, além da compartilhada. Com o orçamento de consultas, ler do armazenamento compartilhado a cada visita não é viável; o ganho é a rede, não o disco.
- **Sem implementação nativa** em navegador nenhum: hoje, só quem instala a extensão ganha o download único. Quando a API chegar, nada muda na biblioteca.
