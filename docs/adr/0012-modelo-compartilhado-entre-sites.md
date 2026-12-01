# ADR 0012 — Um download serve todos os sites: o modelo no armazenamento compartilhado do navegador

- **Data:** 2026-12-01
- **Estado:** aceita — pedido do dono, 2026-12-01
- **Decidido pelo dono.** Nas palavras dele: “se possível, o modelo deve ser salvo no armazenamento compartilhado do navegador, para que outros sites primeiro chamem desse armazenamento e só depois baixem, se não for o caso; assim criamos um padrão em que o primeiro que baixar serve todos os outros sites — anote também isso nas documentações”.

## Contexto

O Laya em inglês são 842 MB de pesos em F16, e o multilíngue, 644 MB ([ADR 0011](0011-regra-maxima-laya-e-lfm3.md)). Baixar isso uma vez **por site** torna a ideia impraticável: cada site que usa a biblioteca pagaria o download inteiro de novo, no mesmo navegador.

Hoje o navegador não deixa um site ler o que outro guardou **[REPORTADO]**:

- o **cache HTTP** é particionado pelo site de topo — o mesmo arquivo, na mesma URL, baixado pelo site A, é baixado de novo pelo site B;
- o **armazenamento** (Cache Storage, IndexedDB, OPFS) é da origem, e num iframe de terceiros é ainda particionado pelo site de topo — um iframe de um domínio comum não resolve;
- essas partições existem para impedir rastreamento entre sites, e nenhum truque de página deve contorná-las.

O caminho que respeita essas proteções é a **Cross-Origin Storage (COS)**, uma API proposta para exatamente este caso: arquivos grandes, como modelos de IA, endereçados pelo hash e compartilhados entre origens. Estado em 2026-12-01 **[REPORTADO: explainer em github.com/WICG/cross-origin-storage; Blink, “Intent to Prototype: Cross-Origin Storage”, 2026-08-18; blog do Hugging Face, 2026-06-23; README da extensão]**:

- `navigator.crossOriginStorage.getFileHandle({ algorithm: 'SHA-256', value: '<64 hex>' }, { create, origins })` devolve um `FileSystemFileHandle`: `getFile()` lê; `createWritable()` grava. O navegador confere o hash ao fechar a gravação e recusa bytes que não batem (`DataError`).
- O alcance é o mesmo site por padrão, uma lista de origens ou `'*'` (todos), com proteções contra rastreamento: lista pública de hashes (k-anonimato), ativação do usuário, respostas falsas de “não encontrado” e um limite de consultas por site de topo. Uma recusa e uma ausência parecem iguais (`NotFoundError`).
- **Nenhum navegador a lança ainda.** O Chromium está na fase de protótipo; há uma extensão que a implementa como polyfill (Chrome, Firefox e Safari), guardando os arquivos em Cache Storage; Transformers.js (`env.experimental_useCrossOriginStorage`), WebLLM e wllama já a usam como opção e caem para o Cache API sem ela.

O `DecisionModel` nativo do Chrome já tem esse comportamento por construção: o modelo é um componente do navegador, baixado uma vez e usado por todos os sites.

## Decisão

1. **A ordem de busca dos arquivos de um modelo** passa a ser: (1) o armazenamento compartilhado entre sites, quando o navegador o oferecer — hoje, a Cross-Origin Storage, detectada pela presença de `navigator.crossOriginStorage` —, pela SHA-256 que o catálogo fixa; (2) o armazenamento da própria origem (Cache Storage hoje; OPFS com a `A-02`); (3) a rede.
2. **Depois de um download conferido** (o manifesto bloco a bloco e a SHA-256 do arquivo inteiro), a biblioteca grava o arquivo no armazenamento compartilhado, visível a todas as origens: **o primeiro site que baixa serve os outros**.
3. **Os pesos lidos do armazenamento compartilhado são conferidos como os da rede**: bloco a bloco, pelo manifesto, antes de chegar à GPU. Nada muda na cadeia de integridade.
4. **Nunca bloquear nem vazar:** sem a API, com recusa ou com “não encontrado”, a biblioteca segue o caminho de sempre, sem erro e sem espera longa; ela não cria nenhum identificador novo entre sites e respeita as proteções da API.
5. **Interoperabilidade:** os hashes do catálogo são os que o Hugging Face publica para os mesmos arquivos (a SHA-256 do LFS, que o Transformers.js usa como chave na COS). Um Laya guardado por outra biblioteca serve a nossa, e o nosso serve a ela.
6. **Onde houver o `DecisionModel` nativo**, a página o usa, e o modelo do navegador já é compartilhado.

## Consequências

- Entra no roadmap a atividade **`A-11` — Armazenamento compartilhado entre sites**, depois da `A-02`, testada com o polyfill no Chrome Canary desta máquina: o segundo site, noutra origem, carrega o modelo sem nenhum byte de rede para os pesos. Ela não bloqueia o portão `G2`, porque depende de navegadores que ainda não lançaram a API.
- A documentação da biblioteca (`packages/core/README.md`) passa a descrever a ordem de busca e o que depende do navegador.
- Apoiar a padronização da COS (comentários no explainer, casos de uso com modelos de decisão) é contribuição externa: fica com o dono (`S-04`).
- Se a COS mudar de forma ou de nome, ou se outra API ocupar o lugar dela, a decisão vale para a nova: o que o dono pediu é o comportamento — o primeiro site baixa, os outros reutilizam —, não uma API em particular.

## Implementação (2026-12-01)

A `A-11` foi feita sobre o armazenamento que a biblioteca já tem (Cache Storage em partes), sem esperar a `A-02`. Com o *polyfill* no Chrome Canary, o segundo site, noutra origem, carregou o Laya sem bytes de rede para os pesos e com paridade ([relatório](../reports/armazenamento-compartilhado.md)). Duas escolhas da implementação:

- só os pesos são procurados, porque as consultas entre sites têm orçamento;
- a oferta acontece depois de o modelo carregar. Os blocos já passaram pela conferência do motor, e a SHA-256 do arquivo inteiro é o navegador que confere, ao fechar a escrita.

Entre sites de domínios diferentes, a proposta só deixa ver uma entrada se o hash estiver na Lista Pública de Hashes. Pôr o do Laya lá é contribuição externa, e fica com o dono.
