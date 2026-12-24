#!/usr/bin/env node
/**
 * system.health capability
 */

import { Type } from "typebox";
import { getGlobalLoader } from "../../../plugin-loader.js";
import { getSessionManager } from "../../../../session-tool/index.js";

export const schema = Type.Object({}, { additionalProperties: false });

type HealthCheck = { status: string; detail?: string };

const KIB = 1024;
const BYTES_PER_MB = KIB * KIB;
const MEMORY_WARNING_THRESHOLD = 0.9;

function nodeHealthCheck(): HealthCheck {
  try {
    return { status: "ok", detail: process.version };
  } catch (e) {
    return { status: "error", detail: String(e) };
  }
}

function memoryHealthCheck(): HealthCheck {
  try {
    const mem = process.memoryUsage();
    const heapUsedMB = Math.round(mem.heapUsed / BYTES_PER_MB);
    const heapTotalMB = Math.round(mem.heapTotal / BYTES_PER_MB);
    return {
      status: heapUsedMB < heapTotalMB * MEMORY_WARNING_THRESHOLD ? "ok" : "warning",
      detail: `${heapUsedMB}MB / ${heapTotalMB}MB`,
    };
  } catch (e) {
    return { status: "error", detail: String(e) };
  }
}

function uptimeHealthCheck(): HealthCheck {
  try {
    const uptime = Math.round(process.uptime());
    return { status: "ok", detail: `${uptime}s` };
  } catch (e) {
    return { status: "error", detail: String(e) };
  }
}

function sessionManagerHealthCheck(): HealthCheck {
  try {
    const sm = getSessionManager();
    if (typeof sm === 'object' && sm !== null) return { status: "ok", detail: "active sessions available" };
    return { status: "warning", detail: "not initialized" };
  } catch (e) {
    return { status: "error", detail: String(e) };
  }
}

function pluginLoaderHealthCheck(): HealthCheck {
  try {
    const loader = getGlobalLoader();
    if (typeof loader === 'object' && loader !== null) {
      const stats = loader.getStats();
      return {
        status: "ok",
        detail: `${stats.totalPlugins} plugins, ${stats.totalCapabilities} capabilities`,
      };
    }
    return { status: "warning", detail: "not initialized" };
  } catch (e) {
    return { status: "error", detail: String(e) };
  }
}

function providerConnectivityHealthCheck(): HealthCheck {
  try {
    const hasProviderKey = Boolean(
      process.env["OPENAI_API_KEY"] ?? process.env["ANTHROPIC_API_KEY"] ?? process.env["KILO_API_KEY"],
    );
    return {
      status: hasProviderKey ? "ok" : "warning",
      detail: hasProviderKey ? "provider credentials present" : "no provider credentials detected",
    };
  } catch (e) {
    return { status: "error", detail: String(e) };
  }
}

function computeOverallStatus(checks: Record<string, HealthCheck>): string {
  let overall = "healthy";
  for (const check of Object.values(checks)) {
    if (check.status === "error") overall = "unhealthy";
    else if (check.status === "warning" && overall === "healthy") overall = "degraded";
  }
  return overall;
}

interface HealthCtx {
  cwd?: string;
  [key: string]: unknown;
}

interface HealthResult {
  content: { type: string; text: string }[];
  details?: unknown;
  isError?: boolean;
}

export function execute(_params: Record<string, never>, _ctx: HealthCtx): Promise<HealthResult> {
  const checks: Record<string, HealthCheck> = {
    node: nodeHealthCheck(),
    memory: memoryHealthCheck(),
    uptime: uptimeHealthCheck(),
    sessionManager: sessionManagerHealthCheck(),
    pluginLoader: pluginLoaderHealthCheck(),
    providerConnectivity: providerConnectivityHealthCheck(),
  };
  const overall = computeOverallStatus(checks);
  return Promise.resolve({
    content: [{ type: "text" as const, text: JSON.stringify({ status: overall, timestamp: new Date().toISOString(), checks }, null, 2) }],
    details: { status: overall, timestamp: new Date().toISOString(), checks },
    isError: overall === "unhealthy",
  });
}

export default { execute, schema };
