# O Laya num iPhone real — 2026-12-02

**Rótulo: [MEDIDO] no servidor local; a decisão no aparelho é confirmada pelo dono.**
O teste foi feito pelo dono, no iPhone dele, com a página servida pelo computador na rede local
(`https://192.168.100.75:5173/`), a CA local instalada e confiada no aparelho, e o Laya multilíngue
vindo do cache local do computador. O que este relatório mede é a **transferência**; os números do
`decide()` no iPhone dependem da tela de diagnóstico (ver "O que falta").

## 1. Ambiente

- **Modelo:** Laya multilíngue (`laya-multilingual`), revisão `44240c3`, pesos
  `model.safetensors` de 643 835 514 B + arquivos pequenos; total do catálogo **678 212 936 B**,
  conferido por SHA-256 no servidor e de novo bloco a bloco pelo navegador.
- **Rede:** Wi-Fi 2,4 GHz, computador e iPhone na mesma rede (`HUAWEI-2.4G-9Q2M`, 192.168.100.0/24).
- **Servidor:** `npm run playground` (HTTPS com CA local em `~/.som-webcore/ca`; HTTP em
  `localhost:5173`), sem espalhar o download (`--model-seconds 0`).
- **Navegador:** Safari do iPhone, com WebGPU disponível (a página chegou ao estado `available` e
  decidiu). Versão do iOS/Safari a confirmar na tela de diagnóstico.

## 2. Medições no servidor (logs em tempo real)

| Medida | Valor |
|---|---|
| Bytes do catálogo | **678 212 936 B** (100% transferido) |
| Requisições do modelo | **10** (5 partes de 128 MiB dos pesos + 5 arquivos pequenos) |
| Retentativas / erros | **0 / 0** |
| Início → 100% | ~4 min 30 s (primeira amostra às 04:50:5x já em 115,6 MB; 100% às **04:55:17**, horário local) |
| Vazão média | **~2,5 MB/s** |
| Requisições após 100% | **0** (a verificação e a decisão são no aparelho; por desenho não há rede no `decide()`) |
| Conexão da página | SSE de recarga permaneceu aberta até o fim — a aba seguiu viva |
| Erros no log do servidor | nenhum (só avisos do *file watcher* do Vite sobre diretórios temporários dos testes) |

Esses números foram lidos do `stats` do servidor da demo (`/api/session`: `modelBytesSent`,
`modelRequests`, `session`) e do log de acompanhamento contínuo gravado durante o teste.

## 3. O que o dono confirmou

> "funcionou […] parece que é um sucesso"

- o download de 678 MB concluiu no iPhone;
- a página saiu do estado de download e chegou à decisão;
- a decisão rodou **no aparelho** (Safari com WebGPU), sem servidor de decisão.

O print da interface em inglês em modo iPhone está em
[`docs/figures/demo-iphone-english.png`](../figures/demo-iphone-english.png) — é da execução automática
em modo iPhone (390×844, DPR 2, toque emulado), não do aparelho do dono; o print real fica pendente do
item 4.

## 4. O que falta (e depende da tela do iPhone)

Para publicar a linha do iPhone nas tabelas do README e no relatório da `R-09`/`A-05`, faltam os
campos que o próprio playground mostra no card de diagnóstico:

- versão do **iOS e do Safari**;
- **tempo do `decide()`** (ms), **motor** (worker ou página), **faixa do aparelho/regra** (`ios`),
  **GPU** vista pela página, SHA-256 dos pesos;
- rótulos/confiança do resultado e, se possível, um **print** da tela para o README.

Enquanto isso, a linha da tabela fica com o que foi medido: download de 678,21 MB a ~2,5 MB/s,
10 requisições, sem erro, e decisão executada no aparelho.

## 5. Reproduzir

```bash
# no computador, na raiz do projeto
npm run playground          # imprime https://<ip>:5173/ e o QR; a CA em http://<ip>:5174/ca.crt
# no iPhone: instalar/confiar na CA, abrir o endereço ou ler o QR, tocar em "Download the model and decide"
```

O servidor confere cada arquivo por SHA-256 no início e o navegador confere bloco a bloco; nada vai à
internet quando o modelo já está no cache.
