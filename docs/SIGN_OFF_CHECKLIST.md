# Sign-Off Checklist

Per FULL.md Phụ lục B — Required for production releases.
Gate 27 validates this file exists with all required approver sections.

## Release Identification

| Field | Value |
|-------|-------|
| Package | rakuta-pi-sdk |
| Version | 0.1.0 |
| Release Branch | main |
| Commit | [filled at release] |
| Cycle | [filled at release] |
| Date | [filled at release] |
| Risk Level | Low |
| Rollback Plan | `git revert <commit> && npm unpublish rakuta-pi-sdk@<version> --force` |

---

## Automated Gate Evidence

| Gate | Command | Result | Evidence |
|------|---------|--------|----------|
| 1 Source Hygiene | `make source-hygiene` | ⏭️ | 9 TODO markers (documented debt) |
| 2 Dependency Freeze | `make dependency-check` | ✅ | Lockfile unchanged |
| 3 Clean Build | `make clean-build` | ✅ | Build succeeded |
| 4 Artifact Verification | `make artifact-verify` | ✅ | dist/ verified |
| 5 Static Analysis | `make static-analysis` | ✅ | Lint + quality budget passed |
| 6 Type Checking | `make typecheck` | ✅ | TypeScript strict passed |
| 7 Unit Tests | `make unit-tests` | ✅ | 2484 tests passed |
| 8 Coverage Gate | `make coverage-gate` | ✅ | All metrics ≥80% |
| 9 Integration Tests | `make integration-tests` | ⏭️ | CLI smoke tests (stub) |
| 10 Contract Tests | `make contract-tests` | ⏭️ | CLI contract tests (stub) |
| 11 Migration Validation | `make migration-validation` | ➖ | N/A (reviewed 2026-11-27) |
| 12 Seed Data | `make seed-data` | ➖ | N/A (reviewed 2026-11-27) |
| 13 Security Scan | `make security-scan` | ✅ | No HIGH+ vulns |
| 14 Secrets Scan | `make secrets-scan` | ✅ | No secrets found |
| 15 Compliance Check | `make compliance-check` | ✅ | docs/COMPLIANCE.md valid |
| 16 License Scan | `make license-scan` | ✅ | All deps permissive |
| 17 Performance Sanity | `make performance-sanity` | ⏭️ | CLI startup budget (stub) |
| 18 Load Stress | `make load-stress` | ⏭️ | Concurrent ops test (stub) |
| 19 Endurance | `make endurance` | ➖ | N/A (short-lived CLI) |
| 20 Spike Test | `make spike-test` | ➖ | N/A (short-lived CLI) |
| 21 Chaos Test | `make chaos-test` | ⏭️ | Fault injection (stub) |
| 22 Circuit Breaker | `make circuit-breaker` | ➖ | N/A (no outbound calls) |
| 23 Retry & Backoff | `make retry-backoff` | ➖ | N/A (no outbound calls) |
| 24 Observability | `make observability` | ✅ | Logger uses stderr, no console.* |
| 25 Config Validation | `make config-validation` | ✅ | Manifest, tsconfig, gates valid |
| 26 Packaging | `make packaging` | ✅ | npm pack dry-run OK |
| 27 Sign-off | `make sign-off` | ✅ | This checklist validated |

**Legend**: ✅ Active & Passing | ⏭️ Documented Stub | ➖ N/A (dated justification)

---

## Stakeholder Approvals (5 Required)

### 1. Tech Lead
- [ ] Architecture & module boundaries reviewed
- [ ] Public API/CLI contract unchanged or documented
- [ ] No breaking change without major version bump
- [ ] Code follows standard (functions ≤20 lines, complexity ≤10)
- [ ] Rollback plan accepted

**Name**: _______________ **Date**: _______________ **Decision**: ☐ Approve ☐ Reject

---

### 2. Security Team
- [ ] Audit clean (no critical/high findings)
- [ ] Secret scan green
- [ ] No external input missing validation
- [ ] Published package contains no dev/sensitive files
- [ ] Threat-model deltas reviewed

**Name**: _______________ **Date**: _______________ **Decision**: ☐ Approve ☐ Reject

---

### 3. SRE / Operations
- [ ] Startup/shutdown verified (read-only command exits 0 in budget)
- [ ] Error messages actionable (no stack traces in user output)
- [ ] Resource release verified (no leaked handles/child processes)
- [ ] Rollback time estimate accepted

**Name**: _______________ **Date**: _______________ **Decision**: ☐ Approve ☐ Reject

---

### 4. Product Owner
- [ ] README/CLI docs match shipped behaviour
- [ ] User-visible changes in CHANGELOG.md
- [ ] Breaking changes communicated
- [ ] Acceptance criteria of cycle met

**Name**: _______________ **Date**: _______________ **Decision**: ☐ Approve ☐ Reject

---

### 5. QA
- [ ] Suite green, coverage ≥80% all metrics
- [ ] Edge cases in EDGE_CASES.md covered by automated tests
- [ ] Smoke test executed against packed tarball
- [ ] Known issues and accepted risks recorded

**Name**: _______________ **Date**: _______________ **Decision**: ☐ Approve ☐ Reject

---

## Release Checklist

- [ ] Version bumped (SemVer 2.0) in package.json
- [ ] CHANGELOG.md updated with [Unreleased] → [X.Y.Z] - YYYY-MM-DD
- [ ] Pack content audited (Gate 26 passed)
- [ ] Published artifact smoke-tested after extraction
- [ ] Git tag `v<version>` created and pushed
- [ ] Release notes published
- [ ] Operational artifacts updated for this cycle:
  - [ ] docs/AGENT_METRICS.md
  - [ ] docs/AGENT_PROFILE.md
  - [ ] docs/EVOLUTION.md

---

## Accepted Risks / Open Items

| Item | Severity | Owner | Due Date | Notes |
|------|----------|-------|----------|-------|
| Integration test suite not fully implemented | Medium | Team | 2026-03-09 | Gate 9, 10 are stubs |
| Performance benchmarks not automated | Low | Team | 2026-06-09 | Gate 17, 18 are stubs |
| Chaos testing not implemented | Low | Team | 2026-06-09 | Gate 21 is stub |

---

## Sign-Off Summary

- [ ] All five approvers signed
- [ ] No unresolved critical or high audit finding
- [ ] Release approved

**Final Release Decision**: ☐ APPROVED ☐ REJECTED

**Release Manager**: _______________ **Date**: _______________