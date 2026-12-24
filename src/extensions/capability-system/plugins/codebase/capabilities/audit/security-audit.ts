/** Security Audit orchestration: read files, run checks, collect issues. */

import { promises as fsp } from "fs";
import { join } from "path";
import type { AuditIssue } from "./audit-utils.js";
import {
  checkSpoofingWeakAuth,
  checkRepudiationMissingAuditLog,
  checkInfoDisclosureErrorMessages,
  checkDosUnboundedBody,
  checkElevationMissingAuth,
  checkRateLimitingAbsence,
  checkPathTraversal,
  checkTamperingSqlInjection,
  checkXssMissingEncoding,
  checkIdorMissingOwnership,
  checkJwtVerification,
  checkCommandInjection,
} from "./security-checks.js";

export async function auditSecurity(cwd: string, files: string[]): Promise<AuditIssue[]> {
  const results: AuditIssue[] = [];
  for (const relPath of files) {
    const issues = await auditFile(cwd, relPath);
    results.push(...issues);
  }
  return results;
}

async function auditFile(cwd: string, relPath: string): Promise<AuditIssue[]> {
  let content: string;
  try {
    content = await fsp.readFile(join(cwd, relPath), "utf-8");
  } catch {
    return [];
  }
  return [...runSyncChecks(content, relPath), ...(await runAsyncChecks(content, relPath))];
}

function runSyncChecks(content: string, relPath: string): AuditIssue[] {
  const checks: Array<(c: string, r: string) => AuditIssue | null> = [
    checkSpoofingWeakAuth,
    checkRepudiationMissingAuditLog,
    checkInfoDisclosureErrorMessages,
    checkDosUnboundedBody,
    checkElevationMissingAuth,
    checkRateLimitingAbsence,
    checkPathTraversal,
  ];
  const results: AuditIssue[] = [];
  for (const check of checks) {
    const result = check(content, relPath);
    if (result !== null) results.push(result);
  }
  return results;
}

async function runAsyncChecks(content: string, relPath: string): Promise<AuditIssue[]> {
  const checks: Array<(c: string, r: string) => Promise<AuditIssue | null>> = [
    checkTamperingSqlInjection,
    checkXssMissingEncoding,
    checkIdorMissingOwnership,
    checkJwtVerification,
    checkCommandInjection,
  ];
  const results: AuditIssue[] = [];
  for (const check of checks) {
    const result = await check(content, relPath);
    if (result !== null) results.push(result);
  }
  return results;
}
