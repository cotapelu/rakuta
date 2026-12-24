#!/usr/bin/env node
/**
 * Business Logic Integrity dimension checks.
 *
 * Extracted from dimensions.ts to satisfy quality gate (max-lines: 300).
 */

import { runChecks, type FileCheck, type AuditIssue } from "./audit-utils.js";

function checkInputValidationBypass(content: string, relPath: string): AuditIssue | null {
  if (content.includes("req.body") && !content.includes("validate") && !content.includes("zod") && !content.includes("yup") && !content.includes("class-validator")) {
    return {
      dimension: "Business Logic Integrity",
      severity: "HIGH",
      location: relPath,
      exploit: "Send malformed JSON or missing required fields to bypass business rules",
      impact: "Data corruption, invalid state",
      rootCause: "No input validation on request body",
      fix: "Add input validation library (Zod, Yup, class-validator) and validate all external inputs before processing",
      testCase: "Test with missing/empty/malformed fields; verify 400 response and no state change",
      priority: "P1",
    };
  }
  return null;
}

function checkNumericOverflow(content: string, relPath: string): AuditIssue | null {
  if (content.includes("parseInt") || content.includes("Number(")) {
    const hasBoundsCheck = /if\s*\(\s*[^>]+\s*[<>]\s*(?:MAX_SAFE_INTEGER|Infinity)/.test(content) || /if\s*\(\s*isNaN/.test(content);
    if (!hasBoundsCheck) {
      return {
        dimension: "Business Logic Integrity",
        severity: "MEDIUM",
        location: relPath,
        exploit: "Provide extremely large numbers causing overflow/underflow, or NaN propagation",
        impact: "Incorrect calculations, possible security bypass",
        rootCause: "No bounds checking on numeric conversions",
        fix: "Validate numeric ranges, use safe arithmetic, check for NaN after parseInt/Number",
        testCase: "Test with Number.MAX_VALUE, -Number.MAX_VALUE, non-numeric strings; verify safe handling",
        priority: "P2",
      };
    }
  }
  return null;
}

const MAGIC_CONST_MATCH_THRESHOLD = 5;

function checkMagicConstants(content: string, relPath: string): AuditIssue | null {
  if (!relPath.includes("__tests__") && !relPath.endsWith(".test.ts")) {
    const magicConstRegex = /(?:if|return|===|!==)\s*(\d+)\s*(?:&&|]|}|$)/;
    const matches = content.match(magicConstRegex);
    if (matches !== null && matches.length > MAGIC_CONST_MATCH_THRESHOLD) {
      return {
        dimension: "Business Logic Integrity",
        severity: "LOW",
        location: relPath,
        exploit: "Magic constant may be misinterpreted or changed inadvertently",
        impact: "Maintenance error, inconsistent behavior",
        rootCause: "Hardcoded numeric constants without named explanation",
        fix: "Replace magic numbers with named constants (e.g., MAX_RETRIES = 3)",
        testCase: "Verify behavior when constant value changes; ensure tests cover all uses",
        priority: "P3",
      };
    }
  }
  return null;
}

function checkClientSideTrust(content: string, relPath: string): AuditIssue | null {
  if (content.includes("req.headers") && (content.includes("authorization") || content.includes("x-api-key"))) {
    if (!content.includes("verify") && !content.includes("jwt.verify") && !content.includes("passport")) {
      return {
        dimension: "Business Logic Integrity",
        severity: "CRITICAL",
        location: relPath,
        exploit: "Tamper with Authorization header to impersonate any user",
        impact: "Authentication bypass, privilege escalation",
        rootCause: "Trusting client-provided headers without server-side verification",
        fix: "Use JWT verification (RS256) or session middleware (Passport) to establish identity",
        testCase: "Tamper token, modify headers; verify server rejects unverified tokens",
        priority: "P0",
      };
    }
  }
  return null;
}

/** Dimension 1: Business Logic Integrity */
export async function auditBusinessLogicIntegrity(cwd: string, files: string[]): Promise<AuditIssue[]> {
  const checks: FileCheck<AuditIssue>[] = [
    checkInputValidationBypass,
    checkNumericOverflow,
    checkMagicConstants,
    checkClientSideTrust,
  ];
  return await runChecks(cwd, files, checks);
}
