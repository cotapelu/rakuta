/**
 * session-tool manager diagnostics and reporting.
 *
 * Extracted from manager.ts to satisfy quality gate (max-lines: 300).
 */

import type { SessionRegistry } from './registry.js';

export function buildDiagnostics(
  registry: SessionRegistry,
  rootSessionId: string | null,
  cleanupStats: { operations: number; totalCleaned: number; lastCleanup?: Date },
): {
  totalSessions: number;
  activeSessionId: string | null;
  rootSessionId: string | null;
  childCount: number;
  disposedCount: number;
  historySize: number;
  cleanup?: { operations: number; totalCleaned: number; lastCleanup?: string };
} {
  const counts = countSessions(registry);
  const core = buildDiagnosticsCore(counts, registry, rootSessionId);
  return { ...core, ...buildCleanupReport(cleanupStats) };
}

type DiagnosticsCore = {
  totalSessions: number;
  activeSessionId: string | null;
  rootSessionId: string | null;
  childCount: number;
  disposedCount: number;
  historySize: number;
}

function buildDiagnosticsCore(
  counts: { total: number; disposed: number },
  registry: SessionRegistry,
  rootSessionId: string | null,
): DiagnosticsCore {
  return {
    totalSessions: counts.total,
    activeSessionId: registry.getActive()?.id ?? null,
    rootSessionId,
    childCount: registry.getChildren(rootSessionId!).length,
    disposedCount: counts.disposed,
    historySize: registry.getHistory().length,
  };
}

function countSessions(registry: SessionRegistry): { total: number; disposed: number } {
  const all = registry.list({ includeDisposed: true });
  const nonDisposed = registry.list();
  return { total: all.length, disposed: all.length - nonDisposed.length };
}

function buildCleanupReport(
  cleanupStats: { operations: number; totalCleaned: number; lastCleanup?: Date },
): {
  cleanup?: { operations: number; totalCleaned: number; lastCleanup?: string };
} {
  if (cleanupStats.operations === 0) return {};
  return {
    cleanup: {
      operations: cleanupStats.operations,
      totalCleaned: cleanupStats.totalCleaned,
      ...(cleanupStats.lastCleanup !== undefined
        ? { lastCleanup: cleanupStats.lastCleanup.toISOString() }
        : {}),
    },
  };
}

export function buildExportMetadata(
  registry: SessionRegistry,
  rootSessionId: string | null,
): unknown {
  return {
    sessions: registry.list({ includeDisposed: true }).map((entry) => ({
      id: entry.id,
      filePath: entry.filePath,
      parentId: entry.parentId,
      createdAt: entry.createdAt.toISOString(),
      name: entry.name,
      tags: entry.tags,
      state: entry.state,
      isActive: entry.isActive,
    })),
    rootSessionId,
    activeSessionId: registry.getActive()?.id ?? null,
    tree: registry.getTree(),
  };
}
