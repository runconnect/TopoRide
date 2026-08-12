# `package-lock.json` policy — decision needed

## Context

- `npm install` generates `package-lock.json`.
- This repository currently commits **no lockfile** (`package-lock.json`,
  `yarn.lock`, `pnpm-lock.yaml` are all absent on `master`).
- A `package-lock.json` was generated locally during development of the GPX
  route feature (#1) and was intentionally **not** committed there.
- GitHub **Issues are disabled on this repo**, so this document is the tracking
  mechanism for the decision.

## Why it matters

A lockfile records the exact resolved dependency tree. With one, two `npm install`
runs (or two machines, or CI vs. local) produce the same `node_modules`. Without
one, npm resolves the latest version satisfying each `package.json` range at
install time, so the resolved tree can differ.

## Option A — Commit `package-lock.json`

- This is npm's default behavior.
- **Pros:** deterministic, reproducible installs; stable CI; easier to bisect
  dependency-induced regressions; the standard choice for application repos.
- **Cons:** larger diffs when dependencies change; requires the discipline of
  committing it alongside `package.json` updates.

## Option B — Exclude it, keep the current convention

- **Pros:** always resolves the latest compatible versions; no lockfile churn;
  matches the repository's existing state.
- **Cons:** non-reproducible installs; higher risk of environment/CI drift;
  harder to reproduce a past build exactly.

## Scope of this mini-PR

- Adds **this document only**.
- Does **not** add or remove `package-lock.json`.
- Does **not** modify dependencies, `package.json` scripts, or `.gitignore`.
- Does **not** enable GitHub Issues.
- Forces **no** decision.

## Decision (pending)

Pick **A** or **B**. Suggested follow-ups, to be done in a separate change once a
choice is made:

- **If A:** open a dedicated PR that commits a freshly regenerated
  `package-lock.json` (regenerate with `npm install` on a clean tree).
- **If B:** add `package-lock.json` to `.gitignore` so the exclusion is
  intentional and documented, rather than merely absent.
