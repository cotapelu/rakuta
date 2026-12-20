import type { MultiSessionManager } from '../manager.js';
import type { SessionMetadata } from '../registry.js';

export function operationExport(
  mgr: MultiSessionManager,
  params: { sessionId?: string; exportFormat?: 'json' | 'html'; exportPath?: string }
): { content: { type: string; text: string }[]; details: { operation: string; sessionId: string; format: string; path: string } } {
  const sessionId = resolveExportSession(mgr, params);
  const meta = getSessionMeta(mgr, sessionId);
  const format = params.exportFormat ?? 'json';
  const exportPath = resolveExportPath(params, meta);
  return buildExportResult(meta, format, exportPath);
}

function resolveExportSession(
  mgr: MultiSessionManager,
  params: { sessionId?: string; exportFormat?: 'json' | 'html'; exportPath?: string }
): string {
  const sessionId = params.sessionId ?? mgr.getActive()?.id;
  if (!sessionId) {
    throw new Error('No active session and no sessionId provided');
  }
  return sessionId;
}

function getSessionMeta(mgr: MultiSessionManager, sessionId: string): SessionMetadata {
  const meta = mgr.get(sessionId);
  if (!meta) {
    throw new Error(`Session not found: ${sessionId}`);
  }
  return meta;
}

function resolveExportPath(
  params: { exportFormat?: 'json' | 'html'; exportPath?: string },
  meta: SessionMetadata,
): string {
  if (params.exportPath) return params.exportPath;
  const safeName = meta.name ? meta.name.toLowerCase().replace(/[^a-z0-9]/g, '_') : meta.id;
  return `session-${safeName}-${Date.now()}.${params.exportFormat ?? 'json'}`;
}

function buildExportResult(
  meta: SessionMetadata,
  format: string,
  exportPath: string,
) {
  return {
    content: [
      {
        type: 'text',
        text: `⚠️ Session export is not yet fully implemented.\nTarget: ${exportPath} (format: ${format})\n(Session data for ${meta.id} is available in the session registry; full file export requires AgentSession API integration)`,
      },
    ],
    details: { operation: 'export', sessionId: meta.id, format, path: exportPath },
  };
}
