#!/usr/bin/env node
/**
 * Database & Data Integrity dimension checks.
 *
 * Extracted from dimensions.ts to satisfy quality gate (max-lines: 300).
 */

import { runChecks, type FileCheck, type AuditIssue } from "./audit-utils.js";

export const MISSING_TRANSACTIONS_FINDING = {
  dimension: "Database & Data Integrity",
  severity: "HIGH" as const,
  exploit: "Partial updates succeed, leaving data inconsistent after failure mid-operation",
  impact: "Orphaned records, broken references, data corruption",
  rootCause: "Write operations not wrapped in transactions",
  fix: "Wrap related writes in a transaction with proper isolation (READ COMMITTED or higher)",
  testCase: "Simulate DB failure during multi-step update; verify either all changes commit or none (atomicity)",
  priority: "P1" as const,
};

function checkMissingTransactions(content: string, relPath: string): AuditIssue | null {
  const usesDb = hasDbDriver(content);
  const writes = hasWrite(content);
  const transactional = hasTransaction(content);
  return usesDb && writes && !transactional ? { ...MISSING_TRANSACTIONS_FINDING, location: relPath } : null;
}

function hasDbDriver(content: string): boolean {
  return content.includes("db.") || content.includes("knex") || content.includes("sequelize") || content.includes("prisma");
}

function hasWrite(content: string): boolean {
  return content.includes("UPDATE") || content.includes("DELETE") || content.includes("INSERT");
}

function hasTransaction(content: string): boolean {
  return content.includes("transaction") || content.includes("BEGIN") || content.includes("COMMIT");
}

function checkMissingForeignKeys(content: string, relPath: string): AuditIssue | null {
  if (content.includes("CREATE TABLE") || content.includes("@Column") || content.includes("field:")) {
    if (!content.includes("FOREIGN KEY") && !content.includes("references") && !content.includes("relation")) {
      return {
        dimension: "Database & Data Integrity",
        severity: "MEDIUM",
        location: relPath,
        exploit: "Orphaned child records when parent deleted without cascade",
        impact: "Data inconsistency, referential integrity violations",
        rootCause: "No foreign key constraints defined",
        fix: "Define foreign keys with appropriate ON DELETE CASCADE or RESTRICT",
        testCase: "Delete parent record; verify children are deleted or prevented by constraint",
        priority: "P2",
      };
    }
  }
  return null;
}

function checkUnboundedResults(content: string, relPath: string): AuditIssue | null {
  if (content.includes("findAll") || content.includes("find") || content.includes("query(") || content.includes("SELECT")) {
    if (!content.includes("limit") && !content.includes("LIMIT") && !content.includes("take(") && !content.includes("skip(") && !content.includes("offset")) {
      return {
        dimension: "Database & Data Integrity",
        severity: "MEDIUM",
        location: relPath,
        exploit: "Request millions of rows → OOM, DoS",
        impact: "Memory exhaustion, service degradation",
        rootCause: "Unbounded query results without pagination",
        fix: "Always use LIMIT/OFFSET or cursor-based pagination; enforce reasonable page size",
        testCase: "Request without pagination; verify server returns error or default limited page",
        priority: "P2",
      };
    }
  }
  return null;
}

/** Dimension 4: Database & Data Integrity */
export async function auditDatabaseIntegrity(cwd: string, files: string[]): Promise<AuditIssue[]> {
  const checks: FileCheck<AuditIssue>[] = [
    checkMissingTransactions,
    checkMissingForeignKeys,
    checkUnboundedResults,
  ];
  return await runChecks(cwd, files, checks);
}
