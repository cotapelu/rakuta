/**
 * diagnostics tests — coverage for diagnostics output builder
 * (was ~66% statements / ~25% functions).
 */

import { describe, it, expect, vi } from 'vitest';
import { operationDiagnostics } from '../diagnostics.js';

// MultiSessionManager stub
class FakeManager {
  diagnostics = {
    totalSessions: 3,
    activeSessionId: 'session-1',
    rootSessionId: 'session-0',
    childCount: 2,
    disposedCount: 1,
    historySize: 5,
    cleanup: { lastCleanup: '2026-01-01T00:00:00.000Z', operations: 2, totalCleaned: 3 },
  };
  metadata = { version: 1, sessionCount: 3 };

  getDiagnostics() {
    return this.diagnostics;
  }

  exportMetadata() {
    return this.metadata;
  }
}

describe('operationDiagnostics', () => {
  it('returns diagnostics output with content and details', () => {
    const mgr = new FakeManager();
    const result = operationDiagnostics(mgr as any);

    expect(result.content).toHaveLength(1);
    expect(result.content[0].type).toBe('text');
    expect(result.content[0].text).toContain('🔍 Diagnostics:');
    expect(result.content[0].text).toContain('Total Sessions: 3');
    expect(result.content[0].text).toContain('Active: session-1');
    expect(result.content[0].text).toContain('Root: session-0');
    expect(result.content[0].text).toContain('Children: 2');
    expect(result.content[0].text).toContain('Disposed: 1');
    expect(result.content[0].text).toContain('History Size: 5');
    expect(result.content[0].text).toContain('System Uptime:');
    expect(result.content[0].text).toContain('Node:');
    expect(result.content[0].text).toContain('Memory (RSS):');
    expect(result.content[0].text).toContain('Registry State:');

    expect(result.details.operation).toBe('diagnostics');
    expect(result.details.totalSessions).toBe(3);
    expect(result.details.activeSessionId).toBe('session-1');
    expect(result.details.rootSessionId).toBe('session-0');
    expect(result.details.childCount).toBe(2);
    expect(result.details.disposedCount).toBe(1);
    expect(result.details.historySize).toBe(5);
    expect(result.details.system.memory).toHaveProperty('rss');
    expect(result.details.system.memory).toHaveProperty('heapTotal');
    expect(result.details.system.memory).toHaveProperty('heapUsed');
    expect(result.details.system.memory).toHaveProperty('external');
    expect(result.details.system.memory).toHaveProperty('arrayBuffers');
    expect(typeof result.details.system.uptime).toBe('number');
    expect(typeof result.details.system.nodeVersion).toBe('string');
    expect(typeof result.details.system.platform).toBe('string');
    expect(result.details.registryExport).toEqual({ version: 1, sessionCount: 3 });
  });

  it('handles manager without cleanup info', () => {
    const mgr = {
      getDiagnostics: () => ({
        totalSessions: 0,
        activeSessionId: null,
        rootSessionId: null,
        childCount: 0,
        disposedCount: 0,
        historySize: 0,
      }),
      exportMetadata: () => ({}),
    } as any;

    const result = operationDiagnostics(mgr);
    expect(result.details.cleanup).toBeUndefined();
    expect(result.content[0].text).toContain('Total Sessions: 0');
    expect(result.content[0].text).toContain('Active: null');
  });
});
