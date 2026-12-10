# DEPLOYMENT

**rakuta-pi-sdk** ships as an npm package. There is no server deployment; the
"deployment" is a versioned npm publish, gated by the 27-gate pipeline plus the
5-approver sign-off (Gate 27, `docs/SIGN_OFF_CHECKLIST.md`).

## Package identity (as built — verified 2026-12-10)

| Fact | Value |
|---|---|
| Package name | `rakuta-pi-sdk` |
| Bin | `rakuta` → `dist/cli.mjs` |
| Published contents | `dist/**` (no `.map`), `package.json`, `README.md`, `LICENSE` |
| Version scheme | SemVer 2.0, Conventional Commits |
| License | Apache-2.0 |

> **Branding inconsistency (accepted debt, tracked in `TODO.md`)**: the package and
> bin are `rakuta`, but the CLI's own help text and README historically identified as
> `jf` / `jf-pi-sdk`. In-app strings were **not** silently rewritten (users may depend on
> them); the mismatch is documented here and tracked instead of hidden.

## Release procedure

```bash
# 1. full gate pipeline (local stand-in for CI)
make all-gates

# 2. version bump + changelog (SemVer 2.0)
#    MAJOR: breaking CLI contract · MINOR: new command/flag · PATCH: fixes

# 3. tag + publish
git tag -a vX.Y.Z -m "Release" && git push origin vX.Y.Z
npm publish

# 4. post-publish smoke test from the packed artifact (Gate 21-class check)
npm pack --dry-run --json --ignore-scripts   # content audit = Gate 26
npm install -g rakuta-pi-sdk && rakuta --version && rakuta session list
```

## Rollback

An npm package version is **immutable** once published — rollback is a forward fix:

```bash
# revert the offending commit and publish a new PATCH
git revert <commit>
npm version patch && npm publish
```

State on user machines is limited to the local agent dir (`~/.pi/agent/sessions/` by
default) — no remote state exists, so there is nothing to migrate or roll back server-side.

## Environment variables (no secrets are committed)

| Variable | Required | Purpose |
|---|---|---|
| `PI_CODING_AGENT_DIR` | no | Override the agent directory (default `~/.pi/agent`) |
| `NODE_ENV` | no | Standard Node environment flag |
| Provider credentials | at runtime | Passed through by the host process, never written to disk by the CLI |

`.env` files are git-ignored; secrets are supplied by the environment or the user's
secret manager (FULL.md §13.7).

## CI gate before release

`.github/workflows/ci.yml` (job `quality`) runs, in FULL.md §26.2 order:
lint → type-check → test+coverage (enforced ≥80%) → security scan (secrets + `npm audit`)
→ architecture check → quality-budget ratchet → compliance → config → build → upload
coverage artifacts. Branch protection requires this status check.