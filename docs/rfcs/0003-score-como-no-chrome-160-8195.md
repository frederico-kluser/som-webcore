# RFC-0003 — Emenda à RFC-0001: perguntas `score` como no Chrome 160.0.8195

- **Estado:** aceita em 2026-12-01 pelo dono, único mantenedor, que encerrou antes do prazo o período de comentários aberto no PR #55 (iria até 2026-12-08) para integrar o trabalho pendente. Nenhuma objeção tinha sido registrada. Com um único mantenedor, ele decide e registra o motivo ([governança](../../GOVERNANCE.md)); a decisão pode ser reaberta com evidência nova.
- **Implementação:** feita na atividade `A-12` do [roadmap](../../ROADMAP.md) (`v0.3.0`, 2026-12-01). A suíte de conformidade compara os casos de `score` com o código do Chromium, rotulados **[REPORTADO]**, até haver uma captura do Chrome 160.0.8195; a migração está no [`CHANGELOG.md`](../../CHANGELOG.md#unreleased).
- **Emenda:** [RFC-0001](0001-decision-contract.md) (contrato de decisão v0) e a [superfície normativa](../spec/decisions-api-surface.md).
- **Origem:** o [alinhamento com a Decisions API](../standards/decisions-api-alignment.md) (`S-02`), mudanças pendentes **P1** e **P2**.

## 1. Motivação

A RFC-0001 fixou o comportamento do Chrome 160.0.8174.2, e a regra da superfície é que, onde a implementação e o explainer divergem, vale a implementação. Desde então, as duas fontes mudaram juntas nas perguntas `score` **[REPORTADO: explainer em `78816ab` (PR #10, 2026-11-26); Chromium `main` em 160.0.8195.0, `decision_model.idl`, `decision_model.cc` e `decision_model_schema_compiler.cc`, lidos em 2026-12-01]**:

1. **Opções obrigatórias.** Uma pergunta `score` exige de 2 a 11 opções; a escala padrão `"1"`–`"5"` deixou de existir. Mensagem: `"Score DecisionModelQuestion requires between 2 and 11 levels."`.
2. **`score` no lugar de `expectedScore`.** O resultado de uma pergunta `score` traz `score` = Σ i·pᵢ sobre as posições a partir de 0 (de 0 a N − 1); os rótulos das opções só servem para exibir e não são mais lidos como números.

Com a biblioteca ainda em `expectedScore`, o mesmo código de aplicação não rodaria igual sobre o Chrome atual — o que a RFC-0001 promete.

## 2. Proposta

| Ponto | Hoje (RFC-0001, v0.1.0) | Proposto |
|---|---|---|
| `score` sem `options` | aceito; opções `"1"`–`"5"` | `TypeError` “Score DecisionModelQuestion requires between 2 and 11 levels.”, em `availability()` e `create()`, como as outras regras de validação |
| `score` com `options` vazio, 1 ou mais de 11 | `TypeError` “Score DecisionModelQuestion options must have between 2 and 11 levels when specified.” | a mensagem nova, a mesma do item acima |
| membro do resultado | `expectedScore` = Σ valorᵢ·pᵢ (valor = o rótulo numérico, ou a posição a partir de 1) | `score` = Σ i·pᵢ, i a partir de 0; `expectedScore` deixa de existir |
| ordem dos membros do resultado | `confidence`, `expectedScore`, `id`, `label`, `probabilities` | `confidence`, `id`, `label`, `probabilities`, `score` (ordem lexicográfica dos dicionários WebIDL) |
| `confidence` | a probabilidade do rótulo escolhido | **sem mudança**: o Chromium ainda faz assim; o explainer descreve uma confiança normalizada que a implementação não tem (pendência P3 do `S-02`, acompanhada) |

Nada mais muda: os limites de perguntas (16) e de opções de `choice` (2–26), as mensagens das outras regras, `availability()`, `create()`, `decide()`, `destroy()` e `preference`.

## 3. Consequências

- **Versão.** A mudança quebra quem usava `expectedScore` ou a escala padrão: entra na primeira versão *minor* depois da implementação (`A-12`), porque antes da 1.0 uma mudança incompatível sobe o *minor*, como manda o SemVer para a série 0, com a nota de migração no changelog: renomeie `expectedScore` para `score`, subtraia 1 de valores que vinham da escala `"1"`–`"5"` padrão e escreva as opções de toda pergunta `score`.
- **Dados.** Os corpora com perguntas `score` sem opções (41 de 97 no corpus dourado da `P-04`, o corpus do marco T, os exemplos da demo) ganham as opções explícitas da escala que já usavam (`"1"`–`"5"`), e o oráculo calcula `score` pela definição nova; as tolerâncias de G1 para `score` (Δ ≤ 0,01) valem para o valor novo.
- **Conformidade.** A suíte de 72 casos troca as mensagens de `score` e passa a comparar com uma captura do Chrome que tenha a regra nova; até haver essa captura, a fonte é o código do Chromium em 160.0.8195.0, rotulado **[REPORTADO]**.
- **Alternativa rejeitada:** manter `expectedScore` até o Chrome estável trazer a mudança. Rejeitada porque o canal de desenvolvimento já a tem e o explainer a descreve; esperar deixaria a biblioteca atrás da superfície que ela promete reproduzir.

## 4. Perguntas em aberto

- Se o Chromium normalizar a `confidence` como o explainer descreve, uma nova emenda segue o mesmo caminho desta.
