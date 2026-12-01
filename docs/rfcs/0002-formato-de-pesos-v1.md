# RFC-0002 — O formato de pesos v1

- **Estado:** aceita em 2026-12-01 pelo dono, único mantenedor, que encerrou antes do prazo o período de comentários aberto no PR #75 (iria até 2026-12-08) para integrar o trabalho pendente. Nenhuma objeção tinha sido registrada. Com um único mantenedor, ele decide e registra o motivo ([governança](../../GOVERNANCE.md)); a decisão pode ser reaberta com evidência nova.
- **Atividade:** `A-06` do [roadmap](../../ROADMAP.md).
- **A especificação:** [`docs/spec/weights-format.md`](../spec/weights-format.md).
- **Superfície da Decisions API:** nenhum nome novo. O que muda é um formato de arquivo publicado: a governança pede RFC.

## 1. Motivação

O motor lê os pesos de um jeito preciso: um perfil do safetensors, conferido bloco a bloco por um manifesto, em streaming, sem o arquivo inteiro na memória (`K-03`). Isso só estava escrito no código. Sem uma especificação:
- um outro leitor (Python, Rust, outro navegador) teria de adivinhar as regras;
- um conversor novo não saberia o que o motor aceita;
- os casos de borda ficavam decididos pelo acaso da implementação.

Ao escrever a especificação, apareceram três desses casos no leitor do motor, corrigidos neste PR:
- o `__metadata__` não era conferido: `null` ou um número passavam;
- um tipo com o nome de uma propriedade herdada (`"constructor"`) era recusado só por acaso;
- um manifesto podia pedir blocos de qualquer tamanho, e o leitor alocaria o bloco inteiro antes de conferir.

## 2. Proposta

A especificação descreve o que já existe, sem um formato novo:
- **o arquivo de pesos:** um perfil do safetensors. O cabeçalho JSON vem antes, os tensores encostados, nos seis tipos que o motor lê, com as regras de alinhamento e de inteiros que os leitores em JavaScript exigem;
- **o manifesto:** a SHA-256 de cada bloco, até 64 MiB por bloco;
- **as seções:** os *offsets* explícitos deixam ler um tensor sozinho;
- **a leitura em streaming** e as duas classes de erro: formato e integridade.

Os arquivos que o motor lê hoje já seguem a especificação: os artefatos do conversor e o arquivo publicado do Laya, lido sem conversão. O manifesto continua `formatVersion: 0`: a especificação descreve essa revisão, e nenhum arquivo publicado muda.

**Conformidade:**
- 35 vetores (válidos e inválidos), em [`tests/fixtures/weights-format/`](../../tests/fixtures/weights-format/);
- um leitor independente em Python ([`tools/weights-format/reader.py`](../../tools/weights-format/reader.py)), escrito só a partir da especificação, aprova os 35;
- o leitor do motor aprova os mesmos 35, em pedaços de 1 a 1 MiB bytes;
- uma hora de *fuzzing* do leitor do motor, sem nenhuma exceção fora das da especificação: 60.169.970 entradas mutadas, nenhum achado ([resultado](../../bench/results/2026-12-01-a06-fuzzing.json)).

## 3. Exemplos

```text
bytes 0–7   N = 0x0000000000000058                 (88, little-endian)
bytes 8–95  {"w":{"dtype":"F32","shape":[2,2],"data_offsets":[0,16]}}␠␠␠…
bytes 96–   16 bytes: os quatro F32 de w
```

```json
{ "format": "som-weights", "formatVersion": 0, "file": "model.safetensors", "size": 842609210,
  "sha256": "8911…", "blockSize": 4194304, "blocks": ["8ef9…", "4db4…", "…"] }
```

## 4. Alternativas

- **Um formato próprio (`.sombin`)**, que a arquitetura inicial previa. Recusado por ora: o safetensors já tem *offsets* explícitos e cabeçalho legível, e os pesos publicados do Laya já vêm nele. Um formato próprio exigiria converter e hospedar de novo 1,5 GB.
- **Hash do arquivo inteiro só no fim.** Recusado: o leitor entregaria bytes não conferidos à GPU. O hash por bloco confere antes.
- **GGUF.** É feito para decodificadores; o motor é um encoder em WGSL, e o safetensors é o que os modelos de decisão publicam.

## 5. Compatibilidade

- **Nenhum arquivo publicado muda.** Os manifestos continuam válidos.
- **O leitor do motor fica mais estrito** em três casos que nenhum arquivo real tem: metadados que não são texto, tipos herdados e blocos acima de 64 MiB.

## 6. Questões em aberto

- **Um `formatVersion: 1`**, se um dia o manifesto ganhar campos (por exemplo, as seções nomeadas para download à parte).
