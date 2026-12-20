#!/usr/bin/env node
/**
 * system.audit compliance and observability gap computation.
 *
 * Extracted from audit.ts to satisfy quality gate
 * (max-lines-per-function: 20).
 */

import type { AuditReport } from "./audit/dimensions.js";

export function computeCompliance(files: string[]): AuditReport['compliance'] {
  const hasGDPR = files.some(f => f.includes('consent') || f.includes('privacy') || f.includes('data-retention'));
  const hasPCI = files.some(f => f.includes('payment') || f.includes('card'));
  const hasSOC2 = files.some(f => f.includes('audit') && f.includes('log'));

  return {
    gdpr: hasGDPR ? 'compliant' : 'gap',
    pciDss: hasPCI ? 'compliant' : 'gap',
    soc2: hasSOC2 ? 'compliant' : 'gap'
  } as const;
}

export function computeObservabilityGaps(dimensions: AuditReport['dimensions']): AuditReport['observabilityGaps'] {
  const observability: AuditReport['observabilityGaps'] = { missingLogs: [], missingMetrics: [], missingAlerts: [] };
  for (const dim of dimensions) {
    if (dim.name === "Observability & Monitoring") {
      collectObservabilityIssues(dim.issues, observability);
    }
  }
  return observability;
}

function collectObservabilityIssues(issues: AuditReport['dimensions'][number]['issues'], observability: AuditReport['observabilityGaps']): void {
  for (const issue of issues) {
    if (issue.location.includes('logs')) observability.missingLogs.push(issue.location);
    if (issue.location.includes('metrics')) observability.missingMetrics.push(issue.location);
    if (issue.location.includes('health')) observability.missingAlerts.push(issue.location);
  }
}
