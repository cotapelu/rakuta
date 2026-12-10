# DATABASE

**rakuta-pi-sdk is a CLI/SDK with no database server.** The persistent data layer
is a **filesystem session store**: append-only JSONL files under the agent
directory. This document describes that data layer — its layout, integrity rules,
and failure modes — because FULL.md §22.2 dimension 4 (Database & Data Integrity)
applies to it exactly as it would apply to a SQL backend.

## Layout

```
$PI_CODING_AGENT_DIR/            (default ~/.pi/agent)
└── sessions/
    └── <cwd-slug>/             e.g. --home-user-project--
        ├── 2026-12-10T00-44-41-874Z_<uuid>.jsonl   ← one file per session
        └── ...
```

- `<cwd-slug>` is derived from the project working directory (display convention;
  its collapsing rule is internal to the SDK — tooling discovers the directory
  instead of recomputing the slug, because a hard-coded pattern silently reports
  "no data" when the convention shifts).
- Session files follow the SDK's `<timestamp>_<id>.jsonl` naming and are
  **append-only JSONL**: the first line is the session header (`id`, `timestamp`,
  `cwd`), later lines are entries (messages, session-info renames, custom entries
  such as tags).

## Integrity rules (and how they are enforced)

| Rule | Mechanism | Test |
|---|---|---|
| A create is atomic (no half-written session on crash) | draft file `.pending-<uuid>.jsonl` written first, then `renameSync` to the final name; **directory created before the write** (`mkdirSync` recursive) | `src/tests/session-cli.test.ts` — creates into a directory that does not exist yet |
| No duplicate/lost sessions under concurrency | unique UUID per create; POSIX rename to a distinct final name | `scripts/stress-check.ts` — N concurrent creates, asserts files == ids == N (no lost update, no duplicate id) |
| Corrupt data degrades, never crashes | listing/tolerating malformed rows | `scripts/chaos-check.ts` — corrupted session file must not crash the lister |
| Agent-dir path collision fails cleanly | explicit error, no stack trace to stdout | `scripts/chaos-check.ts` |

## Schema changes

There is no migration system: the file format is owned by the Pi SDK
(`@earendil-works/pi-coding-agent`, `SessionManager`), and this package only
materialises files. Gate 11 (Data Migration Validation) is therefore **N/A —
reviewed 2026-11-27, revisit trigger: a persisted store introduced by this
package** (see `Makefile`).

## Backups

No backup is performed by the CLI — the agent directory is user state under the
user's own backup responsibility. No multi-user, no remote sync, no PII
intentional storage (sessions contain the user's own working context).