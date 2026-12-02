# ADR 0016 — Manter a F16: nenhuma variante quantizada cabe no orçamento da `R-02`

- **Data:** 2026-12-01
- **Estado:** aceita. É a decisão técnica da análise `R-02` ([relatório](../reports/laya-quantizado.md)); a implementação de uma futura variante continua na atividade `A-07` do [roadmap](../../ROADMAP.md).
- **Relaciona:** [ADR 0015](0015-sem-modelos-pequenos.md) (sem modelos pequenos: o caminho para ficar menor é quantizar o próprio Laya), [ADR 0011](0011-regra-maxima-laya-e-lfm3.md) (a correção não se afrouxa) e a [metodologia, seção 6](../METHODOLOGY.md#paridade) (o orçamento de variante).

## Contexto

Sem modelo pequeno no catálogo ([ADR 0015](0015-sem-modelos-pequenos.md)), o tamanho do download passou a ser o do próprio Laya: **644 MB** no F16 publicado. A atividade `R-02` devia medir as versões quantizadas candidatas e escolher, com números, a que o aparelho baixa e roda. O orçamento é o da [metodologia](../METHODOLOGY.md#paridade): **`Δp` máximo ≤ 0,03 e top-1 ≥ 99% com margem da referência ≥ 0,01**, contra o oráculo F16, nas 338 requisições do corpus dourado; mais acurácia e ECE no conjunto da `C-09`, download, GPU e p50/p95 onde houver medição.

As sete candidatas medidas (a metodologia e cada número estão no [relatório](../reports/laya-quantizado.md)):

| Candidata | `Δp` máximo | Top-1 (margem ≥ 0,01) | Download | Cabe? |
|---|---|---|---|---|
| `a` F16 publicado | 2,34e-05 (piso de medição; 0,0 a 1 thread) | 100,0% | 644 MB | base |
| `b` q8 simétrico do conversor | 0,0818 | 98,8% | 356 MB | não |
| `d` 8 bits calibrado (GPTQ) | 0,0690 | 99,7% | 356 MB | não |
| `e` mista (tabela e atenção F16) | 0,0633 | 99,7% | 589 MB | não |
| `f8` tabela de embeddings em 8 bits | 0,0492 | 99,7% | 460 MB | não |
| `f4` tabela de embeddings em 4 bits | 0,4552 | 95,4% | 361 MB | não |
| `ep` matrizes em GPTQ, tabela F16 (extra) | 0,0783 | 99,7% | 541 MB | não |

A candidata (c) da ficha, o `laya-ml-wint8` do Chrome, **não pôde ser medida**: o artefato não é publicado como arquivo com SHA-256 (o Chrome o entrega pelo *broker* de modelos), o backend ainda falhava ao criar no Beta 159 até o CL 8797626 **[REPORTADO]** ([relatório 3 da pesquisa](../../research/03-modelos-maiores-sem-travas-de-memoria.md), fonte de segunda mão), e o pacote público do LiteRT (`litert-community/laya-LiteRT`) só publica fp32 e pesos float16, não int8 **[REPORTADO]**, verificado em 2026-12-01. O [relatório](../reports/laya-quantizado.md) registra isso com fontes e o motivo.

Todos os números da tabela são **[MEDIDO]** nesta máquina em 2026-12-01, em simulação PyTorch CPU; os tamanhos de (d), (e), (f8), (f4) e (ep) são a soma exata dos tensores do formato (os artefatos não foram gerados) e o pico de GPU é o plano do motor [HIPÓTESE], como o relatório detalha.

## Decisão

1. **O produto continua baixando e rodando o F16 publicado.** Nenhuma variante quantizada entra no catálogo agora: todas passam do `Δp` máximo de 0,03, e duas também ficam abaixo de 99% no top-1. A mais próxima (`f8`) passa 1,6× o máximo permitido.
2. **O orçamento não muda por causa desta análise.** Afrouxar o critério (ou trocá-lo por outro) é decisão do dono, numa ADR com a evidência; não é decisão de quem mediu, e o resultado não autoriza reinterpretar o portão.
3. **A quantização não está encerrada; está sem candidata que passe.** A `A-07` continua sendo o caminho para uma variante, com o portão desta ADR. A análise deixa escrito onde o erro mora e o que medir a seguir:
   - **a tabela de embeddings é o maior grupo** — sozinha em 8 bits (`f8`) ela responde por `Δp` máximo 0,0492, e o GPTQ não a quantiza (é consulta por linha, sem soma de produtos); calibrá-la é a próxima tentativa;
   - **o GPTQ melhora a cauda, mas não o suficiente:** contra (b), leva o máximo de 0,0818 a 0,0690 e o top-1 de 98,8% a 99,7%, e ainda fica 2,3× acima do orçamento;
   - **precisão mista precisa de formato:** (e) e (f4) não são carregáveis hoje (o motor exige o mesmo dtype em todas as matrizes do encoder e não tem I4); se a melhor divisão for mista, a `A-07` tem de estender o formato e medi-la no motor;
   - **medir de novo no motor:** a `A-07`, com o artefato de verdade, mede `Δp`/top-1 contra o mesmo oráculo e o p50/p95 na RTX 4070, na Intel UHD, no emulador Android e sob o perfil do iPhone, como a `C-04` fez para o F16. Estimativa não substitui medida.
4. **Onde o artefato escolhido é hospedado.** O artefato escolhido é o F16 já publicado, e fica **onde está**: o arquivo `multilingual/model.safetensors` do repositório `convaiinnovations/laya` no Hugging Face, na revisão fixada `44240c3b14f06c5559c20adeb61eb6aa89fa2007` (Apache-2.0), servido com CORS e `Range` de lá, com o manifesto de blocos do projeto em `models/manifests/laya-multilingual/<revisão>/original.manifest.json` e o catálogo apontando para esse arquivo. **Nada de conta é criado ou alterado.**
   - Se a `A-07` entregar uma variante que passe no orçamento, **a hospedagem dela é decisão do dono**: o projeto não cria conta, organização nem repositório de modelos em nome dele. Tecnicamente, o caminho é o mesmo que o catálogo já usa: um repositório do Hugging Face (do dono) com o artefato e o manifesto, SHA-256 fixado em `models/catalog.json` e no manifesto de blocos, download servido com CORS e `Range`. O GitHub Pages não hospeda 644 MB nem 356 MB (`scripts/runtime-catalog.mjs`); pesos nunca entram no git.
5. **O motor mantém o suporte a 8 bits, testado.** O conversor (`tools/convert/convert.py --variant q8`) e o caminho int8 do motor continuam como estão, cobertos pelos testes; o teste `SOM_LAYA_VARIANT=q8` do motor com o artefato real continua reprovando o orçamento de 8 bits, como a `C-04` documentou — é o retrato correto do estado, não um bug.

## Consequências

- **A primeira decisão continua a mais pesada:** todo aparelho baixa 644 MB. O progresso do download (`R-03`, `R-04`) e o armazenamento compartilhado entre sites ([ADR 0012](0012-modelo-compartilhado-entre-sites.md)) ganham peso, como a [ADR 0015](0015-sem-modelos-pequenos.md) já dizia.
- **O download pode cair sem tocar no orçamento só onde a qualidade permitir.** (f8) cai para 460 MB sem mudar a memória de GPU (a tabela já fica fora dela, `C-03`), mas seu máximo é 0,0492 > 0,03: não é uma opção hoje. O mesmo vale para a tabela em 4 bits, que além disso precisaria de I4 no formato.
- **A GPU tem gordura em 147 MB**, não no download: (b), (d) e (ep) reduzem os pesos residentes de 250 MB para 147 MB. Se o portão fosse só de memória, eles passariam; o portão é de correção, e é por isso que não passam.
- **A decisão se revê com dados**, por uma ADR nova: quando uma candidata medir `Δp` máximo ≤ 0,03 e top-1 ≥ 99% (margem da referência ≥ 0,01) no corpus inteiro, ou quando o dono decidir mudar o orçamento com a evidência na mão.

## Alternativas rejeitadas

| Alternativa | Por que não |
|---|---|
| (b) o q8 atual do conversor | máximo 0,0818 (2,7× o orçamento) e top-1 98,8%; é o que a `C-04` já tinha medido como fora |
| (d) GPTQ nas matrizes com a tabela em q8 | máximo 0,0690; o erro da tabela domina e o GPTQ não a toca |
| (e) precisão mista com tabela e atenção em F16 | máximo 0,0633; só 5 requisições acima de 0,03, mas o pior caso é o critério; e o formato do motor não aceita a mistura |
| (f8) tabela em 8 bits e o resto F16 | a mais próxima: máximo 0,0492 e p99 0,0304; ainda 1,6× o orçamento |
| (f4) tabela em 4 bits e o resto F16 | máximo 0,4552 e top-1 95,4%; catástrofe; e I4 não existe no formato |
| (ep) matrizes GPTQ e tabela F16 | máximo 0,0783; reduz a GPU a 147 MB, não a correção |
| (c) o `laya-ml-wint8` do Chrome | não é um artefato público com SHA-256; não medido, com fontes e motivo no relatório |
| Mudar o orçamento para caber | é decisão do dono, não de quem mede; a correção não se afrouxa sozinha ([ADR 0011](0011-regra-maxima-laya-e-lfm3.md)) |

## Referências

- [Relatório `R-02`](../reports/laya-quantizado.md) e resultado bruto em [`bench/results/2026-12-01-laya-r02-quantizacao.json`](../../bench/results/2026-12-01-laya-r02-quantizacao.json).
- [Relatório do Laya no navegador (`C-04`)](../reports/laya-no-navegador.md): o 8 bits medido e fora do orçamento (seção 7) e a sensibilidade por grupo de tensores.
- [Metodologia: paridade e orçamento de variante](../METHODOLOGY.md#paridade) e [rótulos de evidência](../METHODOLOGY.md#rotulos).
- [Especificação do formato de pesos v1](../spec/weights-format.md) e [`tools/convert/convert.py`](../../tools/convert/convert.py).
- [README do backend de decisão do Chromium, revisão `a9cb86f`](https://chromium.googlesource.com/chromium/src/+/a9cb86f53b33e9e8e017f71230af03a963ba483f/services/on_device_model/decision/README.md) e [modelo `litert-community/laya-LiteRT`](https://huggingface.co/litert-community/laya-LiteRT), consultados em 2026-12-01: o formato int8 do Chrome e o pacote público sem int8.
