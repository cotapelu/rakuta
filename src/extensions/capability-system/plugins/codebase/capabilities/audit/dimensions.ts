#!/usr/bin/env node
/**
 * The ten audit dimensions (N-6 seam).
 *
 * Extraction of the dimension layer from audit.ts: each dimension walks the
 * discovered source files for one class of production risk (business logic,
 * flow, concurrency, data integrity, caching, idempotency, failure scenarios,
 * security, scalability, observability) and returns AuditIssue records for the
 * runner to aggregate. The dimension layer shares the AST detectors and the
 * severity assessor with the runner, so both live beside it.
 */

import { promises as fsp } from "fs";
import { join } from "path";
import {
  detectSqlInjection,
  detectCommandInjection,
  detectXSS,
  detectJwtVerification,
  detectIDOR,
} from "./ast-detectors.js";



export interface AuditIssue {
  dimension: string;
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  location: string;
  exploit: string;
  impact: string;
  rootCause: string;
  fix: string;
  testCase?: string;
  priority: "P0" | "P1" | "P2" | "P3";
}

export interface AuditReport {
  summary: {
    overallRisk: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
    criticalCount: number;
    highCount: number;
    mediumCount: number;
    lowCount: number;
    estimatedFixTimeDays: number;
    passChecklist: boolean;
    checklistScore: number;
  };
  dimensions: Array<{
    name: string;
    issues: AuditIssue[];
    passed: boolean;
  }>;
  compliance: {
    gdpr: "compliant" | "gap";
    pciDss: "compliant" | "gap";
    soc2: "compliant" | "gap";
  };
  observabilityGaps: {
    missingLogs: string[];
    missingMetrics: string[];
    missingAlerts: string[];
  };
  recommendations: Array<{ priority: string; action: string }>;
  rawChecklist: Record<string, boolean>;
}

// Helper to compute severity from impact and likelihood
export function assessSeverity(impact: string, likelihood: string): "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" {
  const impactScore = { "data loss": 3, "financial": 3, "security": 3, "performance": 2, "reliability": 2, "maintainability": 1 }[impact] || 1;
  const likelihoodScore = { "high": 3, "medium": 2, "low": 1 }[likelihood] || 1;
  const score = impactScore * likelihoodScore;
  if (score >= SEVERITY_CRITICAL) return "CRITICAL";
  if (score >= SEVERITY_HIGH) return "HIGH";
  if (score >= SEVERITY_MEDIUM) return "MEDIUM";
  return "LOW";
}

const SEVERITY_CRITICAL = 8;
const SEVERITY_HIGH = 6;
const SEVERITY_MEDIUM = 3;
const MAGIC_CONST_MATCH_THRESHOLD = 5;

/**
 * Every field of a finding except its location, which each check supplies.
 *
 * The file-level checks in this module all report with the same wording for
 * dimension, severity, exploit, impact, root cause, fix, test case and
 * priority; only the file differs. Extracting the invariant part keeps each
 * check a flat guard expression instead of nested blocks (arrow code).
 */
interface Finding {
  dimension: string;
  severity: AuditIssue["severity"];
  exploit: string;
  impact: string;
  rootCause: string;
  fix: string;
  testCase: string;
  priority: AuditIssue["priority"];
}

/** Assemble a module-level finding at one concrete location. */
function findingAt(finding: Finding, location: string): AuditIssue {
  return { ...finding, location };
}

/** True when any token appears in a file's content. */
function containsAny(content: string, tokens: string[]): boolean {
  return tokens.some(token => content.includes(token));
}

/** HTTP methods that change state and therefore require authentication. */
const STATE_CHANGE_METHODS = ["POST", "PUT", "DELETE", "PATCH"];

/** Markers that a file performs authentication or authorization. */
const AUTH_MARKERS = ["authenticate", "authorize", "requireAuth", "middleware"];

/** File-system entry points that can read or write outside the base directory. */
const FS_ACCESS_TOKENS = ["readFile", "writeFile", "fs.", "path.join"];

/** Request sources whose values an attacker controls. */
const REQUEST_SOURCE_TOKENS = ["req.body", "req.query", "req.params"];

/** Path canonicalization that makes traversal harmless. */
const PATH_CANONICALIZATION_TOKENS = ["normalize", "resolveSecure", "realpath"];

/** ORMs/drivers whose writes belong in a transaction. */
const DB_DRIVER_TOKENS = ["db.", "knex", "sequelize", "prisma"];

/** Transactional vocabulary whose presence means writes are wrapped. */
const TRANSACTION_TOKENS = ["transaction", "BEGIN", "COMMIT"];

const MISSING_AUTH_FINDING: Finding = {
  dimension: "Security Audit (STRIDE)",
  severity: "CRITICAL",
  exploit: "Unauthenticated user can modify data or perform privileged action",
  impact: "Privilege escalation, data tampering",
  rootCause: "State-changing endpoint lacks authentication check",
  fix: "Apply authentication middleware to all POST/PUT/DELETE/PATCH routes",
  testCase: "Issue state-changing request without credentials; verify 401 Unauthorized",
  priority: "P0",
};

const PATH_TRAVERSAL_FINDING: Finding = {
  dimension: "Security Audit (STRIDE)",
  severity: "HIGH",
  exploit: "Attacker uses ../ sequences to read/write outside intended directory",
  impact: "Information disclosure, file overwrite, code execution",
  rootCause: "File paths from user not validated or canonicalized",
  fix: "Validate and canonicalize paths; prevent escaping base directory;",
  testCase: "Request file '../../../etc/passwd'; verify it is blocked or resolved within allowed directory",
  priority: "P1",
};

const CHECK_THEN_ACT_FINDING: Finding = {
  dimension: "Concurrency & Race Condition",
  severity: "HIGH",
  exploit: "Two requests both see resource missing, both create → duplicate",
  impact: "Data duplication, constraint violation",
  rootCause: "Check-then-act without transaction/lock (time-of-check-to-time-of-use)",
  fix: "Use atomic upsert (INSERT ... ON CONFLICT) or database unique constraint with retry logic",
  testCase: "Concurrently attempt to create same resource; ensure only one succeeds or both handled gracefully",
  priority: "P1",
};

const MISSING_TRANSACTIONS_FINDING: Finding = {
  dimension: "Database & Data Integrity",
  severity: "HIGH",
  exploit: "Partial updates succeed, leaving data inconsistent after failure mid-operation",
  impact: "Orphaned records, broken references, data corruption",
  rootCause: "Write operations not wrapped in transactions",
  fix: "Wrap related writes in a transaction with proper isolation (READ COMMITTED or higher)",
  testCase: "Simulate DB failure during multi-step update; verify either all changes commit or none (atomicity)",
  priority: "P1",
};

const NESTED_LOOPS_FINDING: Finding = {
  dimension: "Scalability Analysis",
  severity: "HIGH",
  exploit: "Input size 10k → operations ~100M, CPU spike, request timeout",
  impact: "Performance degradation, timeouts, DoS",
  rootCause: "Nested loops over same data (O(n²) complexity)",
  fix: "Refactor to use hash maps or precomputed data to eliminate inner loop",
  testCase: "Benchmark with 10k records; verify response time scales linearly or better (<1s)",
  priority: "P1",
};

const MISSING_IDEMPOTENCY_FINDING: Finding = {
  dimension: "Idempotency",
  severity: "HIGH",
  exploit: "Retry due to network error → duplicate resource created, double charge",
  impact: "Financial loss, data duplication, inconsistent state",
  rootCause: "Endpoint not idempotent, no mechanism to deduplicate retries",
  fix: "Require Idempotency-Key header; store operation result keyed by it; use unique DB constraint",
  testCase: "Send same POST twice with same Idempotency-Key; second returns first response without side effect",
  priority: "P1",
};

const UNSIGNED_WEBHOOK_FINDING: Finding = {
  dimension: "Idempotency",
  severity: "CRITICAL",
  exploit: "Attacker replays intercepted webhook to cause unauthorized actions",
  impact: "Security breach, data manipulation, fraud",
  rootCause: "No webhook signature verification or replay protection",
  fix: "Require signature header (HMAC) and timestamp/nonce to prevent replay",
  testCase: "Replay same webhook payload twice; second should be rejected as duplicate or expired",
  priority: "P0",
};

/** Markers that an endpoint deduplicates retries. */
const IDEMPOTENCY_MARKERS = ["idempotency", "Idempotency-Key", "unique constraint"];

/** Markers that a webhook is authenticated and replay-protected. */
const WEBHOOK_PROTECTION_MARKERS = ["signature", "verify", "timestamp", "nonce"];

const STRUCTURED_LOGGING_ISSUE: Finding = {
  dimension: "Observability & Monitoring",
  severity: "MEDIUM",
  exploit: "Insufficient logging hampers debugging and incident response",
  impact: "Long MTTR, inability to trace requests",
  rootCause: "No structured logging (JSON) or inconsistent log format",
  fix: "Adopt structured JSON logging (e.g., Pino, Winston). Include request ID, user ID, timestamps in all logs",
  testCase: "Verify all logs are parseable by ELK/Loki and contain correlation IDs across services",
  priority: "P2",
};

const PROMETHEUS_METRICS_ISSUE: Finding = {
  dimension: "Observability & Monitoring",
  severity: "HIGH",
  exploit: "No visibility into system health, performance degradation goes undetected",
  impact: "SLO breaches unnoticed, slow to detect incidents",
  rootCause: "No application metrics exposed (Prometheus format)",
  fix: "Implement core metrics: http_requests_total (method, path, status), http_request_duration_seconds (histogram), errors_total",
  testCase: "Scrape /metrics endpoint; verify presence of key metrics with expected labels",
  priority: "P1",
};

const HEALTH_ENDPOINTS_ISSUE: Finding = {
  dimension: "Observability & Monitoring",
  severity: "MEDIUM",
  exploit: "Kubernetes/orchestrator cannot determine liveness/readiness",
  impact: "Uncontrolled restarts, traffic sent to down instances",
  rootCause: "Missing health check endpoints (/health/live, /health/ready)",
  fix: "Implement liveness (process alive) and readiness (dependencies ready) endpoints",
  testCase: "Call /health/live and /health/ready; verify correct status codes based on component state",
  priority: "P2",
};

// ============================================================================
// Security Audit Helpers (extracted from auditSecurity for quality gate)
// ============================================================================

function checkSpoofingWeakAuth(content: string, relPath: string): AuditIssue | null {
  const usesWeakHash = /\b(?:md5|sha1)\s*\(/.test(content);
  const hasPassword = /password/.test(content);
  if (usesWeakHash && hasPassword) {
    return {
      dimension: "Security Audit (STRIDE)",
      severity: "CRITICAL",
      location: relPath,
      exploit: "Attacker brute-forces or cracks weakly hashed passwords",
      impact: "Account takeover, data breach",
      rootCause: "Passwords stored with weak hash (plaintext, MD5, SHA1)",
      fix: "Use bcrypt/argon2 with appropriate work factor (12+ for bcrypt)",
      testCase: "Verify stored password hashes are not reversible and resist rainbow table attacks",
      priority: "P0"
    };
  }
  return null;
}

function checkTamperingSqlInjection(content: string, relPath: string): Promise<AuditIssue | null> {
  return detectSqlInjection(content).then(loc => {
    if (loc) {
      return {
        dimension: "Security Audit (STRIDE)",
        severity: "CRITICAL",
        location: relPath,
        exploit: "Attacker injects SQL via input fields (SQL injection)",
        impact: "Data exfiltration, modification, deletion, authentication bypass",
        rootCause: "Constructing SQL queries via string concatenation or templating",
        fix: "Use parameterized queries / prepared statements exclusively",
        testCase: "Submit SQL injection payloads (e.g., ' OR 1=1 --); verify queries fail or are neutralized",
        priority: "P0"
      };
    }
    return null;
  });
}

function checkRepudiationMissingAuditLog(content: string, relPath: string): AuditIssue | null {
  if (isWebServerFile(content)) {
    if (content.includes('delete') || content.includes('UPDATE') || content.includes('payment') || content.includes('role')) {
      if (!content.includes('log') && !content.includes('audit') && !content.includes('logger')) {
        return {
          dimension: "Security Audit (STRIDE)",
          severity: "HIGH",
          location: relPath,
          exploit: "Malicious action performed and not traceable in logs",
          impact: "Cannot detect breaches, meet compliance, or attribute actions",
          rootCause: "No audit logging for security-relevant events",
          fix: "Log all authentication, authorization, data modification with user ID, timestamp, action, target",
          testCase: "Perform sensitive actions; verify corresponding entries in audit log with sufficient context",
          priority: "P1"
        };
      }
    }
  }
  return null;
}

function checkInfoDisclosureErrorMessages(content: string, relPath: string): AuditIssue | null {
  if (content.includes('error') && (content.includes('stack') || content.includes('message: err') || content.includes('console.error'))) {
    if (content.includes('res.json') && content.includes('error')) {
      if (!content.includes('generic') && !content.includes('Something went wrong')) {
        return {
          dimension: "Security Audit (STRIDE)",
          severity: "HIGH",
          location: relPath,
          exploit: "Internal error details (SQL, path, stack) exposed to attacker",
          impact: "Information leakage aiding further attacks",
          rootCause: "Unsanitized error responses containing internal details",
          fix: "Return generic error messages to clients; log full details server-side only",
          testCase: "Trigger various errors; confirm response contains no stack traces, SQL, file paths, or internal IDs",
          priority: "P1"
        };
      }
    }
  }
  return null;
}

function checkDosUnboundedBody(content: string, relPath: string): AuditIssue | null {
  if (isWebServerFile(content)) {
    if (content.includes('body-parser') || content.includes('express.json') || content.includes('raw(')) {
      if (!content.includes('limit:') && !content.includes('size:') && !content.includes('maxBodyLength')) {
        return {
          dimension: "Security Audit (STRIDE)",
          severity: "HIGH",
          location: relPath,
          exploit: "Attacker sends multi-GB request body \u2192 memory exhaustion",
          impact: "DoS, service crash",
          rootCause: "No limit on request body size",
          fix: "Configure body parser with generous but finite limit (e.g., 1MB for JSON, 10MB for uploads)",
          testCase: "Send request with huge payload; verify server responds with 413 Payload Too Large",
          priority: "P1"
        };
      }
    }
  }
  return null;
}

function checkElevationMissingAuth(content: string, relPath: string): AuditIssue | null {
  if (!isWebServerFile(content)) return null;
  const changesState = containsAny(content, STATE_CHANGE_METHODS);
  const authenticates = containsAny(content, AUTH_MARKERS);
  return changesState && !authenticates ? findingAt(MISSING_AUTH_FINDING, relPath) : null;
}

function checkRateLimitingAbsence(content: string, relPath: string): AuditIssue | null {
  if (isWebServerFile(content)) {
    if (content.includes('login') || content.includes('password') || content.includes('forgot') || content.includes('reset')) {
      if (!content.includes('rate-limit') && !content.includes('RateLimiter') && !content.includes('throttle')) {
        return {
          dimension: "Security Audit (STRIDE)",
          severity: "HIGH",
          location: relPath,
          exploit: "Brute force credentials or DoS auth endpoint",
          impact: "Account compromise, service disruption",
          rootCause: "No rate limiting on authentication endpoints",
          fix: "Apply rate limiting (e.g., 5 attempts per 15 minutes per IP/account)",
          testCase: "Exceed rate limit; verify subsequent requests are rejected with 429 Too Many Requests",
          priority: "P1"
        };
      }
    }
  }
  return null;
}

async function checkXssMissingEncoding(content: string, relPath: string): Promise<AuditIssue | null> {
  const xssLoc = await detectXSS(content);
  if (xssLoc) {
    return {
      dimension: "Security Audit (STRIDE)",
      severity: "HIGH",
      location: `${relPath}:${xssLoc.line}:${xssLoc.column}`,
      exploit: "Attacker injects <script> tags via input \u2192 XSS in browser",
      impact: "Session hijacking, credential theft, defacement",
      rootCause: "User input not HTML-escaped before rendering",
      fix: "Encode user-provided data before inserting into HTML (use escape functions or templating engine auto-escaping)",
      testCase: "Submit <script>alert(1)</script> in form; verify it is rendered as text, not executed",
      priority: "P1"
    };
  }
  return null;
}

async function checkIdorMissingOwnership(content: string, relPath: string): Promise<AuditIssue | null> {
  const idorLoc = await detectIDOR(content);
  if (idorLoc) {
    return {
      dimension: "Security Audit (STRIDE)",
      severity: "CRITICAL",
      location: `${relPath}:${idorLoc.line}:${idorLoc.column}`,
      exploit: "Attacker accesses other users' data by guessing IDs (IDOR)",
      impact: "Data breach, privacy violation",
      rootCause: "No ownership check before returning resource",
      fix: "Enforce that user can only access their own resources (compare resource.userId to req.user.id)",
      testCase: "Authenticated user requests /resource/123 where 123 belongs to another user; verify 403 or ownership enforced",
      priority: "P0"
    };
  }
  return null;
}

async function checkJwtVerification(content: string, relPath: string): Promise<AuditIssue | null> {
  const jwtLoc = await detectJwtVerification(content);
  if (jwtLoc) {
    return {
      dimension: "Security Audit (STRIDE)",
      severity: "HIGH",
      location: `${relPath}:${jwtLoc.line}:${jwtLoc.column}`,
      exploit: "JWT signed with weak HS256 or missing proper verification",
      impact: "Authentication bypass, privilege escalation",
      rootCause: "JWT not using RS256 or missing verification/claim checks",
      fix: "Use RS256 with public key verification; validate aud, iss, exp claims;",
      testCase: "Forge JWT with known secret; verify server rejects or requires proper signature",
      priority: "P1"
    };
  }
  return null;
}

async function checkCommandInjection(content: string, relPath: string): Promise<AuditIssue | null> {
  const cmdLoc = await detectCommandInjection(content);
  if (cmdLoc) {
    return {
      dimension: "Security Audit (STRIDE)",
      severity: "CRITICAL",
      location: `${relPath}:${cmdLoc.line}:${cmdLoc.column}`,
      exploit: "Attacker injects shell commands via input (e.g., ; rm -rf /)",
      impact: "Remote code execution, server compromise",
      rootCause: "Executing shell commands with unsanitized user input",
      fix: "Avoid exec with user input; use parameterized APIs or whitelist allowed commands",
      testCase: "Send malicious command in input; verify it is not executed or properly sanitized",
      priority: "P0"
    };
  }
  return null;
}

function checkPathTraversal(content: string, relPath: string): AuditIssue | null {
  const touchesFs = containsAny(content, FS_ACCESS_TOKENS);
  const fromUserInput = containsAny(content, REQUEST_SOURCE_TOKENS);
  const canonicalizes = containsAny(content, PATH_CANONICALIZATION_TOKENS);
  return touchesFs && fromUserInput && !canonicalizes ? findingAt(PATH_TRAVERSAL_FINDING, relPath) : null;
}

// AST parsing utility (using @typescript-eslint/parser)

// ============================================================================
// Business Logic Integrity Helpers (extracted for quality gate)
// ============================================================================

function checkInputValidationBypass(content: string, relPath: string): AuditIssue | null {
  if (content.includes('req.body') && !content.includes('validate') && !content.includes('zod') && !content.includes('yup') && !content.includes('class-validator')) {
    return {
      dimension: "Business Logic Integrity",
      severity: "HIGH",
      location: relPath,
      exploit: "Send malformed JSON or missing required fields to bypass business rules",
      impact: "Data corruption, invalid state",
      rootCause: "No input validation on request body",
      fix: "Add input validation library (Zod, Yup, class-validator) and validate all external inputs before processing",
      testCase: "Test with missing/empty/malformed fields; verify 400 response and no state change",
      priority: "P1"
    };
  }
  return null;
}

function checkNumericOverflow(content: string, relPath: string): AuditIssue | null {
  if (content.includes('parseInt') || content.includes('Number(')) {
    const hasBoundsCheck = /if\s*\(\s*[^>]+\s*[<>]\s*(?:MAX_SAFE_INTEGER|Infinity)/.test(content) ||
                           /if\s*\(\s*isNaN/.test(content);
    if (!hasBoundsCheck) {
      return {
        dimension: "Business Logic Integrity",
        severity: "MEDIUM",
        location: relPath,
        exploit: "Provide extremely large numbers causing overflow/underflow, or NaN propagation",
        impact: "Incorrect calculations, possible security bypass",
        rootCause: "No bounds checking on numeric conversions",
        fix: "Validate numeric ranges, use safe arithmetic, check for NaN after parseInt/Number",
        testCase: "Test with Number.MAX_VALUE, -Number.MAX_VALUE, non-numeric strings; verify safe handling",
        priority: "P2"
      };
    }
  }
  return null;
}

function checkMagicConstants(content: string, relPath: string): AuditIssue | null {
  if (!relPath.includes('__tests__') && !relPath.endsWith('.test.ts')) {
    const magicConstRegex = /(?:if|return|===|!==)\s*(\d+)\s*(?:&&|]|}|$)/;
    const matches = content.match(magicConstRegex);
    if (matches && matches.length > MAGIC_CONST_MATCH_THRESHOLD) {
      return {
        dimension: "Business Logic Integrity",
        severity: "LOW",
        location: relPath,
        exploit: "Magic constant may be misinterpreted or changed inadvertently",
        impact: "Maintenance error, inconsistent behavior",
        rootCause: "Hardcoded numeric constants without named explanation",
        fix: "Replace magic numbers with named constants (e.g., MAX_RETRIES = 3)",
        testCase: "Verify behavior when constant value changes; ensure tests cover all uses",
        priority: "P3"
      };
    }
  }
  return null;
}

function checkClientSideTrust(content: string, relPath: string): AuditIssue | null {
  if (content.includes('req.headers') && (content.includes('authorization') || content.includes('x-api-key'))) {
    if (!content.includes('verify') && !content.includes('jwt.verify') && !content.includes('passport')) {
      return {
        dimension: "Business Logic Integrity",
        severity: "CRITICAL",
        location: relPath,
        exploit: "Tamper with Authorization header to impersonate any user",
        impact: "Authentication bypass, privilege escalation",
        rootCause: "Trusting client-provided headers without server-side verification",
        fix: "Use JWT verification (RS256) or session middleware (Passport) to establish identity",
        testCase: "Tamper token, modify headers; verify server rejects unverified tokens",
        priority: "P0"
      };
    }
  }
  return null;
}

/** One file-level check: the file's content plus its repository-relative path. */
type FileCheck<R> = (
  content: string,
  relPath: string,
) => R | null | Promise<R | null>;

/**
 * Feed every readable file to `visit`, one file at a time.
 *
 * A file that cannot be read is skipped: one unreadable path must not abort the
 * whole dimension, which is what the per-auditor try/catch used to say in a
 * comment.
 */
async function forEachFile(
  cwd: string,
  files: string[],
  visit: (content: string, relPath: string) => Promise<void>,
): Promise<void> {
  for (const relPath of files) {
    try {
      await visit(await fsp.readFile(join(cwd, relPath), 'utf-8'), relPath);
    } catch {
      // Skip unreadable files
    }
  }
}

/**
 * Run every check over every file and collect the findings.
 *
 * Checks for one file all report before the next file is read, so the findings
 * stay grouped by file exactly as before.
 */
async function runChecks<R>(cwd: string, files: string[], checks: Array<FileCheck<R>>): Promise<R[]> {
  const results: R[] = [];
  await forEachFile(cwd, files, async (content, relPath) => {
    for (const check of checks) {
      const result = await check(content, relPath);
      if (result) results.push(result);
    }
  });
  return results;
}

export async function auditBusinessLogicIntegrity(cwd: string, files: string[]): Promise<AuditIssue[]> {
  return runChecks(cwd, files, [
    checkInputValidationBypass,
    checkNumericOverflow,
    checkMagicConstants,
    checkClientSideTrust,
  ]);
}

// Dimension 2: End-to-End Flow Audit
export function auditE2EFlow(files: string[]): AuditIssue[] {
  const issues: AuditIssue[] = [];

  // Simplified: Check for missing return statements in express handlers
  // In a real implementation, would analyze the call graph and data flow
  for (const file of files) {
    if (file.includes('route') || file.includes('controller') || file.includes('handler')) {
      // This is a placeholder; would need AST analysis for proper detection
      // For now, assume pass if file exists and basic pattern ok
    }
  }

  // Check for async handlers without await (fire-and-forget bugs)
  // This would require AST parsing in a real audit

  return issues;
}

// ============================================================================
// Concurrency Helpers (extracted for quality gate)
// ============================================================================

function checkSharedMutableState(content: string, relPath: string): AuditIssue | null {
  if (content.match(/^(?:let|var|const)\s+\w+\s*=\s*(?!function|class|arrow)/m)) {
    if (content.includes('module.exports') || content.includes('export ')) {
      return {
        dimension: "Concurrency & Race Condition",
        severity: "HIGH",
        location: relPath,
        exploit: "Two concurrent requests modify the global state leading to lost updates or corruption",
        impact: "Data corruption, inconsistent state, race conditions",
        rootCause: "Module-level mutable state accessed without synchronization",
        fix: "Move state into request-scoped objects or use synchronization (mutex, atomic ops, queues)",
        testCase: "Simulate 100 concurrent requests performing read-modify-write; verify no lost updates or corruption",
        priority: "P1"
      };
    }
  }
  return null;
}

function checkNonAtomicIncrements(content: string, relPath: string): AuditIssue | null {
  if (content.includes('++') || content.includes('--')) {
    if (!content.includes('lock') && !content.includes('Mutex') && !content.includes('atomic')) {
      return {
        dimension: "Concurrency & Race Condition",
        severity: "MEDIUM",
        location: relPath,
        exploit: "Multiple threads/processes incrementing a shared counter without atomic operation",
        impact: "Incorrect counts, potential business rule violation",
        rootCause: "Non-atomic increment/decrement on shared resource",
        fix: "Use atomic operations (e.g., Redis INCR, database sequences) or mutex/transaction",
        testCase: "Stress test with 1000 concurrent increments; verify final count equals initial + 1000",
        priority: "P2"
      };
    }
  }
  return null;
}

/** 1-based line of a create that follows a find/exists guard, or 0 when there is none. */
function findCheckThenActLine(lines: string[]): number {
  for (let i = 0; i < lines.length - 1; i++) {
    const guard = lines[i].includes('if (') && lines[i].match(/find|exists/);
    if (guard && lines[i + 1]?.includes('create')) return i + 1;
  }
  return 0;
}

function checkCheckThenAct(content: string, relPath: string): AuditIssue | null {
  if (!content.includes('if (')) return null;
  if (!containsAny(content, ['find', 'findOne', 'exists'])) return null;
  const line = findCheckThenActLine(content.split('\n'));
  return line > 0 ? findingAt(CHECK_THEN_ACT_FINDING, `${relPath}:${line}`) : null;
}

// Dimension 3: Concurrency & Race Condition
export async function auditConcurrency(cwd: string, files: string[]): Promise<AuditIssue[]> {
  return runChecks(cwd, files, [
    checkSharedMutableState,
    checkNonAtomicIncrements,
    checkCheckThenAct,
  ]);
}

// ============================================================================
// Database Integrity Helpers (extracted for quality gate)
// ============================================================================

function checkMissingTransactions(content: string, relPath: string): AuditIssue | null {
  const usesDb = containsAny(content, DB_DRIVER_TOKENS);
  const writes = containsAny(content, ['UPDATE', 'DELETE', 'INSERT']);
  const transactional = containsAny(content, TRANSACTION_TOKENS);
  return usesDb && writes && !transactional ? findingAt(MISSING_TRANSACTIONS_FINDING, relPath) : null;
}

function checkMissingForeignKeys(content: string, relPath: string): AuditIssue | null {
  if (content.includes('CREATE TABLE') || content.includes('@Column') || content.includes('field:')) {
    if (!content.includes('FOREIGN KEY') && !content.includes('references') && !content.includes('relation')) {
      return {
        dimension: "Database & Data Integrity",
        severity: "MEDIUM",
        location: relPath,
        exploit: "Orphaned child records when parent deleted without cascade",
        impact: "Data inconsistency, referential integrity violations",
        rootCause: "No foreign key constraints defined",
        fix: "Define foreign keys with appropriate ON DELETE CASCADE or RESTRICT",
        testCase: "Delete parent record; verify children are deleted or prevented by constraint",
        priority: "P2"
      };
    }
  }
  return null;
}

function checkUnboundedResults(content: string, relPath: string): AuditIssue | null {
  if (content.includes('findAll') || content.includes('find') || content.includes('query(') || content.includes('SELECT')) {
    if (!content.includes('limit') && !content.includes('LIMIT') && !content.includes('take(') && !content.includes('skip(') && !content.includes('offset')) {
      return {
        dimension: "Database & Data Integrity",
        severity: "MEDIUM",
        location: relPath,
        exploit: "Request millions of rows → OOM, DoS",
        impact: "Memory exhaustion, service degradation",
        rootCause: "Unbounded query results without pagination",
        fix: "Always use LIMIT/OFFSET or cursor-based pagination; enforce reasonable page size",
        testCase: "Request without pagination; verify server returns error or default limited page",
        priority: "P2"
      };
    }
  }
  return null;
}

// Dimension 4: Database & Data Integrity
export async function auditDatabaseIntegrity(cwd: string, files: string[]): Promise<AuditIssue[]> {
  return runChecks(cwd, files, [
    checkMissingTransactions,
    checkMissingForeignKeys,
    checkUnboundedResults,
  ]);
}

// ============================================================================
// Caching Helpers (extracted for quality gate)
// ============================================================================

function checkCacheTTL(content: string, relPath: string): AuditIssue | null {
  if (content.includes('cache') || content.includes('redis') || content.includes('memcached')) {
    if (!content.includes('EXPIRE') && !content.includes('ttl') && !content.includes('setTimeout') && !content.includes('maxAge')) {
      return {
        dimension: "Caching & Consistency",
        severity: "HIGH",
        location: relPath,
        exploit: "Stale data persists indefinitely, outdated information served",
        impact: "Incorrect responses, user confusion, business rule violation",
        rootCause: "Cache entries without TTL or refresh mechanism",
        fix: "Set appropriate TTL for all cache entries; use cache-aside pattern with expiration",
        testCase: "Update underlying data; verify stale cache entry invalidated after TTL or update",
        priority: "P1"
      };
    }
  }
  return null;
}

function checkCacheStampede(content: string, relPath: string): AuditIssue | null {
  if (content.includes('cache') || content.includes('redis') || content.includes('memcached')) {
    if (content.includes('get(') && content.includes('set(')) {
      if (!content.includes('lock') && !content.includes('mutex') && !content.includes('ADD') && !content.includes('NX')) {
        return {
          dimension: "Caching & Consistency",
          severity: "MEDIUM",
          location: relPath,
          exploit: "Cache miss on hot key → thundering herd recomputes, DB overload",
          impact: "Performance degradation, resource exhaustion",
          rootCause: "Popular keys not protected from stampede",
          fix: "Implement cache lock (single flight) or randomly stagger TTLs",
          testCase: "Simulate 100 concurrent requests on cache miss; only one should recompute, others wait",
          priority: "P2"
        };
      }
    }
  }
  return null;
}

function checkCacheInvalidation(content: string, relPath: string): AuditIssue | null {
  if (content.includes('cache') || content.includes('redis') || content.includes('memcached')) {
    if ((content.includes('UPDATE') || content.includes('DELETE')) && content.includes('cache')) {
      if (!content.includes('del(') && !content.includes('delete(') && !content.includes('invalidate')) {
        return {
          dimension: "Caching & Consistency",
          severity: "HIGH",
          location: relPath,
          exploit: "Write to DB but cache remains stale, reads return outdated data",
          impact: "Inconsistent data, lost updates",
          rootCause: "Cache not invalidated after data modification",
          fix: "Invalidate or update cache immediately after DB write (write-through or write-invalidate)",
          testCase: "Update record in DB; verify subsequent reads do not return stale cached value",
          priority: "P1"
        };
      }
    }
  }
  return null;
}

// Dimension 5: Caching & Consistency
export async function auditCaching(cwd: string, files: string[]): Promise<AuditIssue[]> {
  return runChecks(cwd, files, [
    checkCacheTTL,
    checkCacheStampede,
    checkCacheInvalidation,
  ]);
}

/** Mutation endpoints that do not deduplicate retries. */
function checkMutationIdempotency(content: string, relPath: string): AuditIssue | null {
  const hasMutation = containsAny(content, ['POST', 'app.post', 'router.post']);
  const deduplicates = containsAny(content, IDEMPOTENCY_MARKERS);
  return hasMutation && !deduplicates ? findingAt(MISSING_IDEMPOTENCY_FINDING, relPath) : null;
}

/** Webhook receivers without signature verification or replay protection. */
function checkWebhookSignature(content: string, relPath: string): AuditIssue | null {
  const hasWebhook = content.includes('webhook');
  const inbound = containsAny(content, ['POST', 'external']);
  const protected_ = containsAny(content, WEBHOOK_PROTECTION_MARKERS);
  return hasWebhook && inbound && !protected_ ? findingAt(UNSIGNED_WEBHOOK_FINDING, relPath) : null;
}

// Dimension 6: Idempotency
export async function auditIdempotency(cwd: string, files: string[]): Promise<AuditIssue[]> {
  return runChecks(cwd, files, [checkMutationIdempotency, checkWebhookSignature]);
}

// ============================================================================
// Failure Scenarios Helpers (extracted for quality gate)
// ============================================================================

function checkMissingTimeout(content: string, relPath: string): AuditIssue | null {
  if (content.includes('fetch') || content.includes('axios') || content.includes('got') || content.includes('request')) {
    if (!content.includes('timeout') && !content.includes('signal:') && !content.includes('AbortController')) {
      return {
        dimension: "Failure Scenarios",
        severity: "HIGH",
        location: relPath,
        exploit: "External API hangs indefinitely, all worker threads blocked",
        impact: "Service outage, resource exhaustion",
        rootCause: "External I/O without timeout",
        fix: "Set explicit timeout (10s default) and use AbortController for cancellation",
        testCase: "Mock external API to never respond; verify request times out and returns error after deadline",
        priority: "P1"
      };
    }
  }
  return null;
}

function checkRetryWithoutBackoff(content: string, relPath: string): AuditIssue | null {
  if (content.includes('retry') || content.includes('Retry')) {
    if (!content.includes('backoff') && !content.includes('jitter')) {
      return {
        dimension: "Failure Scenarios",
        severity: "MEDIUM",
        location: relPath,
        exploit: "Retries hammer failing service, causing retry storm",
        impact: "Cascading failure, degraded performance",
        rootCause: "Retry with constant interval (no backoff/jitter)",
        fix: "Implement exponential backoff with jitter (e.g., 1s, 2s, 4s, 8s ± random)",
        testCase: "Simulate partial failures; verify retry intervals increase with jitter",
        priority: "P2"
      };
    }
  }
  return null;
}

function checkMissingCircuitBreaker(content: string, relPath: string): AuditIssue | null {
  if (content.includes('external') || content.includes('downstream') || content.includes('client:')) {
    if (!content.includes('circuit') && !content.includes('breaker') && !content.includes('CircuitBreaker')) {
      return {
        dimension: "Failure Scenarios",
        severity: "MEDIUM",
        location: relPath,
        exploit: "Repeated calls to failing service waste resources and propagate delays",
        impact: "Resource exhaustion, poor user experience",
        rootCause: "No circuit breaker to short-circuit calls when downstream unhealthy",
        fix: "Implement circuit breaker (open after 5 failures, half-open after 60s, close after success)",
        testCase: "Force downstream to fail repeatedly; verify circuit opens and rejects new calls quickly",
        priority: "P2"
      };
    }
  }
  return null;
}

function checkUnhandledRejections(content: string, relPath: string): AuditIssue | null {
  if (content.includes('async ') || content.includes('.then(')) {
    if (!content.includes('catch(') && !content.includes('try') && !content.includes('unhandledRejection')) {
      return {
        dimension: "Failure Scenarios",
        severity: "HIGH",
        location: relPath,
        exploit: "Async error not caught → process crash or silent failure",
        impact: "Service crash, lost work, inconsistent state",
        rootCause: "Asynchronous operations without error handling",
        fix: "Wrap async code in try/catch or add .catch() to promises; handle all errors gracefully",
        testCase: "Force async operation to reject; verify error handled and process remains stable",
        priority: "P1"
      };
    }
  }
  return null;
}

// Dimension 7: Failure Scenarios
export async function auditFailureScenarios(cwd: string, files: string[]): Promise<AuditIssue[]> {
  return runChecks(cwd, files, [
    checkMissingTimeout,
    checkRetryWithoutBackoff,
    checkMissingCircuitBreaker,
    checkUnhandledRejections,
  ]);
}

// Dimension 8: Security Audit (STRIDE+DREAD)
// Determine if a file is likely an HTTP server/handler (Express, Fastify, etc.)
export function isWebServerFile(content: string): boolean {
  // Simple heuristics based on common patterns
  return content.includes('req, res') ||
         content.includes('req, res, next') ||
         content.includes('app.get(') ||
         content.includes('app.post(') ||
         content.includes('router.get(') ||
         content.includes('router.post(') ||
         content.includes('res.send(') ||
         content.includes('res.json(') ||
         content.includes('express()') ||
         content.includes('fastify()');
}

export async function auditSecurity(cwd: string, files: string[]): Promise<AuditIssue[]> {
  return runChecks(cwd, files, [
    checkSpoofingWeakAuth,
    checkRepudiationMissingAuditLog,
    checkInfoDisclosureErrorMessages,
    checkDosUnboundedBody,
    checkElevationMissingAuth,
    checkRateLimitingAbsence,
    checkPathTraversal,
    checkTamperingSqlInjection,
    checkXssMissingEncoding,
    checkIdorMissingOwnership,
    checkJwtVerification,
    checkCommandInjection,
  ]);
}

// ============================================================================
// Scalability Helpers (extracted for quality gate)
// ============================================================================

/** True when a line opens an iteration or a per-item transform. */
function opensIteration(trimmed: string): boolean {
  return trimmed.startsWith('for ') || trimmed.startsWith('while ') ||
    trimmed.includes('.map(') || trimmed.includes('.filter(');
}

function checkNestedLoops(content: string, relPath: string): AuditIssue | null {
  const lines = content.split('\n');
  let loopDepth = 0;
  for (const line of lines) {
    if (!opensIteration(line.trim())) continue;
    loopDepth++;
    if (loopDepth > 1) return findingAt(NESTED_LOOPS_FINDING, `${relPath}:${lines.indexOf(line) + 1}`);
  }
  return null;
}

function checkNPlusOneQuery(content: string, relPath: string): AuditIssue | null {
  if (content.includes('for') && (content.includes('find') || content.includes('query'))) {
    if (!content.includes('join') && !content.includes('include') && !content.includes('preload')) {
      return {
        dimension: "Scalability Analysis",
        severity: "HIGH",
        location: relPath,
        exploit: "Load N items → N+1 DB queries, DB overload under load",
        impact: "High latency, database saturation",
        rootCause: "Fetching related data in loop instead of batch join/eager loading",
        fix: "Use JOIN or ORM eager loading (e.g., include, preload) to fetch all data in 1-2 queries",
        testCase: "Request page of 50 items with related data; verify query count ≤2 via DB profiler",
        priority: "P1"
      };
    }
  }
  return null;
}

function checkBlockingIO(content: string, relPath: string): AuditIssue | null {
  if (content.includes('async ') && (content.includes('readFileSync') || content.includes('http.getSync') || content.includes('execSync'))) {
    return {
      dimension: "Scalability Analysis",
      severity: "HIGH",
      location: relPath,
      exploit: "Synchronous I/O blocks event loop, all other requests stall",
      impact: "Service becomes unresponsive under load",
      rootCause: "Blocking I/O in async function",
      fix: "Replace sync calls with async equivalents (readFile, fetch, exec)",
      testCase: "Load test with concurrent requests; monitor event loop lag; ensure <10ms blocking per request",
      priority: "P1"
    };
  }
  return null;
}

function checkLargeAllocationsInLoops(content: string, relPath: string): AuditIssue | null {
  if (content.includes('for ') && content.includes('new ') && content.includes('push')) {
    return {
      dimension: "Scalability Analysis",
      severity: "MEDIUM",
      location: relPath,
      exploit: "Loop allocates many objects → GC pressure, memory spike",
      impact: "Increased memory usage, GC pauses, latency spikes",
      rootCause: "Creating new objects inside loop without reuse or pooling",
      fix: "Reuse objects or allocate outside loop when possible; consider object pooling for large data",
      testCase: "Process large dataset; monitor memory footprint and GC frequency",
      priority: "P2"
    };
  }
  return null;
}

// Dimension 9: Scalability Analysis
export async function auditScalability(cwd: string, files: string[]): Promise<AuditIssue[]> {
  return runChecks(cwd, files, [
    checkNestedLoops,
    checkNPlusOneQuery,
    checkBlockingIO,
    checkLargeAllocationsInLoops,
  ]);
}

// ============================================================================
// Observability Helpers (extracted for quality gate)
// ============================================================================

function checkStructuredLogging(content: string, relPath: string): string | null {
  if (content.includes('console.log') || content.includes('logger')) {
    if (content.includes('JSON.stringify') || content.includes('json') || content.includes('pino') || content.includes('winston')) {
      return null; // good
    }
    return `${relPath}: Uses plain console.log without structured JSON`;
  }
  return null;
}

function checkPrometheusMetrics(content: string, relPath: string): string | null {
  if (content.includes('http_requests_total') || content.includes('histogram') || content.includes('counter')) {
    return null; // good
  }
  if (relPath.includes('server') || relPath.includes('app')) {
    return `${relPath}: No Prometheus metrics found`;
  }
  return null;
}

function checkHealthEndpoints(content: string, relPath: string): string | null {
  if (relPath.includes('health') || relPath.includes('ready') || relPath.includes('live')) {
    return null; // good
  }
  if (content.includes('express') || content.includes('fastify')) {
    return `${relPath}: No explicit health endpoint detected`;
  }
  return null;
}

/** Observability gaps discovered in one file, one bucket per check. */
function fileObservabilityGaps(
  content: string,
  relPath: string,
): { logs: string[]; metrics: string[]; alerts: string[] } {
  const logs: string[] = [];
  const metrics: string[] = [];
  const alerts: string[] = [];
  const logIssue = checkStructuredLogging(content, relPath);
  if (logIssue) logs.push(logIssue);
  const metricsIssue = checkPrometheusMetrics(content, relPath);
  if (metricsIssue) metrics.push(metricsIssue);
  const healthIssue = checkHealthEndpoints(content, relPath);
  if (healthIssue) alerts.push(healthIssue);
  return { logs, metrics, alerts };
}

// Dimension 10: Observability & Monitoring
export async function auditObservability(cwd: string, files: string[]): Promise<AuditIssue[]> {
  const perFile = await runChecks(cwd, files, [fileObservabilityGaps]);
  const missingLogs = perFile.flatMap(f => f.logs);
  const missingMetrics = perFile.flatMap(f => f.metrics);
  const missingAlerts = perFile.flatMap(f => f.alerts);

  const issues: AuditIssue[] = [];
  if (missingLogs.length > 0) issues.push(findingAt(STRUCTURED_LOGGING_ISSUE, "multiple files"));
  if (missingMetrics.length > 0) issues.push(findingAt(PROMETHEUS_METRICS_ISSUE, "multiple files"));
  if (missingAlerts.length > 0) issues.push(findingAt(HEALTH_ENDPOINTS_ISSUE, "multiple files"));
  return issues;
}

// Main execute
