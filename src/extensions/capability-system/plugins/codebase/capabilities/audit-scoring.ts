#!/usr/bin/env node
/**
 * system.audit scoring helpers.
 *
 * Extracted from audit.ts to satisfy quality gate
 * (max-lines-per-function: 20).
 */

import type { AuditIssue, AuditReport } from "./audit/dimensions.js";
import { FIX_TIME_MAP, PERCENT_BASE, CHECKLIST_PASS_SCORE } from "./audit-core.ts";

/** How many issues an audit found at each severity. */
export function countBySeverity(allIssues: AuditIssue[]): Record<'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW', number> {
  const count = (severity: string) => allIssues.filter(i => i.severity === severity).length;
  return { CRITICAL: count('CRITICAL'), HIGH: count('HIGH'), MEDIUM: count('MEDIUM'), LOW: count('LOW') };
}

const HIGH_RISK_THRESHOLD = 3;

export function overallRiskFrom(counts: Record<'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW', number>): AuditReport['summary']['overallRisk'] {
  if (counts.CRITICAL > 0) return "CRITICAL";
  if (counts.HIGH >= HIGH_RISK_THRESHOLD) return "HIGH";
  return counts.HIGH > 0 ? "MEDIUM" : "LOW";
}

export function computeSummary(allIssues: AuditIssue[], checklist: Record<string, boolean>, dimensionCount: number): AuditReport['summary'] {
  const severityCounts = countBySeverity(allIssues);

  const checklistScore = Object.values(checklist).filter(v => v).length / dimensionCount * PERCENT_BASE;
  const estimatedFixTimeDays = allIssues.reduce((sum, i) => sum + (FIX_TIME_MAP[i.priority] || 1), 0);

  return {
    overallRisk: overallRiskFrom(severityCounts),
    criticalCount: severityCounts.CRITICAL,
    highCount: severityCounts.HIGH,
    mediumCount: severityCounts.MEDIUM,
    lowCount: severityCounts.LOW,
    estimatedFixTimeDays: Math.ceil(estimatedFixTimeDays),
    passChecklist: checklistScore >= CHECKLIST_PASS_SCORE,
    checklistScore: Math.round(checklistScore)
  };
}

export function generateRecommendations(severityCounts: { CRITICAL: number; HIGH: number; MEDIUM: number; LOW: number }): AuditReport['recommendations'] {
  const recommendations: AuditReport['recommendations'] = [];
  if (severityCounts.CRITICAL > 0) recommendations.push({ priority: "P0", action: `Fix ${severityCounts.CRITICAL} critical issues immediately` });
  if (severityCounts.HIGH > 0) recommendations.push({ priority: "P1", action: `Address ${severityCounts.HIGH} high issues this sprint` });
  if (severityCounts.MEDIUM > 0) recommendations.push({ priority: "P2", action: `Schedule ${severityCounts.MEDIUM} medium issues next quarter` });
  recommendations.push({ priority: "P3", action: "Monitor low issues; document risk acceptance" });
  return recommendations;
}
