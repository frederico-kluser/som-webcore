# How to contribute to SOM WebCore

Thank you for your interest. This guide explains **what** you can do today, **how** a change enters the project and **which bar** it must clear.

> **Language:** the whole project is written in English — documentation, specifications, standards material, code comments, issue and pull request templates, and commit messages. Issues and pull requests in English are always welcome.

By participating, you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

**Read first:** [ROADMAP.md](ROADMAP.md) (what is planned and in what order) · [docs/METHODOLOGY.md](docs/METHODOLOGY.md) (how we work) · [docs/STRUCTURE.md](docs/STRUCTURE.md) (where each thing lives) · [GOVERNANCE.md](GOVERNANCE.md) (who decides).

---

## 1. Ways to contribute

The project is in the audited planning phase: **there is still no runtime code**. That does not prevent valuable contributions — several of the most useful ones do not require writing code.

| Way | What it is | Where to start |
|---|---|---|
| **Check the research** | Find an inconsistent number, a citation that does not open, a claim without a primary source | Open a "Research erratum" issue with the section, the primary source and the date of the consultation. See [research/ERRATA.md](research/ERRATA.md) |
| **Measure on your device** | Run the benchmark harness and send the report | From activity `P-11`. One JSON file per device in `bench/results/` |
| **Test models** | Check whether a decision checkpoint is compatible; check license, architecture and parity | Issue "Model compatibility report" |
| **Code** | Take on a roadmap activity | [Section 2](#atividades) |
| **Documentation and translation** | Fix, clarify, translate into English | Direct PR for small fixes |
| **Standardization** | Comment on the explainer, point out prior art, tell a real use case | Issues with the `standardization` label |
| **Security** | Report a vulnerability | **Never** in a public issue — follow [SECURITY.md](SECURITY.md) |

---

<a id="atividades"></a>
## 2. How to take on a roadmap activity

The roadmap is a graph of activities with dependencies. The process:

1. **Choose** an activity in [ROADMAP.md](ROADMAP.md) whose status is `to do` and whose dependencies are **all** `done`. The execution waves listed in each milestone show what can run in parallel.
2. **Find the issue** with the ID in the title (`[P-05] …`). If it does not exist, open one using the "Roadmap task" template.
3. **Say so** by commenting on the issue. An activity has one owner at a time; at most two activities in progress per person.
4. **Check that it is ready to start**: is the acceptance criteria verifiable as written? If it is not, the first PR is the roadmap fix.
5. **Work in small PRs.** An `L` activity is usually several PRs; each one leaves `main` working.
6. **Conclude** in the PR that demonstrates the acceptance criteria: change the activity's status in the table and run `python3 scripts/roadmap.py render`.

With no news for 14 days, the activity becomes available again — no hard feelings; just say so when you resume.

Activities marked `S` in the first waves of each milestone are good entry points.

---

## 3. Environment

### Today — documentation phase

Only Git and Python 3.10 or higher are needed, with no extra packages:

```bash
git clone https://github.com/<your-username>/som-webcore.git
cd som-webcore
git remote add upstream https://github.com/frederico-kluser/som-webcore.git

python3 scripts/check-docs.py      # documentation contract: links, anchors, tables, roadmap DAG
python3 scripts/roadmap.py check   # only the DAG
python3 scripts/roadmap.py waves   # what can run in parallel
```

These two commands are exactly what CI runs. If they pass on your machine, they pass there.

### From activity `P-03` — code phase

The code workspace is born in activity `P-03`. The Rust and Node versions will be pinned in the repository itself (`rust-toolchain.toml`, `.nvmrc`), and this guide will gain the actual build and test commands in the same PR that creates them. Until then, there is nothing to compile.

---

## 4. How a change enters

1. **Fork and branch.** External contributors work in a fork; maintainers, in an ephemeral branch of the main repository.
2. **Branch name:** `<type>/<slug>`, with a type from a closed list and a short kebab-case slug.

   | Type | What for | Example |
   |---|---|---|
   | `feat` | new feature | `feat/gemm-kernel` |
   | `fix` | fix | `fix/rope-theta-local` |
   | `docs` | documentation | `docs/errata-ettin` |
   | `perf` | performance | `perf/fused-geglu` |
   | `test` | tests | `test/tokenizer-parity` |
   | `refactor` · `style` · `build` · `ci` · `revert` · `hotfix` | as the name says | `ci/wasm-build` |

   In the main repository, GitHub rejects names outside that pattern. Dates and people's names do not go in the slug.
3. **Conventional Commits.** `type(scope): description`, in the imperative, with at most 72 characters.

   ```text
   feat(core): add gemm kernel with parity test
   fix(docs): fix the theta of the local Ettin RoPE
   docs(roadmap): mark P-04 as done
   feat(format)!: change manifest layout

   BREAKING CHANGE: .sombin v0 files are no longer read.
   ```

   Accepted types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`. CI validates the messages in the mandatory `build` job.
4. **Keep the branch up to date by merge** — `git fetch upstream && git merge upstream/main`. **Never rebase, never force-push** on a branch with an open PR: the review history is lost, and the final merge is a squash anyway.
5. **Open the PR against `main`.** The **PR title is the final commit message** (squash), so it follows the same convention. Fill in the template: what, why, how, and the roadmap activity.
6. **Green checks and review.** Conversations resolved, CI green.
7. **Squash merge** done by a maintainer; the branch is deleted.

Direct commits to `main` are rejected by GitHub — it applies to everyone, maintainers included.

---

## 5. The bar, by type of change

| If the PR… | Then it needs… |
|---|---|
| touches a numeric path (kernel, CPU reference, quantization, tokenizer) | green parity suite; a new test covering the change |
| claims a performance gain | before and after report, generated by the harness, on the same machine; no regression above 5% in another path |
| changes the public API, the decision contract, the `.sombin` format or the catalog schema | [RFC](docs/METHODOLOGY.md#decisoes) accepted beforehand |
| makes an architecture choice | [ADR](docs/METHODOLOGY.md#decisoes) in the same PR |
| adds a number to the documentation | [evidence label](docs/METHODOLOGY.md#rotulos) and a primary source with a date |
| fixes the research | entry in `research/ERRATA.md`, marking in the report and README fix in the same PR |
| adds a model to the catalog | SPDX license, provenance review, hashes and a dated source for the quality metric |
| adds a runtime dependency | justification: size, license, alternative considered |
| fixes a bug | regression test that fails without the fix |
| concludes a roadmap activity | status updated in the table and `python3 scripts/roadmap.py render` |

Two principles resolve most doubts: **parity before speed** and **no optimization without measurement**. A PR that makes the code more complex without a gain report will be rejected, however good it looks.

---

## 6. Review

- There is one maintainer; a response to a PR usually takes a few days. Small, focused PRs move faster.
- The review looks at, in this order: correctness, evidence, simplicity, adherence to the structure, documentation.
- Disagreeing is normal. Bring data — a test, a measurement, a primary source.
- A review may ask that the change become an RFC or an ADR. It is not bureaucracy: it is the record that lets someone else understand the decision a year from now.

---

## 7. Origin and license of contributions

- Everything that enters the repository is licensed under **Apache-2.0**, the same license as the project.
- From the code phase on (activity `P-03`), each commit declares its origin with `Signed-off-by` — the [Developer Certificate of Origin 1.1](https://developercertificate.org/). Just use `git commit -s`. There is no CLA.
- Do not copy code from projects with an incompatible license. When **studying** kernels from other projects (section 13.F of the README lists where to look), bring the algorithm and the bit layout, with a parity test — not the file.
- Model weights do not enter the repository.

---

## 8. AI-assisted contributions

They are accepted, with the same bar as any other:

- whoever opens the PR answers for it — understands the change, ran the tests, checked the claims;
- every citation was opened; every number has a label and a source;
- AI-generated research enters as a hypothesis until it is verified by the [methodology procedure](docs/METHODOLOGY.md#pesquisa). The audit that gave rise to this repository's errata is the reason for the rule.

Code agents that operate in the repository follow `AGENTS.md`.

---

## 9. Reporting problems

- **Bug:** "Bug report" template, with a minimal reproduction, browser and version, system and GPU adapter data.
- **Error in the research or documentation:** "Research erratum" template.
- **Idea:** "Feature request" template — or a discussion, if it is still raw.
- **Vulnerability:** only through the private channel described in [SECURITY.md](SECURITY.md).

---

## 10. Recognition

- The changelog and the release notes credit each change to whoever made it.
- Benchmark reports and accepted errata count as contributions.
- Consistent contribution in an area leads to an invitation to be a reviewer — the path is in [GOVERNANCE.md](GOVERNANCE.md).
