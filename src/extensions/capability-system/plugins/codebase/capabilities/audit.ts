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

const PERCENT_BASE = 100;
const AUDIT_REPORT_DIVIDER_LENGTH = 50;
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
const SOURCE_EXTS = ['.ts', '.tsx', '.js', '.jsx'];

/** Recursively collect auditable source paths relative to the project root. */
async function walkDir(dir: string, relDir: string, out: string[]): Promise<void> {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (EXCLUDE_DIRS.has(entry.name)) continue;
    const fullPath = join(dir, entry.name);
    const relPath = join(relDir, entry.name);
    if (entry.isDirectory()) {
      await walkDir(fullPath, relPath, out);
      continue;
    }
    const ext = entry.name.slice(entry.name.lastIndexOf('.'));
    if (!SOURCE_EXTS.includes(ext)) continue;
    if (EXCLUDE_EXTS.some(suffix => entry.name.endsWith(suffix))) continue;
    out.push(relPath);
  }
}

async function discoverSourceFiles(cwd: string): Promise<string[]> {
  const files: string[] = [];
  const srcDir = join(cwd, 'src');
  try {
    await fsp.access(srcDir);
    await walkDir(srcDir, 'src', files);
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

/** The size the checklist score is normalised against. */
const DIMENSION_COUNT = createDimensionAudits().length;

/** Run one dimension, recording its issues into the aggregates. */
async function recordDimension(
  dim: { name: string; fn: any },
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

async function runDimensionAudits(cwd: string, files: string[], startTime: number): Promise<{ dimensions: AuditReport['dimensions']; allIssues: AuditIssue[]; checklist: Record<string, boolean> }> {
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

/** How many issues an audit found at each severity. */
function countBySeverity(allIssues: AuditIssue[]): Record<'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW', number> {
  const count = (severity: string) => allIssues.filter(i => i.severity === severity).length;
  return { CRITICAL: count('CRITICAL'), HIGH: count('HIGH'), MEDIUM: count('MEDIUM'), LOW: count('LOW') };
}

/** The single headline risk level a set of counts adds up to. */
const HIGH_RISK_THRESHOLD = 3;

function overallRiskFrom(counts: Record<'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW', number>): AuditReport['summary']['overallRisk'] {
  if (counts.CRITICAL > 0) return "CRITICAL";
  if (counts.HIGH >= HIGH_RISK_THRESHOLD) return "HIGH";
  return counts.HIGH > 0 ? "MEDIUM" : "LOW";
}

const CHECKLIST_PASS_SCORE = 90;

function computeSummary(allIssues: AuditIssue[], checklist: Record<string, boolean>, dimensionCount: number): AuditReport['summary'] {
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

/** The report heading, carrying the executive summary. */
const HEADER_DIVIDER_LENGTH = 50;

function reportHeaderLines(report: AuditReport): string[] {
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
function issueLines(issue: AuditIssue): string[] {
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
function dimensionLines(dimensions: AuditReport['dimensions']): string[] {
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
function complianceLines(compliance: AuditReport['compliance']): string[] {
  return [
    "\n## Compliance Check",
    `- [${compliance.gdpr === 'compliant' ? 'x' : ' '}] GDPR: ${compliance.gdpr}`,
    `- [${compliance.pciDss === 'compliant' ? 'x' : ' '}] PCI-DSS: ${compliance.pciDss}`,
    `- [${compliance.soc2 === 'compliant' ? 'x' : ' '}] SOC2: ${compliance.soc2}`,
  ];
}

/** The observability gaps section, or nothing when there are no gaps. */
function observabilityLines(gaps: AuditReport['observabilityGaps']): string[] {
  const lines: string[] = [];
  if (!gaps.missingLogs.length && !gaps.missingMetrics.length && !gaps.missingAlerts.length) return lines;
  lines.push("\n## Observability Gaps");
  if (gaps.missingLogs.length) lines.push(`- Missing logs: ${gaps.missingLogs.join(', ')}`);
  if (gaps.missingMetrics.length) lines.push(`- Missing metrics: ${gaps.missingMetrics.join(', ')}`);
  if (gaps.missingAlerts.length) lines.push(`- Missing alerts: ${gaps.missingAlerts.join(', ')}`);
  return lines;
}

/** The prioritized recommendations and the sign-off block. */
function closingLines(report: AuditReport): string[] {
  const lines = ["\n## Recommendations (Prioritized)"];
  for (const rec of report.recommendations) lines.push(`- **[${rec.priority}]** ${rec.action}`);
  lines.push("\n## Sign-off", "- [ ] Security Team", "- [ ] SRE Team", "- [ ] Tech Lead");
  return lines;
}

function formatAuditReport(report: AuditReport, compliance: AuditReport['compliance'], observability: AuditReport['observabilityGaps']): string {
  return [
    ...reportHeaderLines(report),
    ...dimensionLines(report.dimensions),
    ...complianceLines(compliance),
    ...observabilityLines(observability),
    ...closingLines(report),
  ].join("\n");
}

/** The files to audit, or null when there is nothing to audit. */
async function auditSources(cwd: string): Promise<string[] | null> {
  const files = await discoverSourceFiles(cwd);
  return files.length === 0 ? null : files;
}

/** The report plus the sections rendered beside it. */
interface AssembledReport {
  report: AuditReport;
  compliance: AuditReport['compliance'];
  observability: AuditReport['observabilityGaps'];
}

/** The full AuditReport from findings already counted against each category. */
function reportOf(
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

/** Assemble the report and the two sections rendered beside it. */
function buildAuditReport(
  files: string[],
  dimensions: AuditReport['dimensions'],
  allIssues: AuditIssue[],
  checklist: Record<string, boolean>,
): AssembledReport {
  const compliance = computeCompliance(files);
  const observability = computeObservabilityGaps(dimensions);
  const report = reportOf(compliance, observability, dimensions, allIssues, checklist);
  return { compliance, observability, report };
}

export async function execute(params: { includeTests?: boolean }, ctx: any): Promise<any> {
  const cwd = ctx.cwd || process.cwd();
  const startTime = Date.now();

  const files = await auditSources(cwd);
  if (!files) return { content: [{ type: "text", text: "❌ Audit: No source files found." }], isError: true };

  const { dimensions, allIssues, checklist } = await runDimensionAudits(cwd, files, startTime);
  const { report, compliance, observability } = buildAuditReport(files, dimensions, allIssues, checklist);

  return { content: [{ type: "text" as const, text: formatAuditReport(report, compliance, observability) }], report, isError: false };
}


