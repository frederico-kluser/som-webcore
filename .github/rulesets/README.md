# Rulesets — adaptation for a single maintainer

This directory is the **source of truth** for the rulesets applied by `oss-enforce.sh`
(the project's copy wins over the skill asset). The JSON files were adapted to the
repository's real state: **one maintainer** (`@frederico-kluser`).

## What was adapted

| Original skill rule | State in this repo | Why |
|---|---|---|
| `required_approving_review_count: 2` on `main` | **0** | GitHub does not allow self-approval; with 0 reviewers, a single-maintainer PR would stay blocked forever |
| `require_code_owner_review: true` | **false** | The only owner is the PR author; code owner review cannot be satisfied by themself |
| `required_approving_review_count: 1` on `release/**` | **0** | Same reason; release branches remain protected by PR, linear history and squash/merge |
| `commit_message_pattern` (commits ruleset) | **kept in the asset, but probably rejected on the Free plan** | The metadata rule is GitHub Enterprise; the portable mechanism is the `commit-msg` hook + the CI `build` check |
| Files > 3 MB | **not applied** | The figures and research PDFs are large; `.gitignore` keeps PDFs out of the repo and the figures are < 1 MB |

## What was **not** relaxed

- `main` requires a **PR**, a green `build`, **squash-only**, linear history, no delete and no force-push.
- `v*` tags are **immutable**.
- Branch names follow `<type>/<slug>`; GitHub rejects the rest.
- The `build` check runs `scripts/check-docs.py` and validates commit messages.

## When to tighten

When there is a second maintainer with write permission:

1. raise `required_approving_review_count` to **1** (or 2, if there is a team);
2. turn on `require_code_owner_review: true` **only** if CODEOWNERS has an owner
   different from the author;
3. reconcile with `oss-enforce.sh` from the `opensource-project` skill (the full command is in
   `AGENTS.md`; the script lives in the skill installation, not in this repository's `scripts/`). The project's
   copy is the truth.

> **Transparency:** this is a conscious adaptation, not a silent bypass. The
> goal is to keep the vault closed to direct commits without making the project
> impossible to maintain by one person.
