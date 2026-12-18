/**
 * Security Audit (STRIDE+DREAD) dimension checks.
 *
 * Extracted from dimensions.ts to satisfy quality gate (max-lines: 300,
 * max-lines-per-function: 20).
 *
 * Split into focused modules:
 *   security-findings.ts   - Finding constant definitions
 *   security-helpers.ts    - containsAny, isWebServerFile
 *   security-checks.ts     - Individual check functions
 *   security-audit.ts      - auditSecurity orchestration
 */

export {
  MISSING_AUTH_FINDING,
  PATH_TRAVERSAL_FINDING,
  CHECK_THEN_ACT_FINDING,
  MISSING_TRANSACTIONS_FINDING,
  NESTED_LOOPS_FINDING,
  MISSING_IDEMPOTENCY_FINDING,
  UNSIGNED_WEBHOOK_FINDING,
  STRUCTURED_LOGGING_ISSUE,
  PROMETHEUS_METRICS_ISSUE,
  HEALTH_ENDPOINTS_ISSUE,
} from "./security-findings.js";
export { containsAny, isWebServerFile } from "./security-helpers.js";
export {
  checkSpoofingWeakAuth,
  checkTamperingSqlInjection,
  checkRepudiationMissingAuditLog,
  checkInfoDisclosureErrorMessages,
  checkDosUnboundedBody,
  checkElevationMissingAuth,
  checkRateLimitingAbsence,
  checkXssMissingEncoding,
  checkIdorMissingOwnership,
  checkJwtVerification,
  checkCommandInjection,
  checkPathTraversal,
} from "./security-checks.js";
export { auditSecurity } from "./security-audit.js";
