import type { MultiSessionManager } from '../manager.js';

const DEFAULT_HISTORY_LIMIT = 20;

export function operationHistory(mgr: MultiSessionManager, params: { limit?: number }): { content: { type: string; text: string }[]; details: { operation: string; count: number; entries: { timestamp: string; operation: string; sessionId: string; details: unknown }[] } } {
  const limit = params.limit ?? DEFAULT_HISTORY_LIMIT;
  const history = mgr.getHistory(limit);

  return {
    content: [{ type: 'text', text: buildHistoryText(history) }],
    details: buildHistoryDetails(history),
  };
}

function buildHistoryText(history: ReturnType<MultiSessionManager['getHistory']>): string {
  const lines = history.map(
    (h) =>
      `${h.timestamp.toLocaleTimeString()} [${h.operation}] ${h.sessionId} - ${JSON.stringify(h.details)}`
  );
  return `📜 Operation History (last ${history.length} entries):\n` + lines.join('\n');
}

function buildHistoryDetails(history: ReturnType<MultiSessionManager['getHistory']>): { operation: string; count: number; entries: { timestamp: string; operation: string; sessionId: string; details: unknown }[] } {
  return {
    operation: 'history',
    count: history.length,
    entries: history.map((h) => ({
      timestamp: h.timestamp.toISOString(),
      operation: h.operation,
      sessionId: h.sessionId,
      details: h.details,
    })),
  };
}
