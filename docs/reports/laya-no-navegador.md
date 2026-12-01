# O Laya no navegador (`C-04`)

> **Nota de 2026-12-01.** O Laya em inglês saiu do catálogo: o projeto usa só o multilíngue, em todos os idiomas ([ADR 0014](../adr/0014-so-o-laya-multilingue.md)). As medidas dele ficam aqui como registro.

Atividade `C-04` do [roadmap](../../ROADMAP.md#trilha-c), sob a regra máxima do dono ([ADR 0011](../adr/0011-regra-maxima-laya-e-lfm3.md)): **o Laya roda no navegador**, pelo motor deste projeto em WebGPU e pela biblioteca, com a mesma superfície da Decisions API do Chrome, e responde como a sua referência. Medido em 2026-12-01 nesta máquina ([ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)). Rótulos como na [metodologia](../METHODOLOGY.md#rotulos).

## 1. O modelo e a referência

- **O modelo:** `convaiinnovations/laya` na revisão `44240c3` (2026-11-30), Apache-2.0: um encoder ModernBERT-large (28 camadas, H = 1.024), o embedding do tipo de pergunta somado a todas as posições, uma cabeça de duas camadas de transformer (16 cabeças, ReLU, feed-forward de 4.096) e um pontuador sobre o marcador `[MASK]` de cada opção. São 421M de parâmetros e 842.609.210 B em F16, fixados por SHA-256 no [catálogo](../../models/catalog.json) **[MEDIDO]**.
- **O enquadramento é o do Chrome**, porque o Chromium adotou o Laya como backend `laya` da Decisions API (CLs 8600368 e 8797626) **[REPORTADO: `laya_query_adapter.cc` e `ai_laya_decision_model.cc` no `main`, lidos em 2026-12-01]**: `[CLS] <tipo> question: <prompt> [SEP] [MASK] <opção 0> … [SEP] <entrada> [SEP]`; booleanas como `[true, false]` com as descrições treinadas do Laya; opções de até 48 tokens; orçamento do prefixo de `max_seq_len − 8`; uma temperatura por tipo de pergunta (as do `rl_agent_config.json`). O próprio código do Laya ajusta a temperatura das perguntas de escolha pelo número de opções; o Chrome não, e a biblioteca segue o Chrome.
- **O oráculo** ([`tools/reference/laya.py`](../../tools/reference/laya.py)): a rede reconstruída em PyTorch FP32 a partir dos arquivos da revisão — o `rl_common.py` lido como especificação, nunca importado —, com esse enquadramento, sobre as 338 requisições válidas do corpus de ouro da `P-04` (19 a 1.043 tokens, inglês e português). As respostas ficam em [`tests/fixtures/laya-en/`](../../tests/fixtures/laya-en/).
- **O que o Chrome faz diferente e a biblioteca não copia:** o Chrome roda o Laya reempacotado em TFLite com pesos int8, na CPU e só no computador, e corta a entrada que não cabe; a biblioteca usa os pesos F16 publicados, na GPU, e recusa a entrada que não cabe (`QuotaExceededError`), como faz com qualquer modelo.

## 2. O que mudou no motor e na biblioteca

- **Pesos grandes dentro dos limites padrão da WebGPU** (128 MiB por binding, 256 MiB por buffer): as matrizes das camadas (686 MB) e as da cabeça vão para vários buffers, cada matriz inteira num deles; as normas e os vetores da cabeça, em F16 no arquivo, chegam à GPU em F32; os poucos tensores fora da grade de 4 bytes do arquivo (o Laya termina com um bias de 2 bytes) são montados no host antes de subir.
- **A cabeça do Laya roda na GPU**, depois do encoder: a norma final em todas as linhas, o embedding do tipo, as duas camadas (LayerNorm com bias, atenção, ReLU) e o pontuador (LayerNorm, GELU) sobre as linhas dos marcadores; só os K logits voltam ao JavaScript. Os kernels ganharam bias, ReLU e GELU no epílogo da GEMM e linhas de opção.
- **O teto de tokens vem dos limites do aparelho:** com os limites padrão, a maior ativação do Laya (2 × 2.624 floats por token) limita uma sequência a **6.393 tokens**; o Chrome aceita até 8.192. Acima disso, `QuotaExceededError`.
- **A biblioteca** lê o formato `laya` no catálogo de execução (com o `rl_agent_config.json`), e `preference: "capability"` escolhe o Laya. No site, os pesos vêm do próprio Hugging Face, na revisão fixada (CORS e `Range`), e só o manifesto por blocos é deste projeto ([`models/manifests/`](../../models/manifests/)).
- **Arquivos grandes em partes:** o Chromium do Android recusa uma entrada de Cache Storage do tamanho do Laya (seção 4); a biblioteca guarda arquivos acima de 128 MiB em partes, cada uma baixada com um pedido de faixa de bytes, e um download interrompido continua das partes que já tem.

## 3. Paridade com o oráculo

| Onde | Requisições | Δp máximo | top-1 (margem ≥ 0,01) | Δ `expectedScore` | Evidência |
|---|---:|---:|---:|---:|---|
| Dawn no Node, RTX 4070 | 338 | 2,04e-5 | 327/327 | 2,03e-5 | [`…-paridade-dawn-rtx-4070`](../../bench/results/2026-12-01-laya-paridade-dawn-rtx-4070.json) |
| Dawn no Node, Intel UHD | 338 | 1,47e-5 | 327/327 | 1,89e-5 | [`…-paridade-dawn-intel-uhd`](../../bench/results/2026-12-01-laya-paridade-dawn-intel-uhd.json) |
| Chrome Canary 160, Intel UHD, pelo `DecisionModel` | 156 perguntas | 1,47e-5 | 151/151 | — | [`…-laya-canary-intel-uhd`](../../bench/results/2026-12-01-laya-canary-intel-uhd.json) |
| Chrome Canary 160, RTX 4070, pelo `DecisionModel` | 156 perguntas | 7,69e-6 | 151/151 | — | [`…-laya-canary-rtx-4070`](../../bench/results/2026-12-01-laya-canary-rtx-4070.json) |

Os ids de tokens de todas as requisições são idênticos aos do oráculo (`laya.webgpu.js`) **[MEDIDO]**. A tolerância das variantes FP16 do `G1` é Δp ≤ 1e-3: o Laya fica duas ordens de grandeza abaixo. Na CI, sem os 842 MB, um Laya minúsculo com o mesmo leiaute de arquivo confere a cabeça na GPU contra uma referência em f64: |Δ logit| máximo de 2,8e-7, com um e com seis buffers de matrizes (`laya-tiny.webgpu.js`).

## 4. Latência e memória

Pela regra máxima, a latência é medida e publicada, com 1 s como linha de referência, nunca como portão ([ADR 0011](../adr/0011-regra-maxima-laya-e-lfm3.md)).

**Por pergunta, no motor** (Dawn no Node, uma sequência por vez, leitura incluída) **[MEDIDO]**:

| Tokens | RTX 4070: p50 / máx. | Intel UHD: p50 / máx. |
|---|---:|---:|
| até 64 | 74 ms / 246 ms | 204 ms / 468 ms |
| 65 a 128 | 74 ms / 266 ms | 364 ms / 624 ms |
| 129 a 256 | 107 ms / 280 ms | 570 ms / 884 ms |
| 257 a 512 | 150 ms / 277 ms | 1,21 s / 1,54 s |
| 513 a 1.043 | 230 ms / 594 ms | 2,93 s / 3,60 s |

**Por decisão, no navegador** (`decide()` de 2 a 4 perguntas, no worker da biblioteca) **[MEDIDO]**:

| Onde | Visita | Primeira carga | `decide()` quente: p50 / p95 / máx. | Pior frame | Tarefas longas |
|---|---|---|---|---:|---:|
| Canary 160, Intel UHD | primeira: 842 MB do servidor local para o Cache Storage | 11,6 s até a primeira decisão | 746 ms / 2,26 s / 4,49 s | 4,6 ms | 0 |
| Canary 160, RTX 4070 | segunda: pesos já guardados | 2,0 s no primeiro `create()` | 77 ms / 156 ms / 217 ms | 16,9 ms | 0 |

**Pelo site de demonstração**, como um visitante: `?modelo=laya` num perfil novo do Canary (Intel UHD), com os arquivos vindos do próprio Hugging Face na revisão fixada — CORS, faixas de bytes e partes —, a primeira decisão saiu 94 s depois do clique (download de 842 MB incluído) e as seguintes, de 3 perguntas, em ~750 ms cada **[MEDIDO: [`…-laya-demo-huggingface-canary-intel`](../../bench/results/2026-12-01-laya-demo-huggingface-canary-intel.json)]**. O modelo padrão do site continua o TS-Ettin; o teste de rede zero da demo passou (0 requisições nas decisões).

**Memória** **[MEDIDO]**: 871 MB vivos na GPU depois do `create()` (842 MB de pesos) e 900 MB depois das decisões quentes, porque a arena cresce com a entrada mais longa; heap JS abaixo de 4 MB; pico de 1.740 MiB de memória de GPU compartilhada no processo de GPU do Chrome, na Intel UHD (contador de memória de GPU por processo do Windows).

**Leitura:** numa GPU dedicada, o Laya decide bem abaixo de 1 s em qualquer tamanho do corpus. Numa GPU integrada fraca, entradas acima de ~256 tokens passam de 1 s — o que a regra máxima aceita para validar a ideia; acelerar a GEMM nessas GPUs é trabalho seguinte, não condição.

## 5. Android (emulador)

**O primeiro download falhou**, e a causa foi achada e corrigida **[MEDIDO: [`…-laya-emulador-chromium160`](../../bench/results/2026-12-01-laya-emulador-chromium160.json)]**: no Chromium 160 do emulador, com 8,6 GB de quota livre, o `Cache.put()` dos 842 MB de pesos falhou com “network error”. A rede estava sã (o mesmo arquivo chegou inteiro em 24 s, a 35 MB/s); o que falha é o tamanho de uma entrada: corpos sintéticos de 100 e 300 MB entram, e de 500, 700 e 900 MB não. Daí o armazenamento em partes de 128 MiB (seção 2).

**Com as partes, o Laya roda no Android** **[MEDIDO: [`…-laya-emulador-chromium160-partes`](../../bench/results/2026-12-01-laya-emulador-chromium160-partes.json)]** — Chromium 160.0.8195 no emulador, WebGPU sobre Vulkan na GPU do computador, pela biblioteca, num worker:

| Medida | Valor |
|---|---|
| primeiro `create()`: 842 MB em 7 partes pelo `adb reverse`, gravação e carga na GPU | 40,5 s (primeira decisão aos 43,1 s) |
| `decide()` quente (2 a 4 perguntas): p50 / p95 / máx. | 77 ms / 136 ms / 217 ms |
| paridade com o oráculo | 156 perguntas, Δp máximo 1,37e-5, top-1 156/156 |
| sessões seguidas (cada uma recarrega o modelo do armazenamento) | 3 de 3, ~11,5 s cada |
| pior frame / tarefas longas | 33,4 ms / 0 |
| GPU viva / PSS do Chrome (navegador, renderer, GPU) | 871 a 900 MB / 157, 154 e 87 MiB |

A GPU é a RTX 4070 do computador, vista pelo emulador: isto prova que funciona no Chrome para Android (o mesmo navegador, as mesmas regras de armazenamento e de memória), **não** é a latência de um celular ([EMULADOR.md](../../bench/spike-mobile/EMULADOR.md)).

**Sob o perfil do iPhone emulado** (`profile=iphone`, [ADR 0007](../adr/0007-ambiente-de-teste-no-acer.md)): a página aplica as travas medidas no iPhone do dono antes do motor — o teto de 1.664 MiB de GPU por aba e as vagas de memória Wasm — e reprova a execução que passar delas. É o Chrome do computador com as regras do iPhone, não uma medida de iPhone. Os dois Laya cabem **[MEDIDO]**:

| Modelo, no Canary 160 com a Intel UHD | Pico de GPU / teto | Paridade com o oráculo | `decide()` quente: p50 / p95 | Primeira decisão | Resultado |
|---|---|---|---|---|---|
| Laya em inglês (corpus inteiro) | 900 MB / 1.745 MB | 156 perguntas, Δp ≤ 1,47e-5, top-1 156/156 | 733 ms / 3,19 s | 9,3 s (842 MB do servidor local) | [`…-laya-perfil-iphone-canary-intel-uhd`](../../bench/results/2026-12-01-laya-perfil-iphone-canary-intel-uhd.json) |
| Laya multilíngue (esquemas em português) | 662 MB / 1.745 MB | 76 perguntas, Δp ≤ 1,10e-5, top-1 76/76 | 264 ms / 783 ms | 6,6 s (644 MB) | [`…-multilingue-perfil-iphone-canary-intel-uhd`](../../bench/results/2026-12-01-laya-multilingue-perfil-iphone-canary-intel-uhd.json) |

Nenhuma memória Wasm compartilhada foi criada (o motor não usa Wasm), sessões seguidas sem falha e nenhuma tarefa longa. A margem de GPU que sobra (~840 MB com o inglês) é a que o iPhone deixaria para a página, se o teto medido valer no aparelho de verdade **[HIPÓTESE]**.

## 6. O Laya multilíngue

O `laya-multilingual` (pasta `multilingual/` da mesma revisão) é um mmBERT-base com a mesma cabeça: H = 768, 22 camadas, 12 cabeças, vocabulário de 256 mil, 100+ idiomas, 322M de parâmetros e 643.835.514 B em F16 **[MEDIDO]**. Saiu sem calibração (temperatura 1,0 nos três tipos); o cartão avisa que é superconfiante, com ECE média de 0,314 como publicado **[REPORTADO]**. O mesmo oráculo, com `--model laya-multilingual`, gerou as respostas das 338 requisições ([`tests/fixtures/laya-multilingual/`](../../tests/fixtures/laya-multilingual/)).

**O que o motor precisou:** a tabela de embeddings tem 393 MB em F16 e vai para 3 buffers de linhas inteiras (87.381 linhas cada, no limite de 128 MiB), e o kernel escolhe o buffer pela linha; e os kernels de LayerNorm passaram a aceitar H/4 = 192, que não é potência de dois (as threads a mais seguram zeros). O teto de tokens é o do modelo, 8.192.

**A biblioteca escolhe pelo idioma:** o `laya-multilingual` declara `mul` (vários idiomas) no catálogo, e o modelo escolhido para um `create()` cobre todos os idiomas de `expectedInputs`: um pedido em português vai para o multilíngue, mesmo sem `preference`; um em inglês com `preference: "capability"` vai para o Laya em inglês. Medindo isso no Canary achou-se um erro, já corrigido: a checagem de idioma lia o catálogo antes de ele chegar e recusava um primeiro pedido em português.

| Onde | Paridade com o oráculo | Tempo | Evidência |
|---|---|---|---|
| Dawn no Node, RTX 4070 (338 req.) | Δp ≤ 1,73e-5; top-1 326/326 | por pergunta: p50 13,5 ms, p95 24,7 ms | [`…-multilingue-paridade-dawn-rtx-4070`](../../bench/results/2026-12-01-laya-multilingue-paridade-dawn-rtx-4070.json) |
| Dawn no Node, Intel UHD (338 req.) | Δp ≤ 1,10e-5; top-1 326/326 | por pergunta: p50 131 ms, p95 751 ms | [`…-multilingue-paridade-dawn-intel-uhd`](../../bench/results/2026-12-01-laya-multilingue-paridade-dawn-intel-uhd.json) |
| Chrome Canary 160, Intel UHD: os esquemas em português, pela biblioteca | 76 perguntas, Δp ≤ 1,10e-5, top-1 76/76 | `decide()` quente: p50 266 ms, p95 791 ms; primeiro `create()` em 3,7 s (644 MB do servidor local) | [`…-multilingue-canary-intel-uhd`](../../bench/results/2026-12-01-laya-multilingue-canary-intel-uhd.json) |
| Chrome Canary 160, Intel UHD: corpus inteiro, inglês e português | os esquemas em inglês foram para o Laya em inglês (80 perguntas, Δp ≤ 2,7e-6) e os em português pediram o multilíngue | — | [`…-roteamento-por-idioma-canary-intel-uhd`](../../bench/results/2026-12-01-laya-roteamento-por-idioma-canary-intel-uhd.json) |

| Chromium 160 no emulador Android (GPU do computador, por Vulkan): os esquemas em português | 76 perguntas, Δp ≤ 1,18e-5, top-1 76/76 | `decide()` quente: p50 31 ms, p95 51 ms; primeira decisão aos 28 s (644 MB em partes pelo `adb reverse`); 662 MB vivos na GPU; PSS do Chrome (navegador, renderer, GPU) até 158, 467 e 87 MiB | [`…-multilingue-emulador-chromium160`](../../bench/results/2026-12-01-laya-multilingue-emulador-chromium160.json) |

**[MEDIDO]** em todas as linhas. Na penúltima, os esquemas em português pararam em `NotAllowedError`, como devem: o segundo modelo ainda não estava no aparelho, e cada download pede um gesto do usuário, como no Chrome; o harness só dá um gesto por execução (por isso a linha anterior roda só os esquemas em português). Sem tarefas longas na página; 662 MB vivos na GPU com o multilíngue.

## 7. Pesos de 8 bits: medidos e fora do orçamento

A `C-04` pedia o Laya em 8 bits na GPU, dentro do orçamento de uma variante quantizada (Δp ≤ 0,03 e top-1 ≥ 99% no corpus, [metodologia](../METHODOLOGY.md#paridade)). O motor e o conversor passaram a ter o formato: [`tools/convert/convert.py`](../../tools/convert/convert.py) `--model laya-en --variant q8` grava a tabela de embeddings e as matrizes das camadas em int8, simétrico, com uma escala F16 por bloco de 32 valores de cada linha; a cabeça de decisão fica como publicada. O motor lê os int8 na GEMM (quatro por palavra, com `extractBits`, vezes a escala do bloco), e a tabela de 8 bits também em partes (a do multilíngue tem 197 MB). Na CI, um modelo minúsculo com tudo em 8 bits confere a GPU contra a referência em CPU com os mesmos pesos (erro ≤ 2,7e-6). **Contra o oráculo, o resultado não cabe no orçamento** **[MEDIDO]**:

| Modelo | Arquivo q8 (original) | Na GPU | Δp mediano / p99 / máximo | Top-1 (com margem ≥ 0,01) | Por pergunta, RTX 4070 (F16) | Resultado |
|---|---|---|---|---|---|---|
| Laya em inglês | 472.745.392 B (842.609.210) | 472 MB | 0,0043 / 0,048 / **0,243** | 98,2% (325/327) | p50 23 ms (76 ms) | [`…-laya-q8-paridade-dawn-rtx-4070`](../../bench/results/2026-12-01-laya-q8-paridade-dawn-rtx-4070.json) |
| Laya multilíngue | 356.235.928 B (643.835.514) | 356 MB | 0,0047 / 0,060 / **0,082** | 98,5% (322/326) | p50 10 ms (13,5 ms) | [`…-multilingue-q8-paridade-dawn-rtx-4070`](../../bench/results/2026-12-01-laya-multilingue-q8-paridade-dawn-rtx-4070.json) |

**Onde está o erro.** Para saber se algum grupo de tensores concentrava o erro, cada grupo foi arredondado para a grade de 8 bits e guardado de volta em F16, para o caminho F16 do motor rodar sem mudança (o caso “tudo” reproduz o q8 de verdade: 0,2455 contra 0,243). No Laya em inglês, sobre as 338 requisições **[MEDIDO]**:

| Em 8 bits | Δp p99 | Δp máximo | Acima de 0,03 | Top-1 |
|---|---|---|---|---|
| só a tabela de embeddings | 0,034 | 0,202 | 6 | 98,8% |
| só a atenção (Wqkv, Wo) | 0,035 | 0,062 | 4 | 98,8% |
| só o MLP (Wi, Wo) | 0,023 | 0,082 | 2 | 98,5% |
| tudo, blocos de 32 / 16 / 8 | 0,048 / 0,053 / 0,037 | 0,246 / 0,063 / 0,075 | 10 / 10 / 7 | 98,5% / 97,6% / 99,4% |
| atenção e MLP, embeddings em F16, blocos de 32 / 16 | 0,038 / 0,038 | 0,057 / 0,042 | 7 / 6 | 98,5% / 98,2% |

Nenhum grupo sozinho cabe no orçamento, e blocos menores pouco ajudam: o ruído de 8 bits por peso, somado em 28 camadas, passa de 0,03 num punhado de entradas sensíveis — a mediana fica em 0,003 a 0,004. **Por isso a biblioteca continua oferecendo só o arquivo publicado (F16).** A correção não se afrouxa ([ADR 0011](../adr/0011-regra-maxima-laya-e-lfm3.md)): um Laya de 8 bits só entra com uma quantização que compense o erro com dados de calibração, ao estilo GPTQ ou AWQ (`A-07`), e medida contra o mesmo oráculo. O suporte a 8 bits fica no motor e no conversor, testado. `SOM_LAYA_VARIANT=q8` roda [o teste de paridade](../../packages/engine/test/laya.webgpu.js) com o artefato e o orçamento de 8 bits, e hoje ele falha, como os números acima dizem.

## 8. A tabela de embeddings fora da GPU (`C-03`)

Com os pesos no OPFS ([`A-02`](armazenamento-local.md)), a tabela de embeddings de um modelo grande não sobe mais para a GPU. Antes de cada sequência rodar, o motor recebe só as linhas dos tokens dela, lidas do arquivo guardado, e o kernel de embedding as lê na ordem ([`encoder.js`](../../packages/engine/src/webgpu/encoder.js), opção `embeddingRows`). Num worker, a leitura usa um *sync access handle* por parte do arquivo: 500 linhas de 1,5 kB em ~1,4 ms no Chrome, contra ~200 ms com fatias de Blob. Um cache de 4.096 linhas faz as perguntas de uma decisão, que repetem a entrada, lerem cada linha uma vez. A regra é deixar fora da GPU as tabelas de 64 MiB ou mais, ou seja, os dois Laya. A tabela de 11 MB do TS-Ettin continua na GPU, onde ler linha a linha custaria mais do que economiza. Os bytes da tabela continuam conferidos pelo manifesto durante a carga. Sem OPFS, a tabela vai para a GPU como antes.

| Medida | Antes | Com a tabela fora da GPU | Resultado |
|---|---|---|---|
| Laya multilíngue, pico de GPU (Canary 160, Intel UHD) | 662 MB | **269,5 MB** | [`…-c03-multilingue-canary-intel`](../../bench/results/2026-12-01-c03-multilingue-canary-intel.json) |
| Laya multilíngue, sob o perfil do iPhone emulado | 662 de 1.745 MB | **269,5 de 1.745 MB** | [`…-c03-multilingue-perfil-iphone-canary-intel`](../../bench/results/2026-12-01-c03-multilingue-perfil-iphone-canary-intel.json) |
| Laya em inglês, pico de GPU (Canary 160, Intel UHD) | 900 MB | **799 MB** | [`…-c03-laya-canary-intel`](../../bench/results/2026-12-01-c03-laya-canary-intel.json) |
| Paridade | Δp ≤ 1,47e-5 (inglês), 1,10e-5 (multilíngue) | as mesmas, top-1 156/156 e 76/76 | os mesmos arquivos |
| `decide()` quente, p50 (multilíngue / inglês) | 264 / 746 ms | 269 / 798 ms | os mesmos arquivos |

**[MEDIDO]** em todas as linhas. Na CI, um modelo minúsculo, com a tabela F16 e com a de 8 bits, confere que os valores saem iguais, bit a bit, aos da tabela na GPU, e que a memória de GPU cai exatamente o tamanho da tabela.

**Os limites de binding e as entradas longas** **[MEDIDO]**:
- Com todos os limites do adaptador (`SOM_WEBGPU_LIMITS=max`, RTX 4070), a paridade das 338 requisições é a mesma do limite padrão de 128 MiB: Δp 2,04e-5 e 1,73e-5 ([`…-c03-paridade-limites-max-rtx-4070-laya-en`](../../bench/results/2026-12-01-c03-paridade-limites-max-rtx-4070-laya-en.json), [`…-laya-multilingual`](../../bench/results/2026-12-01-c03-paridade-limites-max-rtx-4070-laya-multilingual.json)).
- Com esses limites, o teto do Laya em inglês sobe de 6.393 para os 8.192 tokens do modelo.
- Uma entrada de 8.192 tokens roda em 2,2 s (inglês) e 1,4 s (multilíngue) na RTX, sem máscara densa: a janela é calculada no kernel, e a arena fica em 464 e 292 MB.

## 9. O que falta

- **Num iPhone de verdade**: sob o perfil emulado os dois cabem (seção 5); a prova no aparelho fica para o laboratório de aparelho real. A avaliação em português da `C-09`, quando o gabarito revisto existir.
- **8 bits dentro do orçamento**, com quantização calibrada (`A-07`; seção 7).
- **GEMM mais rápida em GPUs integradas**, para entradas longas abaixo de 1 s.
- **Armazenamento** de produção (`A-02`, OPFS) e **compartilhado entre sites** (`A-11`, [ADR 0012](../adr/0012-modelo-compartilhado-entre-sites.md)): o primeiro site que baixa os 842 MB serve os outros.
