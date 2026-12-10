# Testing Pipeline

Per FULL.md §16, §17, §19, §20 — Complete testing strategy and 27-gate pipeline.

---

## Test Philosophy (FULL.md §16.1)

- **Mock external dependencies** (DB, network, FS, queue) for unit tests
- **Test pure logic only** for unit tests
- **Tests <100ms** (CI fast)
- **Deterministic — NO flaky tests**
- Every test includes: valid, null/undefined, boundaries, malformed
- Verify: return values **AND** side effects (dependency calls + error handling)
- **Coverage: CI branch ≥80%**
- **Error paths: ALL must be covered**
- Each public API ≥1 test
- Structure: `describe` → `it` (AAA: Arrange-Act-Assert)

---

## Test Pyramid (FULL.md §16.2)

```
E2E (Playwright/Cypress)          ← FEW, critical paths (<10% suite)
Integration (framework + Test DB)  ← Module interactions, service contracts
Unit (Vitest)                      ← MANY, fast, isolated
Static Analysis (ESLint, TypeScript) ← FOUNDATION
```

- **E2E <10%** of total suite
- Unit = business logic
- Integration = service contracts
- E2E = user journeys

---

## Mandatory Test Cases Per Issue (FULL.md §16.3)

For every issue/bug/feature:
- [ ] Load test
- [ ] Concurrency test
- [ ] Retry test
- [ ] Chaos test
- [ ] Edge case input
- [ ] Malicious input
- [ ] Boundary value
- [ ] Stress test
- [ ] Memory leak simulation
- [ ] Integration test (full E2E)

---

## Database for Tests (FULL.md §16.4)

- **SQLite in-memory** OR local instance for unit tests
- **PostgreSQL test via docker-compose** (separate port) for integration tests
- **Redis test via docker-compose** (separate port) for integration tests
- Schema created **FRESH each test run**
- Seed test data **within each test**
- Integration tests run **REAL DB (no mock)** — ensures E2E behavior matches production
- PHP: `DatabaseIntegrationTestCase` — transaction rollback per test
- Go: `INTEGRATION_TEST_DATABASE_URL` env; unskip when URL present
- Unit suite only contains unit tests (skip non-unit before kernel boot)

---

## Integration Testing Status (FULL.md §16.5)

**Current State**: Integration tests require test infrastructure (DB, Redis, external APIs)
- Docker-compose test services defined in `docker-compose.test.yml` (to be created)
- WireMock/MockServer for external API mocking
- Tests currently skipped when env vars not present

**Target**: Full integration suite running in CI with real dependencies

---

## Test Data & Fixtures (FULL.md §16.7)

- Fixture names: collision-free (random suffix, per-suite prefix, mkdtemp)
- Tests **NEVER** change process working directory
- Pass explicit `cwd` to code under test
- Use absolute fixture paths
- Temp files from crashed tests → added to `.gitignore`

---

## Coverage Refactoring Triggers (FULL.md §16.8)

| Trigger | Action |
|---------|--------|
| Branch coverage <70% | REFACTOR (complex conditional logic) |
| 0% coverage | DEAD CODE or UNTESTED — investigate |
| Error handling <80% | HIGH PRIORITY — add tests |
| Conditionals not fully covered | Missing branches or dead code |

**Priorities**:
1. Dead code first
2. Untested error paths
3. Complex functions
4. Public API <80%

**Coverage <80%** → Output COVERAGE IMPROVEMENT PLAN with root causes and refactor strategy
**Penalty −10** if no plan

---

## Test Generation — Strict Mode (FULL.md §17)

### Pre-Analysis (MANDATORY before writing tests)

For EACH file, extract and output:
1. **EXPORT MAP**: Every export — function, class, public method, type affecting runtime
2. **BEHAVIOR CONTRACT**: Per export — inputs, outputs, side effects, external calls, possible errors
3. **BRANCH MAP**: Every if/else, switch, early return, throw, catch, async rejection

**Incomplete pre-analysis → NO test writing**

### Unit Tests (Layer A)
- 1 test file per module file
- Test every exported function, class, public method
- Every branch in Branch Map → ≥1 test
- Test: normal, edge, boundary, invalid, null, type mismatch, unexpected, errors, throws, async failures, races
- **ALL dependencies mocked**
- Assert: return value + side effects + dependency calls + error handling

### Module Integration Tests (Layer B)
- Test module as **real system**
- **NO mocks of internal files** — run real implementations
- ONLY true external systems (DB, HTTP, FS, queues) stubbed
- Verify: data flow between files, all E2E workflows, all failure paths E2E, real usage patterns
- Include: success, partial failures, invalid user behavior, corrupted input, missing data, concurrency, retries, idempotency, rollback/compensation

### Completeness Rules
- Assume ANY input can be wrong
- Assume ANY dependency can fail
- Assume ANY async call can timeout
- Assume ANY data can be malformed
- Untestable branch/behavior → document `[NOT TESTABLE: exact reason]`
- **NEVER silently skip**

---

## Frontend Component Testing (FULL.md §18)

- Test **pure logic only** (mock external deps)
- Tests <100ms, deterministic
- **Exported getters for internal state** (getIsOpen, getSelectedIndex...)
- `data-testid` on **EVERY DOM element**
- Graceful handling of missing browser APIs in jsdom (canvas, MediaRecorder, RTCPeerConnection, AudioContext, getUserMedia...)
- Renderer = UI code with contract — test must assert rendered text BEFORE refactor (characterization tests first)

---

## Mutation Testing (FULL.md §19.1)

- **Tools**: mutmut (Python), Infection (PHP), equivalent for TypeScript (stryker-mutator)
- **Target**: Mutation score ≥70% all backends
- Fix surviving mutations (add missing assertions)
- Run local, analyze mutants before trusting tests

---

## Coverage Measurement (FULL.md §19.2)

- **MUST include frontend sources (.tsx/.svelte) and exclude test files**
- Script enforces threshold: reads coverage file (lcov/xml), fails if below minimum
- Standardized coverage scripts across backends
- Tools: Vitest coverage (v8 provider) + coverage-gate script
- **Coverage must be MEASURED, not estimated**

---

## Production Testing Pipeline — 27 Gates (FULL.md §20)

### Tier 1: Source & Build (Gates 1-8)
1. **Source Hygiene** — No `debugger`, no `console.*` in prod, TODO count warning
2. **Dependency Freeze** — Lockfile exists + clean git status
3. **Clean Build** — Production build succeeds
4. **Artifact Verification** — dist/ exists, no .ts sources shipped
5. **Static Analysis** — ESLint 0 errors + quality budget (functions≤20, complexity≤10 ratchet)
6. **Type Checking** — TypeScript strict mode passes
7. **Unit Tests** — All pass
8. **Coverage Gate** — Statements/Branches/Functions/Lines all ≥80% (measured)

### Tier 2: Integration & Contract (Gates 9-10)
9. **Integration Tests** — Built artifact/subprocess, assert exit code + output
10. **Contract Tests** — CLI/API contract: help, version, unknown option rejection, stdout/stderr separation

### Tier 3: Data & Migration (Gates 11-12)
11. **Data Migration Validation** — N/A (no DB) — documented with revisit date
12. **Seed Data Integrity** — N/A (no seed data) — documented with revisit date

### Tier 4: Security & Compliance (Gates 13-16)
13. **Security Scan** — `npm audit --audit-level=high` → 0 vulns
14. **Secrets Scan** — gitleaks/custom patterns → no cloud keys, private keys, JWTs, credentials
15. **Compliance Check** — Validator requires matrix with standards + checked controls + next audit date
16. **License Scan** — All direct deps licenses read; fail on copyleft/source-available/missing/unrecognized

### Tier 5: Performance (Gates 17-20)
17. **Performance Sanity** — Startup budget for non-interactive invocation
18. **Load/Stress Test** — 500 concurrent ops on shared registry; fail on lost update/duplicate/budget overrun
19. **Endurance Test** — N/A (short-lived CLI) — documented with revisit trigger
20. **Spike Test** — N/A (bounded path covered) — documented with revisit trigger

### Tier 6: Failure & Resilience (Gates 21-23)
21. **Failure Mode / Chaos** — Inject faults into built artifact (unknown id, missing arg, unconfirmed destructive, unknown option, corrupted file) → assert stable exit codes, clean stdout, no stack traces in stderr
22. **Circuit Breaker** — N/A (no outbound calls) — documented with revisit trigger
23. **Retry & Backoff** — N/A (no outbound calls) — documented with revisit trigger

### Tier 7: Observability & Config (Gates 24-25)
24. **Observability Validation** — Requires stderr channel in logger; fails on direct console.log/debug in prod sources
25. **Config Validation** — Manifest, semver, publish allowlist, bin targets, required scripts, strict mode, coverage thresholds ≥80%, gate entrypoints exist

### Tier 8: Release (Gates 26-27)
26. **Packaging** — `npm pack --dry-run` + content audit (reject forbidden paths + file ceiling)
27. **Sign-off** — Checklist exists with 5 approver sections (Tech Lead, Security, SRE, Product Owner, QA)

---

## Known Limitations (FULL.md §20.10)

1. **Build side effect** — Build may regenerate generated files; run `git diff` after build and restore if churn not part of change
2. **Stub gates** — Gates that only print reminder must be documented as stubs; every stub has dated justification + revisit trigger
3. **Scanner scope** — Explicitly list what scanners skip

---

## Running the Pipeline

```bash
# Quick local gates (Tier 1 only)
make quick

# Full quality gates (Tier 1 + Security + Compliance)
make quality

# All 27 gates (includes stubs)
make all-gates

# Individual gates
make source-hygiene
make static-analysis
make unit-tests
make coverage-gate
make security-scan
make secrets-scan
# ... etc
```

---

## CI Integration

GitHub Actions workflow (`.github/workflows/quality.yml`) runs:
1. `make quality-gates` (Tier 1)
2. `make security-scan secrets-scan compliance-check license-scan` (Tier 4)
3. On main branch: additional integration/performance gates

**Branch Protection**: Requires "Quality Gate" status check + ≥1 review + all CI checks pass.