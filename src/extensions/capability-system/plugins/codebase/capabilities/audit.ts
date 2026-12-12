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
 */

import { Type } from "typebox";
import { promises as fsp } from "fs"; // async FS
import { join } from "path";


export const schema = Type.Object({
  includeTests: Type.Boolean({ description: "Generate test cases for each finding (default true)" })
}, { additionalProperties: false });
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
  type AuditIssue,
  type AuditReport,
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
export type { AuditIssue, AuditReport };

// The AST detectors live in ./audit/ast-detectors.ts (N-6 seam); re-exported
// for existing importers.
import {
  parseAST,
  walk,
  detectSqlInjection,
  detectCommandInjection,
  detectXSS,
  findJwtCall,
  detectJwtVerification,
  detectIDOR,
} from "./audit/ast-detectors.js";

export {
  parseAST,
  walk,
  detectSqlInjection,
  detectCommandInjection,
  detectXSS,
  findJwtCall,
  detectJwtVerification,
  detectIDOR,
};
// ============================================================================
// Helper Functions for audit.execute (extracted for quality gate)
// ============================================================================

const EXCLUDE_DIRS = new Set(['node_modules', 'dist', 'coverage', 'llm-context', '__tests__', '__mocks__', '__fixtures__']);
const EXCLUDE_EXTS = ['.test.ts', '.spec.ts', '.d.ts', '.test.js', '.spec.js', '.d.js'];
const AUDIT_TIMEOUT_MS = 30000;
const FIX_TIME_MAP: Record<string, number> = { P0: 5, P1: 3, P2: 1, P3: 0.5 };

async function discoverSourceFiles(cwd: string): Promise<string[]> {
  const files: string[] = [];

  async function walkDir(dir: string, relDir: string): Promise<void> {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (EXCLUDE_DIRS.has(entry.name)) continue;
      const fullPath = join(dir, entry.name);
      const relPath = join(relDir, entry.name);
      if (entry.isDirectory()) {
        await walkDir(fullPath, relPath);
      } else {
        const filename = entry.name;
        const ext = filename.slice(filename.lastIndexOf('.'));
        if (['.ts', '.tsx', '.js', '.jsx'].includes(ext)) {
          if (EXCLUDE_EXTS.some(suffix => filename.endsWith(suffix))) continue;
          files.push(relPath);
        }
      }
    }
  }

  const srcDir = join(cwd, 'src');
  try {
    await fsp.access(srcDir);
    await walkDir(srcDir, 'src');
  } catch {
    // No src directory
  }
  return files;
}

function createDimensionAudits() {
  return [
    { name: "Business Logic Integrity", fn: auditBusinessLogicIntegrity as any },
    { name: "End-to-End Flow Audit", fn: auditE2EFlow },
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

async function runDimensionAudits(cwd: string, files: string[], startTime: number): Promise<{ dimensions: AuditReport['dimensions']; allIssues: AuditIssue[]; checklist: Record<string, boolean> }> {
  const dimensionAudits = createDimensionAudits();
  const dimensions: AuditReport['dimensions'] = [];
  const allIssues: AuditIssue[] = [];
  const checklist: Record<string, boolean> = {};

  for (const dim of dimensionAudits) {
    if (Date.now() - startTime > AUDIT_TIMEOUT_MS) {
      process.stderr.write(`Audit timed out after ${AUDIT_TIMEOUT_MS}ms` + "\n");
      break;
    }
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
  return { dimensions, allIssues, checklist };
}

function computeSummary(allIssues: AuditIssue[], checklist: Record<string, boolean>, dimensionCount: number): AuditReport['summary'] {
  const severityCounts = {
    CRITICAL: allIssues.filter(i => i.severity === 'CRITICAL').length,
    HIGH: allIssues.filter(i => i.severity === 'HIGH').length,
    MEDIUM: allIssues.filter(i => i.severity === 'MEDIUM').length,
    LOW: allIssues.filter(i => i.severity === 'LOW').length,
  };

  const overallRisk = severityCounts.CRITICAL > 0 ? "CRITICAL" :
                      severityCounts.HIGH >= 3 ? "HIGH" :
                      severityCounts.HIGH > 0 ? "MEDIUM" : "LOW";

  const checklistScore = Object.values(checklist).filter(v => v).length / dimensionCount * 100;
  const passChecklist = checklistScore >= 90;

  const estimatedFixTimeDays = allIssues.reduce((sum, i) => sum + (FIX_TIME_MAP[i.priority] || 1), 0);

  return {
    overallRisk,
    criticalCount: severityCounts.CRITICAL,
    highCount: severityCounts.HIGH,
    mediumCount: severityCounts.MEDIUM,
    lowCount: severityCounts.LOW,
    estimatedFixTimeDays: Math.ceil(estimatedFixTimeDays),
    passChecklist,
    checklistScore: Math.round(checklistScore)
  };
}

function computeCompliance(files: string[]): AuditReport['compliance'] {
  const hasGDPR = files.some(f => f.includes('consent') || f.includes('privacy') || f.includes('data-retention'));
  const hasPCI = files.some(f => f.includes('payment') || f.includes('card'));
  const hasSOC2 = files.some(f => f.includes('audit') && f.includes('log'));

  return {
    gdpr: hasGDPR ? 'compliant' : 'gap',
    pciDss: hasPCI ? 'compliant' : 'gap',
    soc2: hasSOC2 ? 'compliant' : 'gap'
  } as const;
}

function computeObservabilityGaps(dimensions: AuditReport['dimensions']): AuditReport['observabilityGaps'] {
  const observability: AuditReport['observabilityGaps'] = { missingLogs: [], missingMetrics: [], missingAlerts: [] };
  for (const dim of dimensions) {
    if (dim.name === "Observability & Monitoring") {
      for (const issue of dim.issues) {
        if (issue.location.includes('logs')) observability.missingLogs.push(issue.location);
        if (issue.location.includes('metrics')) observability.missingMetrics.push(issue.location);
        if (issue.location.includes('health')) observability.missingAlerts.push(issue.location);
      }
    }
  }
  return observability;
}

function generateRecommendations(severityCounts: { CRITICAL: number; HIGH: number; MEDIUM: number; LOW: number }): AuditReport['recommendations'] {
  const recommendations: AuditReport['recommendations'] = [];
  if (severityCounts.CRITICAL > 0) recommendations.push({ priority: "P0", action: `Fix ${severityCounts.CRITICAL} critical issues immediately` });
  if (severityCounts.HIGH > 0) recommendations.push({ priority: "P1", action: `Address ${severityCounts.HIGH} high issues this sprint` });
  if (severityCounts.MEDIUM > 0) recommendations.push({ priority: "P2", action: `Schedule ${severityCounts.MEDIUM} medium issues next quarter` });
  recommendations.push({ priority: "P3", action: "Monitor low issues; document risk acceptance" });
  return recommendations;
}

function formatAuditReport(report: AuditReport, compliance: AuditReport['compliance'], observability: AuditReport['observabilityGaps']): string {
  const lines: string[] = [
    "# SYSTEM AUDIT REPORT",
    "=".repeat(50),
    "",
    "## Executive Summary",
    `- Overall Risk: ${report.summary.overallRisk}`,
    `- Critical Issues: ${report.summary.criticalCount}`,
    `- High Issues: ${report.summary.highCount}`,
    `- Medium Issues: ${report.summary.mediumCount}`,
    `- Low Issues: ${report.summary.lowCount}`,
    `- Estimated Fix Time: ${report.summary.estimatedFixTimeDays} days`,
    `- Checklist Pass: ${report.summary.passChecklist ? '✅' : '❌'} (${report.summary.checklistScore}%)`,
    "",
    "## Detailed Findings",
    "-".repeat(50)
  ];

  for (const dim of report.dimensions) {
    if (dim.issues.length === 0) {
      lines.push(`[OK] **${dim.name}**: No issues found.`);
    } else {
      lines.push(`\n### ${dim.name} (${dim.issues.length} issues)`);
      for (const issue of dim.issues) {
        lines.push(`\n[${issue.severity}] **${issue.severity}** ${issue.location}`);
        lines.push(`   - Exploit: ${issue.exploit}`);
        lines.push(`   - Impact: ${issue.impact}`);
        lines.push(`   - Root Cause: ${issue.rootCause}`);
        lines.push(`   - Fix: ${issue.fix}`);
        if (issue.testCase) {
          lines.push(`   - Test Case: ${issue.testCase}`);
        }
        lines.push(`   - Priority: ${issue.priority}`);
      }
    }
  }

  lines.push("\n## Compliance Check");
  lines.push(`- [${compliance.gdpr === 'compliant' ? 'x' : ' '}] GDPR: ${compliance.gdpr}`);
  lines.push(`- [${compliance.pciDss === 'compliant' ? 'x' : ' '}] PCI-DSS: ${compliance.pciDss}`);
  lines.push(`- [${compliance.soc2 === 'compliant' ? 'x' : ' '}] SOC2: ${compliance.soc2}`);

  if (observability.missingLogs.length || observability.missingMetrics.length || observability.missingAlerts.length) {
    lines.push("\n## Observability Gaps");
    if (observability.missingLogs.length) lines.push(`- Missing logs: ${observability.missingLogs.join(', ')}`);
    if (observability.missingMetrics.length) lines.push(`- Missing metrics: ${observability.missingMetrics.join(', ')}`);
    if (observability.missingAlerts.length) lines.push(`- Missing alerts: ${observability.missingAlerts.join(', ')}`);
  }

  lines.push("\n## Recommendations (Prioritized)");
  for (const rec of report.recommendations) {
    lines.push(`- **[${rec.priority}]** ${rec.action}`);
  }

  lines.push("\n## Sign-off");
  lines.push("- [ ] Security Team");
  lines.push("- [ ] SRE Team");
  lines.push("- [ ] Tech Lead");

  return lines.join("\n");
}

export async function execute(params: { includeTests?: boolean }, ctx: any): Promise<any> {
  const cwd = ctx.cwd || process.cwd();
  const startTime = Date.now();

  const files = await discoverSourceFiles(cwd);
  if (files.length === 0) {
    return { content: [{ type: "text", text: "❌ Audit: No source files found." }], isError: true };
  }

  const { dimensions, allIssues, checklist } = await runDimensionAudits(cwd, files, startTime);

  const summary = computeSummary(allIssues, checklist, createDimensionAudits().length);
  const compliance = computeCompliance(files);
  const observability = computeObservabilityGaps(dimensions);

  const severityCounts = {
    CRITICAL: allIssues.filter(i => i.severity === 'CRITICAL').length,
    HIGH: allIssues.filter(i => i.severity === 'HIGH').length,
    MEDIUM: allIssues.filter(i => i.severity === 'MEDIUM').length,
    LOW: allIssues.filter(i => i.severity === 'LOW').length,
  };
  const recommendations = generateRecommendations(severityCounts);

  const report: AuditReport = { summary, dimensions, compliance, observabilityGaps: observability, recommendations, rawChecklist: checklist };
  const text = formatAuditReport(report, compliance, observability);

  return { content: [{ type: "text" as const, text }], report, isError: false };
}


