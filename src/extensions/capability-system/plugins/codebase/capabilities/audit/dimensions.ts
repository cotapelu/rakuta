#!/usr/bin/env node
/**
 * The ten audit dimensions (N-6 seam).
 *
 * Barrel file that re-exports all dimension audit functions from their
 * dedicated modules. Shared types and utilities live in audit-utils.ts.
 *
 * Each dimension is extracted to its own file to satisfy the quality gate
 * (max-lines: 300, max-lines-per-function: 20).
 */

// Re-export shared types and utilities
export type { AuditIssue, AuditReport, FileCheck } from "./audit-utils.js";
import type { AuditIssue } from "./audit-utils.js";
export { assessSeverity } from "./audit-utils.js";

// Re-export security audit (Dimension 8)
export { auditSecurity } from "./dimension-security.js";

// Re-export all dimension audit functions
export { auditBusinessLogicIntegrity } from "./dimension-business-logic.js";
export { auditConcurrency } from "./dimension-concurrency.js";
export { auditDatabaseIntegrity } from "./dimension-database.js";
export { auditCaching } from "./dimension-caching.js";
export { auditIdempotency } from "./dimension-idempotency.js";
export { auditFailureScenarios } from "./dimension-failure.js";
export { auditScalability } from "./dimension-scalability.js";
export { auditObservability } from "./dimension-observability.js";

// Dimension 2: End-to-End Flow Audit (simple placeholder, kept inline)
export function auditE2EFlow(files: string[]): AuditIssue[] {
  const issues: AuditIssue[] = [];
  for (const file of files) {
    if (file.includes("route") || file.includes("controller") || file.includes("handler")) {
      // Placeholder: would need AST call-graph analysis for proper detection
    }
  }
  return issues;
}

/** Determine if a file is likely an HTTP server/handler (Express, Fastify, etc.) */
export function isWebServerFile(content: string): boolean {
  return (
    content.includes("req, res") ||
    content.includes("req, res, next") ||
    content.includes("app.get(") ||
    content.includes("app.post(") ||
    content.includes("router.get(") ||
    content.includes("router.post(") ||
    content.includes("res.send(") ||
    content.includes("res.json(") ||
    content.includes("express()") ||
    content.includes("fastify()")
  );
}
