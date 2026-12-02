# O Laya quantizado (`R-02`)

Atividade `R-02` do [roadmap](../../ROADMAP.md): **qual versão do Laya multilíngue o aparelho baixa e roda**. A [ADR 0015](../adr/0015-sem-modelos-pequenos.md) tirou o modelo pequeno do catálogo e deixou uma saída para o tamanho do download: quantizar o próprio Laya. Esta análise mede as candidatas contra o oráculo F16, no corpus dourado e no conjunto da `C-09`, e a decisão está na [ADR 0016](../adr/0016-manter-f16-na-r-02.md).

**Resultado em uma linha:** nenhuma candidata cabe no orçamento de variante da [metodologia](../METHODOLOGY.md#paridade) (`Δp ≤ 0,03` e top-1 ≥ 99% com margem ≥ 0,01). A que chega mais perto é a tabela de embeddings em 8 bits com o resto em F16 (`f8`: máximo 0,049), seguida da precisão mista (`e`: 0,063); o GPTQ melhora o máximo e o top-1, mas não o suficiente. **A decisão mantém a F16** e o orçamento não muda — mudá-lo é decisão do dono, não do agente.

Rótulos como na [metodologia](../METHODOLOGY.md#rotulos). Tudo aqui foi **[MEDIDO]** nesta máquina em 2026-12-01, em simulação PyTorch CPU (não é a latência do navegador), salvo o que leva outro rótulo. Dados brutos: [`bench/results/2026-12-01-laya-r02-quantizacao.json`](../../bench/results/2026-12-01-laya-r02-quantizacao.json). Ferramentas: [`tools/quant/`](../../tools/quant/).

## 1. A pergunta, o orçamento e o que conta como "cabe"

O orçamento de uma variante quantizada ([metodologia, seção 6](../METHODOLOGY.md#paridade)) é:

- **`Δp ≤ 0,03`**, onde `Δp` é a maior diferença absoluta de probabilidade por opção numa requisição, contra o oráculo F16; o número do orçamento é o **máximo** das 338 requisições do corpus;
- **top-1 ≥ 99%** nas requisições em que a margem do oráculo é ≥ 0,01 (a "margem da referência"); nos quase-empates o top-1 não é critério.

As 338 requisições são as válidas do corpus dourado (`tests/fixtures/corpus/corpus.json`: 344 no arquivo, 338 com `apiValid`), as mesmas do oráculo [`tests/fixtures/laya-multilingual/reference.json`](../../tests/fixtures/laya-multilingual/reference.json). O top-1 é contado sobre as **326** requisições com margem da referência ≥ 0,01 (12 quase-empates saem do denominador; a referência tem 12 `nearTies` no manifesto das fixtures). As 338 entram no `Δp`.

A `C-09` é o conjunto de 311 decisões em português ([`tools/eval-ptbr/`](../../tools/eval-ptbr/)); acurácia e ECE são os da própria avaliação. **Os números da `C-09` são provisórios:** o gabarito ainda não foi revisto pelo dono (0 itens `revisado`, 0 `ambiguo` no resultado), como o [relatório da `C-09`](avaliacao-ptbr.md) diz. Um empate de acurácia dentro do intervalo de confiança não é ganho.

## 2. Como cada número foi obtido

**O caminho de medição é o do oráculo.** O script [`tools/quant/simulate.py`](../../tools/quant/simulate.py) carrega o F16 publicado (revisão e SHA-256 conferidos pelo catálogo), aplica a quantização candidata nos tensores, desarredonda-os para F32 e roda o **mesmo grafo e o mesmo enquadramento** de [`tools/reference/laya.py`](../../tools/reference/laya.py): o encoder do `config.json`, a cabeça e o scorer dos pesos, a mesma sequência `[CLS] <tipo> question: … [MASK] <opção>…`, a temperatura publicada do `rl_agent_config.json` (1,0 nos três tipos) e a softmax do oráculo. É a mesma simulação que a `C-04` usou para localizar o erro por grupo de tensores ([relatório do Laya](laya-no-navegador.md), seção 7).

**Quatro provas de que o caminho está certo [MEDIDO]:**

| Prova | Resultado | Para que serve |
|---|---|---|
| Candidata (a) a **1 thread**, 338 requisições | `Δp` máximo **0,0** (bit a bit) | a simulação do F16 é o próprio oráculo; é a prova do caminho |
| Candidata (a) a **8 threads**, 338 requisições | `Δp` máximo **2,34e-05** | piso de medição da máquina (aritmética multithread); 4 ordens de grandeza abaixo do orçamento |
| Candidata (b) contra a medição do **motor** com o artefato q8 (Dawn, RTX 4070, `C-04`) | máximo **0,0818396** simulado × **0,0818332** medido; diferença por requisição ≤ **6,6e-06** | a simulação de `q8` reproduz o motor real |
| F16 simulado contra a avaliação gravada da `C-09` | acurácia **0,652733** e ECE **0,151960** idênticos aos gravados | o caminho da `C-09` é o mesmo |

As probabilidades de referência do JSON do motor são iguais, byte a byte, às da fixture (diferença 0,0): os dois arquivos de `C-04` falam do mesmo oráculo.

**Tamanho do download** = soma dos tamanhos dos tensores do artefato que o conversor gravaria (`tools/convert/convert.py`: int8 nos blocos de 32, escalas F16, vetores em F32, cabeça como publicada). Para (a) e (b) o arquivo existe e o número é o do arquivo [MEDIDO]; para as outras o artefato ainda não foi gerado, e o número é a soma exata que o formato daria [HIPÓTESE, premissa: mesmas formas e dtypes].

**Pico de GPU** = plano do motor, `packages/engine/src/residency.js` com a cabeça `laya`, sobre o cabeçalho que o artefato teria. O mesmo plano reproduz **byte a byte** o que o motor aloca: os 250.323.712 B de pesos e 393.216.000 B de tabela batem com o `models/catalog.json`, e os 355.816.192 B do q8 batem com o `weightBytesOnGpu` medido no motor. A tabela de embeddings fica **fora da GPU** nos modelos grandes ([`C-03`](laya-no-navegador.md#8-a-tabela-de-embeddings-fora-da-gpu-c-03)), então a coluna compara os **pesos residentes sem a tabela**; para o F16 a soma viva medida foi 269.533.056 B. Para (e) e (f4) o plano do motor não aceita o formato (mistura de dtypes por matriz e I4), e o número é estimativa pela soma dos tensores [HIPÓTESE].

**Latência** p50/p95 só aparece onde foi realmente medida: o motor (Dawn no Node) com o F16 e com o q8, nas 338 requisições, nesta máquina; os números vêm de [`…paridade-dawn-rtx-4070`](../../bench/results/2026-12-01-laya-multilingue-paridade-dawn-rtx-4070.json) e [`…multilingue-q8-paridade-dawn-rtx-4070`](../../bench/results/2026-12-01-laya-multilingue-q8-paridade-dawn-rtx-4070.json), recomputados por requisição. As variantes novas não têm artefato nem caminho no motor: **não medido**, e é a `A-07` que mede depois de implementá-las.

**Ambiente [MEDIDO]:** Acer Predator PHN16-72, Intel Core i9-14900HX (24 núcleos, 32 threads), Windows 11 26200, Python 3.12.10, PyTorch 2.15.0+cpu (8 threads), transformers 5.24.0, numpy 2.5.5, num total de 1.261 s de simulação. GPU da máquina: NVIDIA RTX 4070 Laptop e Intel UHD (é nelas que a `C-04` mediu a latência do motor).

## 3. As candidatas

| id | Tabela de embeddings | Atenção (`Wqkv`, `Wo`) | MLP (`Wi`, `Wo`) | O que é |
|---|---|---|---|---|
| `a` | F16 | F16 | F16 | o arquivo publicado, sem quantização |
| `b` | q8 bloco 32 | q8 bloco 32 | q8 bloco 32 | a grade de `tools/convert/convert.py`, a mesma do artefato q8 |
| `d` | q8 bloco 32 | GPTQ 32 | GPTQ 32 | 8 bits calibrado, com os dados de calibração da seção 4 |
| `e` | F16 | F16 | q8 bloco 32 | precisão mista: os grupos que a `C-04` mostrou sensíveis em F16 |
| `f8` | q8 bloco 32 | F16 | F16 | só a tabela em 8 bits no host; o resto F16 |
| `f4` | q4 bloco 32 | F16 | F16 | só a tabela em 4 bits no host; o resto F16 |
| `ep` | F16 | GPTQ 32 | GPTQ 32 | **extra:** matrizes calibradas e tabela F16, a variante que o formato do motor já aceita |

A candidata (c) da ficha — o `laya-ml-wint8` que o Chrome usa — não tem arquivo público e está na seção 6.

## 4. A calibração: dados próprios, separados do conjunto de avaliação

O GPTQ precisa das ativações que as matrizes recebem para saber onde o arredondamento custa caro. Os textos de calibração **não podem vir do corpus nem da `C-09`**: a variante decoraria as respostas que a medem. O conjunto é [`tools/quant/calibration.json`](../../tools/quant/calibration.json): **16 requisições e 2.142 tokens**, escritas para esta análise, em português e inglês, no enquadramento do backend `laya` (três tipos de pergunta, opções de 2 a 6, entradas de 30 a 120 palavras, incluindo uma em japonês). A separação é conferida na CI: [`tests/tools/test_quant.py`](../../tests/tools/test_quant.py) falha se uma entrada ou uma pergunta da calibração for igual a uma do corpus ou da `C-09`.

**O método [MEDIDO, com premissas escritas]:** para cada matriz do encoder `Σ x·xᵀ` é acumulada no modelo **F16** sobre esse conjunto; o GPTQ (Frantar et al., 2022) usa a inversa dessa Gram para compensar, coluna a coluna, o erro de arredondamento nas colunas seguintes. As escalas são **estáticas**, tiradas do peso original e arredondadas a F16 como o formato grava, para que a variante pudesse ser lida pelo motor **sem mudar o formato** (8 bits simétrico, bloco de 32). Duas premissas: as ativações de calibração de cada camada vêm do modelo F16 (sem realimentar o modelo com as camadas já quantizadas), e o conjunto tem 2.142 tokens, dos quais a `damp` de 0,01 cobre a correlação que falta. O GPTQ **não se aplica à tabela de embeddings** (uma consulta por linha, sem soma de produtos): em (d) ela fica na grade de (b), e é a candidata (f) que mede a tabela sozinha.

## 5. Resultados

### 5.1 Qualidade contra o oráculo F16 e a `C-09` — tudo [MEDIDO]

| Candidata | `Δp` mediana | `Δp` p99 | `Δp` máximo | Top-1 (margem ≥ 0,01) | Requisições acima de 0,03 | Acurácia `C-09` | ECE `C-09` | Cabe? |
|---|---|---|---|---|---|---|---|---|
| `a` F16 | 4,5e-09 | 3,7e-06 | 2,34e-05 | **326/326 (100,0%)** | 0 | 65,3% | 0,152 | base |
| `b` q8 do conversor | 0,0047 | 0,0580 | **0,0818** | 322/326 (98,8%) | 21 | 65,9% | 0,151 | não |
| `d` GPTQ | 0,0046 | 0,0599 | **0,0690** | 325/326 (99,7%) | 21 | 66,2% | 0,141 | não |
| `e` mista | 0,0023 | 0,0310 | **0,0633** | 325/326 (99,7%) | 5 | 65,9% | 0,149 | não |
| `f8` tabela 8 bits | 0,0012 | 0,0304 | **0,0492** | 325/326 (99,7%) | 4 | 65,0% | 0,155 | não |
| `f4` tabela 4 bits | 0,0145 | 0,3277 | **0,4552** | 311/326 (95,4%) | 119 | 64,3% | 0,158 | não |
| `ep` matrizes GPTQ | 0,0048 | 0,0500 | **0,0783** | 325/326 (99,7%) | 19 | 66,6% | 0,143 | não |

Como ler a tabela:

- **`a` é a base e o piso de medição.** O `Δp` máximo de 2,34e-05 não é do modelo (a 1 thread é 0,0): é a aritmética multithread do PyTorch. Nenhuma conclusão desta análise usa diferenças menores que isso.
- **O critério que reprova todo mundo é o `Δp` máximo.** Quatro candidatas (`d`, `e`, `f8`, `ep`) já cumprem o top-1 ≥ 99%; todas passam de 0,03 no máximo, e (b) e (f4) também ficam abaixo de 99% no top-1. O top-1 quase não se mexe porque as trocas de opção são raras; o que muda são as probabilidades nas decisões já corretas — e o orçamento mede a probabilidade, não só o rótulo.
- **O `Δp` máximo é um posto, não uma média.** As piores requisições **não** são quase-empates: as margens da referência nelas vão de 0,14 a 0,53. Em (b) são 21 requisições acima de 0,03, todas fora dos 12 quase-empates; em (f8), 4. Por isso o top-1 alto de (d), (e), (f8) e (ep) não compensa o máximo.
- **O p99 depende do método do quantil.** Com interpolação linear, o p99 de (b) é 0,0580; com o posto mais próximo é **0,0604**, que é o 0,060 do relatório da `C-04`. Os dois estão certos; a diferença é a convenção. A máxima de (b) bate com a do motor a 6,6e-06 (seção 2), então a simulação não está subestimando.
- **O GPTQ melhora a cauda, não o suficiente.** (d) contra (b): máximo 0,0818 → **0,0690** (−16%), top-1 98,8% → **99,7%**, mas a p99 fica em 0,0599. O erro que sobra é dominado pela tabela de embeddings — que em (d) é a mesma grade de (b) — e o GPTQ não age nela. (d) e (ep) quantizam **as mesmas matrizes** (mesma Gram, mesmo resultado): a diferença entre as duas é só a tabela, e o máximo de (ep) (0,0783) ser maior que o de (d) (0,0690) mostra que os erros não se somam de forma monotônica no posto máximo — são requisições diferentes que viram o pior caso.
- **Onde cada grupo pesa.** A tabela de embeddings sozinha em 8 bits (`f8`) chega a 0,0492 e é a candidata mais próxima; só as matrizes (`ep`, GPTQ) chegam a 0,0783; só o MLP (`e`, com tabela e atenção em F16) a 0,0633. A atenção quantizada é o que separa (ep) de (e): 0,0783 contra 0,0633, com o mesmo MLP — os dois acima do orçamento.
- **`C-09`:** a acurácia varia de 64,3% a 66,6% e o ECE de 0,141 a 0,158 (temperaturas publicadas). Com 311 itens e gabarito não revisto, essas diferenças são ruído: nenhuma candidata ganha ou perde acurácia de forma demonstrável. O ECE também não é comparável a 0,064 da `C-09` com temperaturas ajustadas (que é outra medida); a coluna serve para mostrar que a quantização não quebrou a calibração de forma visível.
- **A candidata (a) reproduz exatamente a avaliação gravada da `C-09`** (65,2733% e ECE 0,151960), o que valida de novo o caminho.

### 5.2 Tamanho, GPU e latência

| Candidata | Download | GPU: pesos sem a tabela (C-03) | GPU: pesos + tabela | p50 / p95 medidas (RTX 4070, Dawn) | Fonte dos números |
|---|---|---|---|---|---|
| `a` F16 | **643.835.514 B (644 MB)** [MEDIDO] | 250.323.712 B (250 MB), **269.533.056 B vivos** [MEDIDO] | 643.539.712 B [MEDIDO no motor] | **13,5 / 24,6 ms** [MEDIDO] | arquivo do catálogo; `C-03`; `C-04` |
| `b` q8 | **356.235.928 B (356 MB)** [MEDIDO] | 146.920.192 B (147 MB) [HIPÓTESE = plano validado] | **355.816.192 B** [MEDIDO no motor] | **10,1 / 24,5 ms** [MEDIDO] | artefato q8; motor |
| `d` GPTQ | 356.235.928 B (356 MB) [HIPÓTESE: mesma forma de b] | 146.920.192 B (147 MB) [HIPÓTESE = plano validado] | 355.816.192 B [HIPÓTESE: mesmo cabeçalho de b] | igual a (b), mesmo formato [HIPÓTESE] | formato e plano |
| `e` mista | 589.189.144 B (589 MB) [HIPÓTESE: soma dos tensores] | ~195.973.144 B (~196 MB) [HIPÓTESE] | — | **não medido** | soma dos tensores |
| `f8` tabela q8 | 459.612.184 B (460 MB) [HIPÓTESE: soma dos tensores] | 250.323.712 B (250 MB), igual ao F16 [HIPÓTESE = plano] | 459.219.712 B [HIPÓTESE = plano] | **não medido** | plano do motor |
| `f4` tabela q4 | 361.308.184 B (361 MB) [HIPÓTESE: soma dos tensores] | ~250.716.184 B (~251 MB) [HIPÓTESE] | — | **não medido** | soma dos tensores |
| `ep` matrizes GPTQ | 540.528.664 B (541 MB) [HIPÓTESE: soma dos tensores] | 146.920.192 B (147 MB) [HIPÓTESE = plano validado] | 540.136.192 B [HIPÓTESE = plano] | **não medido** | plano do motor |

O que esses números querem dizer:

- **Download.** (b) e (d) têm o mesmo tamanho porque têm a mesma forma (int8 + escalas); só os valores mudam — e o GPTQ não muda o tamanho. (f8) tira 184 MB do F16 só com a tabela em 8 bits; (f4) tiraria 283 MB, mas o formato do motor não tem I4 (seria trabalho da `A-07`) e a qualidade não cabe. (e) e (ep) **gastam mais** que (b) porque mantêm a tabela em F16 (393,2 MB): precisão mista que segura a tabela economiza GPU, não download. O download por si não decide nada; o orçamento de qualidade decide.
- **GPU.** O `Δp` e a GPU andam separados: (f8) não muda a memória da GPU (a tabela já fica fora dela, `C-03`) e só muda o download; (b), (d) e (ep) caem os pesos residentes de 250 MB para 147 MB; (e) fica em ~196 MB. (b)/(d)/(ep) cabem no formato atual do motor; (e) exigiria aceitar dtypes diferentes por matriz (hoje o motor exige o mesmo dtype para todas as matrizes) e (f4) exigiria um dtype de 4 bits — as duas coisas seriam da `A-07`.
- **Latência.** Só (a) e (b) têm medição de motor (as mesmas 338 requisições, `C-04`): o q8 é ~25% mais rápido no p50 na RTX 4070 e igual no p95, o que é coerente com a GEMM de 8 bits e o mesmo número de passadas. Para (d) o p50/p95 deveria ser o mesmo de (b) (mesmo formato e mesmo kernel), mas isso é **[HIPÓTESE]**, não medida. Para (e), (f8), (f4) e (ep) **não foi medido**: não há artefato nem caminho do motor para essas variantes ainda; medir chute não entraria na tabela. A `A-07`, que implementa o artefato, mede então na RTX 4070, na Intel UHD, no emulador Android e sob o perfil do iPhone, como a `C-04` fez para o F16.

### 5.3 A conta do orçamento

| Candidata | `Δp` máximo (orçamento ≤ 0,03) | Top-1 nas claras (orçamento ≥ 99%) | Veredito |
|---|---|---|---|
| `a` F16 | 2,34e-05 (piso de medição) | 100,0% | base |
| `b` | 0,0818 — 2,7× acima | 98,8% — abaixo | **não cabe** |
| `d` | 0,0690 — 2,3× acima | 99,7% — cumpre | **não cabe** |
| `e` | 0,0633 — 2,1× acima | 99,7% — cumpre | **não cabe** |
| `f8` | 0,0492 — 1,6× acima | 99,7% — cumpre | **não cabe** |
| `f4` | 0,4552 — 15× acima | 95,4% — abaixo | **não cabe** |
| `ep` | 0,0783 — 2,6× acima | 99,7% — cumpre | **não cabe** |

**Nenhuma candidata cabe.** A mais próxima (f8) ainda passa 1,6× do máximo permitido; e o top-1 dela (99,7%) cumpre o outro critério. Não é "quase": o orçamento fala do pior caso de 338 requisições, e a `C-04` já tinha mostrado que o ruído de 8 bits por peso se acumula em 22 camadas e passa de 0,03 nas entradas sensíveis, com a mediana em 0,003–0,004 — esta análise reconfirma o número da `C-04` (0,0818 contra 0,082) e mostra o quanto a calibração e a precisão mista recuperam: **não o suficiente**.

## 6. A candidata (c): o `laya-ml-wint8` do Chrome **[REPORTADO]**

A ficha pede medir o `laya-ml-wint8` que o Chrome usa, com o interpretador LiteRT oficial, como referência do que o Google aceita. **Não foi medido, e o motivo não é o Windows:**

1. **O artefato não é um arquivo público com SHA-256.** O Chrome o entrega pelo *broker* de modelos do navegador, não por um endereço versionado que se possa fixar e conferir como o projeto faz com os pesos. O README do backend de decisão do Chromium (revisão `a9cb86f`) descreve o formato: **"Weights are quantized to int8"**, assinaturas `seq_N` de 8 a 8192 tokens, tokenizer e temperaturas embutidos no `.tflite` ([README do backend de decisão](https://chromium.googlesource.com/chromium/src/+/a9cb86f53b33e9e8e017f71230af03a963ba483f/services/on_device_model/decision/README.md), consultado em 2026-12-01). O nome `laya-ml-wint8` é o do backend no Beta 159, que ainda **falhava ao criar** até o CL 8797626 ([relatório 3 da pesquisa](../../research/03-modelos-maiores-sem-travas-de-memoria.md), fonte de segunda mão, CL 8600368).
2. **O pacote público mais próximo não tem int8.** O repositório oficial [`litert-community/laya-LiteRT`](https://huggingface.co/litert-community/laya-LiteRT) publica os mesmos checkpoints em **fp32** e em **pesos float16** (`wfp16`), não em int8; a árvore de arquivos da API do Hugging Face em 2026-12-01 lista 7 `.tflite` e nenhum arquivo int8 ([API do modelo](https://huggingface.co/api/models/litert-community/laya-LiteRT/tree/main?recursive=true)). O multilíngue é `laya_ml_s256_wfp16.tflite` com **644.077.360 B (644 MB)** — o mesmo tamanho do nosso F16 —, e o cartão do modelo reporta paridade de 201 linhas com o fp32 do publicador: máximo `Δp` ≤ **1,5e-03** para os arquivos de pesos fp16 e ≤ **3e-05** para os fp32, rótulo idêntico em todas **[REPORTADO]**.
3. **Rodar o arquivo público mediria outra coisa.** O `wfp16` é um grafo LiteRT reescrito (janelas fixas, Erf exato, tabela de embeddings dentro do grafo), de pesos **f16**, não o artefato int8 do Chrome; um número dele não responderia à candidata (c). O Windows, aliás, tem roda oficial do LiteRT: `ai-edge-litert` 2.2.0 publica *wheel* `cp312-win_amd64` ([PyPI](https://pypi.org/project/ai-edge-litert/2.2.0/), consultado em 2026-12-01) — a limitação é o artefato, não o sistema.

**Consequência para a `R-02`:** a referência do Chrome não entra na tabela como número medido. O que se sabe do formato dele **[REPORTADO]** é que é int8 em LiteRT/XNNPACK na CPU, com pesos mapeados em memória e temperaturas embutidas — o que é compatível com a conclusão desta análise: o Chrome aceita 8 bits porque **calibra e mede no aparelho dele**, e mesmo assim não publica o Δp do artefato contra o oráculo F16. Para o projeto, o critério continua o da [metodologia](../METHODOLOGY.md#paridade), não o do Google.

## 7. A decisão: manter a F16

A [ADR 0016](../adr/0016-manter-f16-na-r-02.md) mantém o F16 publicado. Em resumo:

- **Nenhuma das seis candidatas da ficha (e a variante extra) cabe no orçamento.** O critério que reprova todas é o `Δp` máximo; o top-1 já cumpre em quatro delas.
- **O orçamento não muda** por causa desta análise: mudá-lo é decisão do dono, com a evidência na mão, e não do agente ([metodologia](../METHODOLOGY.md#paridade)).
- **A quantização não está encerrada; está sem candidata que passe no portão.** O caminho de menor custo para a `A-07` é: (i) calibrar **a tabela de embeddings** — em (f8), só ela já responde por 0,0492, e é o grupo que o GPTQ não toca; (ii) se a precisão mista for a saída, o formato do motor precisa aceitar dtypes diferentes por matriz (hoje não aceita); (iii) medir de novo as candidatas na RTX 4070, na Intel UHD, no emulador e sob o perfil do iPhone, com o artefato de verdade, como a `C-04` fez.
- **O artefato escolhido (o F16) continua onde está:** no repositório `convaiinnovations/laya` no Hugging Face, revisão fixada `44240c3b14f06c5559c20adeb61eb6aa89fa2007`, com o manifesto de blocos do projeto em `models/manifests/laya-multilingual/`. O download é medido e servido com CORS e `Range` de lá; o GitHub Pages não hospeda 644 MB. A ADR detalha a hospedagem de uma futura variante.

## 8. Limitações honestas

- **`C-09` provisória:** 311 decisões com gabarito não revisto (`revisado: 0`). Acurácia e ECE das candidatas não são conclusivas; só a `C-09` revisada e a `R-08` (inglês) vão permitir uma afirmação de qualidade.
- **Simulação, não GPU:** as probabilidades vêm do caminho F16 com os pesos desarredondados, como na `C-04`; o motor real com GEMM int8 pode diferir. Para (b) a diferença medida foi ≤ 6,6e-06 por requisição, o que dá confiança no método, mas (e) e (f4) não têm caminho no motor para conferir.
- **GPTQ simplificado:** ativações de calibração do modelo F16 (sem realimentação camada a camada) e escalas estáticas; conjunto de 2.142 tokens. Uma calibração maior ou sequencial pode baixar o erro, mas o que falta é ~2,5× no máximo de (b) e o erro dominante é da tabela, que o GPTQ não quantiza. Dizê-lo é diferente de prometer que dá.
- **Tamanho e GPU das variantes não medidas:** (d), (e), (f8), (f4) e (ep) não foram serializadas; o download é a soma exata dos tensores do formato e a GPU é o plano validado do motor (ou estimativa, quando o plano rejeita o formato). A `A-07` gera o artefato e mede o arquivo e a alocação de verdade.
- **Latência:** p50/p95 medidos só para (a) e (b), no Dawn em Node nesta máquina — não em Chrome, nem no emulador Android, nem no iPhone. Para as variantes novas: **não medido**, porque não há artefato nem caminho no motor. A tabela do `C-10` é que vai consolidar isso depois da `A-07`.
- **Precisão mista (e) e (f4) não são implementáveis hoje sem mudar o formato:** o motor exige o mesmo dtype em todas as matrizes do encoder e não tem I4; a tabela aceita F16 e int8. O relatório diz isso em cada linha em que aparece, para não vender como "pronto".

## 9. Arquivos

| O que | Onde |
|---|---|
| Resultado bruto (por candidata, por requisição, validações, plano de GPU) | [`bench/results/2026-12-01-laya-r02-quantizacao.json`](../../bench/results/2026-12-01-laya-r02-quantizacao.json) |
| Simulação e medição | [`tools/quant/simulate.py`](../../tools/quant/simulate.py) |
| Quantizações (q8, q4, GPTQ) | [`tools/quant/quantize.py`](../../tools/quant/quantize.py) |
| Plano de GPU pelo motor | [`tools/quant/residency.mjs`](../../tools/quant/residency.mjs) |
| Conjunto de calibração (separado do corpus e da `C-09`) | [`tools/quant/calibration.json`](../../tools/quant/calibration.json) |
| Testes da quantização e da separação da calibração | [`tests/tools/test_quant.py`](../../tests/tools/test_quant.py) |
| Ferramentas, uso e as candidatas | [`tools/quant/README.md`](../../tools/quant/README.md) |
| Decisão | [ADR 0016](../adr/0016-manter-f16-na-r-02.md) |
| Medidas da `C-04` que esta análise reconfirma e cita | [relatório do Laya, seções 7 e 8](laya-no-navegador.md); [`…q8-paridade-dawn-rtx-4070`](../../bench/results/2026-12-01-laya-multilingue-q8-paridade-dawn-rtx-4070.json); [`…c03-multilingue-canary-intel`](../../bench/results/2026-12-01-c03-multilingue-canary-intel.json) |
