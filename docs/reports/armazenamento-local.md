# O armazenamento local de modelos (`A-02`)

Atividade `A-02` do [roadmap](../../ROADMAP.md): o armazenamento de produção dos modelos no navegador. **O OPFS passa a ser o armazenamento principal.** Os arquivos ficam nomeados pela SHA-256, os pesos são conferidos bloco a bloco já no download, um download interrompido retoma, e a quota é checada antes. Testado no Chrome Canary, no Chromium do emulador Android e no Firefox. Medido em 2026-12-01 nesta máquina ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Rótulos como na [metodologia](../METHODOLOGY.md#rotulos).

## 1. Como funciona

[`packages/core/src/opfs-store.js`](../../packages/core/src/opfs-store.js), com o mesmo contrato do armazenamento em Cache Storage de antes ([`store.js`](../../packages/core/src/store.js)): `has`, `download`, `bytes`, `stream`, `share` e `forget`.

- **Nomes pela SHA-256** do catálogo, na pasta `som-models-v1` do OPFS: uma revisão nova de um modelo é um nome novo. Um arquivo grande fica em partes de 128 MiB (`<sha256>.<i>`).
- **Cada parte é escrita inteira ou não fica.** O `FileSystemWritableFileStream` só grava no `close()` e é abortado em qualquer erro. Um download interrompido guarda as partes que terminou e retoma na primeira que falta, com uma faixa de bytes (`Range`).
- **Os pesos são conferidos já no download**, bloco a bloco contra o manifesto: os mesmos blocos de 4 MiB que o motor confere de novo antes da GPU (K-03). Um bloco errado para o download com `IntegrityError`, e nada da parte dele fica. Os arquivos pequenos são conferidos pela SHA-256 inteira.
- **A quota é checada antes** (`navigator.storage.estimate()`). Um modelo que não cabe falha logo, com um `QuotaExceededError`, e não na metade do download. O primeiro download pede armazenamento persistente (`navigator.storage.persist()`).
- **Um modelo só está aqui se todas as suas partes estão**, cada uma com o seu tamanho. Se o navegador apagar o armazenamento (o Safari faz isso depois de 7 dias sem interação **[REPORTADO]**), o modelo volta a constar como “a baixar”, e o próximo `create()` baixa de novo, sem erro.
- **Sem OPFS, ou com o OPFS recusado** (o Firefox em navegação privada, por exemplo), tudo vai para o Cache Storage de antes, sem travar. Os modelos que uma versão anterior guardou no Cache Storage continuam a ser lidos de lá, sem um novo download.
- **O arquivo nunca fica inteiro na memória do JS:** passa um bloco de 4 MiB por vez.
- **O armazenamento compartilhado entre sites** (`A-11`) funciona como antes. Os pesos que vêm de lá também passam pela conferência bloco a bloco.

Os contadores (`opfs`, `ranges`, `blocksVerified`, `shared`) aparecem nos diagnósticos do motor, em `store`.

## 2. Testes

Oito testes unitários, com um OPFS em memória ([`opfs-store.test.js`](../../packages/core/test/opfs-store.test.js)), cobrem cada item do aceite:
- o download em partes, com cada bloco conferido, e a segunda visita sem uma requisição;
- a retomada na parte certa, depois de uma faixa quebrada;
- um bloco corrompido pego no download, e um arquivo guardado que estragou pego na leitura;
- o `QuotaExceededError` antes de qualquer requisição;
- o armazenamento apagado e baixado de novo;
- o OPFS ausente ou recusado;
- o Cache Storage de antes lido sem download;
- os pesos compartilhados conferidos e um compartilhado estragado recusado.

**No navegador**, com o Laya em inglês (842 MB, 7 partes, 201 blocos) **[MEDIDO]**:

| Onde | O que | Resultado | Arquivo |
|---|---|---|---|
| Chrome Canary 160, Intel UHD | primeira visita | OPFS, 7 faixas, 201 blocos conferidos no download, 842 MB pela rede | [`…-a02-opfs-canary-intel-visita1`](../../bench/results/2026-12-01-a02-opfs-canary-intel-visita1.json) |
| Chrome Canary 160, Intel UHD | segunda visita | `availability()` já `"available"`, **0 bytes de pesos pela rede**, primeira decisão em 4,8 s | [`…-visita2`](../../bench/results/2026-12-01-a02-opfs-canary-intel-visita2.json) |
| Chrome Canary 160, Intel UHD | o navegador morto 4 s depois do início do download, e uma nova visita | 5 partes guardadas; a nova visita baixou só as 2 que faltavam (2 faixas, 41 blocos, **171,5 MB em vez de 842,6**); paridade 156/156, Δp ≤ 1,47e-5 | [`…-interrompido-2`](../../bench/results/2026-12-01-a02-opfs-canary-interrompido-2.json) |
| Chromium 160, emulador Android | primeira visita | OPFS, 7 faixas, 201 blocos, paridade 156/156 | [`…-a02-opfs-emulador-chromium160-visita1`](../../bench/results/2026-12-01-a02-opfs-emulador-chromium160-visita1.json) |
| Chromium 160, emulador Android | segunda visita | `"available"`, 0 bytes de pesos pela rede, primeira decisão em 13,7 s, paridade 156/156 | [`…-visita2`](../../bench/results/2026-12-01-a02-opfs-emulador-chromium160-visita2.json) |
| Firefox 160 | primeira e segunda visita (TS-Ettin, 22 MB) | OPFS, 6 blocos conferidos; na segunda, `"available"` e 0 bytes de pesos | [`…-a02-opfs-firefox160-ts-visita1`](../../bench/results/2026-12-01-a02-opfs-firefox160-ts-visita1.json), [`…-visita2`](../../bench/results/2026-12-01-a02-opfs-firefox160-ts-visita2.json) |

A quota insuficiente e o apagamento pelo Safari ficam cobertos pelos testes unitários: encher o disco de um navegador de verdade, ou esperar 7 dias no Safari, não cabe numa execução.

## 3. O que não muda

- A cadeia de integridade: o motor confere os blocos de novo, contra o mesmo manifesto, antes da GPU.
- O contrato da biblioteca: a primeira visita ainda precisa de um gesto do usuário, como no Chrome, e nenhuma decisão faz rede.
- O Cache Storage de antes continua lido, e continua sendo o caminho onde não há OPFS.
