#!/usr/bin/env node
/**
 * Scalability Analysis dimension checks.
 *
 * Extracted from dimensions.ts to satisfy quality gate (max-lines: 300).
 */

import { runChecks, type FileCheck, type AuditIssue } from "./audit-utils.js";

export const NESTED_LOOPS_FINDING = {
  dimension: "Scalability Analysis",
  severity: "HIGH" as const,
  exploit: "Input size 10k → operations ~100M, CPU spike, request timeout",
  impact: "Performance degradation, timeouts, DoS",
  rootCause: "Nested loops over same data (O(n²) complexity)",
  fix: "Refactor to use hash maps or precomputed data to eliminate inner loop",
  testCase: "Benchmark with 10k records; verify response time scales linearly or better (<1s)",
  priority: "P1" as const,
};

function opensIteration(trimmed: string): boolean {
  return trimmed.startsWith("for ") || trimmed.startsWith("while ") || trimmed.includes(".map(") || trimmed.includes(".filter(");
}

function checkNestedLoops(content: string, relPath: string): AuditIssue | null {
  const lines = content.split("\n");
  let loopDepth = 0;
  for (const line of lines) {
    if (!opensIteration(line.trim())) continue;
    loopDepth++;
    if (loopDepth > 1) return { ...NESTED_LOOPS_FINDING, location: `${relPath}:${lines.indexOf(line) + 1}` };
  }
  return null;
}

function checkNPlusOneQuery(content: string, relPath: string): AuditIssue | null {
  if (content.includes("for") && (content.includes("find") || content.includes("query"))) {
    if (!content.includes("join") && !content.includes("include") && !content.includes("preload")) {
      return {
        dimension: "Scalability Analysis",
        severity: "HIGH",
        location: relPath,
        exploit: "Load N items → N+1 DB queries, DB overload under load",
        impact: "High latency, database saturation",
        rootCause: "Fetching related data in loop instead of batch join/eager loading",
        fix: "Use JOIN or ORM eager loading (e.g., include, preload) to fetch all data in 1-2 queries",
        testCase: "Request page of 50 items with related data; verify query count ≤2 via DB profiler",
        priority: "P1",
      };
    }
  }
  return null;
}

function checkBlockingIO(content: string, relPath: string): AuditIssue | null {
  if (content.includes("async ") && (content.includes("readFileSync") || content.includes("http.getSync") || content.includes("execSync"))) {
    return {
      dimension: "Scalability Analysis",
      severity: "HIGH",
      location: relPath,
      exploit: "Synchronous I/O blocks event loop, all other requests stall",
      impact: "Service becomes unresponsive under load",
      rootCause: "Blocking I/O in async function",
      fix: "Replace sync calls with async equivalents (readFile, fetch, exec)",
      testCase: "Load test with concurrent requests; monitor event loop lag; ensure <10ms blocking per request",
      priority: "P1",
    };
  }
  return null;
}

function checkLargeAllocationsInLoops(content: string, relPath: string): AuditIssue | null {
  if (content.includes("for ") && content.includes("new ") && content.includes("push")) {
    return {
      dimension: "Scalability Analysis",
      severity: "MEDIUM",
      location: relPath,
      exploit: "Loop allocates many objects → GC pressure, memory spike",
      impact: "Increased memory usage, GC pauses, latency spikes",
      rootCause: "Creating new objects inside loop without reuse or pooling",
      fix: "Reuse objects or allocate outside loop when possible; consider object pooling for large data",
      testCase: "Process large dataset; monitor memory footprint and GC frequency",
      priority: "P2",
    };
  }
  return null;
}

/** Dimension 9: Scalability Analysis */
export async function auditScalability(cwd: string, files: string[]): Promise<AuditIssue[]> {
  const checks: FileCheck<AuditIssue>[] = [
    checkNestedLoops,
    checkNPlusOneQuery,
    checkBlockingIO,
    checkLargeAllocationsInLoops,
  ];
  return await runChecks(cwd, files, checks);
}
