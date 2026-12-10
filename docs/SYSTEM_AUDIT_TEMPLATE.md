# System Audit Template

Per FULL.md §21 — Mandatory 10-dimension audit before production release.
Use this template for every audit cycle.

---

## Audit Metadata

| Field | Value |
|-------|-------|
| Audit Date | [YYYY-MM-DD] |
| Auditor | [Name/Role] |
| Scope | [Full system / Specific module] |
| Commit Hash | [git rev-parse HEAD] |
| Version | [package.json version] |

---

## Executive Summary

- **Overall Risk**: [LOW / MEDIUM / HIGH / CRITICAL]
- **Critical Issues**: [count]
- **High Issues**: [count]
- **Medium Issues**: [count]
- **Low Issues**: [count]
- **Estimated Fix Time**: [X days]

---

## Detailed Findings

### 1️⃣ Business Logic Integrity
- Bypass validation possible? [Y/N]
- Client input manipulation? [Y/N]
- Edge case logic errors? [Y/N]
- Dangerous assumptions? [Y/N]
- Implicit dependencies unchecked? [Y/N]

**Findings**:
| Severity | Location | Exploit | Impact | Root Cause | Fix | Test Case | Priority |
|----------|----------|---------|--------|------------|-----|-----------|----------|
|          |          |         |        |            |     |           |          |

---

### 2️⃣ End-to-End Flow Audit
- Flow trace: Client → API → Service → DB → Cache → Queue → Worker → External → Response
- Flow breaks mid-way? [Y/N]
- No rollback on failure? [Y/N]
- Partial success possible? [Y/N]
- Silent failures? [Y/N]
- Resource leaks? [Y/N]

**Findings**:
| Severity | Location | Exploit | Impact | Root Cause | Fix | Test Case | Priority |
|----------|----------|---------|--------|------------|-----|-----------|----------|
|          |          |         |        |            |     |           |          |

---

### 3️⃣ Concurrency & Race Condition
- Simulated: 2 req same time, 100 parallel, multi-tab, retry, bg jobs, webhook spam
- Lost update? [Y/N]
- Double execution? [Y/N]
- Dirty write? [Y/N]
- Non-atomic ops? [Y/N]
- Missing locks? [Y/N]

**Shared State Inventory**:
| Variable | Location | Sync Strategy | Lock Order |
|----------|----------|---------------|------------|
|          |          |               |            |

**Findings**:
| Severity | Location | Exploit | Impact | Root Cause | Fix | Test Case | Priority |
|----------|----------|---------|--------|------------|-----|-----------|----------|
|          |          |         |        |            |     |           |          |

---

### 4️⃣ Database & Data Integrity
- Transactions used correctly? [Y/N]
- Isolation level appropriate? [Y/N]
- Deadlock risk? [Y/N]
- Unique constraints correct? [Y/N]
- FK constraints complete? [Y/N]
- Orphan data possible? [Y/N]
- Inconsistent state possible? [Y/N]

**Findings**:
| Severity | Location | Exploit | Impact | Root Cause | Fix | Test Case | Priority |
|----------|----------|---------|--------|------------|-----|-----------|----------|
|          |          |         |        |            |     |           |          |

---

### 5️⃣ Caching & Consistency
- Invalidation correct? [Y/N]
- Stale cache possible? [Y/N]
- Cache stampede risk? [Y/N]
- Distributed cache inconsistency? [Y/N]
- Cache update before DB commit? [Y/N]

**Findings**:
| Severity | Location | Exploit | Impact | Root Cause | Fix | Test Case | Priority |
|----------|----------|---------|--------|------------|-----|-----------|----------|
|          |          |         |        |            |     |           |          |

---

### 6️⃣ Idempotency
- Endpoints idempotent? [Y/N]
- Retry causes double action? [Y/N]
- Webhook runs twice? [Y/N]
- Background job processes duplicate? [Y/N]
- Idempotency keys implemented? [Y/N]
- Unique constraint on operation_id? [Y/N]

**Findings**:
| Severity | Location | Exploit | Impact | Root Cause | Fix | Test Case | Priority |
|----------|----------|---------|--------|------------|-----|-----------|----------|
|          |          |         |        |            |     |           |          |

---

### 7️⃣ Failure Scenarios
- DB crash mid-transaction? [Handled/Not handled]
- External API timeout? [Handled/Not handled]
- Worker crash? [Handled/Not handled]
- Network partition? [Handled/Not handled]
- Disk full? [Handled/Not handled]
- Memory spike? [Handled/Not handled]
- CPU spike? [Handled/Not handled]
- Queue backlog? [Handled/Not handled]

**Findings**:
| Severity | Location | Exploit | Impact | Root Cause | Fix | Test Case | Priority |
|----------|----------|---------|--------|------------|-----|-----------|----------|
|          |          |         |        |            |     |           |          |

---

### 8️⃣ Security Audit (STRIDE+DREAD)
- Input validation complete? [Y/N]
- Output encoding? [Y/N]
- SQL/NoSQL injection? [Y/N]
- XSS? [Y/N]
- CSRF? [Y/N]
- SSRF? [Y/N]
- Privilege escalation? [Y/N]
- Broken access control? [Y/N]
- JWT verification? [Y/N]
- Webhook signature? [Y/N]
- Replay attack prevention? [Y/N]

**Threat Model** (DREAD ≥7 = P0 fix immediately):
| Threat | STRIDE | DREAD | Severity | Mitigation |
|--------|--------|-------|----------|------------|
|        |        |       |          |            |

**Findings**:
| Severity | Location | Exploit | Impact | Root Cause | Fix | Test Case | Priority |
|----------|----------|---------|--------|------------|-----|-----------|----------|
|          |          |         |        |            |     |           |          |

---

### 9️⃣ Scalability Analysis
- O(n) algorithms where O(1) possible? [Y/N]
- N+1 queries? [Y/N]
- Memory leaks? [Y/N]
- Blocking I/O in async? [Y/N]
- Thread starvation? [Y/N]
- Event loop blocking? [Y/N]
- Horizontal scale safe? [Y/N]
- Shared state thread-safe? [Y/N]
- Benchmark: p50<100ms, p99<200ms? [Y/N]
- Memory linear and released? [Y/N]

**Findings**:
| Severity | Location | Exploit | Impact | Root Cause | Fix | Test Case | Priority |
|----------|----------|---------|--------|------------|-----|-----------|----------|
|          |          |         |        |            |     |           |          |

---

### 🔟 Observability & Monitoring
- Logs complete? [Y/N]
- Logs contain PII? [Y/N]
- Key metrics exposed? [Y/N]
- Alerts on failure? [Y/N]
- Health check endpoints? [Y/N]
- Correlation IDs? [Y/N]
- Distributed tracing? [Y/N]
- Errors in standard format? [Y/N]

**Findings**:
| Severity | Location | Exploit | Impact | Root Cause | Fix | Test Case | Priority |
|----------|----------|---------|--------|------------|-----|-----------|----------|
|          |          |         |        |            |     |           |          |

---

## Compliance Check

| Standard | Status | Notes |
|----------|--------|-------|
| GDPR | [Compliant/Gap/N/A] | |
| PCI-DSS | [Compliant/Gap/N/A] | |
| SOC2 | [Compliant/Gap/N/A] | |
| HIPAA | [Compliant/Gap/N/A] | |
| SOX | [Compliant/Gap/N/A] | |
| COPPA | [Compliant/Gap/N/A] | |

---

## Observability Gaps

- Missing logs: [list]
- Missing metrics: [list]
- Missing alerts: [list]

---

## Recommendations (Prioritized)

1. **[P0]** [Fix critical immediately]
2. **[P1]** [Address high this sprint]
3. **[P2]** [Schedule medium next quarter]
4. **[P3]** [Low - monitor]

---

## Mandatory Test Cases for Each Finding

Per FULL.md §21.3, every issue must have:
- [ ] Load test
- [ ] Concurrency test
- [ ] Retry test
- [ ] Chaos test
- [ ] Edge case input test
- [ ] Malicious input test
- [ ] Boundary value test
- [ ] Stress test
- [ ] Memory leak simulation
- [ ] Integration test (full E2E)

---

## Sign-Off

- [ ] Security Team
- [ ] SRE Team
- [ ] Tech Lead

**Audit Complete**: [ ] YES  [ ] NO — Critical findings unresolved

**Next Audit Due**: [YYYY-MM-DD]