# Formato de pesos v1

- **Estado:** proposta da [RFC-0002](../rfcs/0002-formato-de-pesos-v1.md), em comentários.
- **Atividade:** `A-06` do [roadmap](../../ROADMAP.md).
- **O que descreve:** o que o motor já lê, sem nada novo. É um perfil do [safetensors](https://github.com/huggingface/safetensors) mais um manifesto com o hash de cada bloco. Os arquivos que o motor lê hoje seguem este formato: os artefatos do conversor e o arquivo publicado do Laya, que o motor lê sem conversão.

As palavras **deve**, **não deve** e **pode** têm o sentido do [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) (*MUST*, *MUST NOT*, *MAY*).

## 1. Visão geral

Os pesos de um modelo são dois arquivos:
1. **o arquivo de pesos** (seção 2): os tensores e um cabeçalho que diz onde cada um está;
2. **o manifesto** (seção 3): o tamanho do arquivo de pesos, a SHA-256 dele e a de cada bloco de tamanho fixo.

O catálogo de modelos fixa o tamanho e a SHA-256 dos dois. Um leitor confere cada bloco antes de usar os bytes dele (seção 5). Assim, os pesos podem passar por uma rede ou por um armazenamento sem confiança e chegar à GPU sem que o arquivo inteiro fique na memória.

## 2. O arquivo de pesos

### 2.1 Estrutura

| Bytes | Conteúdo |
|---|---|
| 0 a 7 | `N`, o tamanho do cabeçalho em bytes, inteiro sem sinal de 64 bits, *little-endian* |
| 8 a 8 + N − 1 | o cabeçalho: um objeto JSON em UTF-8 |
| 8 + N até o fim | os dados: os tensores, um depois do outro |

- `N` **deve** estar entre 2 e 1.048.576 (1 MiB): o menor objeto JSON, `{}`, tem 2 bytes.
- O arquivo **deve** ter pelo menos 8 + N bytes.
- O cabeçalho **pode** terminar com espaços (0x20) depois do objeto. Os escritores os usam para alinhar os dados.
- Um escritor **deve** completar o cabeçalho para que 8 + N seja múltiplo de 8. Um leitor **não deve** exigir isso.

### 2.2 O cabeçalho

- **Deve** ser JSON válido (RFC 8259) em UTF-8 válido, e o valor de topo **deve** ser um objeto.
- **Não deve** ter `NaN` nem `Infinity`: eles não são JSON.
- **Os nomes são únicos.** Um escritor **não deve** repetir um nome. Um leitor **deve** recusar um nome repetido quando o seu analisador JSON consegue vê-lo. A seção 2.4 garante que uma repetição com outros *offsets* sempre é recusada.
- A chave opcional `__metadata__` **deve** ser um objeto cujos valores são textos.
- Toda outra chave é o nome de um tensor. O valor **deve** ser um objeto com três campos:
  - `dtype`: um dos tipos da seção 2.3;
  - `shape`: uma lista de inteiros ≥ 0 (a lista vazia é um escalar, de um elemento);
  - `data_offsets`: `[begin, end]`, inteiros com 0 ≤ `begin` ≤ `end`, em bytes, contados do início dos dados.
- Todo inteiro **deve** caber em 2⁵³ − 1: os leitores em JavaScript não representam mais que isso com exatidão.
- **Um inteiro é um número JSON de valor inteiro.** Um escritor **deve** escrevê-lo sem fração nem expoente (`2`). Um leitor **deve** aceitar também `2.0` e `2e0`, que o JSON não distingue de `2`, e **deve** recusar `1.5`.

### 2.3 Os tipos

| `dtype` | Bytes por elemento | O que é |
|---|---|---|
| `F32` | 4 | ponto flutuante IEEE 754 de 32 bits |
| `F16` | 2 | ponto flutuante IEEE 754 de 16 bits |
| `BF16` | 2 | *bfloat16* |
| `I8` | 1 | inteiro com sinal de 8 bits |
| `U8` | 1 | inteiro sem sinal de 8 bits |
| `I32` | 4 | inteiro com sinal de 32 bits |

Todo valor de mais de um byte é *little-endian*. Um tipo fora desta tabela torna o arquivo inválido.

### 2.4 Os dados

- Para cada tensor, `end − begin` **deve** ser igual ao produto do `shape` vezes os bytes por elemento do tipo.
- **Encostados, sem lacuna nem sobreposição.** Postos em ordem de `begin`, o primeiro tensor **deve** começar em 0, e cada um **deve** começar onde o anterior termina. A ordem das chaves no cabeçalho não importa.
- O arquivo **deve** terminar exatamente no fim do último tensor: tamanho = 8 + N + o `end` do último tensor.
- Um tensor de zero elementos ocupa zero bytes.

### 2.5 Alinhamento

- Um escritor **deve** pôr cada tensor grande num *offset* de arquivo múltiplo de 4 (`8 + N + begin`). É o que deixa o leitor mandá-lo à GPU sem cópia.
- Um tensor fora dessa grade é válido, mas um leitor **pode** recusar um grande demais para copiar na memória. O motor aceita até 64 KiB: o arquivo do Laya publicado tem um viés de 2 bytes que desloca os dois tensores seguintes.

### 2.6 Os metadados que o motor usa

| Chave | Valor |
|---|---|
| `q8Block` | quantos elementos uma escala cobre nas matrizes `I8` (padrão: `32`). Uma matriz `I8` chamada `x` traz as escalas em `x_scale`, `F16` de forma `[linhas, colunas / q8Block]` |

Os nomes dos tensores de cada família de modelo (ModernBERT, a cabeça do Laya) estão no motor ([`modernbert.js`](../../packages/engine/src/modernbert.js), [`laya.js`](../../packages/engine/src/models/laya.js)). Eles não fazem parte do formato.

## 3. O manifesto

Um objeto JSON:

| Campo | Valor |
|---|---|
| `format` | `"som-weights"` |
| `formatVersion` | `0`: a revisão do manifesto que esta especificação descreve |
| `file` | o nome do arquivo de pesos |
| `size` | o tamanho do arquivo de pesos, em bytes |
| `sha256` | a SHA-256 do arquivo inteiro, em hexadecimal minúsculo |
| `blockSize` | o tamanho dos blocos, em bytes (o motor usa 4 MiB) |
| `blocks` | a SHA-256 de cada bloco, em ordem; o bloco `i` são os bytes `[i × blockSize, min((i + 1) × blockSize, size))` |
| `variant`, `model` | informativos: a variante e o modelo de origem |

- `blockSize` **deve** ser um múltiplo de 4, de 4 bytes a 64 MiB: um bloco fica inteiro na memória enquanto o seu hash é conferido, e sobe direto à GPU.
- `blocks` **deve** ter ⌈`size` ÷ `blockSize`⌉ entradas.
- Um arquivo cujos bytes não dão esses hashes, ou esse tamanho, é recusado com erro de integridade. Um manifesto que não descreve um arquivo (os casos acima) também.
- **O hash do arquivo inteiro** (`sha256`) é o que o catálogo fixa para o arquivo de pesos. A biblioteca confere o manifesto contra o catálogo antes de ler, e então os blocos provam os bytes. Um leitor em streaming **pode** não recalcular a SHA-256 do arquivo inteiro: seria ler tudo de novo.

## 4. Seções

Os *offsets* explícitos fazem de cada tensor uma seção. Um leitor **pode** buscar ou ler um tensor sozinho, por faixa de bytes (`Range` no HTTP, ou uma posição no armazenamento), sem o resto do arquivo. A biblioteca faz isso:
- com a tabela de embeddings fora da GPU (`C-03`);
- com as camadas fora do núcleo (`C-07`);
- com o arquivo guardado em partes de 128 MiB (`A-02`).

Os bytes lidos assim já foram conferidos bloco a bloco quando o arquivo chegou.

## 5. Leitura em streaming

O leitor de referência ([`safetensors.js`](../../packages/engine/src/safetensors.js) e [`integrity.js`](../../packages/engine/src/integrity.js)):
- reagrupa a entrada nos blocos do manifesto;
- confere a SHA-256 de cada bloco antes de entregar os bytes dele;
- entrega cada pedaço de tensor ao seu destino assim que chega.

Na memória ficam no máximo dois blocos, nunca o arquivo inteiro (`K-03`).

## 6. Erros

Um leitor **deve** recusar o arquivo, e **não deve** entregar nenhum tensor como válido, nos casos abaixo:

| Classe | Casos |
|---|---|
| **formato** | arquivo menor que 8 bytes; `N` fora de 2 a 1 MiB; arquivo mais curto que o cabeçalho; cabeçalho que não é UTF-8, não é JSON ou não é um objeto; `__metadata__` com valor que não é texto; tipo desconhecido; `shape` ou `data_offsets` inválidos; tamanho que não bate com tipo × `shape`; lacuna ou sobreposição; bytes depois do último tensor; dados que acabam antes |
| **integridade** | um bloco com outra SHA-256; o arquivo com outro tamanho; um manifesto que não descreve um arquivo (`blockSize` que não é múltiplo de 4, número de blocos errado, campos inválidos); o arquivo inteiro com outra SHA-256, para quem a recalcula |

O leitor de referência dá `TypeError` ou `RangeError` aos de formato e `IntegrityError` aos de integridade. Nenhuma outra exceção é aceita (seção 7).

## 7. Conformidade

- **Os vetores** ([`tests/fixtures/weights-format/`](../../tests/fixtures/weights-format/)): arquivos pequenos, válidos e inválidos, cada um com o resultado esperado em `vectors.json`. Eles são gerados por [`tools/weights-format/vectors.py`](../../tools/weights-format/vectors.py).
- **Um leitor independente**, [`tools/weights-format/reader.py`](../../tools/weights-format/reader.py), escrito só a partir desta especificação, aprova os vetores.
- **O leitor do motor** aprova os mesmos vetores ([`weights-format.test.js`](../../packages/engine/test/weights-format.test.js)).
- **Fuzzing:** uma hora de entradas mutadas dos vetores contra o leitor do motor. Ele só pode dar os erros da seção 6, nunca outra exceção nem um travamento ([`fuzz-weights.mjs`](../../packages/engine/scripts/fuzz-weights.mjs)). Na hora medida em 2026-12-01, 60.169.970 entradas deram 604.544 leituras aceitas e só os erros da seção 6 (`TypeError`, `RangeError` e `IntegrityError`), sem nenhum achado **[MEDIDO]** ([resultado](../../bench/results/2026-12-01-a06-fuzzing.json)).
