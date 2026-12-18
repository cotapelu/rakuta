/** Security Audit individual check functions. */

import type { AuditIssue } from "./audit-utils.js";
import { detectSqlInjection, detectXSS, detectJwtVerification, detectIDOR, detectCommandInjection } from "./ast-detectors.js";
import { containsAny, isWebServerFile } from "./security-helpers.js";
import {
  MISSING_AUTH_FINDING,
  PATH_TRAVERSAL_FINDING,
} from "./security-findings.ts";

const STATE_CHANGE_METHODS = ["POST", "PUT", "DELETE", "PATCH"];
const AUTH_MARKERS = ["authenticate", "authorize", "requireAuth", "middleware"];
const FS_ACCESS_TOKENS = ["readFile", "writeFile", "fs.", "path.join"];
const REQUEST_SOURCE_TOKENS = ["req.body", "req.query", "req.params"];
const PATH_CANONICALIZATION_TOKENS = ["normalize", "resolveSecure", "realpath"];

export function checkSpoofingWeakAuth(content: string, relPath: string): AuditIssue | null {
  const usesWeakHash = /\b(?:md5|sha1)\s*\(/.test(content);
  const hasPassword = /password/.test(content);
  if (usesWeakHash && hasPassword) {
    return { ...MISSING_AUTH_FINDING, location: relPath };
  }
  return null;
}

export async function checkTamperingSqlInjection(content: string, relPath: string): Promise<AuditIssue | null> {
  const loc = await detectSqlInjection(content);
  if (loc) {
    return {
      dimension: "Security Audit (STRIDE)",
      severity: "CRITICAL",
      location: `${relPath}:${loc.line}:${loc.column}`,
      exploit: "Attacker injects SQL via input fields (SQL injection)",
      impact: "Data exfiltration, modification, deletion, authentication bypass",
      rootCause: "Constructing SQL queries via string concatenation or templating",
      fix: "Use parameterized queries / prepared statements exclusively",
      testCase: "Submit SQL injection payloads (e.g., ' OR 1=1 --); verify queries fail or are neutralized",
      priority: "P0",
    };
  }
  return null;
}

export function checkRepudiationMissingAuditLog(content: string, relPath: string): AuditIssue | null {
  if (isWebServerFile(content)) {
    if (content.includes('delete') || content.includes('UPDATE') || content.includes('payment') || content.includes('role')) {
      if (!content.includes('log') && !content.includes('audit') && !content.includes('logger')) {
        return {
          dimension: "Security Audit (STRIDE)",
          severity: "HIGH",
          location: relPath,
          exploit: "Malicious action performed and not traceable in logs",
          impact: "Cannot attribute actions, compliance violation",
          rootCause: "No audit logging for security-relevant events",
          fix: "Log all authentication, authorization, data modification with user ID, timestamp, action, target",
          testCase: "Perform sensitive actions; verify corresponding entries in audit log with sufficient context",
          priority: "P1",
        };
      }
    }
  }
  return null;
}

export function checkInfoDisclosureErrorMessages(content: string, relPath: string): AuditIssue | null {
  if (content.includes('error') && (content.includes('stack') || content.includes('message: err') || content.includes('console.error'))) {
    if (content.includes('res.json') && content.includes('error')) {
      if (!content.includes('generic') && !content.includes('Something went wrong')) {
        return {
          dimension: "Security Audit (STRIDE)",
          severity: "HIGH",
          location: relPath,
          exploit: "Internal error details (SQL, path, stack) exposed to attacker",
          impact: "Information leakage aiding further attacks",
          rootCause: "Unsanitized error responses containing internal details",
          fix: "Return generic error messages to clients; log full details server-side only",
          testCase: "Trigger various errors; confirm response contains no stack traces, SQL, file paths, or internal IDs",
          priority: "P1",
        };
      }
    }
  }
  return null;
}

export function checkDosUnboundedBody(content: string, relPath: string): AuditIssue | null {
  if (isWebServerFile(content)) {
    if (content.includes('body-parser') || content.includes('express.json') || content.includes('raw(')) {
      if (!content.includes('limit:') && !content.includes('size:') && !content.includes('maxBodyLength')) {
        return {
          dimension: "Security Audit (STRIDE)",
          severity: "HIGH",
          location: relPath,
          exploit: "Attacker sends multi-GB request body → memory exhaustion",
          impact: "DoS, service crash",
          rootCause: "No limit on request body size",
          fix: "Configure body parser with generous but finite limit (e.g., 1MB for JSON, 10MB for uploads)",
          testCase: "Send request with huge payload; verify server responds with 413 Payload Too Large",
          priority: "P1",
        };
      }
    }
  }
  return null;
}

export function checkElevationMissingAuth(content: string, relPath: string): AuditIssue | null {
  if (!isWebServerFile(content)) return null;
  const changesState = containsAny(content, STATE_CHANGE_METHODS);
  const authenticates = containsAny(content, AUTH_MARKERS);
  return changesState && !authenticates ? { ...MISSING_AUTH_FINDING, location: relPath } : null;
}

export function checkRateLimitingAbsence(content: string, relPath: string): AuditIssue | null {
  if (isWebServerFile(content)) {
    if (content.includes('login') || content.includes('password') || content.includes('forgot') || content.includes('reset')) {
      if (!content.includes('rate-limit') && !content.includes('RateLimiter') && !content.includes('throttle')) {
        return {
          dimension: "Security Audit (STRIDE)",
          severity: "HIGH",
          location: relPath,
          exploit: "Brute force credentials or DoS auth endpoint",
          impact: "Account compromise, service disruption",
          rootCause: "No rate limiting on authentication endpoints",
          fix: "Apply rate limiting (e.g., 5 attempts per 15 minutes per IP/account)",
          testCase: "Exceed rate limit; verify subsequent requests are rejected with 429 Too Many Requests",
          priority: "P1",
        };
      }
    }
  }
  return null;
}

export async function checkXssMissingEncoding(content: string, relPath: string): Promise<AuditIssue | null> {
  const xssLoc = await detectXSS(content);
  if (xssLoc) {
    return {
      dimension: "Security Audit (STRIDE)",
      severity: "HIGH",
      location: `${relPath}:${xssLoc.line}:${xssLoc.column}`,
      exploit: "Attacker injects <script> tags via input → XSS in browser",
      impact: "Session hijacking, credential theft, defacement",
      rootCause: "User input not HTML-escaped before rendering",
      fix: "Encode user-provided data before inserting into HTML (use escape functions or templating engine auto-escaping)",
      testCase: "Submit <script>alert(1)</script> in form; verify it is rendered as text, not executed",
      priority: "P1",
    };
  }
  return null;
}

export async function checkIdorMissingOwnership(content: string, relPath: string): Promise<AuditIssue | null> {
  const idorLoc = await detectIDOR(content);
  if (idorLoc) {
    return {
      dimension: "Security Audit (STRIDE)",
      severity: "CRITICAL",
      location: `${relPath}:${idorLoc.line}:${idorLoc.column}`,
      exploit: "Attacker accesses other users' data by guessing IDs (IDOR)",
      impact: "Data breach, privacy violation",
      rootCause: "No ownership check before returning resource",
      fix: "Enforce that user can only access their own resources (compare resource.userId to req.user.id)",
      testCase: "Authenticated user requests /resource/123 where 123 belongs to another user; verify 403 or ownership enforced",
      priority: "P0",
    };
  }
  return null;
}

export async function checkJwtVerification(content: string, relPath: string): Promise<AuditIssue | null> {
  const jwtLoc = await detectJwtVerification(content);
  if (jwtLoc) {
    return {
      dimension: "Security Audit (STRIDE)",
      severity: "HIGH",
      location: `${relPath}:${jwtLoc.line}:${jwtLoc.column}`,
      exploit: "JWT signed with weak HS256 or missing proper verification",
      impact: "Authentication bypass, privilege escalation",
      rootCause: "JWT not using RS256 or missing verification/claim checks",
      fix: "Use RS256 with public key verification; validate aud, iss, exp claims;",
      testCase: "Forge JWT with known secret; verify server rejects or requires proper signature",
      priority: "P1",
    };
  }
  return null;
}

export async function checkCommandInjection(content: string, relPath: string): Promise<AuditIssue | null> {
  const cmdLoc = await detectCommandInjection(content);
  if (cmdLoc) {
    return {
      dimension: "Security Audit (STRIDE)",
      severity: "CRITICAL",
      location: `${relPath}:${cmdLoc.line}:${cmdLoc.column}`,
      exploit: "Attacker injects shell commands via input (e.g., ; rm -rf /)",
      impact: "Remote code execution, server compromise",
      rootCause: "Executing shell commands with unsanitized user input",
      fix: "Avoid exec with user input; use parameterized APIs or whitelist allowed commands",
      testCase: "Send malicious command in input; verify it is not executed or properly sanitized",
      priority: "P0",
    };
  }
  return null;
}

export function checkPathTraversal(content: string, relPath: string): AuditIssue | null {
  const touchesFs = containsAny(content, FS_ACCESS_TOKENS);
  const fromUserInput = containsAny(content, REQUEST_SOURCE_TOKENS);
  const canonicalizes = containsAny(content, PATH_CANONICALIZATION_TOKENS);
  return touchesFs && fromUserInput && !canonicalizes ? { ...PATH_TRAVERSAL_FINDING, location: relPath } : null;
}
