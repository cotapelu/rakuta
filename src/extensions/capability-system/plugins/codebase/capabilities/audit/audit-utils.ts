#!/usr/bin/env node
/**
 * Shared utilities for the audit dimension layer.
 *
 * Extracted from dimensions.ts to break circular dependencies between
 * dimensions.ts and the dimension-*.ts files.
 */

import { promises as fsp } from "fs";
import { join } from "path";

export interface AuditIssue {
  dimension: string;
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  location: string;
  exploit: string;
  impact: string;
  rootCause: string;
  fix: string;
  testCase?: string;
  priority: "P0" | "P1" | "P2" | "P3";
}

export interface AuditReport {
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

const SEVERITY_CRITICAL = 8;
const SEVERITY_HIGH = 6;
const SEVERITY_MEDIUM = 3;

export function assessSeverity(impact: string, likelihood: string): AuditIssue["severity"] {
  const impactScore = { "data loss": 3, financial: 3, security: 3, performance: 2, reliability: 2, maintainability: 1 }[impact] ?? 1;
  const likelihoodScore = { high: 3, medium: 2, low: 1 }[likelihood] ?? 1;
  const score = impactScore * likelihoodScore;
  if (score >= SEVERITY_CRITICAL) return "CRITICAL";
  if (score >= SEVERITY_HIGH) return "HIGH";
  if (score >= SEVERITY_MEDIUM) return "MEDIUM";
  return "LOW";
}

export function findingAt(finding: Omit<AuditIssue, "location">, location: string): AuditIssue {
  return { ...finding, location };
}

export function containsAny(content: string, tokens: string[]): boolean {
  return tokens.some((token) => content.includes(token));
}

/** One file-level check: the file's content plus its repository-relative path. */
export type FileCheck<R> = (content: string, relPath: string) => R | null | Promise<R | null>;

/** Feed every readable file to `visit`, one file at a time. */
export async function forEachFile(
  cwd: string,
  files: string[],
  visit: (content: string, relPath: string) => Promise<void>,
): Promise<void> {
  for (const relPath of files) {
    try {
      await visit(await fsp.readFile(join(cwd, relPath), "utf-8"), relPath);
    } catch {
      // Skip unreadable files
    }
  }
}

/** Run every check over every file and collect the findings. */
export async function runChecks<R>(cwd: string, files: string[], checks: Array<FileCheck<R>>): Promise<R[]> {
  const results: R[] = [];
  await forEachFile(cwd, files, async (content, relPath) => {
    for (const check of checks) {
      const result = await check(content, relPath);
      if (result !== null) results.push(result);
    }
  });
  return results;
}
