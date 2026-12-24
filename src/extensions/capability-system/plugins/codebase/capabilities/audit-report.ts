#!/usr/bin/env node
/**
 * system.audit report formatting.
 *
 * Extracted from audit.ts to satisfy quality gate
 * (max-lines-per-function: 20).
 */

import type { AuditIssue, AuditReport } from "./audit/dimensions.js";
import { HEADER_DIVIDER_LENGTH, AUDIT_REPORT_DIVIDER_LENGTH } from "./audit-core.ts";

/** The report heading, carrying the executive summary. */
export function reportHeaderLines(report: AuditReport): string[] {
  const s = report.summary;
  return [
    "# SYSTEM AUDIT REPORT",
    "=".repeat(HEADER_DIVIDER_LENGTH),
    "",
    "## Executive Summary",
    `- Overall Risk: ${s.overallRisk}`,
    `- Critical Issues: ${s.criticalCount}`,
    `- High Issues: ${s.highCount}`,
    `- Medium Issues: ${s.mediumCount}`,
    `- Low Issues: ${s.lowCount}`,
    `- Estimated Fix Time: ${s.estimatedFixTimeDays} days`,
    `- Checklist Pass: ${s.passChecklist ? '✅' : '❌'} (${s.checklistScore}%)`,
    "",
    "## Detailed Findings",
    "-".repeat(AUDIT_REPORT_DIVIDER_LENGTH),
  ];
}

/** One finding, in the severity / location / exploit / fix shape. */
export function issueLines(issue: AuditIssue): string[] {
  const lines = [
    `\n[${issue.severity}] **${issue.severity}** ${issue.location}`,
    `   - Exploit: ${issue.exploit}`,
    `   - Impact: ${issue.impact}`,
    `   - Root Cause: ${issue.rootCause}`,
    `   - Fix: ${issue.fix}`,
  ];
  if (issue.testCase) lines.push(`   - Test Case: ${issue.testCase}`);
  lines.push(`   - Priority: ${issue.priority}`);
  return lines;
}

/** The detailed findings section: one block per dimension. */
export function dimensionLines(dimensions: AuditReport['dimensions']): string[] {
  const lines: string[] = [];
  for (const dim of dimensions) {
    if (dim.issues.length === 0) {
      lines.push(`[OK] **${dim.name}**: No issues found.`);
      continue;
    }
    lines.push(`\n### ${dim.name} (${dim.issues.length} issues)`);
    for (const issue of dim.issues) lines.push(...issueLines(issue));
  }
  return lines;
}

/** The compliance checklist section. */
export function complianceLines(compliance: AuditReport['compliance']): string[] {
  return [
    "\n## Compliance Check",
    `- [${compliance.gdpr === 'compliant' ? 'x' : ' '}] GDPR: ${compliance.gdpr}`,
    `- [${compliance.pciDss === 'compliant' ? 'x' : ' '}] PCI-DSS: ${compliance.pciDss}`,
    `- [${compliance.soc2 === 'compliant' ? 'x' : ' '}] SOC2: ${compliance.soc2}`,
  ];
}

/** The observability gaps section, or nothing when there are no gaps. */
export function observabilityLines(gaps: AuditReport['observabilityGaps']): string[] {
  const lines: string[] = [];
  if (gaps.missingLogs.length === 0 && gaps.missingMetrics.length === 0 && gaps.missingAlerts.length === 0) return lines;
  lines.push("\n## Observability Gaps");
  if (gaps.missingLogs.length) lines.push(`- Missing logs: ${gaps.missingLogs.join(', ')}`);
  if (gaps.missingMetrics.length) lines.push(`- Missing metrics: ${gaps.missingMetrics.join(', ')}`);
  if (gaps.missingAlerts.length) lines.push(`- Missing alerts: ${gaps.missingAlerts.join(', ')}`);
  return lines;
}

/** The prioritized recommendations and the sign-off block. */
export function closingLines(report: AuditReport): string[] {
  const lines = ["\n## Recommendations (Prioritized)"];
  for (const rec of report.recommendations) lines.push(`- **[${rec.priority}]** ${rec.action}`);
  lines.push("\n## Sign-off", "- [ ] Security Team", "- [ ] SRE Team", "- [ ] Tech Lead");
  return lines;
}

export function formatAuditReport(report: AuditReport, compliance: AuditReport['compliance'], observability: AuditReport['observabilityGaps']): string {
  return [
    ...reportHeaderLines(report),
    ...dimensionLines(report.dimensions),
    ...complianceLines(compliance),
    ...observabilityLines(observability),
    ...closingLines(report),
  ].join("\n");
}
