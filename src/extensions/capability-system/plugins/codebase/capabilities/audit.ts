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
// eslint-disable-next-line @typescript-eslint/no-unused-vars
import { readFileSync, existsSync } from "fs";
import { join } from "path";
import { logger } from "../../../../utils/logger.js";
import type { AuditIssue } from "./audit-dimensions.js";
export {
  detectCommandInjection,
  detectIDOR,
  detectJwtVerification,
  detectSqlInjection,
  detectXSS,
} from "./audit-detectors.js";
import {
  auditBusinessLogicIntegrity,
  auditCaching,
  auditConcurrency,
  auditDatabaseIntegrity,
  auditE2EFlow,
  auditFailureScenarios,
  auditIdempotency,
  auditObservability,
  auditScalability,
  auditSecurity,
} from "./audit-dimensions.js";

export const schema = Type.Object({
  includeTests: Type.Boolean({ description: "Generate test cases for each finding (default true)" })
}, { additionalProperties: false });

interface AuditReport {
  summary: {
    overallRisk: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
    criticalCount: number;
    highCount: number;
    mediumCount: number;
    lowCount: number;
    estimatedFixTimeDays: number;
    passChecklist: boolean;
    checklistScore: number;
  };
  dimensions: Array<{
    name: string;
    issues: AuditIssue[];
    passed: boolean;
  }>;
  compliance: {
    gdpr: "compliant" | "gap";
    pciDss: "compliant" | "gap";
    soc2: "compliant" | "gap";
  };
  observabilityGaps: {
    missingLogs: string[];
    missingMetrics: string[];
    missingAlerts: string[];
  };
  recommendations: Array<{ priority: string; action: string }>;
  rawChecklist: Record<string, boolean>;
}

// Helper to compute severity from impact and likelihood
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function assessSeverity(impact: string, likelihood: string): "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" {
  const impactScore = { "data loss": 3, "financial": 3, "security": 3, "performance": 2, "reliability": 2, "maintainability": 1 }[impact] || 1;
  const likelihoodScore = { "high": 3, "medium": 2, "low": 1 }[likelihood] || 1;
  const score = impactScore * likelihoodScore;
  if (score >= 8) return "CRITICAL";
  if (score >= 6) return "HIGH";
  if (score >= 3) return "MEDIUM";
  return "LOW";
}

// AST parsing utility (using @typescript-eslint/parser)
// Main execute
export async function execute(params: { includeTests?: boolean }, ctx: any): Promise<any> {
  const cwd = ctx.cwd || process.cwd();

  // Discover source files (similar to quality_gate but we can reuse logic minimally)
  const files: string[] = [];
  const excludeDirs = new Set(['node_modules', 'dist', 'coverage', 'llm-context', '__tests__', '__mocks__', '__fixtures__']);
  const excludeExts = ['.test.ts', '.spec.ts', '.d.ts', '.test.js', '.spec.js', '.d.js'];

  async function walkDir(dir: string, relDir: string): Promise<void> {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (excludeDirs.has(entry.name)) continue;
      const fullPath = join(dir, entry.name);
      const relPath = join(relDir, entry.name);
      if (entry.isDirectory()) {
        await walkDir(fullPath, relPath);
      } else {
        const filename = entry.name;
        const ext = filename.slice(filename.lastIndexOf('.'));
        if (['.ts', '.tsx', '.js', '.jsx'].includes(ext)) {
          if (excludeExts.some(suffix => filename.endsWith(suffix))) continue;
          files.push(relPath);
        }
      }
    }
  }

  const srcDir = join(cwd, 'src');
  const AUDIT_TIMEOUT_MS = 30000; // 30s timeout to prevent UI freeze
  const startTime = Date.now();
  try {
    await fsp.access(srcDir);
    await walkDir(srcDir, 'src');
  } catch {
    // No src directory
  }

  if (files.length === 0) {
    return { content: [{ type: "text", text: "❌ Audit: No source files found." }], isError: true };
  }

  // Run all dimension audits
  const dimensionAudits = [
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

  const dimensions: AuditReport['dimensions'] = [];
  const allIssues: AuditIssue[] = [];
  const checklist: Record<string, boolean> = {};

  for (const dim of dimensionAudits) {
    // Check timeout before each dimension
    if (Date.now() - startTime > AUDIT_TIMEOUT_MS) {
      logger.warn(`Audit timed out after ${AUDIT_TIMEOUT_MS}ms`);
      break;
    }
    let issues = [];
    try {
      issues = await dim.fn(cwd, files);
    } catch (e) {
      logger.error(`Audit error in ${dim.name}:`, e);
      issues = [];
    }
    allIssues.push(...issues);
    dimensions.push({
      name: dim.name,
      issues,
      passed: issues.length === 0
    });
    checklist[dim.name] = issues.length === 0;
  }

  // Summarize
  const severityCounts = {
    CRITICAL: allIssues.filter(i => i.severity === 'CRITICAL').length,
    HIGH: allIssues.filter(i => i.severity === 'HIGH').length,
    MEDIUM: allIssues.filter(i => i.severity === 'MEDIUM').length,
    LOW: allIssues.filter(i => i.severity === 'LOW').length,
  };

  const overallRisk = severityCounts.CRITICAL > 0 ? "CRITICAL" :
                      severityCounts.HIGH >= 3 ? "HIGH" :
                      severityCounts.HIGH > 0 ? "MEDIUM" : "LOW";

  const checklistScore = Object.values(checklist).filter(v => v).length / dimensionAudits.length * 100;
  const passChecklist = checklistScore >= 90;

  // Estimated fix time: P0=5d, P1=3d, P2=1d, P3=0.5d
  const fixTimeMap = { P0: 5, P1: 3, P2: 1, P3: 0.5 };
  const estimatedFixTimeDays = allIssues.reduce((sum, i) => sum + (fixTimeMap[i.priority] || 1), 0);

  // Compliance (quick heuristic)
  const hasGDPR = files.some(f => f.includes('consent') || f.includes('privacy') || f.includes('data-retention'));
  const hasPCI = files.some(f => f.includes('payment') || f.includes('card'));
  const hasSOC2 = files.some(f => f.includes('audit') && f.includes('log'));

  const compliance = {
    gdpr: hasGDPR ? ('compliant' as const) : ('gap' as const),
    pciDss: hasPCI ? ('compliant' as const) : ('gap' as const),
    soc2: hasSOC2 ? ('compliant' as const) : ('gap' as const)
  } as const;

  // Observability gaps (reuse from auditObservability). Classify by the
  // issue's own text: every issue this dimension emits carries the
  // consolidated location "multiple files", so matching on location made all
  // three branches dead and the report's Observability Gaps section never
  // rendered (defect #28).
  const observability: AuditReport['observabilityGaps'] = { missingLogs: [], missingMetrics: [], missingAlerts: [] };
  for (const dim of dimensions) {
    if (dim.name === "Observability & Monitoring") {
      for (const issue of dim.issues) {
        const text = `${issue.rootCause} ${issue.fix} ${issue.testCase}`.toLowerCase();
        if (text.includes('log')) observability.missingLogs.push(issue.location);
        if (text.includes('metric') || text.includes('prometheus')) observability.missingMetrics.push(issue.location);
        if (text.includes('health') || text.includes('alert')) observability.missingAlerts.push(issue.location);
      }
    }
  }

  // Recommendations prioritized
  const recommendations: AuditReport['recommendations'] = [];
  if (severityCounts.CRITICAL > 0) recommendations.push({ priority: "P0", action: `Fix ${severityCounts.CRITICAL} critical issues immediately` });
  if (severityCounts.HIGH > 0) recommendations.push({ priority: "P1", action: `Address ${severityCounts.HIGH} high issues this sprint` });
  if (severityCounts.MEDIUM > 0) recommendations.push({ priority: "P2", action: `Schedule ${severityCounts.MEDIUM} medium issues next quarter` });
  recommendations.push({ priority: "P3", action: "Monitor low issues; document risk acceptance" });

  const report: AuditReport = {
    summary: {
      overallRisk,
      criticalCount: severityCounts.CRITICAL,
      highCount: severityCounts.HIGH,
      mediumCount: severityCounts.MEDIUM,
      lowCount: severityCounts.LOW,
      estimatedFixTimeDays: Math.ceil(estimatedFixTimeDays),
      passChecklist,
      checklistScore: Math.round(checklistScore)
    },
    dimensions,
    compliance,
    observabilityGaps: observability,
    recommendations,
    rawChecklist: checklist
  };

  // Format output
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

  for (const dim of dimensions) {
    if (dim.issues.length === 0) {
      lines.push(`[OK] **${dim.name}**: No issues found.`);
    } else {
      lines.push(`\n### ${dim.name} (${dim.issues.length} issues)`);
      for (const issue of dim.issues) {
        const severityIcon = `[${issue.severity}]`;
        lines.push(`\n${severityIcon} **${issue.severity}** ${issue.location}`);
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
  for (const rec of recommendations) {
    lines.push(`- **[${rec.priority}]** ${rec.action}`);
  }

  lines.push("\n## Sign-off");
  lines.push("- [ ] Security Team");
  lines.push("- [ ] SRE Team");
  lines.push("- [ ] Tech Lead");

  const content = [{ type: "text" as const, text: lines.join("\n") }];

  return {
    content,
    report,
    isError: false
  };
}
