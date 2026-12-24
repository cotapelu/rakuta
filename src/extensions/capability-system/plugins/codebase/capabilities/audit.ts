#!/usr/bin/env node
/**
 * system.audit capability
 *
 * Comprehensive System Audit Framework - 10 dimensions.
 * Analyzes codebase for production readiness across:
 * 1. Business Logic Integrity
 * 2. End-to-End Flow Audit
 * 3. Concurrency & Race Condition
 * 4. Database & Data Integrity
 * 5. Caching & Consistency
 * 6. Idempotency
 * 7. Failure Scenarios
 * 8. Security Audit (STRIDE+DREAD)
 * 9. Scalability Analysis
 * 10. Observability & Monitoring
 *
 * Generates detailed report with severity, impact, and fix recommendations.
 * Also produces mandatory test cases for each finding.
 *
 * Usage: { capability: 'system.audit', params: { includeTests: true } }
 *
 * Split from the original 403-line God Object into focused modules:
 *   audit-core.ts       - Types, schema, constants
 *   audit-discovery.ts  - File discovery (walkDir, discoverSourceFiles, auditSources)
 *   audit-dimensions.ts - Dimension runner (createDimensionAudits, recordDimension, runDimensionAudits)
 *   audit-scoring.ts    - Scoring (countBySeverity, overallRiskFrom, computeSummary, generateRecommendations)
 *   audit-compliance.ts - Compliance & observability gaps
 *   audit-report.ts     - Report formatting (reportHeaderLines, dimensionLines, formatAuditReport, etc.)
 *   audit-assembly.ts   - Report assembly (reportOf, buildAuditReport)
 */

import { auditSources } from "./audit-discovery.ts";
import { runDimensionAudits } from "./audit-dimensions.ts";
import { buildAuditReport } from "./audit-assembly.ts";
import { formatAuditReport } from "./audit-report.ts";

export { schema } from "./audit-core.ts";
export type { AuditIssue, AuditReport } from "./audit/dimensions.js";

// The ten audit dimensions live in ./audit/dimensions.ts (N-6 seam); they are
// re-exported here so existing importers keep working.
import {
  auditBusinessLogicIntegrity,
  auditE2EFlow,
  auditConcurrency,
  auditDatabaseIntegrity,
  auditCaching,
  auditIdempotency,
  auditFailureScenarios,
  isWebServerFile,
  auditSecurity,
  auditScalability,
  auditObservability,
  assessSeverity,
} from "./audit/dimensions.js";

export {
  auditBusinessLogicIntegrity,
  auditE2EFlow,
  auditConcurrency,
  auditDatabaseIntegrity,
  auditCaching,
  auditIdempotency,
  auditFailureScenarios,
  isWebServerFile,
  auditSecurity,
  auditScalability,
  auditObservability,
  assessSeverity,
};

// The AST detectors live in ./audit/ast-detectors.ts (N-6 seam); re-exported
// for existing importers.
import {
  parseAST,
  walk,
  detectSqlInjection,
  detectCommandInjection,
  detectXSS,
  detectJwtVerification,
  detectIDOR,
} from "./audit/ast-detectors.js";

export {
  parseAST,
  walk,
  detectSqlInjection,
  detectCommandInjection,
  detectXSS,
  detectJwtVerification,
  detectIDOR,
};

interface AuditCtx {
  cwd?: string;
  [key: string]: unknown;
}

interface AuditResult {
  content: { type: string; text: string }[];
  isError?: boolean;
  report?: unknown;
}

export async function execute(_params: { includeTests?: boolean }, ctx: AuditCtx): Promise<AuditResult> {
  const cwd = ctx.cwd ?? process.cwd();
  const startTime = Date.now();

  const files = await auditSources(cwd);
  if (files === null) return { content: [{ type: "text", text: "❌ Audit: No source files found." }], isError: true };

  const { dimensions, allIssues, checklist } = await runDimensionAudits(cwd, files, startTime);
  const { report, compliance, observability } = buildAuditReport(files, dimensions, allIssues, checklist);

  return { content: [{ type: "text" as const, text: formatAuditReport(report, compliance, observability) }], report, isError: false };
}


