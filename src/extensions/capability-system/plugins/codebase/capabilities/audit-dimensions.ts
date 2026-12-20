#!/usr/bin/env node
/**
 * system.audit dimension runner.
 *
 * Extracted from audit.ts to satisfy quality gate
 * (max-lines-per-function: 20).
 */

import { type AuditIssue, type AuditReport, auditBusinessLogicIntegrity, auditE2EFlow, auditConcurrency, auditDatabaseIntegrity, auditCaching, auditIdempotency, auditFailureScenarios, auditSecurity, auditScalability, auditObservability } from "./audit/dimensions.js";
import { AUDIT_TIMEOUT_MS } from "./audit-core.ts";

export type AuditFn = (cwd: string, files: string[]) => AuditIssue[] | Promise<AuditIssue[]>;

export interface DimensionDef {
  name: string;
  fn: AuditFn;
}

export function createDimensionAudits(): DimensionDef[] {
  return [
    { name: "Business Logic Integrity", fn: auditBusinessLogicIntegrity },
    { name: "End-to-End Flow Audit", fn: (_cwd: string, files: string[]) => auditE2EFlow(files) },
    { name: "Concurrency & Race Condition", fn: auditConcurrency },
    { name: "Database & Data Integrity", fn: auditDatabaseIntegrity },
    { name: "Caching & Consistency", fn: auditCaching },
    { name: "Idempotency", fn: auditIdempotency },
    { name: "Failure Scenarios", fn: auditFailureScenarios },
    { name: "Security Audit (STRIDE)", fn: auditSecurity },
    { name: "Scalability Analysis", fn: auditScalability },
    { name: "Observability & Monitoring", fn: (cwd: string, files: string[]) => auditObservability(cwd, files) }
  ];
}

export const DIMENSION_COUNT = createDimensionAudits().length;

/** Run one dimension, recording its issues into the aggregates. */
export async function recordDimension(
  dim: DimensionDef,
  cwd: string,
  files: string[],
  dimensions: AuditReport['dimensions'],
  allIssues: AuditIssue[],
  checklist: Record<string, boolean>,
): Promise<void> {
  let issues: AuditIssue[] = [];
  try {
    issues = await dim.fn(cwd, files);
  } catch (e) {
    process.stderr.write(`Audit error in ${dim.name}: ${String(e)}\n`);
  }
  allIssues.push(...issues);
  dimensions.push({ name: dim.name, issues, passed: issues.length === 0 });
  checklist[dim.name] = issues.length === 0;
}

/** Run all dimension audits within the time budget. */
export async function runDimensionAudits(
  cwd: string,
  files: string[],
  startTime: number,
): Promise<{ dimensions: AuditReport['dimensions']; allIssues: AuditIssue[]; checklist: Record<string, boolean> }> {
  const dimensions: AuditReport['dimensions'] = [];
  const allIssues: AuditIssue[] = [];
  const checklist: Record<string, boolean> = {};

  for (const dim of createDimensionAudits()) {
    if (Date.now() - startTime > AUDIT_TIMEOUT_MS) {
      process.stderr.write(`Audit timed out after ${AUDIT_TIMEOUT_MS}ms` + "\n");
      break;
    }
    await recordDimension(dim, cwd, files, dimensions, allIssues, checklist);
  }
  return { dimensions, allIssues, checklist };
}
