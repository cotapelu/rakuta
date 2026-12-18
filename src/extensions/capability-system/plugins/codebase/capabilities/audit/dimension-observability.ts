#!/usr/bin/env node
/**
 * Observability & Monitoring dimension checks.
 *
 * Extracted from dimensions.ts to satisfy quality gate (max-lines: 300).
 */

import { runChecks, findingAt, type AuditIssue } from "./audit-utils.js";

export const STRUCTURED_LOGGING_ISSUE = {
  dimension: "Observability & Monitoring",
  severity: "MEDIUM" as const,
  exploit: "Insufficient logging hampers debugging and incident response",
  impact: "Long MTTR, inability to trace requests",
  rootCause: "No structured logging (JSON) or inconsistent log format",
  fix: "Adopt structured JSON logging (e.g., Pino, Winston). Include request ID, user ID, timestamps in all logs",
  testCase: "Verify all logs are parseable by ELK/Loki and contain correlation IDs across services",
  priority: "P2" as const,
};

export const PROMETHEUS_METRICS_ISSUE = {
  dimension: "Observability & Monitoring",
  severity: "HIGH" as const,
  exploit: "No visibility into system health, performance degradation goes undetected",
  impact: "SLO breaches unnoticed, slow to detect incidents",
  rootCause: "No application metrics exposed (Prometheus format)",
  fix: "Implement core metrics: http_requests_total (method, path, status), http_request_duration_seconds (histogram), errors_total",
  testCase: "Scrape /metrics endpoint; verify presence of key metrics with expected labels",
  priority: "P1" as const,
};

export const HEALTH_ENDPOINTS_ISSUE = {
  dimension: "Observability & Monitoring",
  severity: "MEDIUM" as const,
  exploit: "Kubernetes/orchestrator cannot determine liveness/readiness",
  impact: "Uncontrolled restarts, traffic sent to down instances",
  rootCause: "Missing health check endpoints (/health/live, /health/ready)",
  fix: "Implement liveness (process alive) and readiness (dependencies ready) endpoints",
  testCase: "Call /health/live and /health/ready; verify correct status codes based on component state",
  priority: "P2" as const,
};

function checkStructuredLogging(content: string, relPath: string): string | null {
  if (content.includes("console.log") || content.includes("logger")) {
    if (content.includes("JSON.stringify") || content.includes("json") || content.includes("pino") || content.includes("winston")) {
      return null; // good
    }
    return `${relPath}: Uses plain console.log without structured JSON`;
  }
  return null;
}

function checkPrometheusMetrics(content: string, relPath: string): string | null {
  if (content.includes("http_requests_total") || content.includes("histogram") || content.includes("counter")) {
    return null; // good
  }
  if (relPath.includes("server") || relPath.includes("app")) {
    return `${relPath}: No Prometheus metrics found`;
  }
  return null;
}

function checkHealthEndpoints(content: string, relPath: string): string | null {
  if (relPath.includes("health") || relPath.includes("ready") || relPath.includes("live")) {
    return null; // good
  }
  if (content.includes("express") || content.includes("fastify")) {
    return `${relPath}: No explicit health endpoint detected`;
  }
  return null;
}

function fileObservabilityGaps(content: string, relPath: string): { logs: string[]; metrics: string[]; alerts: string[] } {
  const logs: string[] = [];
  const metrics: string[] = [];
  const alerts: string[] = [];
  const logIssue = checkStructuredLogging(content, relPath);
  if (logIssue) logs.push(logIssue);
  const metricsIssue = checkPrometheusMetrics(content, relPath);
  if (metricsIssue) metrics.push(metricsIssue);
  const healthIssue = checkHealthEndpoints(content, relPath);
  if (healthIssue) alerts.push(healthIssue);
  return { logs, metrics, alerts };
}

/** Dimension 10: Observability & Monitoring */
export async function auditObservability(cwd: string, files: string[]): Promise<AuditIssue[]> {
  const perFile = await runChecks(cwd, files, [fileObservabilityGaps]);
  const missingLogs = perFile.flatMap((f) => f.logs);
  const missingMetrics = perFile.flatMap((f) => f.metrics);
  const missingAlerts = perFile.flatMap((f) => f.alerts);

  const issues: AuditIssue[] = [];
  if (missingLogs.length > 0) issues.push(findingAt(STRUCTURED_LOGGING_ISSUE, "multiple files"));
  if (missingMetrics.length > 0) issues.push(findingAt(PROMETHEUS_METRICS_ISSUE, "multiple files"));
  if (missingAlerts.length > 0) issues.push(findingAt(HEALTH_ENDPOINTS_ISSUE, "multiple files"));
  return issues;
}
