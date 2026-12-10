# API

**rakuta-pi-sdk is a CLI/SDK, not an HTTP service.** Its public contract is:

1. the **CLI command surface** (`rakuta ...`, contract-tested by Gate 10), and
2. the **programmatic entry points** exported by the package.

This document describes both. FULL.md §23.1's HTTP rules (URL versioning, response
envelopes, `Idempotency-Key`) are marked N/A where they genuinely do not apply, and
adapted where the CLI has an equivalent (version pinning, exit-code contract).

## 1. CLI surface

`rakuta --help` is the source of truth; Gate 10 asserts it documents every command.
Verified contract (2026-12-10):

| Invocation | Exit | Channel |
|---|---|---|
| `rakuta` (TTY) | 0 | interactive agent session |
| `rakuta --print "<prompt>"` | 0 | prompt result on **stdout**, diagnostics on stderr |
| `rakuta --mode json --print "<prompt>"` | 0 | JSON event lines **only** on stdout |
| `rakuta --help` / `--version` | 0 | usage / SemVer version |
| `rakuta session list \| info \| create \| switch \| rename \| tag \| delete` | 0 | session management (see below) |
| unknown option / subcommand / missing arg | **1** | actionable message on **stderr**, stdout stays clean |
| destructive op without confirmation | 1 | refusal pointing at the required `--yes` flag |

Session subcommands:

```
rakuta session list                    list stored sessions
rakuta session info <id>               show one session
rakuta session create                  create a session in this directory
rakuta session switch <id>             make a session the most recent
rakuta session rename <id> <name>      set display name
rakuta session tag <id> <tag>          attach a tag
rakuta session delete <id> --yes       delete (confirmation required)
```

**Channel contract** (enforced by Gate 10 and Gate 24): stdout carries command
output only; every diagnostic goes to stderr, structured and never leaking stack
traces or SQL/internal detail into user-facing errors (FULL.md §15).

**Option-injection safety** (FULL.md §13.11 lesson): identifiers supplied by the
user are values, never options — a leading-dash identifier must be treated as a
lookup key and fail cleanly, not execute as a flag. Pinned by
`scripts/chaos-check.ts` ("user-supplied identifier is a value, never an option").

**Versioning**: the CLI carries the package SemVer (`--version` ≡
`package.json`). Breaking CLI-contract changes require a MAJOR bump
(FULL.md §23.5). HTTP URL-versioning, pagination and response envelopes are N/A
(no HTTP surface); revisit when a server/API mode is added.

## 2. Programmatic entry points

| Export | Source | Purpose |
|---|---|---|
| `registerAllAddon(cwd)` | `src/index.ts` | returns `{ extensions, tools }` for the host |
| `main(cwd)` | `src/main.ts` | bootstrap the interactive agent |
| `createRuntime(options)` | `src/runtime/` | build the agent session runtime (resumes requested sessions) |
| `setOtelLoader(loader)` | `src/extensions/utils/tracing.ts` | inject an OpenTelemetry module (host integration / tests) |

Contracts are pinned by unit + integration tests (`src/tests/main-runtime.test.ts`,
`src/tests/tracing.test.ts`, `src/tests/factory-resilience.test.ts`). Examples and
full reference live in `README.md`.

## Compatibility policy

- Deprecations are announced in `CHANGELOG.md` with a migration note **before**
  removal; removal happens only at a MAJOR version (FULL.md §23.5).
- The CLI surface is the stable contract; internal module boundaries
  (`src/cli`, `src/runtime`, `src/extensions`, `src/tools`) are enforced by
  `architecture-check` but are **not** a public API.