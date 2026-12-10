# Goal Reference

Per FULL.md — Cross-reference to GOAL.md and project objectives.

---

## Project Goal (from GOAL.md)

> **Rakuta (rakuta-pi-sdk)** — Professional AI Coding Agent CLI/SDK
> 
> A TypeScript-based coding agent framework built on the Pi Coding Agent platform, providing:
> - Interactive CLI for AI-assisted development
> - SDK for building custom extensions and tools
> - Multi-agent orchestration capabilities
> - Team collaboration features
> - Capability system for dynamic tool loading
> - Master tool command registry

---

## Success Criteria (Measurable)

| Metric | Target | Current | Status |
|--------|--------|---------|--------|
| Test Coverage (all metrics) | ≥80% | 93.6%/87.7%/93.7%/94.8% | ✅ |
| Build Success | 100% | ✅ | ✅ |
| Lint Errors | 0 | 0 | ✅ |
| TypeScript Errors | 0 | 0 | ✅ |
| Security Vulnerabilities (HIGH+) | 0 | 0 | ✅ |
| License Violations | 0 | 0 | ✅ |
| Architecture Compliance | 100% | TBD | ⏳ |
| Observability Score | 7/7 | 4/7 | ⏳ |
| Resilience Patterns | 7/7 | 2/7 | ⏳ |
| Documentation Coverage | 100% | 6/6 required | ✅ |

---

## Quality Gates Status (27 Gates)

| Tier | Gate | Status | Notes |
|------|------|--------|-------|
| 1 | Source Hygiene | ✅ | 9 TODO markers (documented) |
| 1 | Dependency Freeze | ✅ | Lockfile clean |
| 1 | Clean Build | ✅ | Build passes |
| 1 | Artifact Verify | ✅ | dist/ valid |
| 1 | Static Analysis | ✅ | Lint + quality budget |
| 1 | Type Checking | ✅ | Strict mode passes |
| 1 | Unit Tests | ✅ | 2484 tests pass |
| 1 | Coverage Gate | ✅ | All ≥80% |
| 2 | Integration Tests | ⏭️ | Stub — needs test infra |
| 2 | Contract Tests | ⏭️ | Stub — needs test infra |
| 3 | Migration Validation | ➖ | N/A (no DB) |
| 3 | Seed Data | ➖ | N/A (no seed data) |
| 4 | Security Scan | ✅ | npm audit clean |
| 4 | Secrets Scan | ✅ | gitleaks clean |
| 4 | Compliance Check | ✅ | docs/COMPLIANCE.md |
| 4 | License Scan | ✅ | All permissive |
| 5 | Performance Sanity | ⏭️ | Stub — needs benchmark |
| 5 | Load Stress | ⏭️ | Stub — needs test infra |
| 5 | Endurance | ➖ | N/A (short-lived CLI) |
| 5 | Spike Test | ➖ | N/A (short-lived CLI) |
| 6 | Chaos Test | ⏭️ | Stub — needs impl |
| 6 | Circuit Breaker | ➖ | N/A (no outbound) |
| 6 | Retry/Backoff | ➖ | N/A (no outbound) |
| 7 | Observability | ✅ | Logger OK, no console.* |
| 7 | Config Validation | ✅ | Manifest, gates valid |
| 8 | Packaging | ✅ | npm pack valid |
| 8 | Sign-off | ✅ | Checklist validated |

**Legend**: ✅ Passing | ⏭️ Documented Stub | ➖ N/A (dated)

---

## Architecture Compliance Targets (FULL.md §3.10)

| Metric | Current | Target (3mo) | Target (6mo) | Target (12mo) |
|--------|---------|--------------|--------------|---------------|
| Module Layer Compliance | TBD | 50% | 80% | 100% |
| Cross-Module Import Violations | TBD | 0 | 0 | 0 |
| Domain → Infra Violations | TBD | 0 | 0 | 0 |
| API Bypass Application | TBD | 0 | 0 | 0 |

---

## Evolution Artifacts (FULL.md §27.9)

| File | Purpose | Update Frequency |
|------|---------|------------------|
| docs/AGENT_METRICS.md | Iterations/task, failure rate, rollback count, regressions, MTTR | Every cycle |
| docs/AGENT_PROFILE.md | Weaknesses, fragile modules, error-prone stacks, high-cost changes, recurring debt | Every cycle |
| docs/EVOLUTION.md | 3-6 month roadmap, planned refactors, debt, infrastructure evolution | Every cycle |
| TODO.md | Prioritized actionable items | Continuous |

---

## Non-Functional Requirements (from FULL.md)

### Performance (FULL.md §9)
- p50 latency < 100ms (CLI startup)
- p99 latency < 200ms (CLI commands)
- Memory linear, released after operation
- No O(n²), N+1, blocking I/O in async

### Security (FULL.md §12)
- STRIDE+DREAD threat model on security-critical changes
- Input validation 100% external inputs
- JWT RS256, short expiry
- Rate limiting (token bucket non-blocking)
- No hardcoded secrets (Gate 14)
- Dependency scanning (Gate 13)

### Observability (FULL.md §10)
- Structured JSON logs (stderr)
- Correlation IDs (X-Request-ID)
- Prometheus metrics (http_requests_total, http_request_duration_seconds, errors_total)
- Health endpoints (/health/live, /health/ready)
- OpenTelemetry tracing (recommended)

### Resilience (FULL.md §11)
Minimum 5/7 for production, 7/7 for critical:
1. Retry (exp backoff + jitter, max 3-5)
2. Timeout (all I/O, 10s default)
3. Circuit Breaker (threshold 5, timeout 60s)
4. Bulkhead (isolate pools)
5. Fallback (cache/default/degraded)
6. Health Checks (live/ready with real deps)
7. Graceful Shutdown (SIGTERM drain + hooks)

---

## Risk Profile (FULL.md §2.2)

| Axis | Classification | Evidence |
|------|---------------|----------|
| Size | Medium (10-100k LOC) | ~15k LOC TypeScript |
| Risk | Low | Internal developer tool, no PII, no payments |
| Deployment | Local/Cloud | CLI runs locally, providers call cloud APIs |
| Team | Small team | 2-10 developers |

**Profile Override**: None — auto-detected profile applies

---

## References

- [FULL.md](../FULL.md) — Universal App Engine Full Standard
- [AGENTS.md](../AGENTS.md) — Self-Optimizing Prompt Engine v2.0
- [GOAL.md](../GOAL.md) — Project Goal Definition
- [UNIVERSAL-APP-ENGINE.md](../UNIVERSAL-APP-ENGINE.md) — Architecture Reference
- [SWARM.md](../SWARM.md) — Multi-Agent Swarm Model
- [AUTO-CONTINUE.md](../AUTO-CONTINUE.md) — Autonomous Continuation Protocol
- [Makefile](../Makefile) — 27-Gate Pipeline
- [vite.config.ts](../vite.config.ts) — Build/Test/Lint Config
- [docs/COMPLIANCE.md](./COMPLIANCE.md) — Compliance Matrix
- [docs/EDGE_CASES.md](./EDGE_CASES.md) — Edge Cases Catalogue
- [docs/SIGN_OFF_CHECKLIST.md](./SIGN_OFF_CHECKLIST.md) — Release Sign-Off
- [docs/SYSTEM_AUDIT_TEMPLATE.md](./SYSTEM_AUDIT_TEMPLATE.md) — Audit Template
- [docs/TESTING_PIPELINE.md](./TESTING_PIPELINE.md) — Testing Pipeline