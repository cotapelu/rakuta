import type { MultiSessionManager } from '../manager.js';

const KIB = 1024;
const BYTES_PER_MB = KIB * KIB;

interface DiagnosticsResult {
  totalSessions: number;
  activeSessionId: string | null;
  rootSessionId: string | null;
  childCount: number;
  disposedCount: number;
  historySize: number;
  cleanup?: { lastCleanup: string; operations: number; totalCleaned: number };
}

interface DiagnosticsOutput {
  content: { type: string; text: string }[];
  details: {
    operation: string;
    totalSessions: number;
    activeSessionId: string | null;
    rootSessionId: string | null;
    childCount: number;
    disposedCount: number;
    historySize: number;
    system: { memory: NodeJS.MemoryUsage; uptime: number; nodeVersion: string; platform: string };
    registryExport: unknown;
  };
}

export function operationDiagnostics(mgr: MultiSessionManager): DiagnosticsOutput {
  const diag = mgr.getDiagnostics() as DiagnosticsResult;
  const registryExport = mgr.exportMetadata();
  const system = collectSystemInfo();

  return {
    content: [{ type: 'text', text: buildDiagnosticsText(diag, system, registryExport) }],
    details: buildDiagnosticsDetails(diag, system, registryExport),
  };
}

function collectSystemInfo() {
  return {
    memory: process.memoryUsage(),
    uptime: process.uptime(),
    nodeVersion: process.version,
    platform: process.platform,
  };
}

function buildDiagnosticsText(
  diag: DiagnosticsResult,
  system: { memory: NodeJS.MemoryUsage; uptime: number; nodeVersion: string; platform: string },
  registryExport: unknown,
): string {
  return (
    `🔍 Diagnostics:\n` +
    `Total Sessions: ${diag.totalSessions}\n` +
    `Active: ${diag.activeSessionId}\n` +
    `Root: ${diag.rootSessionId}\n` +
    `Children: ${diag.childCount}\n` +
    `Disposed: ${diag.disposedCount}\n` +
    `History Size: ${diag.historySize}\n` +
    `System Uptime: ${system.uptime.toFixed(2)}s\n` +
    `Node: ${system.nodeVersion} (${system.platform})\n` +
    `Memory (RSS): ${(system.memory.rss / BYTES_PER_MB).toFixed(2)} MB\n\n` +
    `Registry State:\n${JSON.stringify(registryExport, null, 2)}`
  );
}

function buildDiagnosticsDetails(
  diag: DiagnosticsResult,
  system: { memory: NodeJS.MemoryUsage; uptime: number; nodeVersion: string; platform: string },
  registryExport: unknown,
) {
  return {
    operation: 'diagnostics',
    ...diag,
    system,
    registryExport,
  };
}
