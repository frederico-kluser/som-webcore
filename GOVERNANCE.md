# Governance — SOM WebCore

> Who decides what, and how someone comes to decide too.
> It complements the [contribution guide](CONTRIBUTING.md) (day-to-day work) and the [methodology](docs/METHODOLOGY.md) (how work is done).

## 1. Commitment

The project exists so that local decision-making becomes a standard browser capability (see [ROADMAP.md](ROADMAP.md#valor)). Governance serves that end:

- **Neutrality.** The project belongs to no model, browser or cloud vendor. No model, format or backend has a privilege in the API for commercial reasons.
- **Openness.** Decisions that affect SDK users are made in public, in writing, with time to comment.
- **Disposability.** A native implementation in browsers is the desired outcome, not a threat. Decisions that make that transition harder are rejected.

## 2. Roles

| Role | Who it is | What they can do | How someone gets there |
|---|---|---|---|
| **Participant** | Anyone who opens an issue, comments, tests or submits a benchmark | Propose, discuss, report | By participating |
| **Contributor** | Someone with at least one accepted PR | The previous one, and taking on roadmap activities | A PR with a merge |
| **Area reviewer** | Contributor with a track record in an area (`kernels`, `format`, `sdk`, `models`, `benchmarks`, `standards`, `docs`) | Approve PRs in their area; is listed in `CODEOWNERS` | Invitation from a maintainer after consistent contributions in the area — typically 5 relevant PRs or 3 months of active review |
| **Maintainer** | Responsible for the repository | Merge, publish releases, close gates, accept RFCs, invite reviewers | Invitation by consensus of the maintainers, among active area reviewers |

Today there is **one maintainer** ([@frederico-kluser](https://github.com/frederico-kluser)). While that is so:

- every PR goes through the required checks and squash merge, including the maintainer's;
- the maintainer does not need external approval to merge, because GitHub does not allow self-approval — but RFCs and gate-criterion changes **wait for the comment period** all the same;
- when there is a second maintainer, the approval requirement rises to 1 (the procedure is in `.github/rulesets/README.md`).

Roles are not for life: whoever spends 6 months without activity becomes emeritus, and comes back whenever they want to resume.

## 3. How decisions are made

| Kind of decision | Mechanism | Who closes it |
|---|---|---|
| Fix, test, documentation, internal refactoring | PR with review | Area reviewer or maintainer |
| Choice of internal architecture | [ADR](docs/METHODOLOGY.md#decisoes) in the PR | Maintainer |
| Public API, decision contract, `.sombin` format, catalog schema, explainer | [RFC](docs/METHODOLOGY.md#decisoes) with a comment period | Maintainers, by lazy consensus |
| Outcome of a roadmap gate | ADR with the evidence against each criterion | Maintainers |
| Change to a gate criterion | ADR **before** the measurement | Maintainers |
| Model entry in the catalog | PR with license, revision, hashes and source of the metric | `models` reviewer |
| Change to this governance or to the license | RFC with 30 days of comments | All maintainers |

**Lazy consensus.** A proposal is accepted if, at the end of the comment period, there is no substantiated objection still open. A substantiated objection explains the problem and, preferably, points to a path. Silence is agreement.

**When there is no consensus.** The maintainers decide by simple majority; with a single maintainer, that maintainer decides and records the reason in the ADR or the RFC. The decision can be reopened with new evidence — not with insistence.

**Tie-breaker.** Between two technically defensible options, the winner is the one that: (1) keeps the API closer to something standardizable; (2) is simpler for people who program; (3) has measured evidence; (4) is reversible.

## 4. Standardization

- Track S of the roadmap is part of the project, not someone's parallel activity.
- Whoever represents the project in standards groups speaks for what is written in the explainer and in accepted RFCs — new positions go back to the repository before being defended outside.
- Feedback from standards groups is recorded in public issues with the `standardization` label.
- The explainer and the specifications are written in English and licensed in a way compatible with contributing to W3C groups.

## 5. Intellectual property

- **License.** Code and documentation under Apache-2.0. Contributions come in under the same license (inbound = outbound).
- **Origin of contributions.** Every code commit declares its origin with `Signed-off-by` (Developer Certificate of Origin 1.1). There is no CLA.
- **Models.** The repository contains no weights. Each catalog entry declares the model's license; the default selector only admits permissive licenses.
- **Name and trademark.** "SOM WebCore" identifies this project. Names of third-party models, companies and products belong to their owners; the project is not affiliated with them.

## 6. Conduct and conflicts

- The [Code of Conduct](CODE_OF_CONDUCT.md) applies.
- Technical disagreement is settled with evidence, in the issue or in the PR. If it stalls, any participant can ask a maintainer for a decision, which the maintainer answers in writing.
- A conduct problem goes to the Code of Conduct contact, not to a public issue.
- A security vulnerability follows [SECURITY.md](SECURITY.md).

## 7. Transparency

- The roadmap, ADRs, RFCs, gate reports and research errata are public and versioned.
- The project does not collect telemetry from SDK users.
- Sponsorship or funding, if any, is declared in the README and buys no priority in the roadmap and no place in the catalog.
