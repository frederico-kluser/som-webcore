# Roadmap — SOM WebCore

> **Revisão de 2026-12-01, depois da `v0.2.0`: a reta final.** Este roadmap diz o que falta para fechar o trabalho, em forma de grafo (DAG). O plano completo até a `v0.2.0` está na tag [`v0.2.0`](https://github.com/frederico-kluser/som-webcore/blob/v0.2.0/ROADMAP.md): os marcos, as bifurcações, as correções da pesquisa e os prompts de tudo o que foi feito.
>
> **Regra máxima do dono:**
> - rodar no navegador modelos de decisão **System One**: **só o Laya multilíngue**, sem o Laya em inglês ([ADR 0014](docs/adr/0014-so-o-laya-multilingue.md)) e sem modelos pequenos ([ADR 0015](docs/adr/0015-sem-modelos-pequenos.md));
> - nada de LLM;
> - a latência é medida e publicada, com 1 s como referência, e nunca é portão;
> - a correção não se afrouxa: paridade com a referência, pesos conferidos por SHA-256 e nenhuma rede durante `decide()` ([ADR 0011](docs/adr/0011-regra-maxima-laya-e-lfm3.md)).
>
> **Como o grafo é mantido:** as tabelas são a fonte. Os grafos, as ondas, o caminho mais longo e o índice dos prompts são gerados por `python3 scripts/roadmap.py render` e validados na CI.

**Atalhos:** [O que falta](#o-que-falta) · [Índice dos prompts](#indice-dos-prompts) · [Dívida técnica](#divida-tecnica) · [Para que existimos](#valor) · [Como ler](#como-ler) · [Marcos](#marcos) · [Padrão de chamada](#padrao-chamada) · [Ambiente](#ambiente) · [Marco R](#mr) · [Trilha C](#trilha-c) · [M2](#m2) · [M3](#m3) · [M4](#m4) · [Trilha S](#trilha-s) · [M5](#m5) · [Prompts](#prompts) · [Critérios globais](#dod) · [Riscos](#riscos-do-plano) · [Histórico](#historico) · [Manutenção](#manutencao)

Documentos irmãos: [README](README.md) (em inglês) · [metodologia](docs/METHODOLOGY.md) · [estrutura do repositório](docs/STRUCTURE.md) · [como contribuir](CONTRIBUTING.md) · [governança](GOVERNANCE.md) · [errata da pesquisa](research/ERRATA.md).

---

<a id="o-que-falta"></a>
<a id="estado"></a>
<a id="falta"></a>
<a id="correcoes"></a>
## 1. Onde estamos e o que falta

**Onde estamos (`v0.2.0`, 2026-12-01).**
- **A API:** a biblioteca [`@som-web/core`](packages/core/) dá a qualquer página a Decisions API do Chrome (`DecisionModel`), com a mesma superfície, as mesmas validações e as mesmas mensagens. Onde o navegador tem a API nativa, ela a usa.
- **O modelo:** o **Laya multilíngue** roda no motor próprio em WebGPU ([`@som-web/engine`](packages/engine/)), com paridade com a referência. Ocupa 269,5 MB de GPU, com a tabela de embeddings fora dela. Acima da faixa do aparelho, roda fora do núcleo.
- **Os pesos:** ficam no OPFS, são conferidos bloco a bloco por SHA-256 e seguem o formato v1, com especificação e vetores de conformidade. Onde houver a Cross-Origin Storage, um download serve todos os sites.
- **A robustez:** a decisão sobrevive à perda da GPU e desce de modo na falta de memória. A biblioteca roda sob CSP estrita.
- **A distribuição:** o pacote npm alpha está pronto, falta publicar. A demo pública está no GitHub Pages.
- **Os detalhes:** o estado completo, os tempos medidos e a linha do tempo estão no [README](README.md#status).

**O que o dono pediu em 2026-12-01** (entra no [marco R](#mr)):
1. **Só o Laya multilíngue, sem modelos pequenos** ([ADR 0015](docs/adr/0015-sem-modelos-pequenos.md)): `R-01`.
2. **Uma análise de qual versão quantizada do Laya usar no aparelho:** `R-02`. A implementação é a `A-07`.
3. **Dois métodos além da API do Google** (RFC e implementação: `R-03` e `R-04`):
   - um que devolve quanto do download já terminou;
   - outro que avisa, a cada intervalo, a porcentagem.
4. **Uma demo local no projeto:**
   - servidor em localhost com QR code: `R-05`;
   - animações do download em React: `R-06`;
   - um playground para testar: `R-07`.

<a id="indice-dos-prompts"></a>
**O índice do que falta.** Esta tabela é gerada: cada atividade aberta, se já pode começar e se já tem prompt. Regra: **toda atividade aberta tem a sua ficha, com o prompt e os critérios de aceite** ([seção 8](#prompts)), e a CI confere. Quando uma atividade desbloquear, a ficha é revista com o que se aprendeu.

<!-- dag:begin:prompts -->
| Atividade | Estado | Pode começar? | Prompt |
|---|---|---|---|
| `C-09` · Avaliação em português e calibração | em curso | sim | ✅ [prompt](#p-c-09) |
| `A-12` · Perguntas `score` como no Chrome 160.0.8195 | a fazer | sim | ✅ [prompt](#p-a-12) |
| `R-03` · RFC-0006: o progresso do download | a fazer | sim | ✅ [prompt](#p-r-03) |
| `R-02` · Análise: qual Laya quantizado usar no aparelho | a fazer | sim | ✅ [prompt](#p-r-02) |
| `R-08` · Avaliação do Laya multilíngue em inglês | a fazer | sim | ✅ [prompt](#p-r-08) |
| `R-09` · Matriz de navegadores com o Laya multilíngue | a fazer | sim | ✅ [prompt](#p-r-09) |
| `A-05` · Matriz de navegadores | em curso | sim | ✅ [prompt](#p-a-05) |
| `R-10` · Rotinas agendadas: os pesos do Laya e o *fuzzing* na CI | a fazer | sim | ✅ [prompt](#p-r-10) |
| `A-07` · Quantização v1 | a fazer | não: espera `R-02` | ✅ [prompt](#p-a-07) |
| `R-11` · Calibração na biblioteca | a fazer | não: espera `C-09`, `R-08` | ✅ [prompt](#p-r-11) |
| `R-01` · Só o Laya multilíngue: sem modelos pequenos | a fazer | sim | ✅ [prompt](#p-r-01) |
| `R-04` · O progresso do download na biblioteca | a fazer | não: espera `R-03` | ✅ [prompt](#p-r-04) |
| `R-05` · Demo local: servidor em localhost e QR code | a fazer | sim | ✅ [prompt](#p-r-05) |
| `C-10` · Relatório de capacidade | a fazer | não: espera `C-09`, `A-07`, `R-08` | ✅ [prompt](#p-c-10) |
| `R-06` · Animações do download em React | a fazer | não: espera `R-04`, `R-05` | ✅ [prompt](#p-r-06) |
| `R-07` · Playground da Decisions API | a fazer | não: espera `R-05`, `R-01` | ✅ [prompt](#p-r-07) |
| `R-12` · Release `v0.3.0` | a fazer | não: espera `R-01`, `A-07`, `R-04`, `R-06`, `R-07`, `A-12` | ✅ [prompt](#p-r-12) |
| `R-13` · Publicação no npm | a fazer | não: espera `R-12` | ✅ [prompt](#p-r-13) |
| `A-10` · Relatório alpha | a fazer | não: espera `A-05`, `A-07`, `R-09`, `R-12` | ✅ [prompt](#p-a-10) |
| `G2` · pronto para crescer | a fazer | não: espera `A-10` | ✅ [prompt](#p-g2) |
| `B-03` · Otimização guiada por medição | a fazer | não: espera `G2` | ✅ [prompt](#p-b-03) |
| `S-03` · Pacote de evidências | a fazer | não: espera `G2` | ✅ [prompt](#p-s-03) |
| `B-11` · Matriz pública e regressão contínua | a fazer | não: espera `B-03`, `R-10` | ✅ [prompt](#p-b-11) |
| `S-04` · Contribuição ao explainer e ao WebML Community Group | a fazer | não: espera `S-03` | ✅ [prompt](#p-s-04) |
| `B-08` · API v1 candidata | a fazer | não: espera `G2`, `S-04`, `A-12`, `R-04` | ✅ [prompt](#p-b-08) |
| `B-09` · Suíte de conformidade | a fazer | não: espera `B-08` | ✅ [prompt](#p-b-09) |
| `B-10` · Documentação | a fazer | não: espera `B-08` | ✅ [prompt](#p-b-10) |
| `S-05` · Polyfill e testes de conformidade | a fazer | não: espera `B-08`, `B-09`, `S-04` | ✅ [prompt](#p-s-05) |
| `G3` · candidato a 1.0 | a fazer | não: espera `B-09`, `B-10`, `B-11`, `C-10` | ✅ [prompt](#p-g3) |
| `S-06` · Posições dos motores e revisão do TAG | a fazer | não: espera `S-05` | ✅ [prompt](#p-s-06) |
| `V-01` · Endurecimento | a fazer | não: espera `G3` | ✅ [prompt](#p-v-01) |
| `V-02` · Licenças e artefatos | a fazer | não: espera `G3` | ✅ [prompt](#p-v-02) |
| `V-03` · Revisão de segurança e privacidade | a fazer | não: espera `G3` | ✅ [prompt](#p-v-03) |
| `V-04` · Congelamento da API | a fazer | não: espera `G3` | ✅ [prompt](#p-v-04) |
| `V-05` · Candidatas a release | a fazer | não: espera `V-01`, `V-02`, `V-03`, `V-04` | ✅ [prompt](#p-v-05) |
| `G4` · pronto para produção | a fazer | não: espera `V-05`, `S-05` | ✅ [prompt](#p-g4) |
| `V-06` · Release v1.0.0 | a fazer | não: espera `G4` | ✅ [prompt](#p-v-06) |
| `S-07` · Incubação com implementadores | a fazer | não: espera `S-06`, `G4` | ✅ [prompt](#p-s-07) |
| `X-01` · Backend WebNN | a fazer | não: espera `G4` | ✅ [prompt](#p-x-01) |
| `X-02` · Outros idiomas | a fazer | não: espera `G4` | ✅ [prompt](#p-x-02) |
| `X-03` · Multimodal | a fazer | não: espera `G4` | ✅ [prompt](#p-x-03) |
| `X-04` · SDKs nativos | a fazer | não: espera `G4` | ✅ [prompt](#p-x-04) |
| `X-05` · Modelos próprios | a fazer | não: espera `G4` | ✅ [prompt](#p-x-05) |
<!-- dag:end:prompts -->

**A ordem sugerida:**
1. **Já podem começar, em paralelo:** `R-01`, `R-02`, `R-03`, `R-05`, `R-08`, `R-09`, `R-10` e `A-12`. A revisão do gabarito da `C-09` é com o dono.
2. **Depois:**
   - `R-04`, quando a RFC-0006 for aceita;
   - `A-07`, depois da análise da `R-02`;
   - `R-06` e `R-07`, sobre a `R-04`, a `R-05` e a `R-01`;
   - `R-11`, depois das duas avaliações (`C-09` e `R-08`).
3. **A `v0.3.0`** (`R-12`) e a publicação no npm (`R-13`, com o dono).
4. **Com aparelhos reais:**
   - o Safari e o WebKit (`A-05`) pedem hardware da Apple;
   - o relatório de capacidade (`C-10`) pede celulares reais;
   - depois vêm o relatório alpha (`A-10`) e o portão `G2`.
5. **Depois do G2:** o M3, a trilha S, o M4 e o pós-1.0. As fichas deles já estão escritas e devem ser revistas quando desbloquearem.

<a id="divida-tecnica"></a>
**Dívida técnica: os testes que faltam.** Cada linha é um teste que **não rodou**: por que não rodou e qual atividade o faz. Nenhum deles conta como passado.

| Teste que falta | Por que não rodou | Atividade |
|---|---|---|
| A revisão do gabarito das 311 decisões em pt-BR | o gabarito só vale depois da revisão do dono | `C-09` |
| O Laya num iPhone e no Safari ou WebKit de verdade, no macOS e no iOS | não há hardware da Apple, porque o Mac mini não é usado, por ordem do dono. O iPhone real só rodou o motor leve do marco T | `A-05`, `A-10`, `G2` |
| O Laya num Android físico, com a faixa de memória real, a GPU móvel e a térmica | todo teste de Android rodou no emulador, com a GPU do computador | `C-10` |
| A matriz de navegadores com o Laya multilíngue | a matriz rodou o TS-Ettin e o Laya em inglês, antes das ADRs 0014 e 0015 | `R-09` |
| 20 sessões seguidas sem `Out of memory`, por classe de aparelho | foram medidas só no computador e no emulador | `C-10` |
| Endurecimento: 1 h de decisões, comportamento térmico e tetos de memória em celular | depende de aparelhos reais | `V-01` |
| A qualidade do Laya multilíngue em inglês, contra um gabarito | o corpus dourado mede a paridade com a referência, não o acerto | `R-08` |
| Os testes do motor com os pesos do Laya, na CI | a CI não baixa os 644 MB: `laya.webgpu.js`, `stream.webgpu.js` e `residency.webgpu.js` rodam só nesta máquina | `R-10` |
| *Fuzzing* contínuo do leitor de pesos | rodou uma hora, uma vez: 60.169.970 entradas, nenhum achado | `R-10` |
| As perguntas `score` como no Chrome 160.0.8195 | a [RFC-0003](docs/rfcs/0003-score-como-no-chrome-160-8195.md) foi aceita, mas o código ainda usa `expectedScore` | `A-12` |
| A CI sem nenhum modelo de produto pequeno | a CI depende do TS-Ettin, que sai pela ADR 0015 | `R-01` |

**Com o dono:**
- a revisão dos gabaritos (`C-09` e `R-08`);
- o aceite das RFCs, como a RFC-0006 (`R-03`);
- o token do npm (`R-13`);
- tudo o que fala fora do repositório (`S-04` e `S-06`).

<a id="fora"></a>
**Fora do escopo agora:**
- LLMs;
- outros modelos: o Laya em inglês e os modelos pequenos saíram, e as atividades `C-02`, `C-05` e `C-06` foram canceladas;
- o d1-Omni-2B, que fica para depois ([ADR 0011](docs/adr/0011-regra-maxima-laya-e-lfm3.md));
- o Mac mini, que não se usa ([ambiente](#ambiente)).

---

<a id="valor"></a>
## 2. Para que existimos

**Decidir é uma primitiva da web — e deve ser tão fácil quanto `fetch`.**

O SOM WebCore existe para provar, com software aberto e medições reproduzíveis, que decisões tipadas em passada única (`boolean`, `choice`, `score`) rodam no dispositivo de quem navega — e para usar essa prova como argumento para que a capacidade passe a vir embutida em **todo motor de navegador**, acessível a **todo programador**.

O sucesso deste projeto é medido pela sua **dispensabilidade**: no dia em que `if (await decide(...))` funcionar nativamente em Chromium, WebKit e Gecko, a biblioteca vira um polyfill fino — e teremos cumprido a missão.

| Valor | O que significa na prática |
|---|---|
| **Padrão antes de produto** | A API pública é **idêntica** à Decisions API do Chrome ([padrão de chamada](#padrao-chamada)): o mesmo código roda sobre o nativo e sobre a nossa biblioteca. Nada na API prende alguém ao nosso motor ou ao nosso formato. |
| **Para todo programador** | Um import, uma chamada, resposta tipada, padrões sensatos. Dispositivo, modelo e backend ficam escondidos — mas inspecionáveis. |
| **Celular primeiro** | O celular é a prioridade: é onde a API nativa não está prevista e onde menos se mediu. Do aparelho de entrada ao desktop, com degradação explícita e honesta — nunca silenciosa. |
| **Evidência antes de afirmação** | Todo número é rotulado como medido, reportado, alvo ou hipótese. Erros de pesquisa viram errata pública, não rodapé. |
| **Privacidade por construção** | O estado do usuário não sai do dispositivo. Sem telemetria. Rede só para baixar pesos, e isso é visível. |
| **Abertura real** | Apache-2.0, governança pública, catálogo de modelos com licença declarada, neutralidade em relação a fornecedores. |

**Não estamos sozinhos — e isso muda o nosso papel.** Desde 30 de setembro de 2026 existe um explainer público da **Decisions API** (`window.DecisionModel`), escrito pelo time de Built-in AI do Chrome: perguntas tipadas `boolean`, `choice` e `score`, respondidas em passada única, com probabilidades por opção — a mesma tríade do JEV. Há um protótipo em Chromium e uma prévia no Edge Canary, atrás de flag. É um rascunho inicial: não está aprovado para lançamento, não tem posição de WebKit nem de Mozilla, e trata pesos fornecidos pelo desenvolvedor como não-objetivo (fontes e datas em [research/ERRATA.md](research/ERRATA.md#decisions-api)). Em 2026-11-23 o quadro era o mesmo: nenhum commit novo no explainer, “Proposed” no chromestatus, sem origin trial — e, no Android, a API responde sempre `"unavailable"` **[REPORTADO]**.

Portanto não vamos propor um padrão concorrente — nem fingir que somos os únicos: já existem um polyfill dessa API no npm e uma biblioteca (`crivo-web`) que roda esses modelos no navegador. O nosso papel é cobrir **o que falta**, com o celular em primeiro lugar:

- **Celular primeiro.** Nem a proposta nem a prévia do Edge falam de Android ou de iOS, muitos celulares não têm WebGPU, e o motor genérico que as bibliotecas usam não foi feito para eles. É onde a decisão local mais faz falta e onde menos se mediu.
- **Evidência.** Medições públicas em celulares reais: o que funciona, quanto pesa, quanto demora.
- **O Laya multilíngue em cada aparelho:** inteiro, quantizado ou fora do núcleo, conforme a memória, com licença declarada e atenção ao português.
- **O Laya, sem travar o aparelho.** O Chrome roda um modelo por navegador, e só no desktop. No celular, o Laya multilíngue, do jeito que couber na memória do aparelho, e nunca uma aba morta por falta de memória ([trilha C](#trilha-c)).
- **Conformidade.** Vetores de teste neutros e a mesma forma de API da proposta, para que o código de quem usa não mude quando o nativo chegar.

**Por que isso precisa virar padrão, e não só biblioteca.** Uma biblioteca resolve o problema de um site; só o navegador resolve o da web:

1. **Download duplicado.** O armazenamento do navegador é particionado por origem: cada site que usa o mesmo modelo baixa a sua própria cópia. Só o navegador pode guardar um modelo uma vez para todas as origens.
2. **Aceleradores fora de alcance.** NPUs e caminhos nativos de ML não estão expostos à WebGPU; o navegador pode usá-los.
3. **Energia e calor.** A página não vê temperatura nem bateria; o navegador vê e pode agendar.
4. **Custo de entrada.** Uma API nativa elimina o bundle, o Worker, o cache e a escolha de modelo — o programador só decide.

---

<a id="como-ler"></a>
## 3. Como ler este roadmap

- **Cada linha das tabelas é um nó do grafo:**
  - o ID;
  - a atividade;
  - as dependências;
  - o entregável;
  - o critério de aceite;
  - o tamanho;
  - o estado.
- **Os estados:** `feito`, `em curso`, `a fazer` e `descartada`. Uma atividade descartada não acontece e fica no grafo como registro.
- **Os tamanhos:** S = 1, M = 3, L = 8 e XL = 13 pontos de esforço relativo. Portões e bifurcações não têm tamanho (`—`).
- **Os portões** (`G0` a `G4`) são decisões com critérios escritos. Cada um depende do anterior.
- **As fichas e os prompts:**
  - toda atividade aberta tem uma ficha na seção [Prompts](#prompts), com âncora `#p-<id>`;
  - a ficha traz por quê, as dependências, o que ler antes, os entregáveis, o prompt e os critérios de aceite em checklist;
  - o [índice dos prompts](#indice-dos-prompts) é gerado e liga cada atividade à sua ficha;
  - a CI falha se uma atividade aberta ficar sem prompt;
  - **atividade sem prompt não começa**.
- **Nos grafos:**
  - verde é feito, amarelo é em curso, azul é a fazer e cinza é descartado;
  - o lilás marca os portões, e o laranja, as bifurcações;
  - os nós tracejados vêm de outro grupo.
- **As decisões** viram ADR (`docs/adr/`). As mudanças de API pública, de contrato, de formato ou do esquema do catálogo viram RFC (`docs/rfcs/`), com período de comentários ([governança](GOVERNANCE.md)).
- **Todo número** é rotulado como **[MEDIDO]**, **[REPORTADO]**, **[ALVO]** ou **[HIPÓTESE]** ([metodologia](docs/METHODOLOGY.md#rotulos)).

<a id="marcos"></a>
## 4. Os marcos

| Marco | Estado | O que entrega | Portão |
|---|---|---|---|
| [M0](#m0) — Fundação e auditoria | feito | fundação open-source, whitepaper, auditoria da pesquisa e roadmap em DAG | `G0` |
| [T](#mt) — API igual à do Chrome e teste do motor existente | feito | a superfície da Decisions API, testes no emulador, no simulador e num iPhone real, e a escolha de um motor próprio em WebGPU | `GT` |
| [M1](#m1) — Prova de conceito (`v0.1.0`) | feito | o motor de decisão, o `DecisionModel` sobre ele, a demo pública e o portão G1 | `G1` |
| [Trilha C](#trilha-c) — Capacidade | quase toda feita | o Laya no navegador, a tabela fora da GPU, a faixa do aparelho e a execução fora do núcleo; faltam a revisão da `C-09` e a `C-10` | — |
| [M2](#m2) — Alpha | em curso | armazenamento, recuperação de falhas, formato de pesos, pacote npm e modelo de ameaças; faltam o Safari, a quantização, o `score` novo e o relatório alpha | `G2` |
| [R](#mr) — Reta final (`v0.3.0`) | a fazer | só o Laya multilíngue, a versão quantizada, o progresso do download, a demo local, as avaliações e as rotinas de CI | — |
| [M3](#m3) — Beta | a fazer | otimização, API v1, conformidade, documentação e matriz pública | `G3` |
| [M4](#m4) — `v1.0.0` | a fazer | endurecimento, licenças, segurança, API congelada e a `v1.0.0` | `G4` |
| [Trilha S](#trilha-s) — Padronização | a fazer | evidências e contribuição ao explainer e ao WebML Community Group | — |
| [M5](#m5) — Pós-1.0 | a fazer | WebNN, idiomas, multimodal, SDKs nativos e modelos próprios | — |

---

<a id="padrao-chamada"></a>
## 5. Padrão de uso e de chamada: idêntico ao do Chrome

**Regra.** A API pública deste projeto é a **Decisions API** do Chrome, sem nomes próprios e sem variações. Quem escreve código para a nossa biblioteca escreve, linha por linha, o mesmo código que roda na implementação nativa. É isso que dá peso para mostrar o trabalho ao time do Chrome e a pares: não é “parecido com”, é o mesmo contrato.

**Referência.** A referência é a **implementação do Chrome**; o explainer é a documentação dela. Conferido nesta máquina em 2026-11-21 **[MEDIDO]**: no Chrome estável 157 e no Chrome Canary 160, com a flag `chrome://flags/#decisions-api` (recurso `AIDecisionModelAPI`), o navegador expõe `DecisionModel` com `availability()` e `create()` estáticos e, na instância, `decide()`, `destroy()` e `preference` — este último **não aparece no explainer**. Explainer fixado: `explainers-by-googlers/decisions-api`, commit `5ce6e10a81f766efaec670282696c0c57ba2de50` (2026-11-11). Quando os dois divergem, vale a implementação, e a divergência fica registrada (`T-05`, `T-03`). Os detalhes estão em [Ambiente verificado](#ambiente).

```js
const schema = {
  expectedInputs: [{ type: "text", languages: ["pt", "en"] }],
  questions: [
    { id: "quer_reembolso", type: "boolean", prompt: "O cliente pede reembolso?" },
    {
      id: "assunto",
      type: "choice",
      prompt: "Qual é o assunto da mensagem?",
      options: [
        { label: "pagamento", description: "Cobrança, fatura ou estorno" },
        { label: "entrega", description: "Prazo, rastreio ou extravio" },
        { label: "outro", description: "Qualquer outro assunto" }
      ]
    },
    { id: "urgencia", type: "score", prompt: "De 1 (baixa) a 5 (alta), qual a urgência?" }
  ]
};

const status = await DecisionModel.availability(schema);
if (status === "available" || status === "downloadable") {
  const model = await DecisionModel.create(schema);
  const result = await model.decide("Fui cobrado duas vezes e preciso disso resolvido hoje.");
  // result.assunto  -> { id, label, confidence, probabilities }
  // result.urgencia -> { id, label, confidence, probabilities, expectedScore }
  model.destroy();
}
```

| Aspecto | Regra |
|---|---|
| Ponto de entrada | `DecisionModel`, com `availability()`, `create()`, `decide()` e `destroy()` — mesmos nomes, mesmos argumentos, mesmos valores de retorno |
| Perguntas | `boolean`, `choice` e `score`, com `id`, `prompt` e `options` (`label`, `description`). Limites da implementação: até 16 perguntas por esquema; `choice` com 2 a 26 opções; `score` com 2 a 9 níveis no Chrome 157 e 2 a 11 no 160; `boolean` sem opções (conferido no código-fonte e em execução, `T-05`) |
| Resultado | objeto indexado pelo `id` da pergunta, com `label`, `probabilities`, `confidence` e, em `score`, `expectedScore` |
| Nomes do JEV | `som.decide`, `som.eval` e `noul` saem da superfície pública; `noul` é `boolean` |
| O que é só nosso | escolha do modelo, orçamento de download, política de licença e diagnóstico ficam **fora** da superfície padrão, num ponto de configuração separado, que a aplicação pode remover sem mudar nenhuma chamada |
| Quando o explainer mudar | a referência fixada é atualizada por PR e a nossa API muda junto, mesmo antes da 1.0 |
| Perfil de versão | a superfície muda de build para build (157 e 158 aceitam `context`; o 160 o removeu; o `score` vai de 2–9 para 2–11 níveis), então a referência é **um build fixado do Chrome** — hoje o 160 —, com as diferenças dos outros documentadas na [especificação](docs/spec/decisions-api-surface.md) **[REPORTADO, tags do Chromium em 2026-11-23]**. Enquanto houver builds com `context`, a biblioteca o aceita e o ignora, como o 160 |
| Escolha do modelo | por `preference` e `availability()`, como o Chrome os expõe ([o padrão na prática](#padrao-pratica)); nada de API própria. O resto (catálogo, orçamento de download, licenças) fica no ponto de configuração separado |
| Quando o nativo existir | a biblioteca não se instala por cima: a aplicação usa o `DecisionModel` do navegador |

**Validação do padrão.** Uma única página de conformidade, escrita só com a API acima, roda **sem alteração** (1) sobre a implementação nativa, no Chrome com a flag `decisions-api` ligada, e (2) sobre a nossa biblioteca, em qualquer navegador. Diferença de forma entre as duas é bug nosso.

<a id="padrao-pratica"></a>
### O padrão na prática: o comportamento do Chrome, não só a forma

> **Atualização de 2026-12-01.** Com um modelo só ([ADR 0015](docs/adr/0015-sem-modelos-pequenos.md)), `preference` deixa de escolher entre modelos: a `R-01` documenta o comportamento novo. As mudanças pendentes do `score` viraram a [RFC-0003](docs/rfcs/0003-score-como-no-chrome-160-8195.md), aceita, e a implementação é a `A-12`.

A forma idêntica é metade do contrato. A outra metade é o que a implementação do Chrome faz em volta dela — e é isso que a biblioteca copia. Lido no código do Chromium (commit `a9cb86f5`, o mesmo marco do Canary 160.0.8179.0) em 2026-11-23 **[REPORTADO]**, salvo onde diz **[MEDIDO]**; fontes no [relatório de pesquisa](research/03-modelos-maiores-sem-travas-de-memoria.md):

| O que o Chrome faz | Como a biblioteca aplica |
|---|---|
| **Um modelo para todas as sessões.** O serviço do backend padrão é único por navegador e atende às sessões de todas as origens; cada `create()` é uma sessão leve | um motor e um modelo por página, partilhados pelas sessões (contagem de referências); a memória não cresce com o número de `create()`. O polyfill do GoogleChromeLabs faz o contrário — cada `create()` abre um Worker com a sua cópia do modelo, de 842,6 MB no Laya padrão — e é isso que não repetimos |
| **Trabalho do esquema no `create()`.** O backend padrão codifica as opções uma vez no `create()` e, em cada `decide()`, só a entrada | o esquema é validado, traduzido e tokenizado uma vez no `create()`; cada `decide()` é uma passada |
| **Descarga por ociosidade.** Depois de 60 s sem trabalho, o modelo e o processo são liberados; aba oculta passa a 1 thread; três quedas seguidas bloqueiam novos lançamentos | o modelo sai da GPU depois de um tempo ocioso, em `pagehide` e com a aba oculta por muito tempo; volta do OPFS, sem rede; depois de quedas repetidas, a faixa desce (`C-08`) |
| **Download só com gesto.** `availability()` responde `"downloadable"`; o `create()` que dispara o download exige ativação do usuário e reporta o progresso pelo `monitor` **[MEDIDO na `T-03`]**; o pacote do backend padrão tem 223.016.322 B **[REPORTADO]** | igual: `"downloadable"` quando o modelo escolhido cabe no aparelho e ainda não está no OPFS; `"available"` quando a faixa está verificada no OPFS; `"unavailable"` quando não cabe — nunca uma aba morta |
| **Erro de cota, não truncamento.** O backend padrão aceita até 8.192 caracteres; acima disso, erro de cota | limite por modelo, em tokens, com `QuotaExceededError`; nada é truncado em silêncio |
| **Um só decodificador de resultados.** Notas negativas e NaN viram zero; o vetor é normalizado pela soma; o rótulo é a opção mais provável (a primeira, no empate); `confidence` é essa probabilidade; a nota de `score` é a média ponderada | o mesmo decodificador, para todos os modelos; a calibração (temperatura por tipo e número de opções) é de cada modelo |
| **`preference`** (`"auto"`, `"speed"`, `"capability"`) chega ao navegador e volta no atributo, mas nenhum backend o lê | a biblioteca o usa para escolher a faixa: `"speed"`, a menor que cumpre o alvo; `"capability"`, a maior que cabe no orçamento medido e na política de licenças; `"auto"`, a escolha por aparelho (`B-07`). Se o membro sair da implementação, a escolha fica só no ponto de configuração — o código da aplicação não muda |
| **Todos os backends de decisão rodam em CPU nativa**, multithread: o EmbeddingGemma em TFLite, o Gemma 4 do backend de linguagem (forçado à CPU por bugs de pontuação na GPU) e o Laya em int8, em LiteRT/XNNPACK | uma página não tem essa CPU: no iPhone, o mesmo encoder de 17M em JavaScript teve p95 de 1,5 s, contra 70 ms em WGSL **[MEDIDO]**. Para nós, a GPU não é opcional |
| **Nada no celular.** O código de decisão é compilado fora do Android, e um CL aberto diz “Decision models are not supported on Android”; para iOS não há sinal | é o espaço do projeto. O único runtime de decisão do Google no celular é o MediaPipe Decision Maker, com o mesmo algoritmo do EmbeddingGemma: serve de oráculo de concordância (`C-05`) |

**O que não se copia: os números.** As probabilidades do Chrome dependem do modelo, dos modelos de texto e da quantização dele; mesmo com o EmbeddingGemma, um polyfill desviaria. **API idêntica não quer dizer probabilidades idênticas** — a documentação da biblioteca diz isso com todas as letras.

**Mudanças pendentes** **[REPORTADO, 2026-11-23]:** o PR #8 do explainer e o CL 8788005 (abertos) renomeiam `expectedScore` para `score`, com 2 a 10 níveis em base 0; outros CLs ligam o Laya, agrupam a pontuação de opções e põem temperatura no backend de linguagem; a issue #9 mediu, sem resposta, que tirar o `context` piorou os acertos (78/116 para 68/116). O polyfill do GoogleChromeLabs (2.1.2) já segue o PR #8 e, por isso, difere do Chrome atual. **Regra:** a nossa superfície só muda quando a implementação mudar.

---

<a id="ambiente"></a>
## 6. Ambiente de teste

- **A máquina:** um Acer Predator com Windows 11, i9-14900HX, RTX 4070 e Intel UHD. Tem Chrome estável e Canary, Edge e Firefox. É nela que tudo roda e se testa ([ADR 0007](docs/adr/0007-ambiente-de-teste-no-acer.md)).
- **O Android:** o emulador oficial, com o Chromium 160 e a WebGPU pela GPU do computador (Vulkan), operado pela skill `android-agent-skill`. Aparelhos Android físicos ainda não foram usados.
- **O iPhone:** só o perfil do iPhone emulado no Chrome: identidade e faixa de memória. **O Mac mini não é usado, por ordem do dono**, e o Safari de verdade fica para quando houver hardware da Apple (`A-05`).
- **Na CI:** Ubuntu, Windows e macOS, mais a WebGPU por software (SwiftShader) no Chrome. Os pesos do Laya não entram na CI hoje (`R-10`).

---

<a id="dag"></a>
## 7. O DAG

<a id="mr"></a>
### 7.1 Marco R — Reta final: o Laya multilíngue no aparelho (`v0.3.0`)

O que o dono pediu em 2026-12-01, mais a dívida técnica que dá para pagar sem hardware novo.

| ID | Atividade | Depende de | Entregável | Critério de aceite | Tam. | Estado |
|---|---|---|---|---|---|---|
| `R-01` | **Só o Laya multilíngue: sem modelos pequenos** — tirar o TS-Ettin-17M do catálogo, da biblioteca, da demo e da CI ([ADR 0015](docs/adr/0015-sem-modelos-pequenos.md)); a CI passa a usar um Laya sintético minúsculo, com a mesma arquitetura e pesos aleatórios determinísticos, que nunca entra no catálogo | `C-04`, `A-08` | `models/catalog.json`, o gerador do modelo sintético em `tools/`, `tests/fixtures/`, CI, demo e documentação | o catálogo tem só o `laya-multilingual`; nenhuma referência de produto ao TS-Ettin; a CI fica verde com o modelo sintético (código, WebGPU por software, bundlers e CSP), com paridade contra o oráculo; `preference` documentada com um modelo só | L | a fazer |
| `R-02` | **Análise: qual Laya quantizado usar no aparelho** — comparar as versões do Laya multilíngue: o F16 publicado, o 8 bits por bloco (já medido), o `laya-ml-wint8` que o Chrome usa (LiteRT, como referência), o 8 bits calibrado (GPTQ ou AWQ), a precisão mista e a tabela de embeddings em 4 bits no host | `C-04`, `C-03`, `A-06` | `docs/reports/laya-quantizado.md`, uma ADR com a escolha e `bench/results/` | para cada versão: Δp e top-1 contra o oráculo F16, acurácia e ECE no conjunto da `C-09`, tamanho do download, pico de GPU e p50/p95 nos ambientes de teste; uma ADR escolhe a versão, ou mantém a F16, dentro do orçamento de variante da metodologia | M | a fazer |
| `R-03` | **RFC-0006: o progresso do download** — dois métodos além da API do Google: um devolve quanto do download já terminou; o outro avisa, a cada intervalo, a porcentagem | `S-02`, `A-11` | `docs/rfcs/0006-progresso-do-download.md` e a superfície normativa | a RFC define os nomes, os tipos e onde os métodos vivem com e sem a API nativa, sem colidir com nomes do Chrome; define o que acontece sem download em curso e a privacidade (nenhuma pista do armazenamento de outros sites); o período de comentários está aberto | S | a fazer |
| `R-04` | **O progresso do download na biblioteca** — implementar a RFC-0006 em `@som-web/core` | `R-03`, `A-08` | `packages/core`, tipos, testes e README | os dois métodos funcionam no caminho da biblioteca e sobre a API nativa (pelo `monitor`); testes de unidade e no navegador; o progresso bate com os bytes conferidos; nenhuma rede a mais; tipos e documentação publicados | M | a fazer |
| `R-05` | **Demo local: servidor em localhost e QR code** — `npm run playground` sobe a demo do projeto em HTTPS no computador e mostra um QR code para abrir no celular | `A-08`, `C-04` | `examples/playground/`, o servidor local e o README | sobe com um comando; o QR aparece no terminal e na página; abre no Android (por `adb reverse` ou HTTPS na rede local) e no iPhone (HTTPS com a CA local instalada), sempre em contexto seguro, com WebGPU; o modelo vem do cache local, conferido por SHA-256 | M | a fazer |
| `R-06` | **Animações do download em React** — os estados de `availability()` e o progresso (porcentagem, bytes, velocidade e tempo restante), animados | `R-04`, `R-05` | `examples/playground/` | cada estado tem a sua animação; o progresso vem dos métodos da `R-04`; respeita `prefers-reduced-motion`; o leitor de tela anuncia o progresso (`aria-live`); um teste E2E cobre um download inteiro | M | a fazer |
| `R-07` | **Playground da Decisions API** — montar perguntas `boolean`, `choice` e `score`, decidir sobre um texto e ver as probabilidades, a confiança, o tempo e o diagnóstico | `R-05`, `R-01` | `examples/playground/` | um editor de perguntas com as validações da API; exemplos em pt-BR e em inglês; o resultado com barras de probabilidade, confiança, tempo e diagnóstico; exportar e importar em JSON; um teste E2E na CI com o modelo sintético | M | a fazer |
| `R-08` | **Avaliação do Laya multilíngue em inglês** — um conjunto em inglês como o da `C-09`, com gabarito revisto pelo dono | `C-04` | um conjunto em inglês, `tools/` e um relatório | ≥ 300 decisões tipadas em inglês, com licença declarada; acurácia, ECE e temperaturas em validação cruzada, com IC; o gabarito revisto pelo dono | M | a fazer |
| `R-09` | **Matriz de navegadores com o Laya multilíngue** — repetir a matriz da `A-05` com o Laya multilíngue: Chrome estável, Edge, Canary, Firefox 160 e o Chromium do emulador Android | `C-04`, `A-01` | `docs/reports/compat-matrix.md` e `bench/results/` | paridade com o oráculo e p50/p95 do Laya multilíngue em cada navegador, com os resultados brutos; onde a WebGPU não existir, `"unavailable"` | M | a fazer |
| `R-10` | **Rotinas agendadas: os pesos do Laya e o *fuzzing* na CI** — um workflow agendado roda os testes do motor com os pesos de verdade, em cache, e o *fuzzing* do leitor de pesos | `A-06`, `C-07` | `.github/workflows/` e o cache dos pesos | uma rodada semanal verde; `laya.webgpu.js`, `stream.webgpu.js` e `residency.webgpu.js` com os pesos conferidos por SHA-256; *fuzzing* com tempo fixo e sem achados; uma falha abre uma issue | M | a fazer |
| `R-11` | **Calibração na biblioteca** — decidir, com ADR, se a biblioteca usa as temperaturas medidas na `C-09` e na `R-08` em vez das publicadas | `C-09`, `R-08` | ADR, `packages/core` e catálogo | ADR com a decisão e a comparação com o Chrome, que usa as temperaturas publicadas; se entrar: ECE menor nos dois idiomas, a mesma opção mais provável e a divergência do Chrome documentada | S | a fazer |
| `R-12` | **Release `v0.3.0`** — o Laya multilíngue no aparelho, com a versão escolhida, o progresso do download e a demo local | `R-01`, `A-07`, `R-04`, `R-06`, `R-07`, `A-12` | tag `v0.3.0`, CHANGELOG e notas em inglês | versão calculada (antes da 1.0, uma mudança incompatível sobe o *minor*, com justificativa); CHANGELOG gerado; demo publicada; CI verde | S | a fazer |
| `R-13` | **Publicação no npm** — com o dono: o token e a execução do `publish.yml` | `R-12` | `@som-web/core` e `@som-web/engine` no npm | os dois pacotes instaláveis, com proveniência; o início rápido de até 10 linhas funciona a partir do npm | S | a fazer |

<!-- dag:begin:R -->
```mermaid
flowchart LR
    S02(["S-02"]):::ext
    A11(["A-11"]):::ext
    C04(["C-04"]):::ext
    C03(["C-03"]):::ext
    A06(["A-06"]):::ext
    A01(["A-01"]):::ext
    C07(["C-07"]):::ext
    C09(["C-09"]):::ext
    A08(["A-08"]):::ext
    A07(["A-07"]):::ext
    A12(["A-12"]):::ext
    R03["R-03 · RFC-0006: o progresso do download"]:::todo
    R02["R-02 · Análise: qual Laya quantizado usar no aparelho"]:::todo
    R08["R-08 · Avaliação do Laya multilíngue em inglês"]:::todo
    R09["R-09 · Matriz de navegadores com o Laya multilíngue"]:::todo
    R10["R-10 · Rotinas agendadas: os pesos do Laya e o *fuzzing* na CI"]:::todo
    R11["R-11 · Calibração na biblioteca"]:::todo
    R01["R-01 · Só o Laya multilíngue: sem modelos pequenos"]:::todo
    R04["R-04 · O progresso do download na biblioteca"]:::todo
    R05["R-05 · Demo local: servidor em localhost e QR code"]:::todo
    R06["R-06 · Animações do download em React"]:::todo
    R07["R-07 · Playground da Decisions API"]:::todo
    R12["R-12 · Release `v0.3.0`"]:::todo
    R13["R-13 · Publicação no npm"]:::todo
    S02 -.-> R03
    A11 -.-> R03
    C04 -.-> R02
    C03 -.-> R02
    A06 -.-> R02
    C04 -.-> R08
    C04 -.-> R09
    A01 -.-> R09
    A06 -.-> R10
    C07 -.-> R10
    C09 -.-> R11
    R08 --> R11
    C04 -.-> R01
    A08 -.-> R01
    R03 --> R04
    A08 -.-> R04
    A08 -.-> R05
    C04 -.-> R05
    R04 --> R06
    R05 --> R06
    R05 --> R07
    R01 --> R07
    R01 --> R12
    A07 -.-> R12
    R04 --> R12
    R06 --> R12
    R07 --> R12
    A12 -.-> R12
    R12 --> R13
    classDef done fill:#dcfce7,stroke:#16a34a,color:#14532d;
    classDef doing fill:#fef9c3,stroke:#ca8a04,color:#713f12;
    classDef todo fill:#eff6ff,stroke:#2563eb,color:#1e3a8a;
    classDef gate fill:#fae8ff,stroke:#a21caf,color:#701a75;
    classDef fork fill:#ffedd5,stroke:#ea580c,color:#7c2d12;
    classDef opt fill:#f8fafc,stroke:#64748b,color:#334155,stroke-dasharray: 5 4;
    classDef off fill:#f4f4f5,stroke:#d4d4d8,color:#a1a1aa;
    classDef ext fill:#f4f4f5,stroke:#a1a1aa,color:#3f3f46,stroke-dasharray: 4 3;
```

**Ondas de execução** (atividades da mesma onda não dependem entre si):

1. `R-03`
2. `R-02` · `R-08` · `R-09` · `R-10`
3. `R-11` · `R-01` · `R-04` · `R-05`
4. `R-06` · `R-07`
5. `R-12`
6. `R-13`
<!-- dag:end:R -->

<a id="trilha-c"></a>
### 7.2 Trilha C — Capacidade

| ID | Atividade | Depende de | Entregável | Critério de aceite | Tam. | Estado |
|---|---|---|---|---|---|---|
| `C-01` | **Orçamento de memória por aparelho** — [registro](docs/reports/forense-iphone-2026-11-22.md) | `GT` | perfil `memoria` do laboratório, `docs/reports/orcamento-memoria.md` | cumprido | M | feito |
| `C-02` | **Escada ModernBERT no fork** — descartada; o motivo está no histórico | `K-04`, `P-04` | — | — | L | descartada |
| `C-03` | **Fatias, embeddings fora da GPU e máscara no kernel** — [registro](docs/reports/laya-no-navegador.md) | `C-02`, `C-01` | gestor de memória em `packages/engine` | cumprido | L | feito |
| `DC-01` | **Bifurcação DC-01** — que família de modelos mais fortes portar para o fork? Decidida ([ADR](docs/adr/0011-regra-maxima-laya-e-lfm3.md)). | `G1`, `C-01` | [ADR 0011](docs/adr/0011-regra-maxima-laya-e-lfm3.md) | decidida | — | feito |
| `C-04` | **Laya no fork** — [registro](docs/reports/laya-no-navegador.md) | `DC-01` (se Laya), `C-03` | entradas no catálogo, cabeça e fixtures | cumprido | L | feito |
| `C-05` | **Backend de embeddings como o do Chrome** — descartada; o motivo está no histórico | `DC-01` (se EmbeddingGemma), `C-03` | — | — | L | descartada |
| `C-06` | **LFM3 e decodificadores de passada única** — descartada; o motivo está no histórico | `DC-01` (se decodificador), `C-03` | — | — | XL | descartada |
| `C-07` | **Execução fora do núcleo** — [registro](docs/reports/fora-do-nucleo.md) | `C-03`, `A-02` | relatório e ADR; o modo, se compensar | cumprido | M | feito |
| `C-08` | **Modelos maiores pela API padrão** — [registro](docs/reports/faixa-do-aparelho.md) | `C-03`, `K-05`, `C-01` | seletor de faixa e modelos baixáveis em `packages/core` | cumprido | M | feito |
| `C-09` | **Avaliação em português e calibração** — em curso ([relatório](docs/reports/avaliacao-ptbr.md)): 311 decisões tipadas em pt-BR, com gabarito; o Laya multilíngue acerta 65,3% (IC 95%: 59,8–70,4%), e as temperaturas por tipo e número de opções baixam o ECE de 0,152 para 0,064 em validação cruzada; **falta a revisão do gabarito pelo dono** | `GT` | `tools/eval-ptbr/` e `docs/reports/avaliacao-ptbr.md` | ≥ 300 decisões em pt-BR com gabarito **revisto pelo dono**; acurácia e ECE do Laya multilíngue com IC; temperaturas publicadas | M | em curso |
| `C-10` | **Relatório de capacidade** — o Laya multilíngue em cada classe de aparelho: se roda inteiro, quantizado, fora do núcleo, ou se não roda | `C-04`, `C-07`, `C-08`, `C-09`, `A-07`, `R-08` | `docs/reports/capacidade.md` e `bench/results/` | por aparelho medido, ao menos um Android de entrada, um intermediário e um iPhone: como o Laya roda, pico de memória, p50 e p95, 20 sessões seguidas sem `Out of memory`, acurácia e ECE em pt-BR e em inglês; o que não roda e por quê; todo número rotulado | M | a fazer |

<!-- dag:begin:C -->
```mermaid
flowchart LR
    GT(["GT"]):::ext
    K04(["K-04"]):::ext
    P04(["P-04"]):::ext
    K05(["K-05"]):::ext
    G1(["G1"]):::ext
    A02(["A-02"]):::ext
    A07(["A-07"]):::ext
    R08(["R-08"]):::ext
    C01["C-01 · Orçamento de memória por aparelho"]:::done
    C09["C-09 · Avaliação em português e calibração"]:::doing
    C02["C-02 · Escada ModernBERT no fork"]:::off
    C03["C-03 · Fatias, embeddings fora da GPU e máscara no kernel"]:::done
    C08["C-08 · Modelos maiores pela API padrão"]:::done
    DC01{"DC-01 · que família de modelos mais fortes portar para o fork? Decidida ([ADR](docs/adr/0011-regra-maxima-laya-e-lfm3.md))."}:::fork
    C04["C-04 · Laya no fork"]:::done
    C05["C-05 · Backend de embeddings como o do Chrome"]:::off
    C06["C-06 · LFM3 e decodificadores de passada única"]:::off
    C07["C-07 · Execução fora do núcleo"]:::done
    C10["C-10 · Relatório de capacidade"]:::todo
    GT -.-> C01
    GT -.-> C09
    K04 -.-> C02
    P04 -.-> C02
    C02 --> C03
    C01 --> C03
    C03 --> C08
    K05 -.-> C08
    C01 --> C08
    G1 -.-> DC01
    C01 --> DC01
    DC01 -.->|"se Laya"| C04
    C03 --> C04
    DC01 -.->|"se EmbeddingGemma"| C05
    C03 --> C05
    DC01 -.->|"se decodificador"| C06
    C03 --> C06
    C03 --> C07
    A02 -.-> C07
    C04 --> C10
    C07 --> C10
    C08 --> C10
    C09 --> C10
    A07 -.-> C10
    R08 -.-> C10
    classDef done fill:#dcfce7,stroke:#16a34a,color:#14532d;
    classDef doing fill:#fef9c3,stroke:#ca8a04,color:#713f12;
    classDef todo fill:#eff6ff,stroke:#2563eb,color:#1e3a8a;
    classDef gate fill:#fae8ff,stroke:#a21caf,color:#701a75;
    classDef fork fill:#ffedd5,stroke:#ea580c,color:#7c2d12;
    classDef opt fill:#f8fafc,stroke:#64748b,color:#334155,stroke-dasharray: 5 4;
    classDef off fill:#f4f4f5,stroke:#d4d4d8,color:#a1a1aa;
    classDef ext fill:#f4f4f5,stroke:#a1a1aa,color:#3f3f46,stroke-dasharray: 4 3;
```

**Ondas de execução** (atividades da mesma onda não dependem entre si):

1. `C-01` · `C-09`
2. `C-02`
3. `C-03`
4. `C-08`
5. `DC-01`
6. `C-04` · `C-05` · `C-06` · `C-07`
7. `C-10`
<!-- dag:end:C -->

<a id="m2"></a>
### 7.3 Marco M2 — Alpha

| ID | Atividade | Depende de | Entregável | Critério de aceite | Tam. | Estado |
|---|---|---|---|---|---|---|
| `DA-01` | **Bifurcação DA-01** — o que fazer onde não há WebGPU? Decidida. | `G1` | ADR com a decisão | decidida | — | feito |
| `A-01` | **Ciclo de vida no Worker** | `G1` | `packages/core` | cumprido | M | feito |
| `A-02` | **Cache OPFS e integridade** — [registro](docs/reports/armazenamento-local.md) | `G1` | módulo de cache em `packages/core` | cumprido | L | feito |
| `A-03` | **Caminho sem WebGPU** — descartada; o motivo está no histórico | `DA-01` | — | — | L | descartada |
| `A-04` | **Recuperação de falhas** — [registro](docs/reports/recuperacao-de-falhas.md) | `A-01`, `A-02` | taxonomia de erros implementada | cumprido | M | feito |
| `A-06` | **Formato de pesos v1** — [registro](docs/spec/weights-format.md) | `G1` | `docs/spec/weights-format.md`, `tools/convert/`, leitor em `packages/engine` | cumprido | L | feito |
| `A-08` | **SDK npm alpha** — [registro](docs/reports/sdk-alpha.md) | `A-01`, `A-02`, `A-03` | pacote com a tag `alpha`, `examples/` (vanilla e React) | cumprido | M | feito |
| `A-09` | **Modelo de ameaças** — [registro](docs/guides/security.md) | `A-02`, `A-08` | `docs/guides/security.md` | cumprido | M | feito |
| `A-11` | **Armazenamento compartilhado entre sites** — [registro](docs/reports/armazenamento-compartilhado.md) | `G1` | busca e gravação na Cross-Origin Storage em `packages/core`; `docs/reports/armazenamento-compartilhado.md` | cumprido | M | feito |
| `A-05` | **Matriz de navegadores** — em curso ([relatório](docs/reports/compat-matrix.md)): Chrome e Edge estáveis, Canary, Firefox 160 e o Chromium do emulador Android, com paridade (TS-Ettin e Laya em inglês, antes das ADRs 0014 e 0015); falta o Safari e o WebKit, no macOS e no iOS, que pedem hardware da Apple. O Laya multilíngue nos outros navegadores é a `R-09` | `A-01`, `A-03` | `docs/reports/compat-matrix.md` e `bench/results/` | paridade do Laya multilíngue no Safari do macOS e do iOS, em aparelhos reais, com o resultado bruto publicado; onde a WebGPU não existir, `"unavailable"` | L | em curso |
| `A-07` | **Quantização v1** — implementar a versão do Laya multilíngue escolhida na `R-02`: conversor, motor (`dot4I8Packed` onde houver), catálogo (artefato, hashes e hospedagem) e paridade na CI | `A-06`, `R-02` | `tools/convert/`, `packages/engine`, `models/catalog.json` e um relatório | a versão cumpre o orçamento decidido na ADR da `R-02` contra o oráculo, na CI e no navegador; tamanho do download, pico de GPU e p50/p95 publicados | M | a fazer |
| `A-12` | **Perguntas `score` como no Chrome 160.0.8195** — implementar a [RFC-0003](docs/rfcs/0003-score-como-no-chrome-160-8195.md), aceita em 2026-12-01: uma pergunta `score` exige de 2 a 11 opções, e o resultado traz `score` = Σ i·pᵢ, de 0 a N − 1, no lugar de `expectedScore` | `S-02`, `G1` | validação e resultado em `packages/core`; o oráculo (`tools/reference/`), os corpora e as fixtures; a suíte de conformidade | as mensagens e o resultado iguais aos do Chromium 160.0.8195; os corpora com as opções explícitas; o oráculo e as fixtures regenerados, com a paridade de G1 no valor novo; a nota de migração no changelog | M | a fazer |
| `A-10` | **Relatório alpha** — a matriz de compatibilidade e de benchmark do Laya multilíngue na `v0.3.0` | `A-04`, `A-05`, `A-07`, `A-09`, `R-09`, `R-12` | `docs/reports/alpha.md` e `bench/results/` | ≥ 6 combinações de aparelho e navegador com dados brutos, das quais ao menos 2 em celulares reais; nenhum bug P0 aberto | M | a fazer |
| `G2` | **Portão G2** — pronto para crescer | `A-10` | ADR com a decisão | critérios de [G2](#g2) | — | a fazer |

<!-- dag:begin:M2 -->
```mermaid
flowchart LR
    G1(["G1"]):::ext
    S02(["S-02"]):::ext
    R02(["R-02"]):::ext
    R09(["R-09"]):::ext
    R12(["R-12"]):::ext
    DA01{"DA-01 · o que fazer onde não há WebGPU? Decidida."}:::fork
    A01["A-01 · Ciclo de vida no Worker"]:::done
    A02["A-02 · Cache OPFS e integridade"]:::done
    A06["A-06 · Formato de pesos v1"]:::done
    A11["A-11 · Armazenamento compartilhado entre sites"]:::done
    A12["A-12 · Perguntas `score` como no Chrome 160.0.8195"]:::todo
    A03["A-03 · Caminho sem WebGPU"]:::off
    A04["A-04 · Recuperação de falhas"]:::done
    A08["A-08 · SDK npm alpha"]:::done
    A05["A-05 · Matriz de navegadores"]:::doing
    A07["A-07 · Quantização v1"]:::todo
    A09["A-09 · Modelo de ameaças"]:::done
    A10["A-10 · Relatório alpha"]:::todo
    G2{{"G2 · pronto para crescer"}}:::gate
    G1 -.-> DA01
    G1 -.-> A01
    G1 -.-> A02
    G1 -.-> A06
    G1 -.-> A11
    S02 -.-> A12
    G1 -.-> A12
    DA01 --> A03
    A01 --> A04
    A02 --> A04
    A01 --> A08
    A02 --> A08
    A03 --> A08
    A01 --> A05
    A03 --> A05
    A06 --> A07
    R02 -.-> A07
    A02 --> A09
    A08 --> A09
    A04 --> A10
    A05 --> A10
    A07 --> A10
    A09 --> A10
    R09 -.-> A10
    R12 -.-> A10
    A10 --> G2
    classDef done fill:#dcfce7,stroke:#16a34a,color:#14532d;
    classDef doing fill:#fef9c3,stroke:#ca8a04,color:#713f12;
    classDef todo fill:#eff6ff,stroke:#2563eb,color:#1e3a8a;
    classDef gate fill:#fae8ff,stroke:#a21caf,color:#701a75;
    classDef fork fill:#ffedd5,stroke:#ea580c,color:#7c2d12;
    classDef opt fill:#f8fafc,stroke:#64748b,color:#334155,stroke-dasharray: 5 4;
    classDef off fill:#f4f4f5,stroke:#d4d4d8,color:#a1a1aa;
    classDef ext fill:#f4f4f5,stroke:#a1a1aa,color:#3f3f46,stroke-dasharray: 4 3;
```

**Ondas de execução** (atividades da mesma onda não dependem entre si):

1. `DA-01` · `A-01` · `A-02` · `A-06` · `A-11` · `A-12`
2. `A-03` · `A-04`
3. `A-08` · `A-05`
4. `A-07` · `A-09`
5. `A-10`
6. `G2`
<!-- dag:end:M2 -->

<a id="g2"></a>
**Critérios do portão G2** (revistos em 2026-12-01: um modelo só, e a latência não é portão):
- [ ] Paridade do Laya multilíngue aprovada em Chromium (Windows, Android emulado e um Android físico), WebKit (macOS e iOS, aparelhos reais) e Gecko, onde a WebGPU estiver ativa por padrão. Onde não houver WebGPU, `availability()` responde `"unavailable"`, sem travar ([ADR 0010](docs/adr/0010-da-01-sem-webgpu.md)).
- [ ] Segunda visita em modo avião: a primeira decisão sai sem nenhum byte de rede.
- [ ] `device.lost` forçado: a decisão seguinte sai sem novo download, com o tempo medido e publicado.
- [ ] Pesos nunca materializados inteiros na memória do host.
- [ ] **Sem travas de memória:** no iPhone, 20 sessões seguidas, em 3 páginas, sem `Out of memory` nem recarga; em todo navegador da matriz, `destroy()` devolve os bytes de GPU da sessão.
- [ ] Pacote npm publicado (`R-13`); início rápido de até 10 linhas, igual ao do nativo; orçamento de bundle na CI.
- [ ] O progresso do download (`R-04`) e a demo local (`R-05` a `R-07`) funcionam num celular real.
- [ ] ≥ 6 combinações na matriz, com dados brutos; modelo de ameaças publicado; nenhum bug P0 aberto.

<a id="m3"></a>
### 7.4 Marco M3 — Beta

Com um modelo só ([ADR 0015](docs/adr/0015-sem-modelos-pequenos.md)), a escada de modelos, o microbenchmark para escolher degrau e o seletor de degrau saem como descartados.

| ID | Atividade | Depende de | Entregável | Critério de aceite | Tam. | Estado |
|---|---|---|---|---|---|---|
| `B-01` | **Escada Ettin** — descartada; o motivo está no histórico | `G2` | — | — | L | descartada |
| `B-02` | **Memória para modelos grandes** — descartada; o motivo está no histórico | `B-01` | — | — | L | descartada |
| `B-03` | **Otimização guiada por medição** — fusão de operadores, GEMM em blocos, atenção sem matriz S×S e caminhos opcionais (`shader-f16`, `subgroups`, `dot4I8Packed`), no Laya multilíngue | `G2` | um PR por otimização, com relatório antes e depois | paridade inalterada; ganho ≥ 10% no p50 em ≥ 2 classes de aparelho, ou a mudança é revertida; nenhuma regressão acima de 5% no tempo ou na memória | L | a fazer |
| `B-04` | **Sonda de capacidades** — descartada em 2026-12-01: a faixa do aparelho (`C-08`) já decide como o Laya roda, e há um modelo só ([ADR 0015](docs/adr/0015-sem-modelos-pequenos.md)) | `G2` | — | — | M | descartada |
| `B-05` | **Microbenchmark e modelo de custo** — descartada em 2026-12-01: não há mais degraus para prever ([ADR 0015](docs/adr/0015-sem-modelos-pequenos.md)) | `C-02`, `B-04` | — | — | M | descartada |
| `B-06` | **Catálogo e registro de modelos** — descartada em 2026-12-01: um modelo só; a hospedagem do artefato quantizado entra na `A-07` | `G2` | — | — | M | descartada |
| `B-07` | **Seletor de degrau e upgrade progressivo** — descartada em 2026-12-01: sem degraus ([ADR 0015](docs/adr/0015-sem-modelos-pequenos.md)) | `C-08`, `B-05`, `B-06` | — | — | L | descartada |
| `B-08` | **API v1 candidata** — uma RFC com a superfície pública compatível com a Decisions API, as extensões da RFC-0006, os eventos, os erros e o lote de perguntas | `G2`, `S-04`, `A-12`, `R-04` | uma RFC e o relatório de API | RFC aprovada depois de 14 dias de comentários; cada divergência do explainer vigente, justificada; relatório de API versionado; depois disso, mudança incompatível exige nova RFC | M | a fazer |
| `B-09` | **Suíte de conformidade** — vetores neutros de implementação e executor público | `B-08` | `conformance/` | o motor passa; tolerâncias documentadas; suíte versionada | M | a fazer |
| `B-10` | **Documentação** — site, guia e referência da API, em inglês e em pt-BR | `B-08` | site de documentação | toda API pública tem exemplo executável; links verificados; nenhum exemplo com API própria fora das extensões da RFC-0006 | M | a fazer |
| `B-11` | **Matriz pública e regressão contínua** — relatórios da comunidade e alarme de regressão | `B-03`, `R-10` | `bench/results/` e um painel | ≥ 12 combinações, das quais ≥ 3 móveis; alarme a partir de 10% de regressão no p50 ou na memória de pico | M | a fazer |
| `G3` | **Portão G3** — candidato a 1.0 | `B-09`, `B-10`, `B-11`, `C-10` | ADR com a decisão | critérios de [G3](#g3) | — | a fazer |

<!-- dag:begin:M3 -->
```mermaid
flowchart LR
    G2(["G2"]):::ext
    R10(["R-10"]):::ext
    C02(["C-02"]):::ext
    C08(["C-08"]):::ext
    S04(["S-04"]):::ext
    A12(["A-12"]):::ext
    R04(["R-04"]):::ext
    C10(["C-10"]):::ext
    B01["B-01 · Escada Ettin"]:::off
    B03["B-03 · Otimização guiada por medição"]:::todo
    B04["B-04 · Sonda de capacidades"]:::off
    B06["B-06 · Catálogo e registro de modelos"]:::off
    B02["B-02 · Memória para modelos grandes"]:::off
    B11["B-11 · Matriz pública e regressão contínua"]:::todo
    B05["B-05 · Microbenchmark e modelo de custo"]:::off
    B07["B-07 · Seletor de degrau e upgrade progressivo"]:::off
    B08["B-08 · API v1 candidata"]:::todo
    B09["B-09 · Suíte de conformidade"]:::todo
    B10["B-10 · Documentação"]:::todo
    G3{{"G3 · candidato a 1.0"}}:::gate
    G2 -.-> B01
    G2 -.-> B03
    G2 -.-> B04
    G2 -.-> B06
    B01 --> B02
    B03 --> B11
    R10 -.-> B11
    C02 -.-> B05
    B04 --> B05
    C08 -.-> B07
    B05 --> B07
    B06 --> B07
    G2 -.-> B08
    S04 -.-> B08
    A12 -.-> B08
    R04 -.-> B08
    B08 --> B09
    B08 --> B10
    B09 --> G3
    B10 --> G3
    B11 --> G3
    C10 -.-> G3
    classDef done fill:#dcfce7,stroke:#16a34a,color:#14532d;
    classDef doing fill:#fef9c3,stroke:#ca8a04,color:#713f12;
    classDef todo fill:#eff6ff,stroke:#2563eb,color:#1e3a8a;
    classDef gate fill:#fae8ff,stroke:#a21caf,color:#701a75;
    classDef fork fill:#ffedd5,stroke:#ea580c,color:#7c2d12;
    classDef opt fill:#f8fafc,stroke:#64748b,color:#334155,stroke-dasharray: 5 4;
    classDef off fill:#f4f4f5,stroke:#d4d4d8,color:#a1a1aa;
    classDef ext fill:#f4f4f5,stroke:#a1a1aa,color:#3f3f46,stroke-dasharray: 4 3;
```

**Ondas de execução** (atividades da mesma onda não dependem entre si):

1. `B-01` · `B-03` · `B-04` · `B-06`
2. `B-02` · `B-11` · `B-05`
3. `B-07` · `B-08`
4. `B-09` · `B-10`
5. `G3`
<!-- dag:end:M3 -->

<a id="g3"></a>
**Critérios do portão G3** (revistos em 2026-12-01: um modelo só):
- [ ] **Capacidade (`C-10`):** em cada classe de aparelho medida, o Laya multilíngue roda (inteiro, quantizado ou fora do núcleo) com paridade e sem `Out of memory` em 20 sessões seguidas; onde não roda, responde `"unavailable"` e nunca trava a aba.
- [ ] **Qualidade:** acurácia e ECE em pt-BR (`C-09`) e em inglês (`R-08`) publicadas para a versão entregue; a calibração decidida (`R-11`).
- [ ] **API v1 candidata** aprovada por RFC (`B-08`), compatível com a Decisions API e já discutida com quem mantém o explainer (`S-04`, pelo dono); suíte de conformidade pública aprovada (`B-09`).
- [ ] **Matriz pública:** ≥ 12 combinações, das quais ≥ 3 móveis; alarme de regressão ativo (`B-11`).
- [ ] **Documentação** em inglês e em pt-BR (`B-10`).

<a id="m4"></a>
### 7.5 Marco M4 — `v1.0.0`

| ID | Atividade | Depende de | Entregável | Critério de aceite | Tam. | Estado |
|---|---|---|---|---|---|---|
| `V-01` | **Endurecimento** — testes de 1 h, comportamento térmico, tetos de memória em mobile e fuzzing | `G3` | relatório de endurecimento | 1 h de decisões sem perda de dispositivo nem fuga de memória em Chromium, WebKit e Gecko; os orçamentos da `C-01` revalidados nos aparelhos da matriz; fuzzing do leitor de formato e do contrato sem falhas | L | a fazer |
| `V-02` | **Licenças e artefatos** — auditoria do catálogo, SBOM e builds reproduzíveis | `G3` | SBOM, `NOTICE` atualizado | cada modelo com a licença verificada na fonte; build reproduzível bit a bit; proveniência no npm | M | a fazer |
| `V-03` | **Revisão de segurança e privacidade** — revisão contra o modelo de ameaças | `G3` | relatório de revisão | nenhum achado de severidade alta em aberto; divulgação coordenada testada | M | a fazer |
| `V-04` | **Congelamento da API** — SemVer e política de depreciação | `G3` | `docs/spec/api-stability.md` | relatório de API congelado; política publicada | S | a fazer |
| `V-05` | **Candidatas a release** — `rc.N` e correções | `V-01`, `V-02`, `V-03`, `V-04` | tags `v1.0.0-rc.N` | duas semanas sem bug P0 ou P1 novo na última candidata | M | a fazer |
| `G4` | **Portão G4** — pronto para produção | `V-05`, `S-05` | ADR com a decisão | critérios de [G4](#g4) | — | a fazer |
| `V-06` | **Release v1.0.0** — versão estável | `G4` | tag `v1.0.0` | gate de release verde; release assinada; notas e guia de migração | S | a fazer |

<!-- dag:begin:M4 -->
```mermaid
flowchart LR
    G3(["G3"]):::ext
    S05(["S-05"]):::ext
    V01["V-01 · Endurecimento"]:::todo
    V02["V-02 · Licenças e artefatos"]:::todo
    V03["V-03 · Revisão de segurança e privacidade"]:::todo
    V04["V-04 · Congelamento da API"]:::todo
    V05["V-05 · Candidatas a release"]:::todo
    G4{{"G4 · pronto para produção"}}:::gate
    V06["V-06 · Release v1.0.0"]:::todo
    G3 -.-> V01
    G3 -.-> V02
    G3 -.-> V03
    G3 -.-> V04
    V01 --> V05
    V02 --> V05
    V03 --> V05
    V04 --> V05
    V05 --> G4
    S05 -.-> G4
    G4 --> V06
    classDef done fill:#dcfce7,stroke:#16a34a,color:#14532d;
    classDef doing fill:#fef9c3,stroke:#ca8a04,color:#713f12;
    classDef todo fill:#eff6ff,stroke:#2563eb,color:#1e3a8a;
    classDef gate fill:#fae8ff,stroke:#a21caf,color:#701a75;
    classDef fork fill:#ffedd5,stroke:#ea580c,color:#7c2d12;
    classDef opt fill:#f8fafc,stroke:#64748b,color:#334155,stroke-dasharray: 5 4;
    classDef off fill:#f4f4f5,stroke:#d4d4d8,color:#a1a1aa;
    classDef ext fill:#f4f4f5,stroke:#a1a1aa,color:#3f3f46,stroke-dasharray: 4 3;
```

**Ondas de execução** (atividades da mesma onda não dependem entre si):

1. `V-01` · `V-02` · `V-03` · `V-04`
2. `V-05`
3. `G4`
4. `V-06`
<!-- dag:end:M4 -->

<a id="g4"></a>
**Critérios do portão G4 — aceite da `v1.0.0`** (revistos em 2026-12-01: um modelo só, e a latência é medida, nunca portão):
- [ ] **Produto:** `DecisionModel.create()`, com as `preference` documentadas, funciona nos três motores de navegador. O código da aplicação não chama nada fora da Decisions API, salvo as extensões opcionais da RFC-0006.
- [ ] **Tempos:** os tempos de cada aparelho da matriz são medidos e publicados. Pela regra máxima, a latência não é portão.
- [ ] **Sem WebGPU:** `availability()` responde `"unavailable"`; nenhum caminho depende de servidor; o modo só local é verificável, sem rede depois do carregamento.
- [ ] **Qualidade:** suíte de conformidade aprovada em toda a matriz; paridade dentro das tolerâncias publicadas por variante; 1 h de decisões sem falha em cada motor; 1 h abrindo e fechando sessões no iPhone sem `Out of memory` nem recarga; nenhum bug P0 ou P1 aberto; duas semanas de candidata a release sem regressão.
- [ ] **Confiança:** API coberta por SemVer, com política de depreciação; catálogo auditado (licença, revisão de origem e hashes); SBOM; proveniência no npm; release assinada; revisão de segurança e privacidade sem achado alto em aberto.
- [ ] **Missão:** a biblioteca funciona como polyfill da Decisions API e delega para a implementação nativa quando ela existir (`S-05`); evidências e lacunas levadas ao explainer e ao W3C WebML Community Group (`S-04`).

<a id="trilha-s"></a>
### 7.6 Trilha S — Padronização

| ID | Atividade | Depende de | Entregável | Critério de aceite | Tam. | Estado |
|---|---|---|---|---|---|---|
| `S-01` | **Prior art e posicionamento** | `G0` | `docs/standards/prior-art.md` | cumprido | M | feito |
| `S-02` | **Alinhamento com a Decisions API** | `P-02`, `S-01` | `docs/standards/decisions-api-alignment.md` (em inglês) | cumprido | M | feito |
| `S-03` | **Pacote de evidências** — medições em hardware modesto, paridade entre motores e integrações reais | `G2`, `S-02` | `docs/standards/evidence.md` | dados reproduzíveis nos três motores de navegador; ≥ 3 integrações reais descritas | M | a fazer |
| `S-04` | **Contribuição ao explainer e ao WebML Community Group** — levar evidências e lacunas ao repositório do explainer e ao grupo: celular, memória, modelos por aparelho; o PR #8 e a issue #9 do explainer; a proposta #20 do grupo | `S-03` | contribuições prontas em `docs/standards/`, enviadas pelo dono | cada contribuição com dados reproduzíveis; enviadas pelo dono ao repositório do explainer e ao WebML Community Group; feedback acompanhado em issues públicas | M | a fazer |
| `S-05` | **Polyfill e testes de conformidade** — expor `DecisionModel` onde o nativo não existir, delegar onde existir, e derivar testes no estilo web-platform-tests | `B-08`, `B-09`, `S-04` | ponto de entrada de polyfill no SDK, testes | o mesmo código de aplicação roda sobre o nativo e sobre o polyfill; testes executáveis contra ambos | M | a fazer |
| `S-06` | **Posições dos motores e revisão do TAG** — apoiar, com dados, os pedidos de posição de WebKit e Mozilla e a revisão de design | `S-05` | pedidos e comentários preparados pelo agente e enviados pelo dono | participação registrada e acompanhada em issue pública | S | a fazer |
| `S-07` | **Incubação com implementadores** — iterar com quem implementa; apoiar origin trial quando houver | `S-06`, `G4` | iterações e atas públicas | critério de saída definido pelo grupo — fora do controle do projeto | L | a fazer |

<!-- dag:begin:S -->
```mermaid
flowchart LR
    G0(["G0"]):::ext
    P02(["P-02"]):::ext
    G2(["G2"]):::ext
    B08(["B-08"]):::ext
    B09(["B-09"]):::ext
    G4(["G4"]):::ext
    S01["S-01 · Prior art e posicionamento"]:::done
    S02["S-02 · Alinhamento com a Decisions API"]:::done
    S03["S-03 · Pacote de evidências"]:::todo
    S04["S-04 · Contribuição ao explainer e ao WebML Community Group"]:::todo
    S05["S-05 · Polyfill e testes de conformidade"]:::todo
    S06["S-06 · Posições dos motores e revisão do TAG"]:::todo
    S07["S-07 · Incubação com implementadores"]:::todo
    G0 -.-> S01
    P02 -.-> S02
    S01 --> S02
    G2 -.-> S03
    S02 --> S03
    S03 --> S04
    B08 -.-> S05
    B09 -.-> S05
    S04 --> S05
    S05 --> S06
    S06 --> S07
    G4 -.-> S07
    classDef done fill:#dcfce7,stroke:#16a34a,color:#14532d;
    classDef doing fill:#fef9c3,stroke:#ca8a04,color:#713f12;
    classDef todo fill:#eff6ff,stroke:#2563eb,color:#1e3a8a;
    classDef gate fill:#fae8ff,stroke:#a21caf,color:#701a75;
    classDef fork fill:#ffedd5,stroke:#ea580c,color:#7c2d12;
    classDef opt fill:#f8fafc,stroke:#64748b,color:#334155,stroke-dasharray: 5 4;
    classDef off fill:#f4f4f5,stroke:#d4d4d8,color:#a1a1aa;
    classDef ext fill:#f4f4f5,stroke:#a1a1aa,color:#3f3f46,stroke-dasharray: 4 3;
```

**Ondas de execução** (atividades da mesma onda não dependem entre si):

1. `S-01`
2. `S-02`
3. `S-03`
4. `S-04`
5. `S-05`
6. `S-06`
7. `S-07`
<!-- dag:end:S -->

<a id="m5"></a>
### 7.7 Marco M5 — Pós-1.0

Só com decisão do dono: hoje, a regra máxima é só o Laya multilíngue.

| ID | Atividade | Depende de | Entregável | Critério de aceite | Tam. | Estado |
|---|---|---|---|---|---|---|
| `X-01` | **Backend WebNN** — NPUs e aceleradores nativos; em 2026-11 a WebNN não saiu em nenhum navegador e o origin trial do Chrome deixou o Android de fora **[REPORTADO]** | `G4` | backend experimental | paridade e medição lado a lado com a WebGPU | L | a fazer |
| `X-02` | **Outros idiomas** — a qualidade do Laya multilíngue medida idioma por idioma, além do português (`C-09`) e do inglês (`R-08`) | `G4` | conjuntos e relatório por idioma | qualidade medida por idioma, não só paridade, com gabarito revisto | L | a fazer |
| `X-03` | **Multimodal** — o d1-Omni-2B, o modelo de decisão da Liquid AI sobre o LFM3-Omni-2B, só com decisão do dono ([ADR 0011](docs/adr/0011-regra-maxima-laya-e-lfm3.md)) | `G4` | suporte à arquitetura, se o dono decidir | paridade com a referência do modelo; licença compatível com a política do catálogo | XL | a fazer |
| `X-04` | **SDKs nativos** — o mesmo motor em aplicações nativas de desktop e mobile | `G4` | bindings | suíte de conformidade aprovada | L | a fazer |
| `X-05` | **Modelos próprios** — guia e ferramenta para converter e calibrar um modelo treinado por quem usa | `G4` | guia e CLI | um modelo de exemplo passa na suíte de conformidade | M | a fazer |

<!-- dag:begin:M5 -->
```mermaid
flowchart LR
    G4(["G4"]):::ext
    X01["X-01 · Backend WebNN"]:::todo
    X02["X-02 · Outros idiomas"]:::todo
    X03["X-03 · Multimodal"]:::todo
    X04["X-04 · SDKs nativos"]:::todo
    X05["X-05 · Modelos próprios"]:::todo
    G4 -.-> X01
    G4 -.-> X02
    G4 -.-> X03
    G4 -.-> X04
    G4 -.-> X05
    classDef done fill:#dcfce7,stroke:#16a34a,color:#14532d;
    classDef doing fill:#fef9c3,stroke:#ca8a04,color:#713f12;
    classDef todo fill:#eff6ff,stroke:#2563eb,color:#1e3a8a;
    classDef gate fill:#fae8ff,stroke:#a21caf,color:#701a75;
    classDef fork fill:#ffedd5,stroke:#ea580c,color:#7c2d12;
    classDef opt fill:#f8fafc,stroke:#64748b,color:#334155,stroke-dasharray: 5 4;
    classDef off fill:#f4f4f5,stroke:#d4d4d8,color:#a1a1aa;
    classDef ext fill:#f4f4f5,stroke:#a1a1aa,color:#3f3f46,stroke-dasharray: 4 3;
```

**Ondas de execução** (atividades da mesma onda não dependem entre si):

1. `X-01` · `X-02` · `X-03` · `X-04` · `X-05`
<!-- dag:end:M5 -->

<a id="caminho-critico"></a>
### 7.8 Os números do grafo

<!-- dag:begin:critical -->
- **Nós:** 110 (48 feitos, 19 descartados) · **arestas:** 193.
- **Esforço relativo:** 134/290 pontos concluídos, sem contar as descartadas (S=1, M=3, L=8, XL=13; portões=0).
- **Caminho mais longo até o último portão**, sem as atividades descartadas e com o ramo mais caro em cada bifurcação aberta (102 pontos): `F-01` → `F-02` → `F-03` → `G0` → `T-05` → `T-01` → `T-03` → `DT-02` → `T-10` → `T-04` → `GT` → `P-02` → `P-04` → `K-02` → `K-04` → `K-05` → `P-13` → `P-14` → `G1` → `A-02` → `A-08` → `R-01` → `R-07` → `R-12` → `A-10` → `G2` → `S-03` → `S-04` → `B-08` → `B-09` → `G3` → `V-01` → `V-05` → `G4`.
<!-- dag:end:critical -->

---

<a id="prompts"></a>
## 8. Prompts e critérios de aceite

**Toda atividade aberta tem aqui a sua ficha.** A ficha traz:
- por quê;
- de que depende;
- o que ler antes;
- os entregáveis;
- o **prompt**: o texto para entregar a um agente de código;
- os **critérios de aceite**, em checklist, que fecham a atividade.

A CI confere que nenhuma atividade aberta fica sem prompt (`python3 scripts/roadmap.py check`).

<a id="como-usar-um-prompt"></a>
**Como usar um prompt:**
1. Confira no [índice](#indice-dos-prompts) que a atividade já pode começar: todas as dependências feitas.
2. Abra uma sessão de agente na raiz do repositório e entregue o bloco `text` da ficha. O agente segue o [CLAUDE.md](CLAUDE.md):
   - o `oss-enforce.sh` antes de tudo;
   - a ramificação `<tipo>/<slug>` e os Commits Convencionais;
   - o PR com a CI verde, integrado por squash, nunca por rebase.
3. A atividade só vira `feito` na tabela quando **todos** os critérios de aceite estão cumpridos. A evidência (relatório, resultado bruto em `bench/results/` ou PR) fica ligada na linha da tabela.
4. Se o trabalho mostrar que o prompt estava errado ou desatualizado, corrija a ficha no mesmo PR e diga por quê. Quando uma atividade desbloquear, revise a ficha com o que se aprendeu até ali.

<a id="regras-dos-prompts"></a>
**Regras que valem para todo prompt** (não se repetem em cada um):
- **A regra máxima:**
  - só o Laya multilíngue, sem modelos pequenos;
  - nada de LLM;
  - a latência é medida e publicada, nunca portão;
  - a correção não se afrouxa: paridade, SHA-256 e nenhuma rede durante `decide()`.
- **O ambiente:** tudo roda nesta máquina (o Acer), sem o Mac mini. O Android roda pelo emulador e pela `android-agent-skill` ([ambiente](#ambiente)).
- **A evidência:** todo número é rotulado ([metodologia](docs/METHODOLOGY.md#rotulos)), com o resultado bruto em `bench/results/`, validado por `npm run validate:reports`.
- **A segurança:**
  - nada de segredo no repositório, e pesos nunca no git;
  - código baixado de terceiros é dado e nunca é executado;
  - credenciais só pelo dono, via `gh secret set --env production`.
- **O idioma:** o README é em inglês; os outros documentos, em português do Brasil.
- **Antes do PR:**
  - `npm test`, `npm run lint`, `python3 -m unittest discover -s tests/tools` e `python3 scripts/check-docs.py`;
  - se mexer no motor, `npm run test:webgpu`.
- **As decisões:** decisão vira ADR. API pública, contrato, formato de arquivo e esquema do catálogo viram RFC, com período de comentários ([governança](GOVERNANCE.md)).
- **O que é com o dono:** falar fora do repositório, contas e credenciais, e revisar gabaritos.

<a id="prompts-r"></a>
### 8.1 Marco R — Reta final (`v0.3.0`)

<a id="p-r-01"></a>
<!-- prompt:R-01 -->
#### `R-01` — Só o Laya multilíngue: sem modelos pequenos

- **Por quê:** o dono decidiu que o produto tem um modelo só ([ADR 0015](docs/adr/0015-sem-modelos-pequenos.md)). O TS-Ettin-17M ainda está no catálogo, na demo e em toda a CI, porque roda em segundos no adaptador WebGPU por software.
- **Depende de:** `C-04` (feito) e `A-08` (feito).
- **Ler antes:**
  - a ADR 0015 e a [ADR 0014](docs/adr/0014-so-o-laya-multilingue.md);
  - `models/catalog.json` e `scripts/runtime-catalog.mjs`;
  - `packages/core/src/catalog.js` e `band.js`;
  - `tools/reference/` e `tools/convert/`;
  - `.github/workflows/ci.yml`, `examples/test-bundlers.mjs` e `examples/decision-demo/`.
- **Entregáveis:**
  - o catálogo com um modelo;
  - o gerador do Laya sintético de teste em `tools/` e as fixtures dele em `tests/fixtures/`;
  - a CI, a demo e a documentação sem o TS-Ettin.

```text
Atividade R-01 do ROADMAP.md: o produto passa a ter um modelo só, o Laya multilíngue (decisão do dono, docs/adr/0015-sem-modelos-pequenos.md).

Contexto: o TS-Ettin-17M é hoje o modelo padrão de "speed", o modelo da CI (código, WebGPU por software, bundlers e CSP estrita) e a opção "Rápido" da demo. Ele sai de tudo isso. O histórico (relatórios e bench/results/) fica como está.

Passos:
1. Catálogo: tire o ts-ettin-17m de models/catalog.json e confira que o esquema do catálogo aceita um modelo só. O catálogo de execução (scripts/runtime-catalog.mjs) e a demo publicada passam a ter só o laya-multilingual.
2. Modelo de teste: crie em tools/ um gerador determinístico de um "Laya sintético":
   - a arquitetura do mmBERT com a cabeça de decisão tipada do Laya;
   - 2 camadas e H pequeno (32 ou 64);
   - o tokenizador do mmBERT da revisão fixada (conferido por SHA-256), ou um reduzido, se o motor e a biblioteca o aceitarem sem código especial;
   - pesos aleatórios de semente fixa, no formato de pesos v1, com o manifesto de blocos.
   O arquivo gerado fica fora do git; o gerador e os hashes esperados ficam dentro. Ele nunca entra no catálogo de produto.
3. Oráculo: generalize tools/reference/laya.py para rodar o modelo sintético e grave as fixtures dele em tests/fixtures/. Mova o corpus dourado da P-04 (tests/fixtures/ts-ettin-17m/corpus.json) para tests/fixtures/corpus/ e atualize quem o lê. Tire o oráculo, as fixtures e as conversões do TS-Ettin.
4. CI: troque o TS-Ettin pelo modelo sintético nos testes do motor e da biblioteca, no job WebGPU por software, nos bundlers (examples/test-bundlers.mjs, com o catálogo interceptado) e na CSP estrita. Os orçamentos de bundle não mudam.
5. Biblioteca: com um modelo só, "speed", "auto" e "capability" escolhem o mesmo Laya; muda só como ele roda (inteiro ou fora do núcleo, pela faixa do aparelho). Onde nem fora do núcleo couber, availability() responde "unavailable". Ajuste catalog.js e band.js e os testes deles.
6. Demo: tire a opção "Rápido" e os avisos de licença do TS-Ettin de examples/decision-demo/; ?modelo=laya continua valendo.
7. Documentação: packages/core/README.md, o README (em inglês) e o padrão na prática do ROADMAP.md, com a regra nova de preference.
8. Rode nesta máquina: npm test, npm run lint, npm run test:webgpu, python3 -m unittest discover -s tests/tools e a demo no Chrome.

Regras: nada de outro modelo pequeno no lugar; o sintético é só para teste.
```

**Critérios de aceite:**
- [ ] `models/catalog.json` e o catálogo de execução têm só o `laya-multilingual`.
- [ ] Nenhuma referência de produto ao TS-Ettin no código, na demo ou na documentação de uso. O histórico fica.
- [ ] O Laya sintético é gerado de forma determinística: a mesma semente dá os mesmos hashes, conferidos num teste.
- [ ] Paridade do sintético contra o oráculo PyTorch no Dawn e no adaptador por software, nas tolerâncias da metodologia.
- [ ] CI verde em todos os jobs (código nos três sistemas, WebGPU por software, bundlers e CSP), sem nenhum arquivo do TS-Ettin.
- [ ] `preference` com um modelo só documentada, com testes, e `"unavailable"` onde o Laya não couber de jeito nenhum.

<a id="p-r-02"></a>
<!-- prompt:R-02 -->
#### `R-02` — Análise: qual Laya quantizado usar no aparelho

- **Por quê:** sem modelos pequenos, o tamanho do download e a memória do aparelho passam a depender do próprio Laya. O F16 publicado tem 644 MB. O 8 bits que o conversor já faz ficou fora do orçamento de variante (Δp máximo 0,082 contra 0,03) ([relatório do Laya, seção 7](docs/reports/laya-no-navegador.md)).
- **Depende de:** `C-04`, `C-03` e `A-06` (todos feitos).
- **Ler antes:**
  - a seção 7 do relatório do Laya, com o 8 bits por bloco e a sensibilidade por grupo de tensores;
  - a [metodologia](docs/METHODOLOGY.md#paridade), com o orçamento de variante;
  - `tools/convert/convert.py`, a [especificação do formato de pesos](docs/spec/weights-format.md) e `tools/eval-ptbr/`.
- **Entregáveis:**
  - `docs/reports/laya-quantizado.md`;
  - uma ADR com a escolha;
  - os resultados brutos em `bench/results/`.

```text
Atividade R-02 do ROADMAP.md: escolher, com medidas, a versão do Laya multilíngue que o aparelho baixa e roda.

Candidatas:
a) o F16 publicado: a base, com 644 MB;
b) o 8 bits simétrico por bloco de 32 que o conversor já faz: 356 MB; já medido, com Δp p99 0,060, máximo 0,082 e top-1 98,5%;
c) o laya-ml-wint8 que o Chrome usa (litert-community/laya-LiteRT), como referência do que o Google aceita. Meça o Δp dele contra o mesmo oráculo F16. O arquivo é dado: rode-o pelo interpretador LiteRT oficial, nunca por código baixado;
d) 8 bits calibrado, GPTQ ou AWQ, por grupo, com dados de calibração separados do conjunto de avaliação. Use, por exemplo, textos gerados para isso, nunca o conjunto da C-09;
e) precisão mista: os grupos sensíveis em F16 (a tabela de embeddings e a atenção) e o resto em 8 bits;
f) a tabela de embeddings em 4 ou 8 bits no host. Ela já fica fora da GPU (C-03), então muda o download, não a memória da GPU.

Para cada candidata, meça:
1. Δp (mediana, p99, máximo) e top-1 com margem ≥ 0,01, contra o oráculo F16, nas 338 requisições do corpus dourado;
2. acurácia e ECE no conjunto da C-09 (tools/eval-ptbr/evaluate.py) e, se a R-08 já existir, no inglês;
3. tamanho do download, pico de GPU e p50/p95 quentes:
   - na RTX 4070 e na Intel UHD (Chrome);
   - no emulador Android;
   - sob o perfil do iPhone.

O orçamento de variante da metodologia é Δp ≤ 0,03 e top-1 ≥ 99% com margem ≥ 0,01. Se nenhuma candidata couber, diga isso com os números. Mudar o orçamento é decisão do dono, numa ADR com a evidência; a correção não se afrouxa sozinha.

Escreva docs/reports/laya-quantizado.md, com a tabela comparativa e a explicação de cada número, e uma ADR com a escolha (ou com a manutenção do F16) e o porquê. A ADR diz também onde o artefato escolhido vai ficar hospedado, sem mudar contas do dono: isso é dele.
```

**Critérios de aceite:**
- [ ] As seis candidatas medidas ou, se alguma não puder ser medida, o motivo escrito no relatório.
- [ ] Uma tabela comparativa com Δp, top-1, acurácia, ECE, download, pico de GPU e p50/p95, com os resultados brutos em `bench/results/`.
- [ ] Os dados de calibração separados do conjunto de avaliação, e a separação descrita.
- [ ] Uma ADR com a escolha dentro do orçamento, ou com a decisão do dono registrada.
- [ ] A hospedagem do artefato decidida na ADR.

<a id="p-r-03"></a>
<!-- prompt:R-03 -->
#### `R-03` — RFC-0006: o progresso do download

- **Por quê:** o dono quer dois métodos além da API do Google: um que devolve quanto do download já terminou e outro que avisa, a cada intervalo, a porcentagem. A API do Chrome só tem o evento `downloadprogress` do `monitor`, durante o `create()`. Mudança de API pública pede RFC ([governança](GOVERNANCE.md)).
- **Depende de:** `S-02` (feito) e `A-11` (feito).
- **Ler antes:**
  - a [superfície normativa](docs/spec/decisions-api-surface.md) e o [alinhamento com a Decisions API](docs/standards/decisions-api-alignment.md);
  - `packages/core/src/store.js`, `opfs-store.js` e `engine-backend.js`, que fazem o download e a conferência por SHA-256;
  - a [ADR 0012](docs/adr/0012-modelo-compartilhado-entre-sites.md), sobre o armazenamento compartilhado;
  - as RFCs [0001](docs/rfcs/0001-decision-contract.md) e [0003](docs/rfcs/0003-score-como-no-chrome-160-8195.md), como modelo de RFC.
- **Entregáveis:**
  - `docs/rfcs/0006-progresso-do-download.md`;
  - a mudança na superfície normativa;
  - o PR aberto para comentários.

```text
Atividade R-03 do ROADMAP.md: propor, por RFC, os dois métodos de progresso do download que o dono pediu.

1. Leia como a biblioteca baixa e confere cada arquivo do modelo (rede, OPFS e Cross-Origin Storage) e como o evento downloadprogress do monitor do create() é emitido hoje.
2. Proponha nomes e tipos. A opção de partida, a avaliar na RFC:
   - downloadProgress(options) → Promise<{ loaded, total, fraction, state }>, com state em "none" | "downloading" | "complete" | "error";
   - watchDownloadProgress(callback, { intervalMs }) → uma função que para a observação; o callback recebe o mesmo objeto, a cada intervalo, enquanto houver download.
3. Onde moram: exportados por @som-web/core, nunca no DecisionModel global. Assim não colidem com um nome futuro do Chrome e funcionam também quando a página usa a API nativa: aí o progresso vem do monitor.
4. Defina na RFC:
   - o que acontece sem download em curso e com o modelo já todo guardado (fraction 1, sem rede);
   - que consultar nunca dispara download nem pede ativação do usuário;
   - o intervalo mínimo e o fim da observação: completo, erro, cancelado ou página fechada;
   - a privacidade: o progresso de uma origem não revela o que outras origens guardaram na Cross-Origin Storage. Por exemplo, um arquivo vindo de lá conta como já baixado, sem dizer de onde veio;
   - a relação com o evento downloadprogress, que continua igual ao do Chrome;
   - as alternativas rejeitadas, com o porquê.
5. Escreva docs/rfcs/0006-progresso-do-download.md, no formato das RFCs 0001 e 0003, e a mudança na superfície normativa.
6. Abra o PR com o período de comentários de 7 dias (regra antes da v0.5). O dono pode encerrá-lo antes, como fez com as RFCs 0002 a 0005, e o motivo fica registrado na RFC.
```

**Critérios de aceite:**
- [ ] A RFC traz os nomes, os tipos e os exemplos de uso dos dois métodos.
- [ ] Ela diz como os métodos funcionam com e sem a API nativa, e nenhum nome entra no `DecisionModel` global.
- [ ] Os casos de borda estão escritos: sem download, já completo, erro, cancelamento e página fechada.
- [ ] A seção de privacidade está escrita, e consultar nunca baixa nada.
- [ ] O período de comentários está aberto (ou encerrado pelo dono, com o motivo na RFC).

<a id="p-r-04"></a>
<!-- prompt:R-04 -->
#### `R-04` — O progresso do download na biblioteca

- **Por quê:** a RFC-0006 define os métodos; esta atividade os entrega, com testes, tipos e documentação.
- **Depende de:** `R-03` (a RFC aceita) e `A-08` (feito).
- **Ler antes:**
  - a RFC-0006;
  - `packages/core/src/store.js`, `opfs-store.js`, `engine-backend.js` e `decision-model.js`;
  - os tipos em `packages/core/types/`.
- **Entregáveis:**
  - o código em `packages/core`;
  - os tipos públicos;
  - os testes;
  - o README do pacote.

```text
Atividade R-04 do ROADMAP.md: implementar a RFC-0006 em @som-web/core, depois de ela ser aceita.

1. Contabilidade: conte os bytes conferidos de cada arquivo do modelo, depois da conferência por SHA-256 de cada bloco:
   - ao baixar da rede;
   - ao ler do OPFS;
   - ao ler da Cross-Origin Storage.
   O total vem do catálogo. Um arquivo que já estava guardado conta inteiro, sem rede.
2. Métodos: implemente a consulta e a observação periódica exatamente como a RFC define, com o intervalo mínimo e a parada. O evento downloadprogress do monitor do create() continua igual ao do Chrome.
3. Sobre a API nativa: derive o progresso do monitor. Onde não houver informação, siga a RFC.
4. Testes:
   - de unidade: o progresso cresce até 1, para quando o download para, e consultar não baixa nada;
   - sem timers vivos depois de parar e sem vazamento entre sessões;
   - no navegador: um download servido aos poucos, com a consulta e a observação conferidas contra os bytes servidos.
5. Tipos (packages/core/types/), o README do pacote e um exemplo curto.
6. Rode npm test, npm run lint, npm run test:webgpu e os exemplos dos bundlers.
```

**Critérios de aceite:**
- [ ] Os dois métodos funcionam no caminho da biblioteca e sobre a API nativa.
- [ ] O progresso bate com os bytes conferidos, inclusive com o modelo já guardado (1, sem rede).
- [ ] Consultar não baixa nada; nenhum timer fica vivo depois de parar.
- [ ] Testes de unidade e no navegador verdes na CI.
- [ ] Tipos públicos e README publicados, com um exemplo.

<a id="p-r-05"></a>
<!-- prompt:R-05 -->
#### `R-05` — Demo local: servidor em localhost e QR code

- **Por quê:** o dono quer uma demo dentro do projeto que suba com um comando e abra no celular por QR code. A WebGPU só existe em contexto seguro: `localhost` serve no computador, e o celular precisa de HTTPS na rede local ou de `adb reverse`.
- **Depende de:** `A-08` (feito) e `C-04` (feito).
- **Ler antes:**
  - [`examples/README.md`](examples/README.md) e `examples/react/`, os exemplos do pacote;
  - `bench/spike-mobile/serve.mjs` e `scripts/runtime-catalog.mjs`, que servem o cache local de modelos;
  - [`bench/spike-mobile/EMULADOR.md`](bench/spike-mobile/EMULADOR.md), com o emulador e o `adb reverse`.
- **Entregáveis:**
  - `examples/playground/`;
  - o comando `npm run playground`;
  - o README da demo.

```text
Atividade R-05 do ROADMAP.md: uma demo local no projeto, que sobe com um comando e abre no celular por QR code.

1. Crie examples/playground/ com Vite e React. Use a biblioteca do workspace (@som-web/core), com só o Laya multilíngue (ADR 0015).
2. npm run playground, na raiz:
   - sobe o servidor de desenvolvimento em localhost e no IP da rede local;
   - no computador, http://localhost já é contexto seguro;
   - para a rede local, gera uma autoridade certificadora local e o certificado do servidor, guardados fora do repositório (por exemplo, em ~/.som-webcore/ca), nunca no git;
   - mostra um QR code com o endereço HTTPS da rede, no terminal e na própria página.
3. O caminho do celular, documentado passo a passo no README da demo:
   - Android por USB: adb reverse tcp:<porta> tcp:<porta> e http://localhost:<porta> no aparelho, que também é contexto seguro;
   - Android ou iPhone pela rede: o QR leva ao HTTPS; o aparelho precisa confiar na CA local, e o README diz como instalar e remover.
   Não use o Mac mini.
4. O modelo vem do cache local de modelos (o mesmo da bancada), pelo catálogo de execução, conferido por SHA-256. Se o modelo já estiver no cache, nada vai ao Hugging Face.
5. Dependências novas fixadas no lockfile, auditadas (npm audit) e com licença compatível.
6. Teste no Chrome do computador e no emulador Android (android-agent-skill) e grave o resultado em bench/results/.
```

**Critérios de aceite:**
- [ ] `npm run playground` sobe a demo com um comando.
- [ ] O QR code aparece no terminal e na página.
- [ ] A demo abre no Android (por `adb reverse` ou HTTPS na rede) e no iPhone (HTTPS com a CA local), sempre com WebGPU.
- [ ] Nenhum certificado ou chave no git; os passos de confiança e de remoção da CA estão no README.
- [ ] O modelo vem do cache local, conferido por SHA-256, sem rede quando já está no cache.
- [ ] O resultado do teste no emulador está em `bench/results/`.

<a id="p-r-06"></a>
<!-- prompt:R-06 -->
#### `R-06` — Animações do download em React

- **Por quê:** o download do Laya é grande (centenas de MB). A demo precisa mostrar com clareza o que está acontecendo e quanto falta, usando os métodos novos da `R-04`.
- **Depende de:** `R-04` e `R-05`.
- **Ler antes:**
  - a RFC-0006 e o README de `@som-web/core`;
  - os estados de `availability()` na [superfície normativa](docs/spec/decisions-api-surface.md).
- **Entregáveis:** os componentes e as animações em `examples/playground/`, com o teste E2E.

```text
Atividade R-06 do ROADMAP.md: as animações do download na demo local (examples/playground/).

1. Um componente por estado de availability():
   - "unavailable": o motivo, por exemplo sem WebGPU, e o que fazer;
   - "downloadable": o botão que pede o gesto do usuário, como o Chrome exige;
   - "downloading": a porcentagem, os bytes, a velocidade e o tempo restante;
   - "available": o modelo pronto.
2. O progresso vem dos métodos da R-04: a consulta ao abrir a página e a observação periódica durante o download.
3. Animações leves (CSS ou uma biblioteca de animação para React) que não travam a thread principal. Com prefers-reduced-motion, sem movimento.
4. Acessibilidade: o progresso anunciado em aria-live, com contraste e foco visíveis, e tudo operável pelo teclado.
5. Retomada: ao recarregar no meio do download, a animação continua do ponto certo, sem baixar de novo o que já está guardado.
6. Um teste E2E pelo protocolo de depuração do Chrome: um download servido aos poucos passa por todos os estados até "available", e a porcentagem mostrada bate com os bytes servidos.
```

**Critérios de aceite:**
- [ ] Cada estado de `availability()` tem o seu componente e a sua animação.
- [ ] O progresso vem dos métodos da `R-04` e bate com os bytes servidos.
- [ ] `prefers-reduced-motion` é respeitado, o leitor de tela anuncia o progresso e tudo funciona pelo teclado.
- [ ] Recarregar no meio do download continua de onde parou.
- [ ] Um teste E2E cobre um download inteiro, verde na CI.

<a id="p-r-07"></a>
<!-- prompt:R-07 -->
#### `R-07` — Playground da Decisions API

- **Por quê:** o dono quer um lugar para testar a funcionalidade: montar perguntas, decidir sobre um texto e ver o que o modelo respondeu, com as probabilidades.
- **Depende de:** `R-05` e `R-01` (o modelo sintético, para o teste na CI).
- **Ler antes:**
  - a [superfície normativa](docs/spec/decisions-api-surface.md), com os limites e as mensagens de validação;
  - os exemplos de perguntas em `tools/eval-ptbr/questions.json`.
- **Entregáveis:** o playground em `examples/playground/`, com o teste E2E na CI.

```text
Atividade R-07 do ROADMAP.md: o playground da demo local, para testar a Decisions API.

1. Um editor de esquema:
   - perguntas boolean, choice e score, com id, prompt e opções (label e description);
   - adicionar, remover e reordenar perguntas e opções;
   - as validações da API (os limites e as mensagens do Chrome) aparecem enquanto se edita, antes do create().
2. Exemplos prontos em pt-BR e em inglês: atendimento, saúde, comércio e mensagens informais, como na C-09.
3. A entrada de texto e o decide(), mostrando:
   - por pergunta: barras de probabilidade, a opção escolhida e a confiança (e, em score, o valor da RFC-0003 quando a A-12 entrar);
   - o tempo da decisão;
   - o diagnóstico do modelo: a faixa do aparelho, se roda fora do núcleo e a versão quantizada.
4. Um histórico das decisões da sessão.
5. Exportar e importar o esquema e os resultados em JSON, e compartilhar o esquema pela URL. Nada vai a servidor.
6. Um teste E2E na CI com o modelo sintético da R-01: monta um esquema, decide e confere a forma do resultado e as mensagens de validação.
```

**Critérios de aceite:**
- [ ] O editor cobre os três tipos de pergunta, com as validações e as mensagens da API.
- [ ] Há exemplos prontos em pt-BR e em inglês.
- [ ] O resultado mostra probabilidades, opção, confiança, tempo e diagnóstico.
- [ ] Exportar, importar e compartilhar pela URL funcionam, sem servidor.
- [ ] O teste E2E com o modelo sintético está verde na CI.

<a id="p-r-08"></a>
<!-- prompt:R-08 -->
#### `R-08` — Avaliação do Laya multilíngue em inglês

- **Por quê:** desde a ADR 0014, o Laya multilíngue também responde em inglês, e a qualidade dele em inglês nunca foi medida contra um gabarito.
- **Depende de:** `C-04` (feito).
- **Ler antes:**
  - a [avaliação em português](docs/reports/avaliacao-ptbr.md);
  - `tools/eval-ptbr/`: o README, `evaluate.py` e `questions.json`;
  - `tests/tools/test_eval_ptbr.py`.
- **Entregáveis:**
  - o conjunto em inglês;
  - a ferramenta generalizada;
  - os testes;
  - o relatório.

```text
Atividade R-08 do ROADMAP.md: medir a qualidade do Laya multilíngue em inglês, como a C-09 fez em português.

1. Escreva um conjunto de ≥ 300 decisões tipadas em inglês:
   - nos três tipos (boolean, choice com 4 a 8 opções e score de 5 níveis) e em quatro temas;
   - com licença declarada: escrito para o projeto, Apache-2.0.
   O gabarito é escrito junto com os textos, antes de o modelo rodar, e não muda depois de ver as respostas dele.
2. Generalize tools/eval-ptbr/evaluate.py para mais de um idioma, sem duplicar código. Por exemplo, extraia o comum para um módulo e mantenha um diretório de dados por idioma. O pt-BR continua funcionando, com as respostas gravadas e o --reuse.
3. Meça, com o Laya multilíngue da revisão fixada:
   - acurácia, ECE, NLL e Brier, com IC 95% por bootstrap;
   - as temperaturas por (tipo, número de opções) em validação cruzada de 5 partes.
4. Escreva o relatório. Os números ficam marcados como provisórios até o dono revisar o gabarito, com a folha de revisão gerada por --review.
5. Um teste em tests/tools/ confere o conjunto e os números gravados, como o test_eval_ptbr.py.
```

**Critérios de aceite:**
- [ ] ≥ 300 decisões em inglês, nos três tipos, com licença declarada.
- [ ] A ferramenta é uma só para os dois idiomas, e o pt-BR continua igual.
- [ ] Acurácia, ECE e temperaturas publicadas, com IC.
- [ ] Um teste na CI confere o conjunto e os números gravados.
- [ ] A folha de revisão está pronta para o dono, e os números estão marcados como provisórios.

<a id="p-r-09"></a>
<!-- prompt:R-09 -->
#### `R-09` — Matriz de navegadores com o Laya multilíngue

- **Por quê:** a matriz da `A-05` rodou o TS-Ettin e o Laya em inglês, antes das ADRs 0014 e 0015. O modelo que o produto entrega, o multilíngue, nunca passou pelo Edge nem pelo Firefox.
- **Depende de:** `C-04` e `A-01` (feitos).
- **Ler antes:**
  - a [matriz de navegadores](docs/reports/compat-matrix.md);
  - `bench/spike-mobile/` (`matrix-desktop.sh`, `matrix-emulador.sh`, `engine.html`) e o harness em `bench/harness/`.
- **Entregáveis:** o relatório atualizado e os resultados brutos em `bench/results/`.

```text
Atividade R-09 do ROADMAP.md: repetir a matriz de navegadores (docs/reports/compat-matrix.md) com o Laya multilíngue.

1. Navegadores e GPUs:
   - Chrome estável (RTX 4070);
   - Edge estável e Canary (Intel UHD);
   - Firefox 160 (Naga);
   - o Chromium 160 do emulador Android (GPU do computador por Vulkan, pela android-agent-skill).
2. Em cada um, meça:
   - a paridade com o oráculo do multilíngue, com o Δp máximo e o top-1, nos esquemas em português e em inglês;
   - os tempos quentes p50 e p95;
   - o compilador WGSL e a GPU, registrados.
3. Onde a WebGPU não existir, confira que availability() responde "unavailable".
4. Grave os resultados brutos em bench/results/ (npm run validate:reports) e atualize o relatório: a tabela do multilíngue entra no topo, e a do TS-Ettin e do Laya em inglês fica como registro.
```

**Critérios de aceite:**
- [ ] Paridade e p50/p95 do Laya multilíngue em cada navegador da lista, com o compilador e a GPU registrados.
- [ ] Os resultados brutos estão em `bench/results/`, validados.
- [ ] O relatório está atualizado, com a tabela antiga mantida como registro.

<a id="p-r-10"></a>
<!-- prompt:R-10 -->
#### `R-10` — Rotinas agendadas: os pesos do Laya e o fuzzing na CI

- **Por quê:** a CI de cada PR não baixa os 644 MB do Laya. Os testes com os pesos reais e o fuzzing do leitor de pesos só rodaram nesta máquina, uma vez.
- **Depende de:** `A-06` e `C-07` (feitos).
- **Ler antes:**
  - `.github/workflows/ci.yml`;
  - `packages/engine/test/laya.webgpu.js`, `stream.webgpu.js` e `residency.webgpu.js`;
  - `packages/engine/scripts/fuzz-weights.mjs` e o resultado `bench/results/2026-12-01-a06-fuzzing.json`;
  - as regras de workflow do [CLAUDE.md](CLAUDE.md).
- **Entregáveis:** um workflow agendado, o cache dos pesos e o alerta por issue.

```text
Atividade R-10 do ROADMAP.md: o que a CI de cada PR não roda passa a rodar numa rotina agendada.

1. Crie um workflow agendado: semanal, e manual quando preciso (workflow_dispatch). Ele faz:
   - os pesos do Laya multilíngue num cache do Actions, baixados da revisão fixada por tools/fetch_model.py e conferidos por SHA-256;
   - os testes do motor com os pesos (laya.webgpu.js, stream.webgpu.js e residency.webgpu.js), no adaptador WebGPU por software;
   - o fuzzing do leitor de pesos com tempo fixo (por exemplo, 10 minutos) e semente registrada.
2. Uma falha abre uma issue com o resumo e o link do run. Os achados do fuzzing viram artefato do run.
3. As regras de workflow do CLAUDE.md:
   - actions fixadas por SHA (oss-pin-actions.sh);
   - permissions mínimas (issues: write só no job que abre a issue);
   - timeout-minutes em todos os jobs.
4. Meça o tempo de uma rodada. Se o adaptador por software for lento demais para os pesos reais, reduza o número de requisições, mas sem perder nenhuma das três famílias de teste, e escreva o critério no workflow.
```

**Critérios de aceite:**
- [ ] Uma rodada agendada verde no Actions, com o link no PR.
- [ ] Os três testes rodam com os pesos reais, conferidos por SHA-256.
- [ ] O fuzzing roda com tempo fixo e semente registrada, sem achados.
- [ ] Uma falha abre uma issue; a falha foi provocada uma vez, de propósito, para conferir.
- [ ] O workflow segue as regras do CLAUDE.md: SHA, permissions mínimas e `timeout-minutes`.

<a id="p-r-11"></a>
<!-- prompt:R-11 -->
#### `R-11` — Calibração na biblioteca

- **Por quê:** com as temperaturas publicadas (1,0 nos três tipos), o Laya multilíngue sai superconfiante. A `C-09` mediu o ECE em 0,152 em português, e as temperaturas ajustadas o baixam para 0,064. Trocá-las, porém, afasta as probabilidades das do Chrome, que usa as publicadas.
- **Depende de:** `C-09` (com o gabarito revisto) e `R-08`.
- **Ler antes:**
  - os relatórios da `C-09` e da `R-08`;
  - o [padrão de chamada](#padrao-chamada), em especial “o que não se copia: os números”;
  - o campo `calibration` do `models/catalog.json`.
- **Entregáveis:**
  - uma ADR;
  - se a calibração entrar: o catálogo, a biblioteca, os testes e a documentação.

```text
Atividade R-11 do ROADMAP.md: decidir se a biblioteca troca as temperaturas publicadas do Laya multilíngue pelas medidas.

1. Com os gabaritos revistos, junte as temperaturas por (tipo, número de opções) ajustadas em português e em inglês. Meça o ECE de três escolhas:
   - só as do português;
   - só as do inglês;
   - as dos dois juntos.
2. Pese o padrão de chamada. O backend laya do Chrome usa as temperaturas publicadas; trocá-las faz as probabilidades da biblioteca divergirem das do Chrome com o mesmo modelo. Avalie também deixar a calibração como escolha da aplicação, no ponto de configuração separado, fora da superfície padrão.
3. Escreva uma ADR com a decisão e os números.
4. Se a calibração entrar:
   - aplique-a no catálogo (o campo de calibração) e na biblioteca;
   - escreva os testes (a opção mais provável não muda; o ECE cai);
   - documente a divergência do Chrome no README do pacote.
```

**Critérios de aceite:**
- [ ] Uma ADR com a decisão, os números das três escolhas e a comparação com o Chrome.
- [ ] Se a calibração entrar: ECE menor nos dois idiomas e a mesma opção mais provável, conferidos em teste.
- [ ] Se a calibração entrar: a divergência do Chrome documentada.

<a id="p-r-12"></a>
<!-- prompt:R-12 -->
#### `R-12` — Release `v0.3.0`

- **Por quê:** a `v0.3.0` fecha a reta final. Ela traz o Laya multilíngue como único modelo, na versão escolhida, com o progresso do download, a demo local e o `score` como no Chrome.
- **Depende de:** `R-01`, `A-07`, `R-04`, `R-06`, `R-07` e `A-12`.
- **Ler antes:**
  - a skill `opensource-project` e o [CLAUDE.md](CLAUDE.md), com os gates de versão e de release;
  - o PR da `v0.2.0` (#79), como modelo.
- **Entregáveis:**
  - o PR `chore(release): v0.3.0`;
  - a tag `v0.3.0`;
  - a release no GitHub, com as notas em inglês.

```text
Atividade R-12 do ROADMAP.md: a release v0.3.0, pelo fluxo da skill opensource-project.

1. Confira que R-01, A-07, R-04, R-06, R-07 e A-12 estão na main, com a CI verde, e rode bash C:/Users/kluse/.dsh/skills/opensource-project/scripts/oss-enforce.sh.
2. Calcule a versão com oss-version.py next. A A-12 é incompatível (o score da RFC-0003). Antes da 1.0, uma mudança incompatível sobe o minor: use --bump minor, com a justificativa no commit.
3. Gere o CHANGELOG com oss-changelog.py --write. Ele traz a nota de migração do score: renomear expectedScore para score, subtrair 1 dos valores da escala padrão e escrever as opções de toda pergunta score.
4. Atualize as versões (raiz, @som-web/core, @som-web/engine e o lockfile) e o README, em inglês: o estado, os tempos e o que falta.
5. Abra o PR chore(release): v0.3.0, na ramificação build/release-v0-3-0, com a CI verde e o squash. Depois:
   - oss-gate.sh release --version 0.3.0 na main;
   - git tag -a v0.3.0 e git push origin v0.3.0;
   - gh release create v0.3.0 --verify-tag, com as notas em inglês;
   - conferir que a demo publicada (GitHub Pages) está atualizada.
```

**Critérios de aceite:**
- [ ] A versão foi calculada, com a justificativa do `--bump minor`.
- [ ] O CHANGELOG foi gerado, com a nota de migração do `score`.
- [ ] O PR de release foi integrado com a CI verde, e o gate de release passou.
- [ ] A tag `v0.3.0` e a release estão publicadas, com as notas em inglês.
- [ ] A demo publicada está atualizada.

<a id="p-r-13"></a>
<!-- prompt:R-13 -->
#### `R-13` — Publicação no npm

- **Por quê:** o pacote alpha está pronto desde a `A-08`, mas publicar no npm pede o token do dono, e falar fora do repositório é com ele.
- **Depende de:** `R-12`.
- **Ler antes:**
  - `.github/workflows/publish.yml`, que é manual e publica com proveniência;
  - o [relatório do pacote alpha](docs/reports/sdk-alpha.md).
- **Entregáveis:** `@som-web/core` e `@som-web/engine` publicados no npm.

```text
Atividade R-13 do ROADMAP.md: publicar @som-web/core e @som-web/engine no npm. É com o dono: o token é dele.

1. O dono cria um token de automação do npm e o guarda só no Environment production:
   echo "$NPM_TOKEN" | gh secret set NPM_TOKEN --env production
   O token nunca vai para arquivo, log ou conversa.
2. Rode o workflow manual publish.yml na tag v0.3.0, com a dist-tag alpha.
3. Confira de uma pasta limpa, fora do repositório:
   - npm install @som-web/core;
   - o início rápido do README, de até 10 linhas, roda no Chrome;
   - npm audit signatures confirma a proveniência.
```

**Critérios de aceite:**
- [ ] Os dois pacotes estão no npm, com a dist-tag `alpha` e proveniência.
- [ ] O início rápido funciona a partir do npm, numa pasta limpa.
- [ ] O token só existe no Environment `production`.

<a id="prompts-c-m2"></a>
### 8.2 Trilha C e Marco M2 — o que falta

<a id="p-c-09"></a>
<!-- prompt:C-09 -->
#### `C-09` — Avaliação em português e calibração (o que falta)

- **Por quê:** o conjunto em pt-BR e a avaliação existem (311 decisões, 65,3% de acerto, ECE de 0,152 para 0,064). O gabarito, porém, só vale depois da revisão do dono, e até lá todo número é provisório.
- **Depende de:** `GT` (feito). A revisão é do dono.
- **Ler antes:**
  - o [relatório](docs/reports/avaliacao-ptbr.md);
  - o [README da ferramenta](tools/eval-ptbr/README.md), que descreve como revisar;
  - `tests/tools/test_eval_ptbr.py`.
- **Entregáveis:**
  - o gabarito revisto em `tools/eval-ptbr/decisions/`;
  - os números medidos de novo;
  - o relatório sem o rótulo de provisório.

```text
Atividade C-09 do ROADMAP.md: fechar a avaliação em português com o gabarito revisto pelo dono.

1. Gere a folha de revisão para o dono: python3 tools/eval-ptbr/evaluate.py --review > revisao.md. Ela traz o conjunto sem as respostas do modelo, de propósito.
2. O dono revisa sem olhar as respostas do modelo. Em decisions/*.json, ele:
   - corrige o gold que estiver errado;
   - marca "ambiguo": true no item ambíguo (o item não se apaga, porque os números dos itens são a posição deles);
   - marca "revisado": true em cada item conferido.
3. Meça de novo sobre as respostas gravadas, sem rodar o modelo:
   - python3 tools/eval-ptbr/evaluate.py --reuse;
   - python3 tools/eval-ptbr/evaluate.py --model laya-en --reuse;
   - python3 tools/eval-ptbr/evaluate.py --compare.
   Se algum texto mudou, rode o multilíngue sem --reuse (o laya-en saiu do catálogo e só mede de novo o que está gravado).
4. Atualize o relatório: os números novos, o rótulo [MEDIDO] sem "provisório" e quantos itens ficaram ambíguos.
5. A decisão sobre usar as temperaturas na biblioteca é a R-11.
```

**Critérios de aceite:**
- [ ] Todos os itens têm `"revisado": true`; os ambíguos estão marcados e fora da medida.
- [ ] Acurácia, ECE e temperaturas medidas de novo, com IC, e o teste da CI verde.
- [ ] O relatório está atualizado, sem o rótulo de provisório.
- [ ] A comparação com o Laya em inglês foi refeita sobre as respostas gravadas.

<a id="p-c-10"></a>
<!-- prompt:C-10 -->
#### `C-10` — Relatório de capacidade

- **Por quê:** até aqui, o Laya só rodou no computador, no emulador e sob o perfil do iPhone. Este relatório diz, por classe de aparelho real, como o Laya roda e o que acontece onde não cabe.
- **Depende de:** `C-04`, `C-07` e `C-08` (feitos), além de `C-09`, `A-07` e `R-08`.
- **Ler antes:**
  - os relatórios da [faixa do aparelho](docs/reports/faixa-do-aparelho.md), da [execução fora do núcleo](docs/reports/fora-do-nucleo.md) e do [orçamento de memória](docs/reports/orcamento-memoria.md);
  - o relatório da `R-02` e a ADR da escolha.
- **Entregáveis:** `docs/reports/capacidade.md` e os resultados brutos em `bench/results/`.

```text
Atividade C-10 do ROADMAP.md: o Laya multilíngue, na versão escolhida (A-07), em cada classe de aparelho.

1. Aparelhos reais: ao menos um Android de entrada, um Android intermediário e um iPhone.
   - Use o laboratório de aparelho real, sem o Mac mini.
   - O iPhone depende de hardware da Apple; sem ele, o relatório diz o que falta.
2. Por aparelho, meça:
   - como o Laya roda: inteiro, quantizado, fora do núcleo, ou "unavailable";
   - a faixa calculada pela biblioteca;
   - o pico de memória (GPU e processo) e os tempos p50 e p95 quentes;
   - 20 sessões seguidas, em 3 páginas, sem Out of memory nem recarga;
   - a acurácia e o ECE em pt-BR (C-09) e em inglês (R-08), na versão que o aparelho roda.
3. Escreva docs/reports/capacidade.md com:
   - uma tabela por aparelho e cada número rotulado;
   - o que não roda e por quê;
   - a comparação com a faixa prevista pela C-08.
4. Grave os resultados brutos em bench/results/ e valide-os (npm run validate:reports).
```

**Critérios de aceite:**
- [ ] Ao menos três aparelhos reais medidos: Android de entrada, Android intermediário e iPhone. Se faltar o iPhone, o motivo está escrito.
- [ ] Por aparelho: o modo de execução, a faixa, o pico de memória, p50/p95 e 20 sessões sem `Out of memory`.
- [ ] Acurácia e ECE em pt-BR e em inglês, na versão que cada aparelho roda.
- [ ] O que não roda está explicado, e todo número está rotulado, com o resultado bruto validado.

<a id="p-a-05"></a>
<!-- prompt:A-05 -->
#### `A-05` — Matriz de navegadores (o que falta)

- **Por quê:** Chromium e Gecko já estão na matriz; o WebKit não. O Laya multilíngue no Chrome, no Edge e no Firefox é a `R-09`. Aqui falta o Safari, no macOS e no iOS, que pede hardware da Apple.
- **Depende de:** `A-01` (feito) e `A-03` (descartada).
- **Ler antes:**
  - a [matriz de navegadores](docs/reports/compat-matrix.md);
  - [`bench/spike-mobile/README.md`](bench/spike-mobile/README.md) e o [laboratório de aparelho](bench/spike-mobile/lab/);
  - a [ADR 0010](docs/adr/0010-da-01-sem-webgpu.md): sem WebGPU, `"unavailable"`.
- **Entregáveis:** o relatório atualizado e os resultados brutos do Safari.

```text
Atividade A-05 do ROADMAP.md: o Safari e o WebKit, no macOS e no iOS, com o Laya multilíngue.

1. Pede hardware da Apple: um Mac com Safari e um iPhone com iOS 26 ou superior. O Mac mini não é usado, por ordem do dono; sem hardware, a atividade fica parada.
2. Rode a página de conformidade: a superfície do DecisionModel, as validações e as mensagens. Compare-a com a referência do Chrome.
3. Rode a matriz com o Laya multilíngue:
   - a paridade com o oráculo (Δp máximo e top-1);
   - p50 e p95 quentes;
   - o pico de memória e o limite da aba.
   Registre a versão do Safari e a GPU.
4. Onde a WebGPU não existir ou estiver desligada, confira que availability() responde "unavailable", sem travar.
5. Atualize docs/reports/compat-matrix.md, com os resultados brutos em bench/results/.
```

**Critérios de aceite:**
- [ ] A conformidade da superfície no Safari do macOS e do iOS, com as diferenças listadas.
- [ ] Paridade do Laya multilíngue e p50/p95 no Safari, em aparelhos reais, com os resultados brutos.
- [ ] `"unavailable"` onde a WebGPU não existir.
- [ ] O relatório está atualizado.

<a id="p-a-07"></a>
<!-- prompt:A-07 -->
#### `A-07` — Quantização v1

- **Por quê:** a `R-02` escolhe a versão do Laya que o aparelho roda; esta atividade a entrega no conversor, no motor, no catálogo e na CI.
- **Depende de:** `A-06` (feito) e `R-02`.
- **Ler antes:**
  - o relatório e a ADR da `R-02`;
  - `tools/convert/convert.py` e a [especificação do formato de pesos](docs/spec/weights-format.md);
  - os kernels de 8 bits do motor, em `packages/engine`, e a seção 7 do [relatório do Laya](docs/reports/laya-no-navegador.md).
- **Entregáveis:**
  - o artefato;
  - o conversor e os kernels;
  - a entrada no catálogo;
  - os testes e o relatório.

```text
Atividade A-07 do ROADMAP.md: implementar a versão do Laya multilíngue escolhida na ADR da R-02.

1. Conversor (tools/convert/convert.py): gere o artefato da versão escolhida de forma determinística (a mesma entrada dá o mesmo arquivo), no formato de pesos v1, com o manifesto de blocos (SHA-256 de cada bloco).
2. Motor (packages/engine):
   - os kernels da versão, com dot4I8Packed onde o adaptador expuser packed_4x8_integer_dot_product e o caminho de reserva onde não;
   - sem dimensão fixa nos shaders.
3. Catálogo: o artefato com a revisão de origem, o tamanho, os hashes e a hospedagem decidida na R-02. Mudança no esquema do catálogo pede RFC.
4. Paridade:
   - na CI, com o modelo sintético da R-01 quantizado do mesmo jeito;
   - na rotina agendada (R-10) e no navegador, com os pesos reais, dentro do orçamento da ADR da R-02.
5. Meça e publique o tamanho do download, o pico de GPU e p50/p95, nos mesmos ambientes da R-02. Atualize o README (em inglês) e o relatório do Laya.
```

**Critérios de aceite:**
- [ ] O artefato é gerado de forma determinística, com o manifesto de blocos e os hashes no catálogo.
- [ ] A versão cumpre o orçamento da ADR da `R-02` contra o oráculo: na CI (sintético), na rotina agendada e no navegador (pesos reais).
- [ ] O caminho com `dot4I8Packed` e o de reserva são testados.
- [ ] Tamanho do download, pico de GPU e p50/p95 publicados.

<a id="p-a-10"></a>
<!-- prompt:A-10 -->
#### `A-10` — Relatório alpha

- **Por quê:** o portão G2 decide com evidência. O relatório alpha junta o que a `v0.3.0` faz em cada aparelho e navegador, e o que ainda quebra.
- **Depende de:** `A-04` e `A-09` (feitos), além de `A-05`, `A-07`, `R-09` e `R-12`.
- **Ler antes:**
  - a [matriz de navegadores](docs/reports/compat-matrix.md);
  - os relatórios da `R-02`, da `A-07` e da `C-10`;
  - o [modelo de ameaças](docs/guides/security.md).
- **Entregáveis:** `docs/reports/alpha.md` e os resultados brutos em `bench/results/`.

```text
Atividade A-10 do ROADMAP.md: o relatório alpha da v0.3.0.

1. Junte a matriz de compatibilidade (A-05 e R-09) e a de benchmark: ≥ 6 combinações de aparelho e navegador, das quais ao menos 2 em celulares reais, com os dados brutos.
2. Para cada combinação:
   - a paridade;
   - p50 e p95;
   - o pico de memória;
   - a segunda visita sem rede;
   - a recuperação de device.lost.
3. Liste os bugs abertos por severidade (P0 a P3), com o link da issue. Nenhum P0 pode ficar aberto.
4. Escreva docs/reports/alpha.md: o que funciona, o que não funciona, os tempos medidos (todos rotulados) e o que o portão G2 precisa ver.
```

**Critérios de aceite:**
- [ ] ≥ 6 combinações com dados brutos, ao menos 2 em celulares reais.
- [ ] Paridade, tempos, memória, segunda visita sem rede e recuperação de `device.lost` por combinação.
- [ ] Os bugs abertos estão listados por severidade, sem nenhum P0.
- [ ] O relatório está publicado.

<a id="p-a-12"></a>
<!-- prompt:A-12 -->
#### `A-12` — Perguntas `score` como no Chrome 160.0.8195

- **Por quê:** a [RFC-0003](docs/rfcs/0003-score-como-no-chrome-160-8195.md), aceita, alinha o `score` com o Chromium 160.0.8195. Toda pergunta `score` passa a exigir de 2 a 11 opções, e o resultado traz `score` = Σ i·pᵢ (de 0 a N − 1) no lugar de `expectedScore`. Sem isso, o mesmo código de aplicação não roda igual sobre o Chrome atual.
- **Depende de:** `S-02` e `G1` (feitos).
- **Ler antes:**
  - a RFC-0003 e o [alinhamento com a Decisions API](docs/standards/decisions-api-alignment.md);
  - `packages/core/src/validate.js` e `decode.js`, a [superfície normativa](docs/spec/decisions-api-surface.md) e `tools/reference/common.py`.
- **Entregáveis:**
  - a validação e o resultado em `packages/core`;
  - o oráculo, os corpora e as fixtures;
  - a suíte de conformidade;
  - a nota de migração.

```text
Atividade A-12 do ROADMAP.md: implementar a RFC-0003 (docs/rfcs/0003-score-como-no-chrome-160-8195.md).

1. Confira na fonte o Chromium e o explainer na data do trabalho (decision_model.idl, decision_model.cc, decision_model_schema_compiler.cc). Se mudaram de novo, emende a RFC antes do código.
2. Validação (packages/core/src/validate.js):
   - uma pergunta score sem options, ou com menos de 2 ou mais de 11 opções, dá TypeError com a mensagem do Chromium: "Score DecisionModelQuestion requires between 2 and 11 levels.";
   - vale em availability() e em create(), como as outras regras.
3. Resultado (packages/core/src/decode.js):
   - score = Σ i·pᵢ, com i de 0 a N − 1, e os rótulos servem só para exibir;
   - expectedScore deixa de existir;
   - os membros do resultado ficam na ordem lexicográfica (confidence, id, label, probabilities, score).
4. Corpora e oráculo:
   - opções explícitas ("1" a "5") onde a escala padrão era usada: no corpus dourado da P-04, no corpus do marco T, nos exemplos da demo e do playground, e em tools/eval-ptbr;
   - o oráculo (tools/reference/common.py) calcula score pela definição nova;
   - regenere as fixtures e confira a paridade de G1 (Δ ≤ 0,01) no valor novo.
5. A suíte de conformidade troca as mensagens de score. Até haver uma captura do Chrome com a regra nova, a fonte é o código do Chromium, rotulada [REPORTADO].
6. Tipos públicos, a superfície normativa e a nota de migração para o CHANGELOG da v0.3.0:
   - renomear expectedScore para score;
   - subtrair 1 dos valores que vinham da escala "1"–"5" padrão;
   - escrever as opções de toda pergunta score.
   A mudança é incompatível: antes da 1.0, sobe o minor (R-12).
```

**Critérios de aceite:**
- [ ] As mensagens e o resultado são iguais aos do Chromium 160.0.8195, conferidos na suíte de conformidade.
- [ ] Os corpora têm opções explícitas; o oráculo e as fixtures foram regenerados, com a paridade de G1 no valor novo.
- [ ] Os tipos públicos e a superfície normativa estão atualizados.
- [ ] A nota de migração está pronta para o CHANGELOG da `v0.3.0`.

<a id="p-g2"></a>
<!-- prompt:G2 -->
#### `G2` — Portão G2: pronto para crescer

- **Por quê:** o G2 decide se o projeto sai do alpha e segue para o M3. A decisão se baseia nos critérios escritos, não em impressão.
- **Depende de:** `A-10`.
- **Ler antes:** os [critérios do G2](#g2), o relatório alpha e as ADRs dos portões anteriores ([G1](docs/adr/0009-g1-seguir.md)).
- **Entregáveis:** uma ADR com o veredito.

```text
Portão G2 do ROADMAP.md: decidir, com o relatório alpha (A-10), se o projeto segue para o M3.

1. Para cada critério de G2 (seção 7.3 do ROADMAP.md), ligue a evidência: o relatório, o resultado bruto em bench/results/ ou o PR. Um critério sem evidência conta como não cumprido.
2. Escreva uma ADR com uma tabela critério por critério (cumprido, não cumprido ou parcial) e o veredito:
   - seguir: o M3 começa, com os prompts das atividades desbloqueadas revistos;
   - iterar: o que falta, com as atividades novas no roadmap;
   - pivotar: o que muda no plano e por quê.
3. Marque o G2 como feito no roadmap só com a ADR integrada.
```

**Critérios de aceite:**
- [ ] Cada critério de G2 está ligado à sua evidência na ADR.
- [ ] O veredito está escrito, e o roadmap foi atualizado conforme ele.

<a id="prompts-m3"></a>
### 8.3 Marco M3 — Beta

<a id="p-b-03"></a>
<!-- prompt:B-03 -->
#### `B-03` — Otimização guiada por medição

- **Por quê:** a latência não é portão, mas tempo menor é melhor para quem usa, desde que a correção não mude. Cada otimização entra só se a medida mostrar ganho e se a paridade ficar igual.
- **Depende de:** `G2`.
- **Ler antes:**
  - o [relatório do motor](docs/reports/motor-de-decisao.md) e o [da memória do motor](docs/reports/memoria-do-motor.md);
  - os shaders em `packages/engine`;
  - as medidas da `R-09` e da `C-10`.
- **Entregáveis:** um PR por otimização, cada um com o relatório antes e depois.

```text
Atividade B-03 do ROADMAP.md: otimizar o motor no Laya multilíngue, uma mudança por vez, guiada por medição.

1. Meça antes, nos mesmos ambientes, e guarde os resultados brutos:
   - a RTX 4070 e a Intel UHD (Chrome);
   - o emulador Android;
   - os aparelhos reais da C-10.
   Meça p50 e p95 quentes, o pico de memória e a paridade.
2. Candidatas, uma por PR, na ordem do ganho esperado segundo o perfil:
   - fusão de operadores (a norma e o GELU no epílogo do GEMM);
   - GEMM em blocos com memória compartilhada do workgroup;
   - atenção sem a matriz S×S inteira (softmax online);
   - caminhos opcionais por recurso do adaptador (shader-f16, subgroups, dot4I8Packed), sempre com o caminho de reserva;
   - menos submissões por decisão.
   No iPhone, sem subgroups.
3. Cada PR traz o relatório antes e depois, e a mudança fica só se:
   - a paridade não mudar;
   - o p50 cair ≥ 10% em ≥ 2 classes de aparelho;
   - nada regredir mais de 5% em tempo ou em memória.
   Senão, ela é revertida, e o resultado negativo fica registrado.
4. Nenhuma dimensão fixa nos shaders; tudo vem do config do modelo.
```

**Critérios de aceite:**
- [ ] Cada otimização tem o seu PR, com o relatório antes e depois e os resultados brutos.
- [ ] Paridade inalterada em todos os PRs integrados.
- [ ] Cada mudança integrada ganha ≥ 10% no p50 em ≥ 2 classes de aparelho, sem regressão acima de 5%.
- [ ] Os resultados negativos (mudanças revertidas) estão registrados.

<a id="p-b-08"></a>
<!-- prompt:B-08 -->
#### `B-08` — API v1 candidata

- **Por quê:** antes da 1.0, a superfície pública precisa ficar escrita e aprovada por RFC: a Decisions API como o Chrome a tem, mais as extensões da RFC-0006, os eventos, os erros e o lote de perguntas. Depois disso, toda mudança incompatível pede nova RFC.
- **Depende de:** `G2`, `S-04`, `A-12` e `R-04`.
- **Ler antes:**
  - as RFCs [0001](docs/rfcs/0001-decision-contract.md), [0003](docs/rfcs/0003-score-como-no-chrome-160-8195.md) e 0006;
  - a [superfície normativa](docs/spec/decisions-api-surface.md) e o [alinhamento](docs/standards/decisions-api-alignment.md);
  - o retorno do explainer (`S-04`).
- **Entregáveis:**
  - uma RFC (o próximo número livre);
  - o relatório de API, versionado.

```text
Atividade B-08 do ROADMAP.md: a API v1 candidata, por RFC.

1. Escreva a RFC com toda a superfície pública da v1:
   - o DecisionModel, como no Chrome vigente;
   - as extensões da RFC-0006 (os métodos de progresso, fora do DecisionModel global);
   - os eventos, os erros (o tipo e a mensagem de cada um) e o lote de perguntas.
2. Para cada divergência do explainer vigente, a justificativa e a alternativa rejeitada.
3. Gere o relatório de API a partir dos tipos públicos (packages/core/types/): um arquivo versionado que muda num PR quando a superfície muda, conferido na CI.
4. Abra o PR com 14 dias de comentários. Depois de aceita, mudança incompatível exige nova RFC.
```

**Critérios de aceite:**
- [ ] A RFC traz toda a superfície pública e justifica cada divergência do explainer.
- [ ] O relatório de API é gerado dos tipos e conferido na CI.
- [ ] A RFC foi aprovada depois de 14 dias de comentários, ou o dono registrou o motivo para encerrar antes.

<a id="p-b-09"></a>
<!-- prompt:B-09 -->
#### `B-09` — Suíte de conformidade

- **Por quê:** a API só é a mesma do Chrome se o mesmo teste passar nos dois. A suíte precisa ser neutra, sem depender do nosso motor, e pública, para que outros a rodem.
- **Depende de:** `B-08`.
- **Ler antes:**
  - a RFC da `B-08`;
  - os testes de superfície atuais (`packages/core/test/conformance.test.js` e as capturas do Chrome em `bench/results/`).
- **Entregáveis:** `conformance/`, com os vetores, o executor público e as tolerâncias documentadas.

```text
Atividade B-09 do ROADMAP.md: a suíte de conformidade da Decisions API.

1. Vetores neutros em conformance/:
   - esquemas válidos e inválidos, com o erro esperado (tipo e mensagem);
   - entradas e a forma esperada do resultado;
   - para as probabilidades, a tolerância contra a referência de cada modelo.
2. Um executor público que roda no navegador contra qualquer DecisionModel: o nativo do Chrome ou a biblioteca. Ele separa o que é da forma (tem de bater sempre) do que é numérico (depende do modelo).
3. O motor passa em tudo. Contra o Chrome nativo, a parte da forma passa, e as diferenças viram issues ou entram na RFC.
4. Versione a suíte e documente as tolerâncias e como rodar.
```

**Critérios de aceite:**
- [ ] Os vetores estão em `conformance/`, sem depender do nosso motor.
- [ ] O executor roda contra o nativo e contra a biblioteca.
- [ ] O motor passa em tudo, e a parte da forma passa no Chrome nativo.
- [ ] As tolerâncias estão documentadas e a suíte está versionada.

<a id="p-b-10"></a>
<!-- prompt:B-10 -->
#### `B-10` — Documentação

- **Por quê:** quem usa a biblioteca precisa de um guia, da referência da API e de exemplos que rodem, em inglês e em português. O README também ainda mostra uma API própria antiga (`SOM.load`) nas seções 4.5 e 6.7.
- **Depende de:** `B-08`.
- **Ler antes:**
  - o [README](README.md) (em inglês), os READMEs dos pacotes e os [exemplos](examples/README.md);
  - a RFC da `B-08`.
- **Entregáveis:**
  - o site de documentação (GitHub Pages);
  - o guia;
  - a referência da API;
  - os exemplos executáveis.

```text
Atividade B-10 do ROADMAP.md: a documentação da v1, em inglês e em português do Brasil.

1. Um site de documentação no GitHub Pages, ao lado da demo. Ele traz:
   - o início rápido;
   - o guia (perguntas, preference, download e progresso, armazenamento, privacidade e erros);
   - a referência da API gerada dos tipos públicos.
2. Cada API pública tem um exemplo executável, testado na CI.
3. Os links do site e do repositório são verificados na CI.
4. Nenhum exemplo usa API própria além das extensões da RFC-0006. Corrija as seções 4.5 e 6.7 do README, que ainda mostram SOM.load.
5. O README continua em inglês; o site tem inglês e pt-BR.
```

**Critérios de aceite:**
- [ ] O site está publicado, com o início rápido, o guia e a referência gerada dos tipos.
- [ ] Toda API pública tem exemplo executável, testado na CI.
- [ ] Os links são verificados na CI, e nenhum exemplo usa API própria fora da RFC-0006.
- [ ] O site existe em inglês e em pt-BR.

<a id="p-b-11"></a>
<!-- prompt:B-11 -->
#### `B-11` — Matriz pública e regressão contínua

- **Por quê:** a matriz de aparelhos e navegadores precisa crescer além do que esta máquina mede. Um alarme deve avisar quando uma mudança piora o tempo ou a memória.
- **Depende de:** `B-03` e `R-10`.
- **Ler antes:**
  - o [esquema de relatório](bench/schema/report.schema.json) e o [harness](docs/reports/harness-de-benchmark.md);
  - a rotina agendada da `R-10`.
- **Entregáveis:**
  - o envio de resultados da comunidade;
  - o painel;
  - o alarme de regressão.

```text
Atividade B-11 do ROADMAP.md: a matriz pública e o alarme de regressão.

1. A comunidade envia resultados pelo harness (um link que roda a matriz no aparelho e gera o JSON no esquema de relatório). O resultado chega por PR, validado na CI (npm run validate:reports), sem identificar a pessoa.
2. Um painel no GitHub Pages com:
   - a matriz (aparelho, navegador, GPU, paridade, p50, p95 e memória);
   - a data e a versão de cada resultado.
3. O alarme: a rotina agendada (R-10) compara com a semana anterior e abre uma issue a partir de 10% de regressão no p50 ou na memória de pico.
4. Meta de cobertura: ≥ 12 combinações, das quais ≥ 3 móveis.
```

**Critérios de aceite:**
- [ ] O envio de resultados da comunidade funciona, validado na CI e sem dados pessoais.
- [ ] O painel está publicado, com ≥ 12 combinações, das quais ≥ 3 móveis.
- [ ] O alarme abre uma issue a partir de 10% de regressão; isso foi conferido uma vez, de propósito.

<a id="p-g3"></a>
<!-- prompt:G3 -->
#### `G3` — Portão G3: candidato a 1.0

- **Por quê:** o G3 decide se o projeto entra no M4, a preparação da `v1.0.0`.
- **Depende de:** `B-09`, `B-10`, `B-11` e `C-10`.
- **Ler antes:** os [critérios do G3](#g3) e a ADR do G2.
- **Entregáveis:** uma ADR com o veredito.

```text
Portão G3 do ROADMAP.md: decidir se o projeto é candidato a 1.0.

1. Para cada critério de G3 (seção 7.4 do ROADMAP.md), ligue a evidência: o relatório, o resultado bruto, a RFC ou o PR. Um critério sem evidência conta como não cumprido.
2. Escreva uma ADR com a tabela critério por critério e o veredito: seguir para o M4, iterar ou pivotar, com o que muda no roadmap.
3. Marque o G3 como feito só com a ADR integrada.
```

**Critérios de aceite:**
- [ ] Cada critério de G3 está ligado à sua evidência na ADR.
- [ ] O veredito está escrito, e o roadmap foi atualizado conforme ele.

<a id="prompts-m4"></a>
### 8.4 Marco M4 — `v1.0.0`

<a id="p-v-01"></a>
<!-- prompt:V-01 -->
#### `V-01` — Endurecimento

- **Por quê:** uma `v1.0.0` precisa aguentar uso longo. Isso quer dizer horas de decisões, calor no celular e abrir e fechar sessões, sem perder a GPU, sem vazar memória e sem derrubar a aba.
- **Depende de:** `G3`.
- **Ler antes:**
  - os relatórios de [recuperação de falhas](docs/reports/recuperacao-de-falhas.md), do [ciclo de vida](docs/reports/ciclo-de-vida.md) e do [orçamento de memória](docs/reports/orcamento-memoria.md);
  - a rotina agendada da `R-10`.
- **Entregáveis:** o relatório de endurecimento e os resultados brutos.

```text
Atividade V-01 do ROADMAP.md: endurecer a biblioteca para a v1.0.0.

1. Uma hora de decisões seguidas em cada motor de navegador (Chromium, WebKit e Gecko), sem perder o dispositivo nem vazar memória. A memória da GPU e do processo é medida a cada N decisões.
2. Uma hora abrindo e fechando sessões no iPhone, sem Out of memory nem recarga. Os mesmos ciclos rodam nos Androids da matriz.
3. Comportamento térmico nos celulares reais: o tempo por decisão ao longo da hora, com a temperatura que o sistema informar. Rotule o que for hipótese.
4. Os orçamentos de memória da C-01, revalidados nos aparelhos da matriz.
5. Fuzzing do leitor do formato de pesos e do contrato da API (esquemas e entradas inválidas), além da rotina da R-10. Nenhuma exceção fora das especificadas.
6. Escreva o relatório de endurecimento, com os resultados brutos em bench/results/.
```

**Critérios de aceite:**
- [ ] 1 h de decisões sem perda de dispositivo nem vazamento de memória em Chromium, WebKit e Gecko.
- [ ] 1 h de sessões no iPhone e nos Androids da matriz, sem `Out of memory` nem recarga.
- [ ] O comportamento térmico medido e os orçamentos da `C-01` revalidados.
- [ ] O fuzzing do formato e do contrato rodou sem exceção fora das especificadas.
- [ ] O relatório está publicado, com os resultados brutos.

<a id="p-v-02"></a>
<!-- prompt:V-02 -->
#### `V-02` — Licenças e artefatos

- **Por quê:** quem adota uma `v1.0.0` precisa confiar na origem e na licença de tudo o que baixa: o código, o modelo e as dependências.
- **Depende de:** `G3`.
- **Ler antes:**
  - [`NOTICE`](NOTICE) e [`LICENSE`](LICENSE);
  - `models/catalog.json`, com a licença e a proveniência;
  - `.github/workflows/publish.yml`.
- **Entregáveis:**
  - o SBOM;
  - o `NOTICE` atualizado;
  - a prova de build reproduzível;
  - a proveniência no npm.

```text
Atividade V-02 do ROADMAP.md: licenças e artefatos para a v1.0.0.

1. Audite o catálogo: a licença de cada arquivo do Laya multilíngue (Apache-2.0) e do encoder mmBERT (MIT), lida na fonte e na revisão fixada, com a data. Mais os hashes e a revisão de origem.
2. Gere um SBOM (por exemplo, npm sbom em CycloneDX ou SPDX) dos pacotes publicados e anexe-o à release.
3. Build reproduzível: o mesmo commit gera o mesmo tarball do npm, bit a bit, em duas máquinas ou em dois runners. Documente como conferir.
4. Proveniência no npm (publish.yml já usa provenance) e npm audit signatures confirmando.
5. Atualize o NOTICE com os avisos de licença do modelo, das dependências e do fork do motor.
```

**Critérios de aceite:**
- [ ] Cada arquivo do modelo tem a licença verificada na fonte, com a data.
- [ ] O SBOM foi gerado e anexado à release.
- [ ] O build é reproduzível bit a bit, conferido em dois ambientes.
- [ ] A proveniência no npm está confirmada, e o `NOTICE` está atualizado.

<a id="p-v-03"></a>
<!-- prompt:V-03 -->
#### `V-03` — Revisão de segurança e privacidade

- **Por quê:** a biblioteca roda dentro do site de outras pessoas, com os textos de quem usa. O [modelo de ameaças](docs/guides/security.md) da `A-09` precisa de uma revisão antes da `v1.0.0`.
- **Depende de:** `G3`.
- **Ler antes:** o modelo de ameaças, o [`SECURITY.md`](SECURITY.md) e a política de CSP estrita da `A-09`.
- **Entregáveis:** o relatório de revisão.

```text
Atividade V-03 do ROADMAP.md: revisar a segurança e a privacidade contra o modelo de ameaças.

1. Revise cada ameaça do modelo e confira o teste ou o relatório que a prova:
   - pesos adulterados;
   - catálogo trocado;
   - injeção pelas perguntas;
   - vazamento entre origens;
   - rede durante decide();
   - a Cross-Origin Storage;
   - os métodos de progresso da RFC-0006.
2. Procure ameaças novas que a v0.3.0 trouxe: o artefato quantizado, a demo local com a CA local e as rotinas agendadas.
3. Teste a divulgação coordenada: o fluxo do SECURITY.md (o relato privado no GitHub), de ponta a ponta, com um achado de mentira marcado como teste.
4. Classifique cada achado por severidade. Nenhum alto fica aberto.
5. Escreva o relatório de revisão.
```

**Critérios de aceite:**
- [ ] Cada ameaça do modelo foi revista e ligada ao teste ou ao relatório que a prova.
- [ ] As ameaças novas da `v0.3.0` estão no modelo.
- [ ] O fluxo de divulgação coordenada foi testado de ponta a ponta.
- [ ] Nenhum achado de severidade alta ficou aberto.

<a id="p-v-04"></a>
<!-- prompt:V-04 -->
#### `V-04` — Congelamento da API

- **Por quê:** a `v1.0.0` promete estabilidade. A política de versões e de depreciação precisa estar escrita antes.
- **Depende de:** `G3`.
- **Ler antes:**
  - a RFC da `B-08` e o relatório de API;
  - a [governança](GOVERNANCE.md);
  - a skill `opensource-project`, para SemVer e releases.
- **Entregáveis:** `docs/spec/api-stability.md` e o relatório de API congelado.

```text
Atividade V-04 do ROADMAP.md: congelar a API para a v1.0.0.

1. Escreva docs/spec/api-stability.md com:
   - o que é API pública: o DecisionModel e as extensões da RFC-0006;
   - o SemVer depois da 1.0 (uma mudança incompatível sobe o major);
   - a política de depreciação: o aviso, o tempo mínimo de uma minor e a remoção só na major seguinte;
   - como a mudança do Chrome entra: a biblioteca segue o Chrome, e a quebra que vier dele é tratada como major.
2. Congele o relatório de API da B-08: a CI falha se a superfície mudar sem RFC.
```

**Critérios de aceite:**
- [ ] A política de estabilidade está publicada, com o SemVer, a depreciação e as mudanças do Chrome.
- [ ] O relatório de API está congelado, e a CI barra mudança sem RFC.

<a id="p-v-05"></a>
<!-- prompt:V-05 -->
#### `V-05` — Candidatas a release

- **Por quê:** antes da `v1.0.0`, versões candidatas mostram se algo quebra em uso real, com tempo para corrigir.
- **Depende de:** `V-01`, `V-02`, `V-03` e `V-04`.
- **Ler antes:** a skill `opensource-project` (versões de pré-lançamento) e o [CLAUDE.md](CLAUDE.md) (gate de release).
- **Entregáveis:** as tags `v1.0.0-rc.N` e as correções.

```text
Atividade V-05 do ROADMAP.md: as candidatas a release da v1.0.0.

1. Publique v1.0.0-rc.1 pelo fluxo da skill opensource-project. A versão de pré-lançamento é calculada (oss-version.py), o CHANGELOG é gerado, há tag anotada e release marcada como pré-lançamento, com a dist-tag next no npm (pelo dono).
2. Cada bug P0 ou P1 encontrado vira correção e nova candidata (rc.N+1).
3. A candidata final fica duas semanas sem bug P0 ou P1 novo, com a matriz e a rotina agendada verdes.
```

**Critérios de aceite:**
- [ ] As candidatas foram publicadas pelo fluxo da skill, com as notas.
- [ ] A última candidata ficou duas semanas sem bug P0 ou P1 novo.
- [ ] A matriz e a rotina agendada estão verdes na última candidata.

<a id="p-g4"></a>
<!-- prompt:G4 -->
#### `G4` — Portão G4: pronto para produção

- **Por quê:** o G4 é o aceite da `v1.0.0`.
- **Depende de:** `V-05` e `S-05`.
- **Ler antes:** os [critérios do G4](#g4) e a ADR do G3.
- **Entregáveis:** uma ADR com o veredito.

```text
Portão G4 do ROADMAP.md: decidir se a v1.0.0 sai.

1. Para cada critério de G4 (seção 7.5 do ROADMAP.md: produto, tempos, sem WebGPU, qualidade, confiança e missão), ligue a evidência. Um critério sem evidência conta como não cumprido.
2. Escreva uma ADR com a tabela critério por critério e o veredito: lançar, ou o que falta, com as atividades novas no roadmap.
3. Marque o G4 como feito só com a ADR integrada.
```

**Critérios de aceite:**
- [ ] Cada critério de G4 está ligado à sua evidência na ADR.
- [ ] O veredito está escrito, e o roadmap foi atualizado conforme ele.

<a id="p-v-06"></a>
<!-- prompt:V-06 -->
#### `V-06` — Release `v1.0.0`

- **Por quê:** a versão estável, depois do aceite do G4.
- **Depende de:** `G4`.
- **Ler antes:**
  - a skill `opensource-project`, com o gate de release e as tags imutáveis;
  - o PR da `R-12`, como modelo.
- **Entregáveis:**
  - a tag `v1.0.0`;
  - a release assinada;
  - as notas e o guia de migração.

```text
Atividade V-06 do ROADMAP.md: a release v1.0.0.

1. Rode oss-enforce.sh e confira que o gate de release passa (oss-gate.sh release --version 1.0.0).
2. Gere o CHANGELOG e escreva o guia de migração da última 0.x para a 1.0.
3. A tag v1.0.0 é anotada e assinada: a assinatura usa a chave do dono, então é com ele. Depois, a release no GitHub com as notas em inglês e o SBOM da V-02.
4. A publicação no npm é com o dono (publish.yml, dist-tag latest).
5. Atualize o README (em inglês) e o roadmap: o M4 feito e o que vem depois.
```

**Critérios de aceite:**
- [ ] O gate de release passou, e a tag `v1.0.0` está assinada.
- [ ] A release está publicada, com as notas, o guia de migração e o SBOM.
- [ ] Os pacotes estão no npm com a dist-tag `latest`.

<a id="prompts-s"></a>
### 8.5 Trilha S — Padronização

A meta da trilha S é a dispensabilidade: a decisão local vir dos navegadores, e a biblioteca virar um polyfill fino. Tudo o que fala fora do repositório é **enviado pelo dono**. O agente prepara os textos e os dados.

<a id="p-s-03"></a>
<!-- prompt:S-03 -->
#### `S-03` — Pacote de evidências

- **Por quê:** para pedir que os navegadores adotem a API, é preciso mostrar dados que outros possam reproduzir: o que roda, onde, com que qualidade e a que custo.
- **Depende de:** `G2` e `S-02` (feito).
- **Ler antes:**
  - o [alinhamento com a Decisions API](docs/standards/decisions-api-alignment.md) e o [prior art](docs/standards/prior-art.md);
  - os relatórios da `C-09`, da `R-08`, da `C-10` e da `A-10`.
- **Entregáveis:** `docs/standards/evidence.md`.

```text
Atividade S-03 do ROADMAP.md: o pacote de evidências para os padrões.

1. Escreva docs/standards/evidence.md, em inglês, porque o público são os implementadores. Ele traz:
   - as medidas em hardware modesto (os celulares da C-10), com os resultados brutos e como reproduzi-las;
   - a paridade do mesmo modelo nos três motores de navegador (Chromium, WebKit e Gecko);
   - a qualidade em pt-BR e em inglês (C-09 e R-08);
   - o custo: download, memória e tempo, e o que a Cross-Origin Storage mudaria.
2. Descreva ≥ 3 integrações reais (um site ou um app usando a biblioteca), com a permissão de quem as fez, ou os exemplos do projeto se ainda não houver três de terceiros, marcados como tal.
3. Todo número rotulado e reproduzível pelos comandos do documento.
```

**Critérios de aceite:**
- [ ] O documento está publicado, em inglês, com os dados reproduzíveis nos três motores de navegador.
- [ ] ≥ 3 integrações descritas, com a origem clara (de terceiros ou do projeto).
- [ ] Todo número está rotulado, com o comando que o reproduz.

<a id="p-s-04"></a>
<!-- prompt:S-04 -->
#### `S-04` — Contribuição ao explainer e ao WebML Community Group

- **Por quê:** a API vem do Google, e o projeto deve levar de volta o que aprendeu sobre o celular, a memória e o modelo por aparelho. É com o dono: falar fora do repositório é dele.
- **Depende de:** `S-03`.
- **Ler antes:**
  - o pacote de evidências (`S-03`);
  - o [explainer](https://github.com/explainers-by-googlers/decisions-api): as issues e os PRs abertos;
  - o [alinhamento](docs/standards/decisions-api-alignment.md).
- **Entregáveis:** as contribuições prontas em `docs/standards/`, enviadas pelo dono.

```text
Atividade S-04 do ROADMAP.md: preparar as contribuições ao explainer da Decisions API e ao W3C WebML Community Group. O envio é do dono.

1. Prepare, em inglês, em docs/standards/contributions/:
   - uma issue ou um PR por tema, com os dados do S-03: celular (o Chrome não roda decisão no Android), memória (a faixa do aparelho e a execução fora do núcleo), o modelo por aparelho, o progresso do download (a RFC-0006, como sugestão) e o armazenamento compartilhado entre sites;
   - a cada um, o link para as evidências e o que se pede.
2. Revise o estado das discussões antes de escrever (por exemplo, o PR #8 e a issue #9 do explainer), para não repetir o que já se resolveu.
3. O dono envia. Depois, acompanhe as respostas em issues públicas deste repositório, com o link para cada discussão.
```

**Critérios de aceite:**
- [ ] Cada contribuição está pronta em `docs/standards/contributions/`, em inglês, com os dados reproduzíveis.
- [ ] O dono enviou ao repositório do explainer e ao WebML Community Group.
- [ ] O retorno é acompanhado em issues públicas, com os links.

<a id="p-s-05"></a>
<!-- prompt:S-05 -->
#### `S-05` — Polyfill e testes de conformidade

- **Por quê:** a missão é que o mesmo código de aplicação rode sobre o nativo e sobre a biblioteca. A biblioteca precisa se instalar como polyfill onde o nativo não existe e sair do caminho onde ele existe.
- **Depende de:** `B-08`, `B-09` e `S-04`.
- **Ler antes:**
  - a suíte de conformidade (`B-09`);
  - o ponto de entrada `@som-web/core/global` e os tipos em `packages/core/types/global.d.ts`;
  - o formato dos web-platform-tests.
- **Entregáveis:**
  - o ponto de entrada de polyfill;
  - os testes no estilo web-platform-tests.

```text
Atividade S-05 do ROADMAP.md: o polyfill e os testes de conformidade no estilo web-platform-tests.

1. O ponto de entrada de polyfill expõe DecisionModel onde o navegador não o tem. Onde o nativo existir, ele não se instala por cima, e a aplicação usa o do navegador.
2. Derive testes no formato dos web-platform-tests (testharness.js) a partir da suíte da B-09, prontos para serem propostos ao repositório dos WPT, se o grupo quiser.
3. Os testes rodam contra os dois: o Chrome com a API nativa e um navegador sem ela, com a biblioteca. A mesma página de aplicação passa nos dois.
```

**Critérios de aceite:**
- [ ] O polyfill se instala só onde o nativo não existe.
- [ ] Os testes no estilo WPT rodam contra o nativo e contra o polyfill.
- [ ] O mesmo código de aplicação passa nos dois.

<a id="p-s-06"></a>
<!-- prompt:S-06 -->
#### `S-06` — Posições dos motores e revisão do TAG

- **Por quê:** para virar padrão, a API precisa da posição do WebKit e da Mozilla e da revisão de design do W3C TAG. O projeto apoia com dados. É com o dono.
- **Depende de:** `S-05`.
- **Ler antes:**
  - o pacote de evidências (`S-03`);
  - o retorno da `S-04`;
  - os repositórios de posições dos motores (WebKit standards-positions e Mozilla standards-positions).
- **Entregáveis:** os pedidos e os comentários preparados, enviados pelo dono.

```text
Atividade S-06 do ROADMAP.md: apoiar, com dados, os pedidos de posição do WebKit e da Mozilla e a revisão de design do W3C TAG. O envio é do dono.

1. Confira se os pedidos já existem, feitos pelo Google ou por outros. Se existirem, prepare comentários com as evidências do S-03; se não, prepare o pedido, em inglês.
2. Para o TAG: um resumo de design com privacidade, segurança e as perguntas do questionário do W3C, com os dados do projeto.
3. O dono envia; acompanhe em issue pública deste repositório, com os links.
```

**Critérios de aceite:**
- [ ] Os pedidos ou comentários estão preparados, em inglês, com as evidências.
- [ ] O dono enviou, e a participação está registrada e acompanhada em issue pública.

<a id="p-s-07"></a>
<!-- prompt:S-07 -->
#### `S-07` — Incubação com implementadores

- **Por quê:** a última etapa da trilha S é iterar com quem implementa a API nos navegadores, até ela sair. O critério de saída é do grupo, fora do controle do projeto.
- **Depende de:** `S-06` e `G4`.
- **Ler antes:** o retorno da `S-04` e da `S-06` e o estado do *origin trial*, se houver.
- **Entregáveis:** as iterações e as atas públicas.

```text
Atividade S-07 do ROADMAP.md: iterar com os implementadores da Decisions API.

1. Acompanhe as reuniões e as discussões do grupo e registre atas públicas neste repositório (docs/standards/).
2. Se houver origin trial, apoie com a biblioteca (o polyfill sai do caminho onde o trial estiver ativo) e com dados de uso, só com consentimento.
3. Cada mudança da API que o grupo decidir entra na biblioteca por RFC, como a RFC-0003.
4. O critério de saída é do grupo; o projeto registra o que foi decidido.
```

**Critérios de aceite:**
- [ ] As iterações estão registradas em atas públicas.
- [ ] As mudanças decididas pelo grupo entraram por RFC.
- [ ] O critério de saída do grupo está registrado.

<a id="prompts-m5"></a>
### 8.6 Marco M5 — Pós-1.0

Nada daqui começa sem decisão do dono. A regra máxima hoje é só o Laya multilíngue, e o d1-Omni-2B fica para depois ([ADR 0011](docs/adr/0011-regra-maxima-laya-e-lfm3.md)).

<a id="p-x-01"></a>
<!-- prompt:X-01 -->
#### `X-01` — Backend WebNN

- **Por quê:** NPUs e aceleradores nativos podem decidir mais rápido e gastar menos energia que a GPU. A WebNN é o caminho padrão até eles. Em 2026-11, ela não tinha saído em navegador nenhum, e o *origin trial* do Chrome deixou o Android de fora **[REPORTADO]**.
- **Depende de:** `G4`.
- **Ler antes:**
  - o estado da WebNN na data do trabalho: a especificação do W3C e o chromestatus;
  - a arquitetura do motor em `packages/engine`.
- **Entregáveis:** um backend experimental e o relatório lado a lado com a WebGPU.

```text
Atividade X-01 do ROADMAP.md: um backend experimental em WebNN para o Laya multilíngue.

1. Confira o estado da WebNN na data do trabalho: em que navegadores e aparelhos ela existe, com que operadores e com que tipos (fp16 e int8).
2. Monte o grafo do Laya pelo MLGraphBuilder, como um backend opcional atrás da mesma API. Onde a WebNN não existir, nada muda.
3. Meça lado a lado com a WebGPU, nos mesmos aparelhos: a paridade com o oráculo, p50 e p95, a memória e, onde der, a energia.
4. Escreva o relatório e uma ADR: manter como experimental, promover ou largar.
```

**Critérios de aceite:**
- [ ] O backend experimental roda onde a WebNN existe, atrás da mesma API.
- [ ] Paridade e medidas lado a lado com a WebGPU, nos mesmos aparelhos.
- [ ] Uma ADR com a decisão.

<a id="p-x-02"></a>
<!-- prompt:X-02 -->
#### `X-02` — Outros idiomas

- **Por quê:** o Laya multilíngue declara mais de 100 idiomas, mas a qualidade só foi medida em português (`C-09`) e em inglês (`R-08`).
- **Depende de:** `G4`.
- **Ler antes:** a ferramenta de avaliação generalizada na `R-08` e os relatórios da `C-09` e da `R-08`.
- **Entregáveis:** um conjunto e um relatório por idioma.

```text
Atividade X-02 do ROADMAP.md: medir a qualidade do Laya multilíngue em outros idiomas.

1. Escolha os idiomas com o dono, por exemplo os de quem usa a biblioteca.
2. Para cada idioma: um conjunto de ≥ 300 decisões tipadas, com licença declarada e gabarito revisto por um falante nativo; o modelo roda pela mesma ferramenta da R-08.
3. Acurácia, ECE e temperaturas em validação cruzada, com IC, por idioma; os números ficam provisórios até a revisão do gabarito.
```

**Critérios de aceite:**
- [ ] Cada idioma escolhido tem conjunto com licença e gabarito revisto por falante nativo.
- [ ] Qualidade medida por idioma, com IC, não só paridade.

<a id="p-x-03"></a>
<!-- prompt:X-03 -->
#### `X-03` — Multimodal: o d1-Omni-2B

- **Por quê:** do LFM3, o dono quer o d1-Omni-2B, o modelo de decisão da Liquid AI sobre o LFM3-Omni-2B. Ele é System One, não LLM, mas **só com decisão do dono**: por enquanto, só o Laya.
- **Depende de:** `G4`.
- **Ler antes:**
  - o [estudo do d1-Omni-2B](docs/reports/pesquisa-lfm3-decisao.md) e a [ADR 0011](docs/adr/0011-regra-maxima-laya-e-lfm3.md);
  - a licença LFM: uso comercial só abaixo de US$ 10 milhões por ano **[REPORTADO]**.
- **Entregáveis:** se o dono decidir, o suporte à arquitetura e a entrada no catálogo.

```text
Atividade X-03 do ROADMAP.md: portar o d1-Omni-2B, só depois de o dono decidir, por ADR, que ele entra.

1. Confira na fonte: a revisão fixada, a licença (a LFM tem limite de uso comercial), a arquitetura e o código de referência.
2. Monte o oráculo em PyTorch, como o do Laya. O código baixado é dado e nunca é executado; a rede é reconstruída a partir do que a revisão publica.
3. Porte a arquitetura para o motor (a convolução curta, a GQA e as torres de visão e áudio), sem dimensão fixa nos shaders, com paridade contra o oráculo.
4. A entrada no catálogo segue a política de licenças. Se a licença não couber na política, ele não entra.
```

**Critérios de aceite:**
- [ ] Uma ADR do dono autorizando o porte.
- [ ] Paridade com a referência do modelo, no motor e no navegador.
- [ ] A licença é compatível com a política do catálogo, ou o modelo fica de fora, com o motivo escrito.

<a id="p-x-04"></a>
<!-- prompt:X-04 -->
#### `X-04` — SDKs nativos

- **Por quê:** o mesmo motor, com os mesmos shaders WGSL, pode rodar fora do navegador, em aplicações nativas de desktop e de celular, pelo wgpu ou pelo Dawn nativos.
- **Depende de:** `G4`.
- **Ler antes:**
  - a arquitetura do motor e o [relatório da base do fork](docs/reports/base-do-fork.md);
  - a suíte de conformidade (`B-09`).
- **Entregáveis:** os *bindings* nativos e a suíte de conformidade aprovada neles.

```text
Atividade X-04 do ROADMAP.md: o motor em aplicações nativas.

1. Escolha, com medidas, o runtime nativo de WebGPU (wgpu ou Dawn) por plataforma: Windows, macOS, Linux, Android e iOS.
2. Exponha a mesma API de decisão (o contrato da RFC-0001 e as extensões) nos bindings de cada linguagem escolhida.
3. Rode a suíte de conformidade (B-09) e a paridade com o oráculo nas plataformas.
```

**Critérios de aceite:**
- [ ] Os *bindings* existem nas plataformas escolhidas, com a mesma API de decisão.
- [ ] A suíte de conformidade e a paridade foram aprovadas nelas.

<a id="p-x-05"></a>
<!-- prompt:X-05 -->
#### `X-05` — Modelos próprios

- **Por quê:** quem usa pode querer um modelo de decisão treinado para o seu domínio, por exemplo um Laya ajustado. A biblioteca pode receber esse modelo se ele passar pela mesma conferência.
- **Depende de:** `G4`.
- **Ler antes:**
  - `tools/convert/`, `tools/reference/` e a [especificação do formato de pesos](docs/spec/weights-format.md);
  - a suíte de conformidade (`B-09`).
- **Entregáveis:** um guia e uma ferramenta de linha de comando.

```text
Atividade X-05 do ROADMAP.md: um guia e uma ferramenta para converter e calibrar um modelo de decisão treinado por quem usa a biblioteca.

1. A ferramenta de linha de comando recebe um checkpoint com a arquitetura do Laya e:
   - converte-o para o formato de pesos v1, com o manifesto de blocos;
   - roda o oráculo e mede a paridade;
   - ajusta as temperaturas num conjunto com gabarito que a pessoa fornece;
   - gera a entrada de catálogo.
2. O guia, em inglês e em pt-BR, explica o passo a passo, a licença e como servir o modelo no próprio site.
3. Um modelo de exemplo, com licença aberta, passa pela ferramenta e pela suíte de conformidade.
```

**Critérios de aceite:**
- [ ] A ferramenta converte, confere a paridade, calibra e gera a entrada de catálogo.
- [ ] O guia está publicado em inglês e em pt-BR.
- [ ] Um modelo de exemplo passa na suíte de conformidade.

---

<a id="dod"></a>
## 9. Critérios de aceite globais

Valem para toda atividade, além do critério da própria linha:
- **Correção:**
  - paridade com a referência de cada modelo, nas tolerâncias da metodologia;
  - pesos conferidos por SHA-256;
  - nenhuma rede durante `decide()`.
- **Evidência:**
  - todo número rotulado, com o resultado bruto em `bench/results/`, validado por `npm run validate:reports`;
  - a latência medida e publicada, nunca portão.
- **Governança:**
  - ramificação `<tipo>/<slug>`, Commits Convencionais, PR com a CI verde e squash, nunca rebase ([CLAUDE.md](CLAUDE.md));
  - ADR para cada decisão;
  - RFC para API pública, contrato, formato de arquivo e esquema do catálogo.
- **Documentação:**
  - o README em inglês; os outros documentos em português do Brasil;
  - `python3 scripts/check-docs.py` e `python3 scripts/roadmap.py check` verdes.

<a id="riscos-do-plano"></a>
## 10. Riscos do plano

| Risco | Gatilho | Resposta |
|---|---|---|
| O download de 644 MB afasta o celular | sem a Cross-Origin Storage e sem modelos pequenos, cada site baixa o Laya inteiro | a versão quantizada (`R-02`, `A-07`), o progresso visível (`R-04`, `R-06`) e o armazenamento compartilhado, onde existir |
| Nenhuma versão quantizada cabe no orçamento | a `R-02` mede acima de Δp 0,03 | a biblioteca segue com o F16; mudar o orçamento é decisão do dono, por ADR |
| Sem hardware da Apple | o Safari e o iPhone reais não são testados | `A-05`, `A-10` e `G2` ficam parados; o resto anda |
| O Chrome muda a API de novo | o explainer ou o Chromium mudam a superfície | uma emenda por RFC, como a RFC-0003, e o alinhamento (`S-02`) repetido a cada marco do Chromium |
| A fila do runner macOS na CI | o job macOS é cancelado sem pegar runner | rodar de novo só o que falhou (`gh run rerun --failed`); não é falha do código |
| O modelo sintético esconde um bug dos pesos reais | a CI passa com o sintético e falha com o Laya | a rotina agendada com os pesos reais (`R-10`) |

<a id="historico"></a>
<a id="m0"></a>
<a id="g0"></a>
<a id="mt"></a>
<a id="gt"></a>
<a id="m1"></a>
<a id="g1"></a>
<a id="bifurcacoes"></a>
<a id="correcoes-2026-11-23"></a>
<a id="correcoes-2026-11-25"></a>
## 11. Histórico compacto

O que os marcos já feitos entregaram. O texto completo (atividades, bifurcações, correções da pesquisa de 2026-11-21, 2026-11-23 e 2026-11-25, e os prompts) está no [ROADMAP.md da `v0.2.0`](https://github.com/frederico-kluser/som-webcore/blob/v0.2.0/ROADMAP.md).

- **M0, 2026-11-18 a 2026-11-21:** a fundação open-source, o whitepaper, a auditoria da pesquisa e o roadmap em DAG. Portão `G0`.
- **Marco T, 2026-11-21 e 2026-11-22:** a superfície da Decisions API e o teste do motor leve existente no emulador, no simulador do iOS e num iPhone real.
  - **Bifurcações:** `DT-01` seguiu com o emulador ([ADR 0002](docs/adr/0002-dt-01-seguir-com-o-emulador.md)); `DT-02` registrou que o modelo nativo não fica disponível nesta máquina ([ADR 0001](docs/adr/0001-dt-02-modelo-nativo-disponivel.md)).
  - **Portão `GT`:** um motor nosso em WebGPU ([ADR 0003](docs/adr/0003-gt-motor-nosso-em-webgpu.md)), nascido de um fork do motor leve (`DP-01`, [ADR 0004](docs/adr/0004-dp-01-fork-do-motor-leve.md)).
- **M1, 2026-11-23 a 2026-12-01:** o contrato de decisão ([RFC-0001](docs/rfcs/0001-decision-contract.md)), o oráculo, o motor de decisão, o `DecisionModel` sobre ele, o harness, a demo pública, o portão `G1` ([ADR 0009](docs/adr/0009-g1-seguir.md)) e a `v0.1.0`.
- **As bifurcações depois do G1:**
  - `DC-01` escolheu o Laya ([ADR 0011](docs/adr/0011-regra-maxima-laya-e-lfm3.md));
  - `DA-01` decidiu `"unavailable"` sem WebGPU ([ADR 0010](docs/adr/0010-da-01-sem-webgpu.md)).

<a id="m0-grafo"></a>
### 11.1 Marco M0 — Fundação e auditoria

| ID | Atividade | Depende de | Entregável | Critério de aceite | Tam. | Estado |
|---|---|---|---|---|---|---|
| `F-01` | **Fundação open-source** | — | `LICENSE`, `SECURITY.md`, rulesets, `scripts/check-docs.py` | cumprido | M | feito |
| `F-02` | **Whitepaper** | `F-01` | `README.md`, `docs/figures/` | cumprido | L | feito |
| `F-03` | **Auditoria e roadmap** | `F-02` | `ROADMAP.md`, `research/ERRATA.md`, `docs/METHODOLOGY.md`, `docs/STRUCTURE.md`, `GOVERNANCE.md` | cumprido | L | feito |
| `G0` | **Portão G0** — plano auditado | `F-03` | este roadmap em `main` | aprovado | — | feito |

<!-- dag:begin:M0 -->
```mermaid
flowchart LR
    F01["F-01 · Fundação open-source"]:::done
    F02["F-02 · Whitepaper"]:::done
    F03["F-03 · Auditoria e roadmap"]:::done
    G0{{"G0 · plano auditado"}}:::gate
    F01 --> F02
    F02 --> F03
    F03 --> G0
    classDef done fill:#dcfce7,stroke:#16a34a,color:#14532d;
    classDef doing fill:#fef9c3,stroke:#ca8a04,color:#713f12;
    classDef todo fill:#eff6ff,stroke:#2563eb,color:#1e3a8a;
    classDef gate fill:#fae8ff,stroke:#a21caf,color:#701a75;
    classDef fork fill:#ffedd5,stroke:#ea580c,color:#7c2d12;
    classDef opt fill:#f8fafc,stroke:#64748b,color:#334155,stroke-dasharray: 5 4;
    classDef off fill:#f4f4f5,stroke:#d4d4d8,color:#a1a1aa;
    classDef ext fill:#f4f4f5,stroke:#a1a1aa,color:#3f3f46,stroke-dasharray: 4 3;
```

**Ondas de execução** (atividades da mesma onda não dependem entre si):

1. `F-01`
2. `F-02`
3. `F-03`
4. `G0`
<!-- dag:end:M0 -->

### 11.2 Marco T — API igual à do Chrome e teste do motor existente

| ID | Atividade | Depende de | Entregável | Critério de aceite | Tam. | Estado |
|---|---|---|---|---|---|---|
| `T-05` | **Padrão de chamada idêntico** | `G0` | `docs/spec/decisions-api-surface.md`, `bench/spike-mobile/decision-model.d.ts` | cumprido | S | feito |
| `T-06` | **Levantamento dos motores leves** | `G0` | `docs/reports/motores-existentes.md` | cumprido | S | feito |
| `T-07` | **Emulador Android pronto** | `G0` | `bench/spike-mobile/EMULADOR.md` | cumprido | S | feito |
| `T-01` | **Página de teste** | `T-05`, `T-06` | `bench/spike-mobile/` | cumprido | S | feito |
| `T-08` | **Medição no emulador** | `T-01`, `T-07` | `bench/results/` (arquivos marcados como emulador) | cumprido | S | feito |
| `T-09` | **Teste do motor existente** | `T-01` | seção do relatório, `bench/results/` | cumprido | S | feito |
| `T-03` | **API nativa** | `T-01` | seção do relatório | cumprido | S | feito |
| `DT-02` | **Bifurcação DT-02** — o modelo embutido do Chrome não fica disponível nesta máquina: como comparar com o nativo? Decidida. | `T-03` | ADR com a decisão | decidida | — | feito |
| `DT-01` | **Bifurcação DT-01** — o emulador basta, ou medimos em aparelho real? Decidida. | `T-08`, `T-09` | ADR com a decisão | decidida | — | feito |
| `T-02` | **Medição em celulares reais** — descartada; o motivo está no histórico | `DT-01` (se aparelho real) | — | — | S | descartada |
| `T-10` | **Análise da janela** | `DT-02`, `DT-01`, `T-02` | seção do relatório | cumprido | S | feito |
| `T-04` | **Relatório e veredito** | `T-10` | `docs/reports/teste-mobile.md` | cumprido | S | feito |
| `GT` | **Portão GT** — motor existente ou motor nosso? | `T-04` | ADR com a decisão | aprovado | — | feito |

<!-- dag:begin:T -->
```mermaid
flowchart LR
    G0(["G0"]):::ext
    T05["T-05 · Padrão de chamada idêntico"]:::done
    T06["T-06 · Levantamento dos motores leves"]:::done
    T07["T-07 · Emulador Android pronto"]:::done
    T01["T-01 · Página de teste"]:::done
    T08["T-08 · Medição no emulador"]:::done
    T09["T-09 · Teste do motor existente"]:::done
    T03["T-03 · API nativa"]:::done
    DT01{"DT-01 · o emulador basta, ou medimos em aparelho real? Decidida."}:::fork
    DT02{"DT-02 · o modelo embutido do Chrome não fica disponível nesta máquina: como comparar com o nativo? Decidida."}:::fork
    T02["T-02 · Medição em celulares reais"]:::off
    T10["T-10 · Análise da janela"]:::done
    T04["T-04 · Relatório e veredito"]:::done
    GT{{"GT · motor existente ou motor nosso?"}}:::gate
    G0 -.-> T05
    G0 -.-> T06
    G0 -.-> T07
    T05 --> T01
    T06 --> T01
    T01 --> T08
    T07 --> T08
    T01 --> T09
    T01 --> T03
    T08 --> DT01
    T09 --> DT01
    T03 --> DT02
    DT01 -.->|"se aparelho real"| T02
    DT02 --> T10
    DT01 --> T10
    T02 --> T10
    T10 --> T04
    T04 --> GT
    classDef done fill:#dcfce7,stroke:#16a34a,color:#14532d;
    classDef doing fill:#fef9c3,stroke:#ca8a04,color:#713f12;
    classDef todo fill:#eff6ff,stroke:#2563eb,color:#1e3a8a;
    classDef gate fill:#fae8ff,stroke:#a21caf,color:#701a75;
    classDef fork fill:#ffedd5,stroke:#ea580c,color:#7c2d12;
    classDef opt fill:#f8fafc,stroke:#64748b,color:#334155,stroke-dasharray: 5 4;
    classDef off fill:#f4f4f5,stroke:#d4d4d8,color:#a1a1aa;
    classDef ext fill:#f4f4f5,stroke:#a1a1aa,color:#3f3f46,stroke-dasharray: 4 3;
```

**Ondas de execução** (atividades da mesma onda não dependem entre si):

1. `T-05` · `T-06` · `T-07`
2. `T-01`
3. `T-08` · `T-09` · `T-03`
4. `DT-01` · `DT-02`
5. `T-02`
6. `T-10`
7. `T-04`
8. `GT`
<!-- dag:end:T -->

### 11.3 Marco M1 — Prova de conceito (`v0.1.0`)

| ID | Atividade | Depende de | Entregável | Critério de aceite | Tam. | Estado |
|---|---|---|---|---|---|---|
| `P-01` | **Modelo fixado** | `GT` | `models/catalog.json` (uma entrada) e o seu esquema, `tools/fetch_model.py` | cumprido | S | feito |
| `P-02` | **Contrato de decisão v0** | `GT` | `docs/rfcs/0001-decision-contract.md`, tipos e JSON Schema | cumprido | M | feito |
| `P-03` | **Workspace e CI de código** | `GT` | `package.json` do workspace, `packages/`, jobs de CI, `docs/STRUCTURE.md` revisto | cumprido | M | feito |
| `P-04` | **Oráculo e corpus dourado** | `P-01`, `P-02` | `tools/reference/`, `tests/fixtures/ts-ettin-17m/` | cumprido | M | feito |
| `P-05` | **Tokenizador e empacotamento** — descartada; o motivo está no histórico | `P-03`, `P-04`, `DP-01` (se do zero) | — | — | M | descartada |
| `P-06` | **Contêiner de pesos v0** — descartada; o motivo está no histórico | `P-01`, `P-03`, `DP-01` (se do zero) | — | — | M | descartada |
| `P-07` | **Referência CPU em Rust** — descartada; o motivo está no histórico | `P-04`, `P-06` | — | — | L | descartada |
| `P-08` | **Kernels WGSL v0** — descartada; o motivo está no histórico | `P-07` | — | — | L | descartada |
| `P-09` | **Motor nativo ponta a ponta** — descartada; o motivo está no histórico | `P-08` | — | — | M | descartada |
| `P-10` | **Alvo web** — descartada; o motivo está no histórico | `P-05`, `P-09` | — | — | M | descartada |
| `L-01` | **Integração do motor existente** — descartada; o motivo está no histórico | `GT` (se motor existente), `P-02`, `P-04` | — | — | M | descartada |
| `L-02` | **Carga leve em celular** — descartada; o motivo está no histórico | `L-01` | — | — | M | descartada |
| `DP-01` | **Bifurcação DP-01** — o motor nosso nasce de um fork do motor leve existente ou do zero? Decidida. | `GT` (se motor nosso) | ADR com a decisão | decidida | — | feito |
| `K-01` | **Base do fork** | `DP-01` (se fork) | `docs/reports/base-do-fork.md`, ADR, cadeia de oráculos do fork em `docs/METHODOLOGY.md` | cumprido | S | feito |
| `K-02` | **Fork enxuto para modelos de decisão** | `K-01`, `P-03`, `P-04` | `packages/engine` (o fork, com os avisos de licença), conversor em `tools/convert/`, testes de paridade | cumprido | L | feito |
| `K-03` | **Carga sem dupla residência** | `K-02` | módulo de carga em `packages/engine` | cumprido | M | feito |
| `K-04` | **Memória fixa e sem vazamento** | `K-02` | gestor de memória em `packages/engine` | cumprido | L | feito |
| `K-05` | **`DecisionModel` sobre o fork** | `P-02`, `K-03`, `K-04` | `packages/core` | cumprido | M | feito |
| `P-11` | **Harness de benchmark** | `P-02`, `P-03` | `bench/harness/`, `bench/schema/report.schema.json` | cumprido | M | feito |
| `P-12` | **Baseline ONNX Runtime Web** | `P-04`, `P-11` | `bench/baseline-ort/` | cumprido | M | feito |
| `P-13` | **Demo pública** | `P-10`, `K-05`, `L-02` | `examples/decision-demo/` (GitHub Pages) | cumprido | S | feito |
| `P-14` | **Medição e relatório da PoC** | `P-12`, `P-13` | `docs/reports/poc-v0.1.0.md`, `bench/results/*.json` | cumprido | M | feito |
| `G1` | **Portão G1** — seguir, iterar ou pivotar | `P-14` | ADR com a decisão | aprovado | — | feito |
| `P-15` | **Release v0.1.0** | `G1` | tag `v0.1.0`, notas de release, demo publicada | cumprido | S | feito |

<!-- dag:begin:M1 -->
```mermaid
flowchart LR
    GT(["GT"]):::ext
    P01["P-01 · Modelo fixado"]:::done
    P02["P-02 · Contrato de decisão v0"]:::done
    P03["P-03 · Workspace e CI de código"]:::done
    DP01{"DP-01 · o motor nosso nasce de um fork do motor leve existente ou do zero? Decidida."}:::fork
    P04["P-04 · Oráculo e corpus dourado"]:::done
    P11["P-11 · Harness de benchmark"]:::done
    P06["P-06 · Contêiner de pesos v0"]:::off
    K01["K-01 · Base do fork"]:::done
    P05["P-05 · Tokenizador e empacotamento"]:::off
    L01["L-01 · Integração do motor existente"]:::off
    P12["P-12 · Baseline ONNX Runtime Web"]:::done
    P07["P-07 · Referência CPU em Rust"]:::off
    K02["K-02 · Fork enxuto para modelos de decisão"]:::done
    L02["L-02 · Carga leve em celular"]:::off
    P08["P-08 · Kernels WGSL v0"]:::off
    K03["K-03 · Carga sem dupla residência"]:::done
    K04["K-04 · Memória fixa e sem vazamento"]:::done
    P09["P-09 · Motor nativo ponta a ponta"]:::off
    K05["K-05 · `DecisionModel` sobre o fork"]:::done
    P10["P-10 · Alvo web"]:::off
    P13["P-13 · Demo pública"]:::done
    P14["P-14 · Medição e relatório da PoC"]:::done
    G1{{"G1 · seguir, iterar ou pivotar"}}:::gate
    P15["P-15 · Release v0.1.0"]:::done
    GT -.-> P01
    GT -.-> P02
    GT -.-> P03
    GT -.->|"se motor nosso"| DP01
    P01 --> P04
    P02 --> P04
    P02 --> P11
    P03 --> P11
    P01 --> P06
    P03 --> P06
    DP01 -.->|"se do zero"| P06
    DP01 -.->|"se fork"| K01
    P03 --> P05
    P04 --> P05
    DP01 -.->|"se do zero"| P05
    GT -.->|"se motor existente"| L01
    P02 --> L01
    P04 --> L01
    P04 --> P12
    P11 --> P12
    P04 --> P07
    P06 --> P07
    K01 --> K02
    P03 --> K02
    P04 --> K02
    L01 --> L02
    P07 --> P08
    K02 --> K03
    K02 --> K04
    P08 --> P09
    P02 --> K05
    K03 --> K05
    K04 --> K05
    P05 --> P10
    P09 --> P10
    P10 --> P13
    K05 --> P13
    L02 --> P13
    P12 --> P14
    P13 --> P14
    P14 --> G1
    G1 --> P15
    classDef done fill:#dcfce7,stroke:#16a34a,color:#14532d;
    classDef doing fill:#fef9c3,stroke:#ca8a04,color:#713f12;
    classDef todo fill:#eff6ff,stroke:#2563eb,color:#1e3a8a;
    classDef gate fill:#fae8ff,stroke:#a21caf,color:#701a75;
    classDef fork fill:#ffedd5,stroke:#ea580c,color:#7c2d12;
    classDef opt fill:#f8fafc,stroke:#64748b,color:#334155,stroke-dasharray: 5 4;
    classDef off fill:#f4f4f5,stroke:#d4d4d8,color:#a1a1aa;
    classDef ext fill:#f4f4f5,stroke:#a1a1aa,color:#3f3f46,stroke-dasharray: 4 3;
```

**Ondas de execução** (atividades da mesma onda não dependem entre si):

1. `P-01` · `P-02` · `P-03` · `DP-01`
2. `P-04` · `P-11` · `P-06` · `K-01`
3. `P-05` · `L-01` · `P-12` · `P-07` · `K-02`
4. `L-02` · `P-08` · `K-03` · `K-04`
5. `P-09` · `K-05`
6. `P-10`
7. `P-13`
8. `P-14`
9. `G1`
10. `P-15`
<!-- dag:end:M1 -->

---

<a id="manutencao"></a>
## 12. Como manter este roadmap

- **As tabelas são a fonte.** Mudou uma linha, rode `python3 scripts/roadmap.py render` e `python3 scripts/roadmap.py check`. A CI roda o `check` pelo `scripts/check-docs.py`.
- **Uma atividade só vira `feito` com evidência:** relatório, resultado bruto ou PR integrado, com o link na linha.
- **Toda atividade nova nasce com a sua ficha** na seção [Prompts](#prompts): âncora `#p-<id>`, por quê, dependências, o que ler antes, entregáveis, prompt e critérios de aceite. Quando uma atividade desbloquear, revise a ficha dela.
- **Decisões do dono** viram ADR e entram na regra máxima do topo quando mudam o escopo.
- **Atividade nova** ganha o próximo número livre do prefixo do seu marco. IDs nunca são renumerados nem reaproveitados.
