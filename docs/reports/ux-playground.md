# Auditoria de UX do playground da Decisions API (`R-05`, `R-06`, `R-07`)

Auditoria da página do playground da Decisions API (`examples/playground/`) com o framework
`uxui-evaluator`, **antes** e **depois** da reformulação que
deixou a interface em inglês e aplicou as correções de maior impacto. A página é uma única coluna com
título, cartão do modelo + mensagem, editor de perguntas, respostas/ histórico, endereços/QR e rodapé
— a auditoria a trata como **landing page com formulário**, porque a tarefa principal é decidir uma
mensagem. Medido em 2026-12-02 nesta máquina, no Chrome Canary 160, no modelo de produto (678 MB) e
no Laya sintético de teste. Rótulos como na [metodologia](../METHODOLOGY.md#rotulos).

**O framework.** Sem `UXUI_API_KEY` neste ambiente, os 195 princípios foram aplicados internamente
(as partes 2, 3, 4, 6 para a landing page e a parte 5 para a transparência de IA), sem enriquecimento
da API — por isso `api_enriched: false` nos dois JSON. O score segue a tabela do framework: 100 menos
15 por achado crítico, 7 por aviso e 3 por sugestão; bandas `excellent` (85–100), `good` (65–84),
`fair` (40–64) e `poor` (0–39).

## 1. Como a página era (antes)

Cartões, na ordem: **Abrir a demo** (endereços, QR, CA, comando USB) → **Modelo** (estado do download
e o único botão preenchido) → **Perguntas — o esquema da decisão** (editor sempre aberto + JSON
sempre visível) → **Texto** → **Respostas** + histórico → rodapé com Privacidade, licença e requisitos.
Todos os botões eram preenchidos com a cor de destaque, a hierarquia era a mesma em todos os cartões,
e as capturas de tela do antes estão em `bench/resultados-visuais-antes/`.

```json
{
  "interface_type": "landing-page",
  "interface_type_note": "Página única de demo que também é formulário/playground: avaliada como landing page com formulário, porque a tarefa principal é decidir uma mensagem.",
  "overall_score": 67,
  "band": "good",
  "findings": [
    {
      "id": "finding-1",
      "principle": { "code": "F.1.1.02", "slug": "cognitive-load", "title": "Cognitive Load", "part": "part-1" },
      "severity": "warning",
      "message": "A primeira tela oferece cinco cartões e cerca de 50 controles numa coluna: endereços/QR, estado do modelo, editor de perguntas sempre aberto (3 cartões de pergunta com id, tipo, enunciado e opções), caixa de JSON com 8 linhas e 3 botões, mensagem, respostas e histórico. A tarefa principal (decidir uma mensagem) fica separada do campo de texto pelo cartão de endereços.",
      "remediation": "Agrupar a página em três passos (decidir → perguntas → respostas), mover o cartão de endereços/QR para o fim, pôr o JSON, os limites da API e o diagnóstico atrás de divulgações e manter a ação primária no primeiro cartão, junto do campo de texto.",
      "business_impact": null
    },
    {
      "id": "finding-2",
      "principle": { "code": "D.2.1.02", "slug": "visual-hierarchy", "title": "Visual Hierarchy", "part": "part-3" },
      "severity": "warning",
      "message": "Todos os cartões têm a mesma borda, o mesmo espaçamento e o mesmo peso, e todos os botões são preenchidos com a cor de destaque (baixar, adicionar pergunta, adicionar opção, exportar, importar, copiar link). O h1 é pouco maior que os títulos de seção e o CTA do download aparece depois do cartão de endereços e do QR code.",
      "remediation": "Um único CTA preenchido por cartão, botões secundários com contorno, passos numerados e um h1 mais forte; o cartão da ação logo abaixo do título e os endereços no fim.",
      "business_impact": null
    },
    {
      "id": "finding-3",
      "principle": { "code": "S.1.3.01", "slug": "ai-transparency", "title": "AI Transparency", "part": "part-5" },
      "severity": "warning",
      "message": "O modelo, a execução no aparelho e a promessa de nenhuma requisição por decisão existem, mas só no rodapé, abaixo de todas as respostas e do histórico: quem decide uma mensagem nunca vê esses fatos. Perto da decisão não há explicação do que o modelo devolve nem do que significa a 'confidence' mostrada em cada resposta.",
      "remediation": "Painel de confiança ao lado da ação primária (no aparelho, download único, SHA-256) e uma divulgação curta 'How does Laya decide?' explicando probabilidades e confiança.",
      "business_impact": null
    },
    {
      "id": "finding-4",
      "principle": { "code": "D.1.1.01", "slug": "progressive-disclosure", "title": "Progressive Disclosure", "part": "part-3" },
      "severity": "suggestion",
      "message": "As superfícies avançadas estão sempre abertas: a caixa de JSON (8 linhas e 3 botões), o parágrafo inteiro dos limites da API e o diagnóstico técnico em <dl>.",
      "remediation": "Mover o JSON, os limites da API e o diagnóstico para divulgações (<details>), mantendo a superfície principal com o estado do modelo, a mensagem e as perguntas.",
      "business_impact": null
    },
    {
      "id": "finding-5",
      "principle": { "code": "C.1.1.01", "slug": "consistency-and-standards", "title": "Consistency and Standards", "part": "part-2" },
      "severity": "suggestion",
      "message": "Todos os botões compartilham o mesmo estilo preenchido, então a interface não distingue ação primária de secundária. Os botões pequenos do editor (setas e ×) têm cerca de 25×25 px no desktop, no limite do mínimo de 24×24 da WCAG 2.5.8, e a sequência numerada de passos não é comunicada.",
      "remediation": "Sistema de botões primário/secundário, alvos de pelo menos 28 px no desktop (44 px em aparelhos de toque) e passos numerados 1–2–3.",
      "business_impact": null
    },
    {
      "id": "finding-6",
      "principle": { "code": "F.1.1.03", "slug": "mental-model", "title": "Mental Model", "part": "part-1" },
      "severity": "suggestion",
      "message": "A linguagem do produto se mistura com termos de implementação ('availability()', 'worker', 'faixa do aparelho', 'fora do núcleo', 'SHA-256') na mesma superfície, de modo que um visitante sem conhecimento de GPU não sabe o que importa para decidir.",
      "remediation": "Manter a superfície em linguagem simples (message, questions, answers, confidence) e deixar os termos técnicos dentro do diagnóstico técnico, atrás de uma divulgação.",
      "business_impact": null
    },
    {
      "id": "finding-7",
      "principle": { "code": "I.2.2.02", "slug": "fitts-law", "title": "Fitts's Law", "part": "part-4" },
      "severity": "suggestion",
      "message": "A ação primária de decidir fica no cartão do modelo, enquanto o texto sobre o qual ela age fica num cartão abaixo; no celular, isso obriga a rolar de um para o outro.",
      "remediation": "Manter a ação e o campo de mensagem no mesmo cartão, com a ação logo acima do campo e dentro da primeira tela.",
      "business_impact": null
    }
  ],
  "strengths": [
    {
      "principle": { "code": "C.1.4.01", "slug": "error-prevention", "title": "Error Prevention", "part": "part-2" },
      "message": "Os botões de decidir ficam desabilitados enquanto o esquema é inválido, e a validação mostrada é a da própria Decisions API: o usuário não começa uma decisão que a API recusaria."
    },
    {
      "principle": { "code": "I.1.1.03", "slug": "error-prevention-in-forms", "title": "Error Prevention in Forms", "part": "part-4" },
      "message": "Todo campo do editor tem rótulo visível, a linha de validação é role=status/aria-live=polite, e um erro mantém o que o usuário escreveu em vez de limpar o formulário."
    },
    {
      "principle": { "code": "F.1.1.06", "slug": "serial-position", "title": "Serial Position", "part": "part-1" },
      "message": "As respostas aparecem depois do texto e das perguntas, na ordem em que o usuário lê a página, e o resultado é anunciado em uma região aria-live dedicada."
    }
  ],
  "priority_fixes": ["finding-2", "finding-1", "finding-3", "finding-7", "finding-4", "finding-5", "finding-6"],
  "api_enriched": false,
  "api_note": "Sem UXUI_API_KEY neste ambiente: os 195 princípios foram aplicados internamente (skill uxui-evaluator) e os scores foram recalculados pela tabela do framework."
}
```

## 2. O que mudou

As correções foram aplicadas com CSS e React puros (nenhuma biblioteca nova) e verificadas pelo teste
E2E, que ganhou asserções para cada escolha — o espírito dos testes existentes foi mantido, nenhuma
asserção foi relaxada.

| Achado | Correção | Como é verificado |
|---|---|---|
| finding-2 (hierarquia) | Cartão **1 Decide a message** logo abaixo do título; um único botão preenchido (baixar/decidir); demais botões com contorno; h1 maior; passos numerados | `UX: o botão principal vem antes do campo de texto e na primeira tela`; `UX: a página numera os passos`; `UX: a ordem dos títulos é a da tarefa` |
| finding-1 (carga cognitiva) | Endereços/QR movidos para o fim ("Open on another device"); JSON, limites da API e diagnóstico em `<details>`; texto de apoio curto por cartão | `UX: o JSON avançado está atrás de uma divulgação`; `UX: o diagnóstico técnico está atrás de uma divulgação` |
| finding-3 (transparência) | Painel de confiança ao lado do CTA ("runs on this device", download único, SHA-256) e divulgação "How does Laya decide?" com a explicação de probabilidade/confiança | `UX: o painel de confiança diz o que não sai do aparelho` |
| finding-4 (divulgação progressiva) | `<details>` para JSON, limites e diagnóstico | as duas asserções de divulgação acima |
| finding-5 (consistência) | Botões primário/secundário; alvos de 28 px no desktop e 44 px em toque; passos 1–2–3 | `iPhone: todos os botões visíveis têm alvo de toque ≥ 44×44 px` |
| finding-6 (modelo mental) | Linguagem simples na superfície (message/questions/answers/confidence); termos técnicos só no diagnóstico | `UX: a interface visível está em inglês`; leitura do diagnóstico |
| finding-7 (Fitts) | Ação principal e mensagem no mesmo cartão, na primeira tela; no iPhone o botão cabe na primeira tela | `UX: o cartão principal junta o estado do modelo e a mensagem`; `iPhone: o botão principal está na primeira tela` |

Além das correções de UX, a interface foi traduzida para inglês (`html lang="en"`, rótulos, estados do
download, mensagens da página, resultado e diagnóstico; números com `Intl.NumberFormat('en')`), com
os **presets de perguntas** e a documentação do projeto preservados em pt-BR (os enunciados pt-BR são
dados, não interface). As mensagens da Decisions API (do Chrome) não foram tocadas.

## 3. Como a página ficou (depois)

Ordem nova: título e status → **1 Decide a message** (estado do modelo + CTA + mensagem + painel de
confiança + explicação) → **2 Questions** (editor + JSON em divulgação) → **3 Answers** (respostas,
diagnóstico em divulgação e histórico) → **Open on another device** → rodapé. As capturas do depois
estão em `bench/resultados-visuais-depois/`.

```json
{
  "interface_type": "landing-page",
  "interface_type_note": "Página única de demo que também é formulário/playground: avaliada como landing page com formulário, porque a tarefa principal é decidir uma mensagem.",
  "overall_score": 91,
  "band": "excellent",
  "findings": [
    {
      "id": "finding-1",
      "principle": { "code": "D.1.1.01", "slug": "progressive-disclosure", "title": "Progressive Disclosure", "part": "part-3" },
      "severity": "suggestion",
      "message": "O editor de perguntas ainda mostra todos os campos de todas as perguntas de uma vez: com muitas perguntas, o passo 2 cresce muito antes do passo 3. O resto da superfície avançada já está em divulgações.",
      "remediation": "Se o editor passar de ~5 perguntas, recolher cada cartão de pergunta a um resumo (número, tipo, enunciado) e expandir uma por vez, preservando os mesmos controles.",
      "business_impact": null
    },
    {
      "id": "finding-2",
      "principle": { "code": "F.1.1.03", "slug": "mental-model", "title": "Mental Model", "part": "part-1" },
      "severity": "suggestion",
      "message": "O diagnóstico técnico é uma divulgação e tem uma frase dizendo que os números vêm da biblioteca, mas termos como 'device band', 'out of core' e 'availability()' continuam sem um glossário de uma linha por termo.",
      "remediation": "Acrescentar um glossário curto dentro de 'Technical diagnostics' (uma linha por termo) para quem quer entender o diagnóstico sem sair da página.",
      "business_impact": null
    },
    {
      "id": "finding-3",
      "principle": { "code": "I.2.2.02", "slug": "fitts-law", "title": "Fitts's Law", "part": "part-4" },
      "severity": "suggestion",
      "message": "A ação de decidir fica no passo 1, e o editor de perguntas fica no passo 2: com uma lista longa de perguntas, quem acabou de editar precisa rolar de volta ao topo para decidir.",
      "remediation": "Repetir o botão de decidir no fim do passo 2 (mesma ação, rótulo próprio) para fechar o ciclo perto de onde a edição termina.",
      "business_impact": null
    }
  ],
  "strengths": [
    {
      "principle": { "code": "D.2.1.02", "slug": "visual-hierarchy", "title": "Visual Hierarchy", "part": "part-3" },
      "message": "A hierarquia segue a tarefa: um CTA preenchido por cartão, botões secundários com contorno, passos 1–2–3 e o cartão principal com borda de destaque; o QR/endereços, que são secundários, ficam no fim."
    },
    {
      "principle": { "code": "S.1.3.01", "slug": "ai-transparency", "title": "AI Transparency", "part": "part-5" },
      "message": "O painel de confiança, ao lado da ação, diz que a mensagem e as perguntas não saem do aparelho, que o download é único e que os pesos são conferidos por SHA-256; a explicação 'How does Laya decide?' diz que o modelo devolve probabilidades e o que é a confiança."
    },
    {
      "principle": { "code": "C.1.1.01", "slug": "consistency-and-standards", "title": "Consistency and Standards", "part": "part-2" },
      "message": "Estados de feedback completos: um componente por estado do download, vazio com texto próprio nas respostas e no histórico, erro do servidor e erro de importação como regiões visíveis (role=alert/role=status) e números formatados em inglês em toda a página."
    },
    {
      "principle": { "code": "F.1.1.02", "slug": "cognitive-load", "title": "Cognitive Load", "part": "part-1" },
      "message": "A carga inicial caiu: a primeira tela traz a ação principal, o campo de texto e o estado do modelo, e as superfícies avançadas só aparecem quando abertas."
    }
  ],
  "priority_fixes": ["finding-3", "finding-1", "finding-2"],
  "api_enriched": false,
  "api_note": "Sem UXUI_API_KEY neste ambiente: os 195 princípios foram aplicados internamente (skill uxui-evaluator) e os scores foram recalculados pela tabela do framework."
}
```

## 4. Resumo

| | Antes | Depois |
|---|---|---|
| Score | **67** | **91** |
| Banda | good | excellent |
| Achados | 3 avisos + 4 sugestões | 3 sugestões |
| Corrigidos | — | finding-2, finding-1, finding-3, finding-7, finding-4, finding-5, finding-6 |

Os três avisos (carga cognitiva, hierarquia visual e transparência de IA) e quatro das cinco
sugestões foram corrigidos e cobertos por asserções do E2E. Continuam como sugestões de próxima
rodada: o recolhimento dos cartões de pergunta em listas longas (divulgação progressiva dentro do
editor), um glossário de uma linha para o diagnóstico técnico e um atalho de decidir no fim do passo
2 (Fitts em listas longas).

**Como repetir.** A auditoria é qualitativa e não tem script; o que é verificável está no teste:

```bash
npm test --workspace som-webcore-playground     # format.test.js, schema.test.js, qr.test.js
node examples/playground/test/local.mjs --model synthetic --iphone
node examples/playground/test/local.mjs --model real --iphone --seconds 6 \
     --capture bench/resultados-visuais-en --result 2026-12-02-playground-en --browser canary
```

As capturas de tela (antes/depois) são locais e ficam fora do git: `bench/resultados-visuais-antes/`,
`bench/resultados-visuais-depois/` e `bench/resultados-visuais-en/`; a evidência JSON da rodada final
fica em [`bench/results/2026-12-02-playground-en.json`](../../bench/results/2026-12-02-playground-en.json).
