#!/usr/bin/env node
/**
 * Failure Scenarios dimension checks.
 *
 * Extracted from dimensions.ts to satisfy quality gate (max-lines: 300).
 */

import { runChecks, type FileCheck, type AuditIssue } from "./audit-utils.js";

function checkMissingTimeout(content: string, relPath: string): AuditIssue | null {
  if (content.includes("fetch") || content.includes("axios") || content.includes("got") || content.includes("request")) {
    if (!content.includes("timeout") && !content.includes("signal:") && !content.includes("AbortController")) {
      return {
        dimension: "Failure Scenarios",
        severity: "HIGH",
        location: relPath,
        exploit: "External API hangs indefinitely, all worker threads blocked",
        impact: "Service outage, resource exhaustion",
        rootCause: "External I/O without timeout",
        fix: "Set explicit timeout (10s default) and use AbortController for cancellation",
        testCase: "Mock external API to never respond; verify request times out and returns error after deadline",
        priority: "P1",
      };
    }
  }
  return null;
}

function checkRetryWithoutBackoff(content: string, relPath: string): AuditIssue | null {
  if (content.includes("retry") || content.includes("Retry")) {
    if (!content.includes("backoff") && !content.includes("jitter")) {
      return {
        dimension: "Failure Scenarios",
        severity: "MEDIUM",
        location: relPath,
        exploit: "Retries hammer failing service, causing retry storm",
        impact: "Cascading failure, degraded performance",
        rootCause: "Retry with constant interval (no backoff/jitter)",
        fix: "Implement exponential backoff with jitter (e.g., 1s, 2s, 4s, 8s ± random)",
        testCase: "Simulate partial failures; verify retry intervals increase with jitter",
        priority: "P2",
      };
    }
  }
  return null;
}

function checkMissingCircuitBreaker(content: string, relPath: string): AuditIssue | null {
  if (content.includes("external") || content.includes("downstream") || content.includes("client:")) {
    if (!content.includes("circuit") && !content.includes("breaker") && !content.includes("CircuitBreaker")) {
      return {
        dimension: "Failure Scenarios",
        severity: "MEDIUM",
        location: relPath,
        exploit: "Repeated calls to failing service waste resources and propagate delays",
        impact: "Resource exhaustion, poor user experience",
        rootCause: "No circuit breaker to short-circuit calls when downstream unhealthy",
        fix: "Implement circuit breaker (open after 5 failures, half-open after 60s, close after success)",
        testCase: "Force downstream to fail repeatedly; verify circuit opens and rejects new calls quickly",
        priority: "P2",
      };
    }
  }
  return null;
}

function checkUnhandledRejections(content: string, relPath: string): AuditIssue | null {
  if (content.includes("async ") || content.includes(".then(")) {
    if (!content.includes("catch(") && !content.includes("try") && !content.includes("unhandledRejection")) {
      return {
        dimension: "Failure Scenarios",
        severity: "HIGH",
        location: relPath,
        exploit: "Async error not caught → process crash or silent failure",
        impact: "Service crash, lost work, inconsistent state",
        rootCause: "Asynchronous operations without error handling",
        fix: "Wrap async code in try/catch or add .catch() to promises; handle all errors gracefully",
        testCase: "Force async operation to reject; verify error handled and process remains stable",
        priority: "P1",
      };
    }
  }
  return null;
}

/** Dimension 7: Failure Scenarios */
export async function auditFailureScenarios(cwd: string, files: string[]): Promise<AuditIssue[]> {
  const checks: FileCheck<AuditIssue>[] = [
    checkMissingTimeout,
    checkRetryWithoutBackoff,
    checkMissingCircuitBreaker,
    checkUnhandledRejections,
  ];
  return await runChecks(cwd, files, checks);
}
