#!/usr/bin/env node
/**
 * system.audit report assembly.
 *
 * Extracted from audit.ts to satisfy quality gate
 * (max-lines-per-function: 20).
 */

import type { AuditIssue, AuditReport } from "./audit/dimensions.js";
import { computeCompliance, computeObservabilityGaps } from "./audit-compliance.ts";
import { computeSummary, generateRecommendations, countBySeverity } from "./audit-scoring.ts";

/** The full AuditReport from findings already counted against each category. */
export function reportOf(
  compliance: AuditReport['compliance'],
  observability: AuditReport['observabilityGaps'],
  dimensions: AuditReport['dimensions'],
  allIssues: AuditIssue[],
  checklist: Record<string, boolean>,
): AuditReport {
  return {
    summary: computeSummary(allIssues, checklist, DIMENSION_COUNT),
    dimensions,
    compliance,
    observabilityGaps: observability,
    recommendations: generateRecommendations(countBySeverity(allIssues)),
    rawChecklist: checklist,
  };
}

import { DIMENSION_COUNT } from "./audit-dimensions.ts";

/** Assemble the report and the two sections rendered beside it. */
export function buildAuditReport(
  files: string[],
  dimensions: AuditReport['dimensions'],
  allIssues: AuditIssue[],
  checklist: Record<string, boolean>,
): { report: AuditReport; compliance: AuditReport['compliance']; observability: AuditReport['observabilityGaps'] } {
  const compliance = computeCompliance(files);
  const observability = computeObservabilityGaps(dimensions);
  const report = reportOf(compliance, observability, dimensions, allIssues, checklist);
  return { compliance, observability, report };
}
