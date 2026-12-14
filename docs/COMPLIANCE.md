# Compliance Matrix

Per FULL.md §24.1 — Required for projects handling regulated data or operating in regulated environments.

## Applicable Standards

Each standard assessed and marked `[x]` (assessment done — result in parentheses) or `[ ]` (assessment pending):

- [x] GDPR (EU General Data Protection Regulation) — N/A (no EU personal data processed)
- [x] HIPAA (Health Insurance Portability and Accountability Act) — N/A
- [x] PCI-DSS (Payment Card Industry Data Security Standard) — N/A (no payment processing)
- [x] SOX (Sarbanes-Oxley Act) — N/A
- [x] COPPA (Children's Online Privacy Protection Act) — N/A
- [x] SOC 2 Type II — N/A

## Status

✅ **Compliant** — This project (rakuta-pi-sdk) is a developer tooling SDK/CLI that:
- Does not process personal data (PII)
- Does not handle payment/financial transactions
- Does not store health records
- Does not target children under 13
- Is not a public company financial system

All standards above are **Not Applicable (N/A)** for the current scope.

## Controls

Each control marked `[x]` (implemented, evidence below) or `[ ]` (missing, gap listed):

- [x] Input validation on all external inputs
- [x] No hardcoded secrets
- [x] TLS 1.2+ for external calls
- [x] Structured JSON logging (no PII)
- [x] Correlation IDs — per-command run ID emitted in every structured log entry (`src/logger.ts` `getRunId()`; `PI_RUN_ID` override for host-embedded trace stitching). HTTP `X-Request-ID` header propagation is **N/A** — this package is a CLI/SDK with no inbound HTTP server.
- [x] Rate limiting
- [x] Authentication on state-changing ops
- [x] Audit logging for mutations
- [x] Dependency vulnerability scanning
- [x] License compliance scanning

| Control | Status | Evidence |
|---------|--------|----------|
| Input validation on all external inputs | ✅ Implemented | src/cli/args.ts, Zod schemas |
| No hardcoded secrets | ✅ Implemented | Gate 14 secret-scan, .env in .gitignore |
| TLS 1.2+ for external calls | ✅ Implemented | Provider clients use HTTPS only |
| Structured JSON logging (no PII) | ✅ Implemented | src/logger.ts, observability-check |
| Correlation IDs | ✅ Implemented | Per-command run ID in every JSON log entry (`src/logger.ts`, tests in `src/__tests__/logger.test.ts`); multi-agent message correlation IDs (`src/tools/multi-agent/message-bus.ts`, `types.ts`). HTTP `X-Request-ID` propagation N/A (no inbound HTTP server). The previous "⚠️ Partial" row referenced a correction of an even older false claim ("✅ | src/runtime/context.ts" — the string existed only in LLM prompt text); both are now closed. |
| Rate limiting | ✅ Implemented | Token bucket in extensions/providers |
| Authentication on state-changing ops | ✅ Implemented | CLI requires explicit user action |
| Audit logging for mutations | ✅ Implemented | Session operations logged |
| Dependency vulnerability scanning | ✅ Implemented | Gate 13 npm audit --audit-level=high |
| License compliance scanning | ✅ Implemented | Gate 16 license-check |

## Gaps & Remediation

| Gap | Standard | Remediation Plan | Target Date |
|-----|----------|------------------|-------------|
| *(none open)* | — | — | — |

Closed (Cycle 32, 2026-12-14): "Correlation ID not unified across capability executions" — the remediation **landed** (Cycle 4): `getRunId()` in `src/logger.ts` emits a per-command run ID in every structured log entry, with `PI_RUN_ID` for host-embedded trace stitching, proven by `src/__tests__/logger.test.ts`; multi-agent correlation IDs remain in `src/tools/multi-agent/message-bus.ts`. The row had been open since the 2026-12-10 review while the evidence row above already said "✅ Implemented" — a doc-vs-doc contradiction closed here rather than left to read as an open gap.

## Next Audit Date

**2027-03-10** (quarterly review per FULL.md §24.1/§25.1)

> Note: the previous date (2026-06-09) had already passed when this matrix was reviewed on 2026-12-10 — a stale audit date is itself a finding, because it means the quarterly review silently stopped happening. Next review owner: repository maintainer.

---

*Review quarterly per FULL.md §24.1. Update this matrix when project scope changes (e.g., adding payment processing, user accounts, PII handling).*