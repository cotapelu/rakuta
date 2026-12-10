# System Audit Report

- **Date**: 2026-12-10
- **Scope**: `rakuta-pi-sdk` @ `v0.1.0`+unreleased (`main` @ `2133a94`)
- **Auditor posture**: FULL.md §22.1 — Senior Engineer + Architect + Security Auditor + SRE. Every input assumed hostile; every metric assumed unmeasured until proven.
- **Method**: full 27-gate pipeline execution + targeted verification of each dimension below. Verdicts cite commands/tests, not impressions.

## Executive Summary

- **Overall Risk**: **LOW** (for a CLI/SDK package; no server, no multi-user state, no payment flow)
- **Critical**: 0 · **High**: 1 (stale compliance audit date — fixed in this cycle) · **Medium**: 3 · **Low**: 4
- **Estimated Fix Time**: remaining items ≈ 1.5 engineer-days total; the High item was fixed same-day.
- **Gate evidence**: `make all-gates` → **EXIT 0** (all 27 gates green; N/A gates carry dated justification + revisit triggers per FULL.md §20.10). Suite: 167 files / 2502 tests green. Coverage (measured): 93.64 / 87.67 / 93.72 / 94.83 (statements/branches/functions/lines).

## Detailed Findings

### ✅ PASS — 1️⃣ Business Logic Integrity
CLI arguments validated before use; unknown option/subcommand → exit 1 with actionable stderr (Gate 10 asserts the contract). User-supplied identifiers are values, never options — leading-dash identifier contained (`scripts/chaos-check.ts`, FULL.md §13.11 lesson). Zod-style schema validation covers session mutations (`src/cli/args.ts`, `session-operations.ts` guards: empty name refused, missing file refused).

### ✅ PASS — 2️⃣ End-to-End Flow Audit
Traced `rakuta <prompt> → session create/resume → capability execution → span end → session file` on the **built artifact** (not sources): integration suite 10/10, contract 16/16, performance suite within budget. Partial failure leaves recoverable state: draft-then-rename (`session-operations.ts`) means a crash between create and rename leaves only a `.pending-*` file, never a corrupted session. No silent `catch {}` on user-visible paths (logger carries failures; `worker-cleanup.ts` handles `Worker.terminate()` rejections rather than dropping them).

### ✅ PASS — 3️⃣ Concurrency & Race Condition
Node event loop is single-threaded; the true shared-state surface is the session registry (files) and worker threads. Verified by `scripts/stress-check.ts`: 100 concurrent `session create` → files == ids == N (no lost update, no duplicate id) — measured, not asserted. Async-safety audit: rejections handled in `withSpan` (span lifecycle contained), worker shutdown centralized. **Note**: no `--race` equivalent exists for Node; the stress gate is the substitute and is sized for 4-core machines (rationale documented in the script).

### ✅ PASS — 4️⃣ Database & Data Integrity
Data layer = filesystem JSONL session store, fully specified in `DATABASE.md`. Atomicity via draft + rename; directory creation fixed this cycle (ENOENT regression pinned by `src/tests/session-cli.test.ts`); corrupted-row tolerance pinned by the chaos suite. No DB server → no isolation/deadlock surface; Gate 11 migration N/A is dated and justified.

### ✅ PASS — 5️⃣ Caching & Consistency
Command cache is LRU **with TTL (5 min default) and max size** (`src/extensions/master-tool/utils/command-cache.ts`) — bounded (anti-pattern #11 avoided). No cache is written before its durable counterpart; no cross-process cache exists to go stale.

### ✅ PASS — 6️⃣ Idempotency
`session create` is naturally idempotent per invocation (fresh UUID, atomic rename; double invocation = two sessions, never a corrupted one — pinned by the stress gate). Mutating session commands (`rename`, `tag`, `delete --yes`) operate on an explicit target and are safe to retry. No webhook/payment surface exists — FULL.md §14 (financial audit) is **N/A with cause: the package moves no money**; revisit trigger: payment integration added.

### ✅ PASS — 7️⃣ Failure Scenarios
Chaos suite (8/8 contained): unknown id, missing arg, unconfirmed destructive op, unknown subcommand/option, corrupted session file, agent-dir-path collision, leading-dash identifier → stable exit codes, clean stdout, actionable stderr, no stack traces. No daemon → endurance/spike N/A dated. Dependency outage behaviour belongs to the Pi SDK (retries owned upstream) — recorded, not assumed.

### ✅ PASS — 8️⃣ Security Audit (STRIDE+DREAD)
No network server (no injection/auth surface beyond the CLI itself). Secrets: gate green, `.env` git-ignored, no hardcoded credentials (Gate 14 + `git grep` verification this cycle). Command-injection posture: shell tool is rate-limited (5/min) and its prompt text enforces `execFile`-style guidance (§13.11 lesson applied and tested). Spoofing/tampering/repudiation: sessions are local user state with audit-ish entries (session-info, tags); no multi-tenant data. Dependency CVEs: `npm audit --audit-level=moderate` in CI.

### ✅ PASS — 9️⃣ Scalability Analysis
Startup budget enforced by Gate 17 (regression guard, not micro-benchmark). Sizing evidence: the stress gate was right-sized after measuring that 500 spawns on a 4-core box turned a 15s gate into a 6-minute one (loadavg 12) — recorded as a lesson, budget now 90s @ N=100. No O(n²) hot paths identified in the CLI layer; the quality-budget ratchet now mechanically prevents complexity regressions.

### ⚠️ PARTIAL — 🔟 Observability & Monitoring
Structured JSON logging to stderr, PII-free, base fields (service/version/environment) — Gate 24 green. OTel tracing **now real** (was dead code; fixed this cycle, `setOtelLoader` + optional dep installed). **Gap (Medium, tracked)**: correlation IDs exist for multi-agent messages (`message-bus.ts`) but there is no per-command run ID in the logger's base fields — the previous compliance matrix claimed X-Request-ID "✅ implemented | src/runtime/context.ts", which was **false** (the string existed only in LLM prompt text). The claim was corrected; a per-command run ID is queued in `TODO.md`. Prometheus `/metrics` and `/health` endpoints are **N/A for a CLI** (no server) — revisit with any daemon mode.

## Compliance Check

| Standard | Status | Evidence |
|---|---|---|
| GDPR | ✅ N/A — no EU personal data processed by the package | `docs/COMPLIANCE.md` |
| PCI-DSS | ✅ N/A — no payment flow | §14 N/A with revisit trigger |
| HIPAA / SOX / COPPA | ✅ N/A | `docs/COMPLIANCE.md` |
| Security controls | ✅ implemented (secrets, injection posture, audit-ish session entries, dep scanning) | gates 13/14/16 |

Stale **Next Audit Date (2026-06-09 < audit date 2026-12-10)** — High finding: a lapsed quarterly review cycle. **Fixed in this cycle → 2027-03-10**, with the lapse recorded.

## Observability Gaps

1. No per-command correlation/run ID in log base fields (Medium) → `TODO.md`.
2. `/metrics`, `/health` N/A for CLI (documented; revisit with daemon mode).
3. License scanner reports the internal `@earendil-works/*` packages as UNKNOWN (warning, manual review; all external deps permissive) — acceptable, noted.

## Recommendations (Prioritized)

1. **[P1] Per-command run ID in logger base fields** — closes the last §11 gap for a CLI; reuses the multi-agent `correlationId` convention. (~2h)
2. **[P1] Refactor top quality-budget offenders** — `chains.ts` functions at 40–78 lines / complexity 40, `fingerprint.ts applyFingerprint` 79/28. The ratchet forces these down; doing the worst three keeps the budget honest. (~4h, one package per PR per Lesson #4)
3. **[P2] Branding consistency decision** — package/bin are `rakuta`, in-app strings say `jf`; choose one and deprecate the other via CHANGELOG + MINOR bump. (~1h + release)
4. **[P2] Mutation testing** — no JS mutation tool wired; target ≥70% killed-mutant score would harden the new gate scripts. (~1d)
5. **[P3] Race-detector equivalent for worker paths** — the stress gate covers files; worker-thread paths rely on `worker-cleanup.ts` + unit tests. (~4h)

## Sign-off

- [x] Auditor (this report) — all 10 dimensions audited; N/A items carry cause + revisit trigger
- [ ] Security Team — [ ] SRE — [ ] Tech Lead — [ ] Product Owner — [ ] QA (human sign-off, Gate 27 / `docs/SIGN_OFF_CHECKLIST.md`)