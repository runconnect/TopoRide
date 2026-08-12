# `package-lock.json` policy

## Decision: Option A — commit `package-lock.json`

We version `package-lock.json` so that installations and CI controls are
**reproducible**: two `npm install` runs (different machines, or local vs. CI)
resolve the same dependency tree.

This means:

- `package-lock.json` is tracked in git.
- The previous ignore rule (`package-lock.json` in `.gitignore`) has been
  **removed** in this change.

## Generation

The lockfile committed here was (re)generated with a clean `npm install` on the
following toolchain, **without modifying `package.json`**:

| Item | Value |
|---|---|
| npm | `10.8.3` |
| Node | `v20.18.0` |
| `lockfileVersion` | `3` (npm 7+ format) |

## Maintenance rules

- Regenerate with `npm install` whenever `package.json` changes; commit the
  resulting `package-lock.json` together with the `package.json` change.
- **Never hand-edit** `package-lock.json`.
- CI / clean installs should use **`npm ci`**, which installs exactly from the
  lockfile and fails if it is out of sync with `package.json`.
- Do not re-add `package-lock.json` to `.gitignore`.

## Alternatives considered

- **Option B — exclude the lockfile (keep the prior no-lockfile convention).**
  Rejected: non-reproducible installs; risk of local/CI drift and inability to
  reproduce a past build exactly. The prior convention is what the removed
  `.gitignore` line encoded; this PR reverses that choice.
