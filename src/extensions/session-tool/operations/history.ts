import type { MultiSessionManager } from '../manager.js';

const DEFAULT_HISTORY_LIMIT = 20;

export function operationHistory(mgr: MultiSessionManager, params: { limit?: number }) {
  const limit = params.limit ?? DEFAULT_HISTORY_LIMIT;
  const history = mgr.getHistory(limit);

  const lines = history.map(
    (h) =>
      `${h.timestamp.toLocaleTimeString()} [${h.operation}] ${h.sessionId} - ${JSON.stringify(h.details)}`
  );

  return {
    content: [
      {
        type: 'text',
        text: `📜 Operation History (last ${history.length} entries):\n` + lines.join('\n'),
      },
    ],
    details: {
      operation: 'history',
      count: history.length,
      entries: history.map((h) => ({
        timestamp: h.timestamp.toISOString(),
        operation: h.operation,
        sessionId: h.sessionId,
        details: h.details,
      })),
    },
  };
}
